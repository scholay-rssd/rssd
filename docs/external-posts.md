# 外发记录：作品发到公众号、小红书之后留个底

状态：方案，未实现。跨三处：协议（`contracts/`）、中心收发（`center`）、Obsidian 插件（`obsidian`）。
按 CLAUDE.md 的协同规则，由一个会话从头做到尾，PR 描述里写明碰到的目录。

## 要解决的问题

兼职人员用 Obsidian 插件把作品复制成公众号排版、导出成小红书卡片，然后自己去平台上发。
发完之后团队这边不知道：哪篇作品发过、发到哪个平台、哪个版本、谁发的、帖子链接是什么。
结果是同一篇可能被不同的人重复外发，作品改版后也不知道平台上挂的是旧版。

## 现状

- **公众号**：命令"Copy as formatted article"和公众号预览视图的复制按钮都走 `copyForWechat`
  （`obsidian/src/main.js`）。内容进剪贴板，不留记录。
- **小红书**：卡片视图的"导出全部到文件夹…"走 `exportCards`，只写本地文件，不留记录。
- 两条路都已经生成一份输出清单（`contracts/output-package.mjs` 定义的 manifest：作品、语言、版本、样式、
  引擎版本），用完即丢。这份清单就是外发记录需要的数据。
- **Center**：`rssd_publications` 只记网站发布（`site-*`）和经 Postiz 连接器自动发出的帖子（带平台回执）。
  这张表是发布队列：有租约、重试、`(workId, locale, revision, destinationId)` 唯一约束，状态由 Center
  推进。人工外发不是 Center 发的，Center 无法核实，语义不同，**不放进这张表**。

## 设计

### 记录什么

一条外发记录（external post）表示"某人在某时，把某作品的某个语言版本的某一版，用于某个平台"。

| 字段 | 说明 |
| --- | --- |
| `id` | Center 生成 |
| `workspaceId`、`workId`、`locale`、`revision` | 哪个作品、哪个语言版本、哪一版 |
| `destination` | 平台，取 `OUTPUT_DESTINATIONS` 的键：`wechat-official-account`、`xiaohongshu`；以后加平台在那里加 |
| `kind` | `copied`（复制了公众号排版）、`exported`（导出了卡片）、`marked`（人手动确认已发） |
| `url` | 帖子链接，选填，只在 `marked` 时有 |
| `account` | 发到哪个账号，选填的自由文本（例如公众号名），长度受限 |
| `style`、`engineVersion`、`manifestHash` | 来自输出清单，`copied`/`exported` 时有 |
| `requestKey` | 插件生成，幂等用 |
| `actor` | Center 从鉴权上下文取：设备密钥的 `workerId`（所有者在网页上操作时为 `userId`），不信任客户端传入 |
| `createdAt` | Center 时间 |

### 外发者按人区分（已定，2026-12-07）

负责人决定：**每人一把设备密钥**，外发记录按人区分。不在弹窗里加"发布人"之类的自由文本字段。

- 设备密钥就是 `rssd_workers` 里的一行：设备登录时带上的名字存在 `name`，`workerId` 不变。
  外发记录只存 `workerId`，显示时连表取 `name`，所以界面上看到的就是这把密钥的名字。
- **命名约定**：给兼职授权时，设备名写成"人名-设备"，例如"小王-笔记本"。Center 不校验格式，靠授权时把关。
  授权页和 Obsidian 插件的设备名设置处加一句提示。
- **一人一钥，不共用**：Center 分辨不出共用，这一条靠流程保证。一个人有几台设备就授权几把密钥，
  界面按名字前缀看即可，本方案不引入单独的"人员"表。
- **撤销后历史仍可读**：撤销密钥只设 `revokedAt`，`rssd_workers` 那行还在，旧的外发记录照样显示名字。
  兼职离开就撤销密钥，不删行。
- **换钥**：重新授权会生成新的 `workerId`，同一个人前后两把密钥在记录里是两个名字。沿用同一个名字即可对上；
  以后真需要跨密钥归并到人，再加人员表，不在本方案内。
- 重复提醒和 Center 作品详情里都显示这个名字，例如"该作品 12-05 已由 小王-笔记本 外发到公众号（第 3 版）"。

`copied` 和 `exported` 只说明"拿去用过"，不证明真的发了；`marked` 是人确认已发。界面上两者要分开显示，
不能把复制显示成"已发布"。

记录只追加，不修改。标错了就再追加一条 `kind: 'withdrawn'` 指向原记录的 `id`，而不是删除，便于对账。

### 协议（`contracts/`）

新建 `contracts/external-posts.mjs`（不用 Node 或浏览器 API，三端都能引用）：

- `EXTERNAL_POST_KINDS`：`copied`、`exported`、`marked`、`withdrawn`。
- `externalPostRecord(value)`：校验并规范化一条记录；平台必须是 `OUTPUT_DESTINATIONS` 的键，
  `url` 只接受 `https:`，长度上限写在这里。
- `latestExternalPosts(rows)`：把记录折叠成每个作品、语言、平台的最新状态（扣掉被 `withdrawn` 的），
  插件和 Center 界面共用。

按规则 3，协议 PR 只含这个文件和它的测试，先合并。

