import recordContract from '../../../contracts/rssd-record.cjs';
import {sectionWritingMode} from '../../../contracts/site-sections.mjs';
import {profiles} from '../../../scripts/site-config.mjs';
import {validate,day,yearDateTypes} from '../../../admin/model.mjs';
import {recordHeadings,englishRecordHeadings} from '../../../scripts/editorial-record.mjs';

// Calendar and history columns publish dated records, not ordinary articles.
// A Center order inherits its column's record kind, so every device that
// writes the column returns the same structured fields.
const KIND_BY_MODE={calendar:'year',history:'history'};
export const recordKindForMode=mode=>KIND_BY_MODE[mode]||null;

// The frozen baseline owns the task's mode; the section catalog is only the
// fallback for tasks claimed without an online baseline.
// The skill asks for 60 characters; a model counts loosely, so the device refuses only past this.
const DATE_BASIS_LIMIT=80;
export function centerRecordKind({claim,source,writingSkills}){
 if(source||claim?.kind==='translate')return null;
 const site=profiles.find(p=>p.spaceId===claim?.workspaceId);
 const mode=writingSkills?.defaults?.baseline?.mode??(site?sectionWritingMode(site,claim.sectionId):undefined);
 return recordKindForMode(mode);
}

// The record id follows the Center demand, so a regenerated or recovered
// output for the same order keeps the same calendar identity.
export function centerRecordContext(input){
 const recordKind=centerRecordKind(input);
 return recordKind?{recordKind,...(input.claim?.id?{recordId:recordKind+':center:'+input.claim.id}:{})}:{};
}

// Headings come from the same definition notebookMarkdown uses, so a heading
// the model is told to write is never demoted to a subsection.
const headingList=kind=>recordHeadings(kind).map(label=>'“'+label+'”').join('');
export function centerRecordInstructions(kind,{workspaceId}={}){
 if(kind==='year'){
  const categories=profiles.find(p=>p.spaceId===workspaceId)?.yearCategories||[];
  return '本栏目交付 kind="year" 的年度日历记录，不是普通文章。标题写事项本身（机构加事项，例如“某基金委 2027 年度项目申请截止”），不写成问句。'+
   'fields 必须填写：category（只能是：'+categories.join('、')+'）；'+
   'dateType（日期类型，只能是 '+yearDateTypes.join('、')+' 之一：event 是活动或会议，start、end 是举办的首尾两天；window 是开放期，start 开放、end 截止；deadline 是截止日，start 是截止那天，end 为 null；announcement 是公布日，start 是公布那天，end 为 null；observance 是每年同一天的纪念日或国际日，start 是下一次的那一天，并填 recurrence）；'+
   'start（YYYY-MM-DD，事项实际发生、开放或截止的日期，不能用公告发布日代替）；end（按 dateType 填 YYYY-MM-DD 或 null）；'+
   'time（原文写了钟点才填，HH:MM，24 小时制，否则 null；截止日和开放期指截止时刻，活动指开始时刻，公布日指公布时刻）；timezone（填了 time 就必须填，用 IANA 时区名，例如 Asia/Shanghai、Europe/Berlin、America/New_York，不写 CST、北京时间这类叫法；原文看不出时区就填 null）；'+
   'recurrence（原文写明每年同一天时填 {"frequency":"yearly","monthDay":"MM-DD","leapDay":"skip"}，monthDay 与 start 的月日一致；不是每年固定的日子就不填）；'+
   'dateBasis（一句短话写日期依据，例如“申请截止，原文写北京时间 16:00”，不超过 60 字，不重复上面的字段）；sourceName（发布日期依据的机构或主办方）；sourceUrl（实际已读、写明该日期的原文链接，日期要能在这一页上找到）；tags（字符串数组）。'+
   '正文 blocks 中必须且只能各有一个二级标题'+headingList('year')+'，按此顺序，第一个标题之前不放正文；摘要只写文字，图片、引用和参考文献放在最后一个章节内，参考文献用三级标题。原文无法确认日期时不要估算，停止交付并说明原因。';
 }
 if(kind==='history')return '本栏目交付 kind="history" 的历史事件记录，不是普通文章或近期新闻。只写一个能核实到具体日期的真实历史事件。'+
  'fields 必须填写：year（发生年份，整数），dateKey（MM-DD，事件发生日，不是报道日或出版日以外的推测日期），domain（学科史领域，例如“统计学史”），eventType（事件类型，例如“论文发表”“人物诞生”“首次实现”），importance（S、A 或 B：S 是改变学科走向、学界普遍熟知的事件，A 是学科内公认的重要节点，B 是有意义的细节），preciseToDay（true）。'+
  'year 和 dateKey 按来源写的日期填：该地改用公历以前的日期照来源填，并在事实摘要里写明是儒略历还是公历；中国古代以农历或年号记的日期换算成公历，换算依据列入 sources。'+
  'sources 至少一条写明该日期的一手或权威来源，日期要能在这一页上找到。正文 blocks 中必须且只能各有一个二级标题'+headingList('history')+'，按此顺序，第一个标题之前不放正文；图片、引用和参考文献放在最后一个章节内，参考文献用三级标题。日期只能精确到年或月时不要交付，说明原因。';
 return '';
}

