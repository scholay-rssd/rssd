# 校验由谁说了算：本地写作端与 Center 的分工

2026-12-08 调研。问题是：本地写作端要不要做轻，改成由 Center 做格式校验、本地只用接口交稿；
或者现在是不是已经这样了。

本页描述 main 的 `685d936`，Center 指针 `0c8a8bf2`。线上各站是否都已迁到 Center、各 worker
开关是否打开，不在本页范围内，仓库里也查不到。

结论：

- **交稿已经是接口 POST 到 Center。** 认领、并发、查重、署名、规则下发、发布也都由 Center 裁决。
- **内容格式校验没有收拢到 Center。** 大部分仍在本地，Center 只在一种情况下查。
- **值得做的是把校验的裁决权收到 Center，不是把写作搬上去。** 模型调用留在设备上，这一点不变。

第四节的各项按"一个任务一个 worktree、一个分支、一个 PR"认领，主题线的分工见根目录 `CLAUDE.md`。

## 一、现在的分工

### 已经在 Center 的

| 环节 | 位置 |
| --- | --- |
| 交稿：`POST /api/rssd/v1/submissions`，载荷是 JSON 包，正文为 Markdown，另带私有的 `metadata.notebook`；图片先经 `POST /media` 上传，正文只引用媒体编号 | rssd-center `rssd/store.cjs` 的 `submit`、`contracts/rssd-v1.cjs` |
| 认领身份、幂等回执、基线修订冲突、翻译源绑定、作品归属 | `rssd/store.cjs` |
| 署名与人格（`byline_conflict`、`voice_conflict`） | `rssd/store.cjs`、`rssd/mounts.cjs` |
| 选题查重（`topic_repeat`），在下单时做 | `rssd/store.cjs`、`contracts/topic-repeat.mjs` |
| 写作规则下发，认领时冻结进认领包 | `rssd/writing-defaults.cjs`，见 [writing-defaults.md](./writing-defaults.md) |
| 发布：排队、投递到站点、公开回读一致才记为已发布 | `rssd/publisher.cjs`；页面由站点服务器上的 receiver 用 `web/engine` 渲染 |

本地的 `scripts/publishing-flow-*`、`publication-queue-*`、`cloud-queue*` 是旧路径，只在站点不由
Center 管理时才走。`scripts/rssd-multisite-*` 不是旧路径，它是基于 Center 的调度器。

### Center 只做了一半的

下面是调研当时的状态。E1 已经补上这一节列的缺口（草稿除外，草稿本来就不查），见第四节"已完成"。

内容格式检查只有 `validateWritingDelivery` 一处：写作基线的哈希、配图数、alt 长度、图注格式、
篇幅区间、notebook 里的图片出现在正文里。

它只在三个条件同时成立时触发：这次交稿要发布、带认领、认领冻结了写作规则（`rssd/store.cjs`
里 `if(writePublications&&demand?.payload?.writingDefaults)`）。下面这些交稿都不经过它：

| 通道 | 为什么不触发 |
| --- | --- |
| 存草稿（`POST /drafts`） | 不发布 |
| 翻译和更新 | 认领时不冻结写作规则 |
| editorial 桥接（`/editorial/:workspaceId/drafts`、`/publish`） | 组出的包不带认领 |
| 桌面编辑器里人工改稿 | 包里没有 `demandId` 和 `claimToken`（`desktop/src/center/CenterWorkspace.tsx` 的 `save`） |
| 无头版手交任意包（`center submit`） | 包里不带认领时同上 |

桌面编辑器这条还有一个问题：它只替换标题和正文，旧的 `metadata.notebook` 原样带上，
新正文和 notebook 不一致也能入库。

Center 的检查依据的是客户端自己报上来的 notebook 和篇幅调整，不是从正文重新算的。

### 只在本地的

