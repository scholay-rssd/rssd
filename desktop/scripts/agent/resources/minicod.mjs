// Minicod journal and paper data, read through the Center, which keeps the
// API key (rssd-center rssd/MINICOD.md). A device never holds the key: it asks
// with its own Center credential.
//
//   minicod:journal=0028-0836        a journal by ISSN, Minicod id or exact name
//   minicod:journal=0028-0836,comments=30
//   minicod:paper=10.1038/s41586-020-2649-2
//
// A journal reads the journal's record — rankings with their editions,
// indexing, open access, the early-warning list, submission facts — and the
// newest submission experiences researchers left on sites such as 发表记,
// MedSci and SciRev, with Minicod's summary of them. Each comment is one
// person's report and keeps its own link, so the writer cites it as such.
// A paper reads its OpenAlex record and abstract.
import protocol from '../../../../contracts/rssd-v1.cjs';

export const MINICOD_COMMENTS=20;
const MAX_COMMENTS=50,COMMENT_TEXT=400,TEXT_LIMIT=16000;
const ISSN=/^\d{4}-?\d{3}[\dXx]$/,DOI=/^10\.\d{4,9}\/\S+$/;
const OUTCOMES={accepted:'录用',accepted_after_revision:'修后录用',desk_rejected:'直接拒稿',rejected:'拒稿',revision:'修改中',under_review:'审稿中',withdrawn:'撤稿',unknown:'未说明'};

// Drops empty values so the writer reads only what Minicod knows.
function prune(value){
 if(Array.isArray(value)){const list=value.map(prune).filter(item=>item!==undefined);return list.length?list:undefined;}
 if(value&&typeof value==='object'){const entries=Object.entries(value).map(([key,item])=>[key,prune(item)]).filter(([,item])=>item!==undefined);return entries.length?Object.fromEntries(entries):undefined;}
 return value===null||value===''?undefined:value;
}
const clip=(text,max)=>{const value=String(text??'').replace(/\s+/g,' ').trim();return value.length>max?value.slice(0,max)+'……':value;};
const day=value=>typeof value==='string'?value.slice(0,10):'';

export function minicodTarget(input){
 if(input?.journal!==undefined&&input?.paper!==undefined)throw Error('minicod 一行只写 journal 或 paper 中的一个');
 if(input?.paper!==undefined){
  const doi=String(input.paper).trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'');
  if(!DOI.test(doi)||doi.length>300)throw Error('minicod 的 paper 须写 DOI，例如 paper=10.1038/s41586-020-2649-2');
  return {paper:doi};
 }
 const text=String(input?.journal??'').trim();
 if(!text)throw Error('minicod 须写 journal=<ISSN、Minicod 期刊编号或刊名> 或 paper=<DOI>');
 if(text.length>200)throw Error('minicod 的刊名过长');
 if(/^\d{1,7}$/.test(text))return {journal:{id:Number(text)}};
 if(ISSN.test(text))return {journal:{issn:(text.includes('-')?text:text.slice(0,4)+'-'+text.slice(4)).toUpperCase()}};
 return {journal:{name:text}};
}
// What an order line asks for, checked before anything is read.
export function checkMinicodMount(input){return {...minicodTarget(input),comments:commentCount(input?.comments)};}
function commentCount(value){
 if(value===undefined)return MINICOD_COMMENTS;
 const count=Number(value);
 if(!Number.isInteger(count)||count<0||count>MAX_COMMENTS)throw Error(`minicod 的 comments 须是 0 到 ${MAX_COMMENTS} 之间的整数`);
 return count;
}

async function ask(center,operation,params,calls){
 if(typeof center?.minicod!=='function')throw Error('本设备没有可用的 Center 连接，读不了 Minicod');
 const answer=await center.minicod(operation,params);
 calls.push({operation,params,readAt:answer?.readAt||null});
 if(!answer||answer.data===undefined)throw Error('Center 没有返回 Minicod 数据');
 return answer;
}

function journalText({journal,summary,comments,total}){
 const issns=[...(journal.issns?.print||[]).map(issn=>issn+'（印刷）'),...(journal.issns?.electronic||[]).map(issn=>issn+'（电子）')];
 const lines=[
  `期刊：${journal.name}（Minicod 期刊编号 ${journal.id}）`,
  [issns.length?'ISSN：'+issns.join('、'):'',journal.publisher?'出版商：'+journal.publisher:'',journal.country?'国家或地区：'+journal.country:'',typeof journal.is_oa==='boolean'?'开放获取期刊：'+(journal.is_oa?'是':'否'):''].filter(Boolean).join('；'),
  '期刊数据（Minicod 原样数据；rankings 里每个榜单的 year 是它的版本年份，jcr 是 JCR，fqb 是中科院分区表，xr 是新锐期刊分区表，scimago 是 SJR，cwts 是 CWTS 的 SNIP，jufo 是芬兰 JUFO 分级；warning 是国际期刊预警名单）：',
  JSON.stringify(prune({type:journal.type,coverage:journal.coverage?.sources,rankings:journal.rankings,metrics:journal.metrics,oa:journal.oa,warning:journal.warning,submission:journal.submission,submission_detail:journal.submission_detail,redirected_from:journal.redirected_from})),
 ];
 if(!total){lines.push('投稿经验：Minicod 没有这本期刊的投稿评论。');return lines.join('\n');}
 lines.push(`投稿经验汇总：Minicod 从 ${summary?.source_count??'若干'} 个来源汇总了 ${total} 条评论${summary?.latest_comment_at?'，最新一条在 '+day(summary.latest_comment_at):''}。各项指数满分 5；rate 是在说明了结果的评论中的比例；天数是投稿人自报。`);
 if(summary)lines.push(JSON.stringify(prune({...summary,journal_name:undefined,issn:undefined})));
 if(comments.length){
  lines.push(`最新 ${comments.length} 条评论（每条是一位投稿人的个人经历，不是期刊的官方信息；结果、标签和天数是 Minicod 从评论文字里提取的，可能有误，以引号里的原话为准）：`);
  comments.forEach((item,index)=>{
   const facts=[day(item.published_at_iso),item.source_name,'结果：'+(OUTCOMES[item.paper_status]||item.paper_status||'未说明'),
    Array.isArray(item.tags)&&item.tags.length?'标签：'+item.tags.join('、'):'',
    Number.isFinite(item.first_review_days)?'首轮审稿 '+Math.round(item.first_review_days*10)/10+' 天':'',
    Number.isFinite(item.total_handling_days)?'总处理 '+Math.round(item.total_handling_days*10)/10+' 天':''].filter(Boolean).join(' · ');
   lines.push(`${index+1}. ${facts}\n   “${clip(item.comment_text_zh||item.comment_text||item.comment_text_en,COMMENT_TEXT)}”${item.source_url?'\n   原文：'+item.source_url:''}`);
  });
 }
 return lines.join('\n');
}