// Rewrite the example notebook kind so the model sees the column's record type.
export function outputForRecordKind(output,kind,context){
 if(!kind)return output;
 return output.replace('"kind":"article"','"kind":"'+kind+'"')+'\n'+centerRecordInstructions(kind,context);
}

// A translation or an update keeps the record of the edition it starts from, so its body must keep that
// record's sections: the Center derives the public fields from them and refuses the publication otherwise.
const quoted=labels=>labels.map(label=>'“'+label+'”').join('');
const editionHeadings=(kind,locale)=>locale==='en'?englishRecordHeadings(kind):recordHeadings(kind);
const sourceRecordKind=source=>{const kind=source?.payload?.metadata?.record?.kind;return recordHeadings(kind).length?kind:null;};
export function centerRecordEditionInstructions(source,locale){
 const kind=sourceRecordKind(source);
 if(!kind)return '';
 const english=locale==='en';
 return '原稿是 kind="'+kind+'" 的结构化记录，本次交付仍是这条记录。正文 blocks 中必须且只能各有一个二级标题'+quoted(editionHeadings(kind,locale))+(english?'（对应原稿的'+quoted(recordHeadings(kind))+'，就用这两个英文名，不要换成别的译法）':'')+'，按此顺序，第一个标题之前不放正文；其他小标题用三级标题。';
}
export function checkRecordEdition(record,{title,bodyMarkdown,locale='zh-CN'}){
 try{recordContract.recordFields(record,{title,bodyMarkdown,locale});}
 catch(error){throw Error('结构化记录：正文必须且只能各有一个二级标题'+quoted(editionHeadings(record?.kind,locale))+'，按此顺序，第一个标题之前不放正文（'+error.message+'）；输出已保留');}
}

const integer=value=>typeof value==='string'&&/^\d{1,4}$/.test(value.trim())?Number(value.trim()):value;
// Build the publishable record from the completed notebook and its generated
// Markdown. The publication contract re-derives prose sections from the same
// headings, so missing or reordered headings fail here instead of at the site.
export function centerRecord(kind,n,{bodyMarkdown,workspaceId,recordId}){
 if(n.kind!==kind)throw Error('本栏目需要 '+kind+' 结构化记录，智能体返回了 '+n.kind+'；输出已保留');
 const site=profiles.find(p=>p.spaceId===workspaceId);
 if(!site)throw Error('结构化记录缺少站点配置：'+workspaceId);
 const fields=n.fields&&typeof n.fields==='object'&&!Array.isArray(n.fields)?n.fields:{};
 const sources=n.sources.map(s=>({label:s.title,url:s.url}));
 const candidate={...fields,sectionId:n.sectionId,...(kind==='year'?{tags:Array.isArray(fields.tags)?fields.tags:[],provenance:'原文资料'}:{}),...(kind==='history'?{year:integer(fields.year),sources}:{})};
 if(kind==='history'&&candidate.preciseToDay!==true)throw Error('昔日学术只收录能核实到具体日期的事件（preciseToDay=true）；输出已保留');
 let sections;
 try{sections=recordContract.recordFields({kind,fields:candidate},{title:n.title,bodyMarkdown});}
 catch(error){throw Error('结构化记录：'+error.message+'；输出已保留');}
 let validated;
 try{validated=validate(kind,{...candidate,...sections,title:n.title},{id:recordId},site);if(kind==='history')day(String(validated.year).padStart(4,'0')+'-'+validated.dateKey);}
 catch(error){throw Error('结构化记录：'+error.message+'；输出已保留');}
 // Device-written records are held to the stable date fields; the admin editor still opens older records without them.
 if(kind==='year'&&!validated.dateType)throw Error('今日学术的记录要写 dateType（'+yearDateTypes.join('、')+' 之一）；输出已保留');
 if(kind==='year'&&[...validated.dateBasis].length>DATE_BASIS_LIMIT)throw Error('dateBasis 只写一句日期依据（'+DATE_BASIS_LIMIT+' 字以内），类型、时刻和时区写进 dateType、time、timezone；输出已保留');
 return recordContract.record({kind,fields:validated});
}
