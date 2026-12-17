// Finds the date of a calendar or history record on the page it cites (2026-12-17). A record's date has to be
// on its source: the review of 今日学术 and 昔日学术 drafts uses this to list the dates no page carries.
// It reads the usual ways a page writes a day: 2026-03-14, 2026/3/14, 2026.3.14, 2026年3月14日, 14.03.2026,
// 3/14/2026, 14/3/2026, 14 March 2026, March 14, 2026, Mar. 14 2026. Notices often name the year once and then
// write days without it (3月14日, 14 March, March 14; the end of a range as 8月29日至30日 or 5–6 March): those count
// when the page names the record's year somewhere, and a day kept every year counts without it.
import {pathToFileURL} from 'node:url';
const MONTHS=['january','february','march','april','may','june','july','august','september','october','november','december'];
const ABBR=['jan','feb','mar','apr','may','jun','jul','aug','sept?','oct','nov','dec'];
// Full-width digits and punctuation become ASCII; runs of white space become one space.
export const normalizePageText=text=>String(text??'').normalize('NFKC').replace(/\s+/g,' ');
function parts(iso){
 const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso??''));if(!m)throw Error('A record date is YYYY-MM-DD: '+iso);
 return {y:m[1],m:Number(m[2]),d:Number(m[3])};
}
// The patterns of one day. Forms with 年月日 are matched on the text with white space removed, because pages
// exported from word processors split digits (“2 018 年 4 月 3 1 日”); numeric and English forms keep their spaces.
function patterns({y,m,d}){
 const mm=`0?${m}`,dd=`0?${d}`,name=`(?:${MONTHS[m-1]}|${ABBR[m-1]}\\.?)`,nd='(?![0-9])',pd='(?<![0-9])',ordinal=`${dd}(?:st|nd|rd|th)?`;
 const to='(?:至|到|－|-|–|—|~|～|、|和|及)',eto='\\s?(?:-|–|—|to|and|&)\\s?';
 return {
  // The full date.
  full:{compact:[`${pd}${y}年${mm}月${dd}日`],
   spaced:[`${pd}${y}\\s?[-/.]\\s?${mm}\\s?[-/.]\\s?${dd}${nd}`,`${pd}${dd}\\s?[./-]\\s?${mm}\\s?[./-]\\s?${y}${nd}`,`${pd}${mm}/${dd}/${y}${nd}`,`${pd}${ordinal}(?:\\s|-)(?:of\\s)?${name},?(?:\\s|-)${y}${nd}`,`${name}\\s${ordinal},?\\s${y}${nd}`]},
  // The month and day without the year.
  day:{compact:[`${pd}${mm}月${dd}[日号]`],spaced:[`${pd}${ordinal}(?:\\s|-)(?:of\\s)?${name}${nd}`,`${name}\\s${ordinal}${nd}`]},
  // The last day of a range in one month, written as a day alone: 8月29日至30日, 5–6 March, March 5–6.
  rangeEnd:{compact:[`${pd}${mm}月[0-9]{1,2}[日号]?(?:[(（][^)）]{1,4}[)）])?${to}${dd}[日号]`],spaced:[`${pd}[0-9]{1,2}${eto}${ordinal}\\s${name}${nd}`,`${name}\\s[0-9]{1,2}${eto}${ordinal}${nd}`]},
 };
}
const any=(list,text)=>list.some(source=>new RegExp(source,'i').test(text));
// Whether the page text carries this day: the full date, or the month and day on a page that names the year.
// `yearly` accepts the month and day alone; `rangeEnd` also accepts the last day of a range written as a day alone.
export function pageHasDate(text,iso,{yearly=false,rangeEnd=false}={}){
 const page=normalizePageText(text),compact=page.replace(/\s/g,''),p=parts(iso),forms=patterns(p);
 const has=form=>any(form.compact,compact)||any(form.spaced,page);
 if(has(forms.full))return true;
 const sameDay=has(forms.day)||(rangeEnd&&has(forms.rangeEnd));
 return sameDay&&(yearly||new RegExp('(?<![0-9])'+p.y+'(?![0-9])').test(page)||compact.includes(p.y+'年'));
}
// The days a record states, each with whether it may be found without its year.
export function recordDates(kind,fields){
 if(kind==='history')return [{label:'发生日期',iso:String(fields.year).padStart(4,'0')+'-'+fields.dateKey,yearly:false}];
 if(kind!=='year')return [];
 const yearly=fields.dateType==='observance'||fields.recurrence?.frequency==='yearly';
 const sameMonth=fields.end&&fields.end.slice(0,7)===String(fields.start).slice(0,7);
 return [{label:'start',iso:fields.start,yearly},...(fields.end&&fields.end!==fields.start?[{label:'end',iso:fields.end,yearly,rangeEnd:sameMonth}]:[])];
}
// The record dates no page carries: [{label, iso}]. pages: [{url, text}].
export function datesNotOnPages(kind,fields,pages){
 return recordDates(kind,fields).filter(({iso,yearly,rangeEnd})=>!pages.some(page=>pageHasDate(page.text,iso,{yearly,rangeEnd}))).map(({label,iso})=>({label,iso}));
}

// Page text from a fetched HTML or plain-text page: scripts, styles and tags removed, common entities decoded.
export function pageText(body){
 return String(body).replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ')
  .replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&(?:mdash|ndash|minus);/g,'-').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)));
}
// The pages a draft cites for its dates: a calendar record's sourceUrl first, then its sources.
export function draftPages(draft){
 const urls=[...(draft.kind==='year'&&draft.fields?.sourceUrl?[draft.fields.sourceUrl]:[]),...(draft.sources||[]).map(s=>s.url)];
 return [...new Set(urls.filter(u=>/^https?:\/\//.test(String(u))))];
}
async function fetchPage(url){
 try{
  const response=await fetch(url,{redirect:'follow',signal:AbortSignal.timeout(25000),headers:{'user-agent':'Mozilla/5.0 (compatible; rssd-record-dates)',accept:'text/html,text/plain;q=0.9,*/*;q=0.5'}});
  const type=response.headers.get('content-type')||'';
  if(!response.ok)return {url,status:response.status,readable:false};
  if(!/text\/|html|xml|json/.test(type))return {url,status:response.status,readable:false,type};
  return {url,status:response.status,readable:true,text:pageText(await response.text())};
 }catch(error){return {url,readable:false,error:error.message};}
}
// node scripts/rssd-record-dates.mjs draft.json: the draft is the notebook a writer returned (kind year or history,
// fields, sources). Prints which dates no readable page carries. Exit 0: every date found; 1: some missing;
// 2: no cited page could be read (a PDF or a refused page), so a person or a reviewer checks it by hand.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {readFile}=await import('node:fs/promises');
 const file=process.argv[2];if(!file){console.error('usage: node scripts/rssd-record-dates.mjs draft.json');process.exit(64);}
 const draft=JSON.parse(await readFile(file,'utf8'));
 if(!['year','history'].includes(draft.kind))throw Error('not a calendar or history draft: '+draft.kind);
 const pages=await Promise.all(draftPages(draft).map(fetchPage));
 const readable=pages.filter(p=>p.readable);
 const missing=readable.length?datesNotOnPages(draft.kind,draft.fields||{},readable):[];
 console.log(JSON.stringify({kind:draft.kind,dates:recordDates(draft.kind,draft.fields||{}),missing,pages:pages.map(({text,...p})=>p)},null,1));
 process.exit(!readable.length?2:missing.length?1:0);
}
