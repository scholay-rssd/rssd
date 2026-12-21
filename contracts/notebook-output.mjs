// One complete Notebook object avoids a second JSON envelope whose closing
// brace can strand the summary. The wire adapter wraps only valid JSON; it
// never repairs malformed output or edits prose, captions, alt or signatures.
export const NOTEBOOK_V2_FLAT_OUTPUT=`只返回一个完整 JSON 对象，不加围栏、前言或结语。直接返回现有 notebook version=2 对象，把 summary 也放在这个同一个最外层对象内；不要再套 notebook 外壳，不生成 bodyMarkdown。
{"version":2,"kind":"article","title":"文章标题","summary":"面向读者的摘要","skills":[],"fields":{},"groups":[],"blocks":[{"id":"intro","type":"paragraph","state":"ready","text":"完整正文段落","sourceIds":[]}],"sources":[],"blockNotes":{},"internalNotes":{}}
只有这一个最外层对象，summary 也在里面。字符串里的双引号、反斜杠和换行按 JSON 转义。
title 不超过 120 字。blocks 按正文顺序排列，type 用 paragraph、markdown、heading（level 1–3）、image、annotation（role=caption/endnote）；每行有唯一的 id、state=ready、text 和 sourceIds 数组。列表、表格和代码用 markdown 行。正文须完整。
image 行的 text 填图片的公开地址，或本任务已登记的 /api/rssd/v1/media/<id>/raw，并填 alt；图注是紧跟其后的 annotation 行，role=caption，targetId 指向该图的 id。翻译按原顺序沿用原稿的图片，不伪造媒体 ID。
参考文献段落标 purpose=reference，或放在“参考文献”标题后。
sources 每条含 id、title、url、summary、acquiredVia（rss/web/record）、reviewed=false；url 是实际读过、不含凭证的 HTTP(S) 原文链接，不用 file: 或本地路径。正文的 sourceIds 引用这些 id。需要平台内容时保留 metadata.platformContent。
备注没有就留空对象；有就按类别写：blockNotes 为 {"行的 id":{"notes":{"images":"……"}}}，internalNotes 为 {"writing":"……"}，notes 不直接写成字符串。
不填写 modelSignatures、meta 或运行记录。`;

export function normalizeNotebookResult(value){
 if(value&&typeof value==='object'&&!Array.isArray(value)&&value.version===2&&['article','year','history'].includes(value.kind)&&Array.isArray(value.blocks)&&Array.isArray(value.sources)&&!Object.hasOwn(value,'notebook')){
  const {summary,metadata,...notebook}=value;
  return {notebook,...(summary===undefined?{}:{summary}),...(metadata===undefined?{}:{metadata})};
 }
 return value;
}