function paperText(paper){
 const authors=(paper.authors||[]).map(author=>author.name).filter(Boolean);
 return [
  `论文：${paper.title}`,
  [paper.year?String(paper.year):'',paper.venue||paper.journal?.name||'',paper.doi?'DOI '+paper.doi:'',Number.isFinite(paper.citation_count)?'被引 '+paper.citation_count+' 次（OpenAlex）':''].filter(Boolean).join('；'),
  authors.length?'作者：'+authors.slice(0,12).join('、')+(authors.length>12?` 等 ${authors.length} 人`:''):'',
  paper.is_retracted?'注意：这篇论文已被撤回。':'',
  paper.open_access_pdf?.url?'开放获取全文：'+paper.open_access_pdf.url:'',
  paper.abstract?'摘要：'+paper.abstract:'没有摘要。',
 ].filter(Boolean).join('\n');
}

// Reads one minicod line. The answer carries the text the writer reads, the
// calls made, and a hash of the data so a resumed task can tell it apart.
export async function readMinicod(center,input){
 const target=minicodTarget(input),calls=[];
 if(target.paper){
  const answer=await ask(center,'olx/works/doi',{doi:target.paper},calls),paper=answer.data;
  if(!paper?.title)throw Error('Minicod 没有找到论文：'+target.paper);
  const text=paperText(paper);
  return {title:'Minicod 论文：'+clip(paper.title,80),url:paper.doi?'https://doi.org/'+paper.doi:null,text,truncated:false,readAt:answer.readAt||new Date().toISOString(),
   contentHash:protocol.hash(prune(paper)),locator:{paper:target.paper,openalex:paper.id||null},links:[],calls};
 }
 const count=commentCount(input.comments);
 let id=target.journal.id;
 if(id===undefined){
  const found=(await ask(center,'jnl/journals/batch',target.journal.issn?{issns:[target.journal.issn]}:{names:[target.journal.name]},calls)).data;
  const entry=(found?.lookup?.items||[]).find(item=>item.row_index!=null);
  id=entry?found.items?.[entry.row_index]?.id:undefined;
  if(!Number.isInteger(id))throw Error('Minicod 没有找到期刊：'+String(input.journal));
 }
 const answer=await ask(center,'jnl/journals/get',{id,include:['submission_detail']},calls),journal=answer.data;
 if(!journal?.id||!journal.name)throw Error('Minicod 没有返回期刊数据：'+String(input.journal));
 let summary=null,comments=[],total=journal.comments?.count||0;
 if(total&&count){
  const reviews=(await ask(center,'jnl/journals/comments',{id:journal.id,page_size:count},calls)).data;
  summary=reviews?.journal||null;comments=Array.isArray(reviews?.items)?reviews.items.slice(0,count):[];
  total=reviews?.page?.total??summary?.comment_count??total;
 }
 const full=journalText({journal,summary,comments,total});
 return {title:'Minicod 期刊数据：'+journal.name,url:null,text:full.slice(0,TEXT_LIMIT),truncated:full.length>TEXT_LIMIT,readAt:answer.readAt||new Date().toISOString(),
  contentHash:protocol.hash(prune({journal,summary,comments})),locator:{journal:journal.id,issn:journal.issn_l||null,comments:comments.length},calls,
  // Each comment keeps its own link: citing one cites the page it came from, read here through Minicod.
  links:comments.filter(item=>/^https?:\/\//.test(item.source_url||'')).map(item=>({url:item.source_url,title:[item.source_name,day(item.published_at_iso)].filter(Boolean).join(' '),text:clip(item.comment_text_zh||item.comment_text||item.comment_text_en,2000)}))};
}

// The Center connection of this device (the same one claims use).
export async function minicodCenter({env=process.env,home}={}){
 const [{centerHome},{loadCenterConnection}]=await Promise.all([import('../../runtime/center-home.mjs'),import('../../../../scripts/rssd-center-client.mjs')]);
 return (await loadCenterConnection(home||centerHome(env),{token:env.RSSD_CENTER_TOKEN})).client;
}

// A mount in a writing context: the text read is the snapshot.
export function resolveMinicodMount(read,input={}){
 return {kind:'minicod',title:read.title,locator:{provider:'minicod',...read.locator},
  version:{contentHash:read.contentHash,label:read.readAt,snapshot:{title:read.title,url:read.url,text:read.text,truncated:read.truncated,readAt:read.readAt,calls:read.calls,links:read.links||[]}},
  state:'ready',role:input.role||'evidence',scope:{...read.locator}};
}