| 检查 | 位置 | 依赖 |
| --- | --- | --- |
| notebook v2 结构（块、来源、编号、长度上限） | `desktop/scripts/agent/notebook-model.mjs` | 只需交上来的 JSON |
| 标题方式与文字一致 | `desktop/scripts/agent/notebook-headings.mjs` | 同上 |
| 参考文献覆盖：每条来源都出现在文末，不带追踪参数，没有未登记的来源 | `scripts/rssd-reference-gate.mjs` | 同上 |
| 模型签名、技能快照哈希 | `scripts/rssd-production-worker.mjs` | 同上 |
| 来源快照、来源绑定、JATS 核验 | `scripts/rssd-source-*.mjs`、`scripts/rssd-verified-bibliography.mjs` | 设备上的私有任务目录、联网、Python |
| 配图计划、授权证据、视觉审核回执 | `scripts/rssd-image-*.mjs` | 设备上的私有任务目录 |

后两行的证据只留在设备上，Center 只看到哈希。这两行和大部分只在本地的检查只在调度器路径上生效，
普通的 `center work` 不做。

同一个 `deliveryIssues` 现在跑三遍：写作结束时、交稿前、Center 接收时。

## 二、本地写死、没有由 Center 下发的规则

| 内容 | 位置 |
| --- | --- |
| 写作协议全文 | `contracts/article-writing-policy.mjs` |
| 栏目写作规则 `COLUMN_RULES` | `contracts/editorial-column-policy.mjs` |
| 平台交付说明 | `contracts/rssd-platform-content.cjs` |
| 输出格式说明 | `contracts/notebook-output.mjs`、`desktop/scripts/agent/center-notebook.mjs` |
| 允许的写作模型 | `scripts/rssd-production-worker.mjs` |

这些跟着设备上装的版本走。两台设备版本不同，写同一张单子用的规则就不同。写作协议在认领时会
快照进任务目录，但内容来自本地常量。[agent-docs-inventory.md](./agent-docs-inventory.md)
第六节的"去掉重复的写作协议"说的是同一件事的一部分。

## 三、不搬的，以及原因

| 环节 | 原因 |
| --- | --- |
| 写作、翻译、拟题、生图 | 用的是设备上智能体自己的订阅，授权不上服务器（`HEADLESS.md`、[desktop-center-integration-handoff.md](./desktop-center-integration-handoff.md)）。Center 的 RSSD 代码没有模型调用 |
| OCR、Cursor 画廊桥接 | 只能在 macOS 上跑 |
| JATS 核验 | 依赖 Python，Center 的运行镜像里没有 |
| 卡片栅格化 | 需要无头浏览器 |
| 离线 outbox、原请求恢复 | 断网不丢稿靠它；提交超时先查原请求也靠它 |

## 四、待办

| 编号 | 项 | 现状 | 归属 | 依赖 | 做完的标准 |
| --- | --- | --- | --- | --- | --- |
| E2 | notebook 结构、标题格式、参考文献覆盖移进 `contracts/`，Center 接收时执行 | 只在本地，不在同步清单里 | 协议先行，由写作效果线提；Center 一侧归中心收发 | 协议 PR 先合并 | 三项检查在 `contracts/` 里各有一个不依赖本地文件的函数；本地和 Center 调用同一份；Center 拒绝时返回逐条问题 |
| E3 | Center 核对正文与 notebook 一致 | 只核对图片地址出现在正文里。桌面编辑器改稿会留下不一致的 notebook | 中心收发；桌面改稿的载荷归桌面与无头 | E2（生成正文的函数要先进 `contracts/`） | 待定：先决定是 Center 自己从 notebook 生成正文，还是只核对；人工改稿后 notebook 怎么处理 |
| E4 | 只校验不入库的接口 | 没有。同一个 `deliveryIssues` 本地跑两遍、Center 跑一遍 | 中心收发；客户端调用归桌面与无头 | E1、E2 | 同一个包走校验接口和走交稿，得到同一份问题清单；本地只保留一次预检，离线时仍可用本地那份 |
| E5 | 本地写死的规则并入下发的写作默认值 | 见第二节 | 写作效果；下发部分提到 rssd-center | 与"去掉重复的写作协议"一起做 | 写作协议、栏目规则、平台交付说明随认领包下发并冻结；旧版本设备拿到的是 Center 当前的规则 |
| E6 | 来源和配图证据随稿上传为私有附件 | 只在设备的任务目录里，Center 只见哈希 | 中心收发、写作效果 | 无 | 待定：先决定要不要做。要做的话，证据不进公开内容，设备丢失后仍能从 Center 取回并复核哈希 |
| E7 | 删掉本地旧的选题相似度判断和抓公开站点标题的预检 | `scripts/rssd-topic-maintainer.mjs` 的旧判断、`scripts/rssd-topic-history.mjs`。Center 下单时已经查重，是最终裁决 | 中心收发 | 无 | 选题只靠 `contracts/topic-repeat.mjs` 和 Center 的 `topic_repeat`；调度器收到拒绝后的行为不变 |