### Center（rssd-center）

- **表** `rssd_external_posts`，结构如上；`UNIQUE ("orgId","workspaceId","requestKey")`；
  按 `("orgId","workId",locale,"createdAt")` 和 `("orgId","workspaceId","createdAt")` 建索引。
  照 `rssd_annotations` 的写法加进 `schema.sql`，只增不改。
- **接口**
  - `POST /api/rssd/v1/external-posts`：设备鉴权，要求设备对该空间有写权限；校验作品、语言、版本确实存在；
    同一 `requestKey` 重复提交返回原记录；写一条 `rssd_audit`（`action: 'external-post.record'`，
    `actor` 取 `ctx.workerId||ctx.userId`，与 `annotation.submit` 一致）。
  - `GET /api/rssd/v1/external-posts?workspaceId=…&since=…`：按空间列出，最新在前，分页。每条带上 `actorName`（连 `rssd_workers` 取 `name`），插件不用另查。
- **能力位**：在空间的 capabilities（`editorial.cjs` 里的那组）加 `external-posts-v1`。
  插件只在看到它时才显示外发功能和发请求。
- **空间指纹不用改**：`editorial.cjs` 里的 `entriesStamp` 只是 `entries()` 的缓存键，而 `entries()` 不读外发记录。
  插件通过 `GET /external-posts` 单独读取新记录。
- **管理界面**：`apps/frontend/src/components/rssd/works.tsx` 的作品详情显示外发历史：
  平台、类型（复制 / 导出 / 已发）、版本、谁（设备密钥名字）、何时、链接；当前版本比外发版本新时标出"平台上是旧版"。
- 限流照 `/annotations` 的做法。

### 插件（rssd-obsidian）

**客户端**：`src/center-client.mjs` 加 `recordExternalPost(body)` 和 `externalPosts(options)`。

**自动记录**：

- `copyForWechat` 复制成功后，用 `wechatResult` 已有的 manifest 发一条 `copied`。
- `exportCards` 写完文件后发一条 `exported`。
- 发送失败不影响复制和导出本身；失败的记录排进本地待发队列（照 `settings-log.mjs` 的日志方式持久化），
  下次同步时补发。`requestKey` 在复制时生成，补发不会重复。

**手动标记**：

- 新命令"标记为已外发…"，弹窗选平台、填账号（记住上次的值）和链接（选填），发一条 `marked`。
- 入口：命令面板、文件右键菜单、公众号预览与卡片视图的工具栏。
- 复制或导出成功的提示里附一个"已发出？标记一下"的按钮，直接打开这个弹窗，平台预填。
- 作品详情里每条 `marked` 记录可"撤销"，发 `withdrawn`。

**读取和显示**：

- 新模块 `src/external-posts.mjs`，照 `src/publications.mjs` 写成纯函数，调用协议里的 `latestExternalPosts`；
  配 `tests/external-posts.test.mjs`。
- 缓存放 settings（与 `publicationState` 并列，例如 `externalPostState`），随 `publicationState` 同一时机刷新。
- 作品卡片（`src/work-cards.mjs`）和详情面板（`src/details.mjs`）显示平台徽标；版本落后时显示"旧版"。
- `src/works-filter.mjs` 加一个"外发"筛选项（已外发到公众号 / 小红书 / 未外发），按文件头注释的四步加：
  字段、`matches` 规则、`facetCounts` 计数、`activeChips` 标签。

**重复提醒**：复制或导出前查缓存，同一作品、语言已有同平台的 `marked` 记录时提示
"该作品 12-05 已由 小王-笔记本 外发到公众号（第 3 版）"（名字取自设备密钥，见上），不拦截，只提醒。

**手机端**：插件在手机上只读，不做自动记录；手动标记在手机上是否开放待定（见下）。

## 合并顺序

1. rssd：`contracts/external-posts.mjs` 和测试。
2. rssd-center：表、接口、能力位、管理界面，引用协议。
3. rssd-obsidian：客户端、自动记录、手动标记、显示和筛选。
4. 指针由 `Move submodule pins` 工作流自动移动。

插件先于 Center 上线也无害：看不到 `external-posts-v1` 就不显示这个功能。

## 验证

- 协议：规范化、平台校验、`withdrawn` 折叠的单元测试。
- Center：幂等（同一 `requestKey` 两次只有一行）、越权空间被拒、不存在的版本被拒、审计有记录；
  照 `annotations.test.cjs` 写。
- 插件：纯函数测试；在测试空间里复制、导出、标记、撤销各走一遍，确认 Center 作品详情和插件卡片一致；
  断网时复制仍成功，恢复后记录补上且不重复。

## 待定

1. **是否强制标记**：复制、导出时是否必须先选平台。强制最准，但多一步；方案默认不强制，靠提示按钮引导。
2. **手机端手动标记**：手机上只读是为了不改作品；外发标记不改作品，可以考虑放开。
3. **保留期限**：`copied`/`exported` 量大，是否只保留一段时间，`marked` 永久保留。
4. **平台回执**：以后若接入公众号或小红书的接口，可以拿帖子链接回填 `marked` 记录的核实状态；本方案不做。
