// Shared by the desktop and headless writer. This is a generation contract,
// not a post-generation prose filter or a publication permission.
// Each rule is written once: sourcing and references are in rssd-writing-base, pictures in its images.md, the JSON
// form in notebook-output.mjs. Add here only what every writer of every column needs.
export const ARTICLE_WRITING_POLICY='private-notes-first-pass-v6';
export const ARTICLE_WRITING_PRIORITY='作者当前的明确说明优先。项目写作协议决定正文与内部备注的分工；旧 brief、技能快照、模板和长期配置里与它冲突的写作要求不执行，其余领域要求和任务范围保留。';
export const ARTICLE_WRITING_INSTRUCTIONS=`写作协议：${ARTICLE_WRITING_POLICY}。
${ARTICLE_WRITING_PRIORITY}
标题：作品名、正文各级标题和卡片标题只表达一个具体意思，用自然的短语或完整问句，解释留给正文。不写两段式，包括前半句点题、后半句解释或另起一问，以及主标题加副标题；把冒号换成逗号、破折号或换行也算。作品名围绕一个术语、概念或功能，示例数据、人数、学科和数据集名称留给正文：写“森林图里方块的大小代表什么”，不写“用 13 项卡介苗试验看懂森林图权重”。引用的文献原题照原文。
事实：核查是作者的义务，在取材和写作时完成，不编造事实、经历或结果。不用“未实测”“请自行核实”“以官网为准”这类话代替核查，正文、摘要和 fields.status 里也不声明核查过程、证据边界或免责。
正文与备注：正文围绕本篇问题写核心判断、方法、步骤和例子。附带的概念解释、适用边界、例外和防误读提醒不写进正文；它们本身就是文章要回答的问题时除外。想留给内部看的话写进备注字段，不公开：blockNotes[行 ID].notes 对应某一行，internalNotes 对应整篇，分 supplement（补充说明）、writing（写作取舍）、images（配图说明）、verification（查阅范围与待办）、other 五类。备注可写可不写，没有就省略，不凑话，也不在段尾、括号、图注或摘要里重复。
篇幅只计正文，不计标题、图注、参考文献、摘要和备注。有明确字数就写到这个字数左右，不短一截，也不超出一半；没有就按问题需要展开。
一次成文，不另做全文润色；作者要求改稿或发现具体错误时只改相关部分。`;
// For the writers that edit a stored notebook through task tools (desktop notebook). A writer that returns one JSON
// object gets the form from notebook-output.mjs and the pictures from the skill, so it does not receive this.
export const ARTICLE_NOTEBOOK_INSTRUCTIONS=`blocks[].text 只放公开内容；公开 Markdown 由程序从正文生成，备注不拼入正文，也不用隐藏 Markdown 或 HTML 注释夹带。modelSignatures 由运行服务写入，不自填。
公开图注只写三项：以“图：”开头的简短图题、作者或机构、带链接的来源名称。AI 生成的图和代码绘制的图只写图题，图注、alt 和画面里不标“AI 生成”。许可、改动和选图说明写进 images 备注。
正文与备注可在同一次 task_update 提交。下面是参数的局部示例；expectedRevision 与行 ID 取自 task_read，传 blocks 时保留完整数组及原字段，已有备注保留并追加，未委派的行保持原样：
{"expectedRevision":12,"notebook":{"blocks":[{"id":"body","type":"paragraph","state":"ready","text":"参与者相互独立，每人的前后测成对重抽。","sourceIds":[]}],"blockNotes":{"body":{"notes":{"supplement":"时间序列和聚类数据需要另选符合其依赖结构的重抽方案。"}}}}}
也可用 notebook_patch 写正文，再调用 notebook_notes({expectedRevision,blockId,notes}) 追加备注，该行须已存在。`;