建议的顺序：E2 之后才能做 E3 和 E4。

### 已完成

**E1 所有发布的修订都按栏目规则查交付格式**（rssd#229、rssd-center#83）。

- 原来写的"不需要改协议"是错的。不带认领的交稿里的 notebook 是上一版的或者没有，查它没有意义，
  只能从公开的 Markdown 正文查。所以先在 `contracts/writing-defaults-v1.cjs` 加了
  `markdownDeliveryIssues`（配图数、alt、图注；不查篇幅），再同步到 Center。
- Center 的 `validatePublicDelivery` 对没有冻结规则的发布执行它，按栏目当前的线上规则。带认领且冻结了
  规则的写作稿仍走原来的 `validateWritingDelivery`。
- 覆盖的路径比调研时列的多：不带认领的交稿、editorial 桥接的发布、翻译和更新、用可见性动作发布
  已存的草稿、把已存的英文修订发到本站。editorial 桥接原来用的是一个没带写作规则的 store，一并改了。
- 已有作品只拒新增的问题：和上一个送出去发布的修订比较，它已有的问题放行。规则出现之前写的旧文章
  仍然可以改字。没有发布过的作品全量检查；草稿不算发布过。
- 翻译稿不查 alt 长度（长度范围是按中文定的），其余照查。
- 规则目录里没有的栏目、以及规则目录读不到时，这条路径不查。
- 没有做的：已存英文修订上站那条路径没有集成测试；没有在真实数据上统计过现有作品会有多少在
  下次改稿时被拒。上线是行为变化，部署按 `CLAUDE.md` 协同规则第 7 条走。

**E8 协议同步进 CI，并修掉已有的漂移**（rssd#227、rssd-center#81，以及把检查接进 CI 的这一个 PR）。

- rssd-center 的 `rssd/rssd-media.cjs` 里多出的 `DEVICE_READ_MEDIA_BYTES` 和 `overReadLimit`
  已补回 `contracts/rssd-media.cjs`，两边一致。
- `scripts/sync-rssd-protocol.mjs` 和 `scripts/sync-writing-defaults-contract.mjs` 都有 `--check`，
  在 `public-build` 里运行。副本在 Center 里被直接改过，或 Center 的 manifest 没更新，就失败。
- 源文件比 Center 的副本新只警告，不失败：协议 PR 先合并、Center 后同步，这段时间不一致是正常的。
  所以"Center 一直没同步"不会被 CI 拦住，要靠改协议的人按 `CLAUDE.md` 协同规则第 3 条去同步。
- rssd-center 自己的 CI 跑 `rssd/protocol-source.test.cjs`：副本的哈希必须等于 manifest 里记的。

## 五、没有核对的

- 线上实际状态：各站是否都已迁到 Center，`RSSD_DISPATCH_ENABLED` 和各 worker 开关是否打开。
- Obsidian 插件交稿走哪条通道。如果走 editorial 桥接，E1 的缺口也覆盖它。
- 桌面"文章板"本地工作区写作最终怎样到 Center。
- 第一节里靠注释约定"由测试保持相等"的重复常量，对应的测试没有逐个看。
