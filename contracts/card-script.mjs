// A card script: the short set of picture cards an agent writes for one work in one language, kept beside
// the work in the vault (`card-scripts/<rssd-id>.md`). The agent writes the words; RSSD draws them in the
// site's own card theme. This file owns the format and the rules a program can check; the craft lives in
// the card skill (`contracts/writing-skills/rssd-cards-base`). See deploy docs/card-skill-design.md.
//
//   ---
//   rssd-cards: 1
//   rssd-id: <the work's rssd-id>
//   rssd-locale: zh-CN
//   source-hash: <sha256 of the work note it was written from>
//   destination: xiaohongshu
//   writer-agent: Claude Code        (who wrote the cards; private, never drawn)
//   writer-model: Opus 5.5
//   card-skill: rssd-cards-base 2026.11.16.1
//   title: 差 1 分，算大吗？
//   caption: …
//   tags: [效应量, 统计]
//   ---
//   ::: cover
//   # 差 1 分，算大吗？
//   One line under the title.
//   ![alt](../article-media/<name>)
//   :::
//
// Inside a card: one `# title`; `- label | text` items; `> note` (the card's emphasis); `![alt](src)` one
// picture; any other line is a text line. Pure: no file system, no network, no crypto.
import {OUTPUT_DESTINATIONS,characters} from './output-package.mjs';

export const CARD_SCRIPT_VERSION=1;
export const CARD_SCRIPT_FOLDER='card-scripts';
/** The card types, what each may hold, and how many items/lines it takes. */
export const CARD_TYPES=Object.freeze({
 cover:Object.freeze({label:'Cover',text:[0,1],items:[0,0],image:'optional',budget:40}),
 point:Object.freeze({label:'One point',text:[1,2],items:[0,0],image:'none',budget:80}),
 numbers:Object.freeze({label:'Numbers',text:[0,1],items:[2,6],image:'none',budget:80,labelled:true}),
 steps:Object.freeze({label:'Steps',text:[0,1],items:[2,5],image:'none',budget:80}),
 compare:Object.freeze({label:'Compare',text:[0,1],items:[2,2],image:'none',budget:80,labelled:true}),
 figure:Object.freeze({label:'Figure',text:[0,1],items:[0,0],image:'required',budget:60}),
 list:Object.freeze({label:'List',text:[0,1],items:[3,5],image:'none',budget:80}),
 closing:Object.freeze({label:'Closing',text:[0,3],items:[0,3],image:'none',budget:80}),
});
/** Who wrote a script and with which skill: required, kept private like a work's writing record. */
export const CARD_WRITER_FIELDS=Object.freeze(['writer-agent','writer-model','card-skill']);
export const CARD_LIMITS=Object.freeze({minCards:4,maxCards:9,title:14,quoteMin:4});

const han=s=>(String(s).match(/\p{Script=Han}/gu)||[]).length;
const words=s=>(String(s).replace(/\p{Script=Han}/gu,' ').match(/[\p{L}\p{N}][\p{L}\p{N}.,'’%-]*/gu)||[]).length;
/** Reading weight of a text: Han characters plus Latin words and numbers. */
export const readingWeight=s=>han(s)+words(s);

function frontMatter(text){
 const m=text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);if(!m)return {meta:null,body:text};
 const meta={};
 for(const line of m[1].split(/\r?\n/)){
  if(!line.trim()||line.trim().startsWith('#'))continue;
  const i=line.indexOf(':');if(i<1)continue;
  const key=line.slice(0,i).trim(),raw=line.slice(i+1).trim();
  meta[key]=raw.startsWith('[')&&raw.endsWith(']')?raw.slice(1,-1).split(',').map(x=>x.trim().replace(/^["']|["']$/g,'')).filter(Boolean):raw.replace(/^["']|["']$/g,'');
 }
 return {meta,body:text.slice(m[0].length)};
}

/** Parses a card script. Returns {meta, cards:[{type,title,text[],items[{label,text}],note,image{alt,src}}], problems}. */
export function parseCardScript(text){
 const problems=[],cards=[];
 if(typeof text!=='string')return {meta:null,cards,problems:[problem('error','unreadable','The card script could not be read')]};
 const {meta,body}=frontMatter(text.replace(/^﻿/,''));
 if(!meta)problems.push(problem('error','front_matter','The card script needs its front matter between --- lines'));
 const lines=body.split(/\r?\n/);let card=null;
 lines.forEach((raw,n)=>{
  const line=raw.trim(),at='line '+(n+1);
  const open=line.match(/^:::\s*([a-z-]+)\s*$/);
  if(open){if(card)problems.push(problem('error','unclosed_card',at+': a card starts before the previous one is closed with :::'));card={type:open[1],title:'',text:[],items:[],note:'',image:null,line:n+1};return;}
  if(line===':::'){if(!card){problems.push(problem('error','stray_close',at+': ::: without an open card'));return;}cards.push(card);card=null;return;}
  if(!line)return;
  if(!card){problems.push(problem('error','outside_card',at+': text outside a card'));return;}
  const img=line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
  if(line.startsWith('# ')){if(card.title)problems.push(problem('error','two_titles',at+': a card has one title'));card.title=line.slice(2).trim();}
  else if(img){if(card.image)problems.push(problem('error','two_images',at+': a card has at most one picture'));card.image={alt:img[1],src:img[2]};}
  else if(line.startsWith('> ')){card.note=(card.note?card.note+' ':'')+line.slice(2).trim();}
  else if(/^[-*] /.test(line)){const item=line.slice(2).trim(),bar=item.indexOf('|');card.items.push(bar>=0?{label:item.slice(0,bar).trim(),text:item.slice(bar+1).trim()}:{label:'',text:item});}
  else card.text.push(line);
 });
 if(card)problems.push(problem('error','unclosed_card','The last card is not closed with :::'));
 cards.forEach((c,i)=>{c.index=i+1;});
 return {meta,cards,problems};
}

function problem(severity,code,message,card=null){return {severity,code,message,...(card?{card}:{})};}
/** Everything a card shows, as one string. */
export function cardVisibleText(card){return [card.title,...card.text,...card.items.flatMap(i=>[i.label,i.text]),card.note,card.image?.alt||''].filter(Boolean).join('\n');}
const numbersIn=s=>String(s).replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/https?:\/\/\S+/g,'').match(/\d+(?:[.,]\d+)*/g)||[];
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const quotesIn=s=>[...String(s).matchAll(/[“「]([^”」]+)[”」]/g)].map(m=>m[1]);

/**
 * Checks a parsed card script against its work. `work` is {id, locale, markdown, media:[names], hash} and
 * `site` is {name, origin}. Returns problems ({severity:'error'|'warning', code, message, card?}); a script
 * with errors is not final. Judgment a program cannot make stays with the skill and the owner's review.
 */
export function checkCardScript(script,{work,site,destination}={}){
 const problems=[...(script.problems||[])],{meta,cards}=script;
 const add=(severity,code,message,card)=>problems.push(problem(severity,code,message,card));
 if(meta){
  if(String(meta['rssd-cards'])!==String(CARD_SCRIPT_VERSION))add('error','version','rssd-cards must be '+CARD_SCRIPT_VERSION);
  if(work){
   if(meta['rssd-id']!==work.id)add('error','work_identity','rssd-id does not match the work ('+work.id+')');
   if((meta['rssd-locale']||'zh-CN')!==(work.locale||'zh-CN'))add('error','locale','rssd-locale does not match the work edition ('+(work.locale||'zh-CN')+')');
   if(work.hash&&meta['source-hash']!==work.hash)add('warning','out_of_date','The work has changed since this script was written; check the cards against it and update source-hash');
  }
  for(const field of CARD_WRITER_FIELDS)if(!meta[field])add('error','writer_'+field.replace(/-/g,'_'),field+' is required: record who wrote the cards and with which skill');
  const dest=meta.destination||destination||'xiaohongshu',d=OUTPUT_DESTINATIONS[dest];
  if(!d||d.format!=='cards')add('error','destination','Unknown card destination: '+dest);
  else{
   for(const field of ['title','caption'])if(!meta[field])add('error','field_'+field,field+' is required for '+d.label);
   if(meta.title&&characters(meta.title)>d.limits.title)add('error','field_title',`title is ${characters(meta.title)} characters; ${d.label} allows ${d.limits.title}`);
   if(meta.caption&&characters(meta.caption)>d.limits.caption)add('error','field_caption',`caption is ${characters(meta.caption)} characters; ${d.label} allows ${d.limits.caption}`);
   const tags=Array.isArray(meta.tags)?meta.tags:meta.tags?[meta.tags]:[];
   if(tags.length>d.limits.tags)add('error','field_tags',`${tags.length} tags; ${d.label} allows ${d.limits.tags}`);
  }
 }
 if(cards.length<CARD_LIMITS.minCards||cards.length>CARD_LIMITS.maxCards)add('error','card_count',`${cards.length} cards; a set has ${CARD_LIMITS.minCards}–${CARD_LIMITS.maxCards}`);
 if(cards.length&&cards[0].type!=='cover')add('error','first_card','The first card must be a cover');
 if(cards.length&&cards.at(-1).type!=='closing')add('error','last_card','The last card must be a closing card');
 // Quotes are compared without whitespace; numbers against the text as written, so "0.16, 2.06" stays two numbers.
 const workText=work?String(work.markdown||'').replace(/\s+/g,''):null,workSpaced=work?String(work.markdown||'').replace(/\s+/g,' '):null,media=new Set(work?.media||[]);
 for(const c of cards){
  const t=CARD_TYPES[c.type],at='Card '+c.index;
  if(!t){add('error','card_type',`${at}: unknown type "${c.type}"; use one of ${Object.keys(CARD_TYPES).join(', ')}`,c.index);continue;}
  if(!c.title)add('error','title',`${at} (${c.type}) needs a # title`,c.index);
  else if(han(c.title)+words(c.title)>CARD_LIMITS.title)add('error','title_length',`${at}: the title weighs ${readingWeight(c.title)}; at most ${CARD_LIMITS.title}`,c.index);
  if(c.text.length<t.text[0]||c.text.length>t.text[1])add('error','text_lines',`${at} (${c.type}): ${c.text.length} text lines; ${t.text[0]}–${t.text[1]} allowed`,c.index);
  if(c.items.length<t.items[0]||c.items.length>t.items[1])add('error','items',`${at} (${c.type}): ${c.items.length} items; ${t.items[0]}–${t.items[1]} allowed`,c.index);
  if(t.labelled&&c.items.some(i=>!i.label))add('error','item_label',`${at} (${c.type}): every item needs "label | text"`,c.index);
  if(t.image==='required'&&!c.image)add('error','image_required',`${at} (${c.type}) needs one of the work's pictures`,c.index);
  if(t.image==='none'&&c.image)add('error','image_not_allowed',`${at} (${c.type}) does not take a picture; use a figure card`,c.index);
  const body=[...c.text,...c.items.flatMap(i=>[i.label,i.text]),c.note].join(''),weight=readingWeight(body);
  if(weight>t.budget)add('error','too_many_words',`${at}: ${weight} characters of reading; at most ${t.budget} on a ${c.type} card`,c.index);
  if(c.image){
   const name=c.image.src.match(/^(?:\.\.\/)?article-media\/([^/]+)$/)?.[1];
   if(!name)add('error','image_source',`${at}: pictures come only from the work's article-media`,c.index);
   else if(work&&!media.has(name))add('error','image_not_in_work',`${at}: ${name} is not one of this work's pictures`,c.index);
   if(!c.image.alt||characters(c.image.alt)<4)add('error','image_alt',`${at}: the picture needs a description`,c.index);
  }
  if(workText!==null){
   for(const n of new Set(numbersIn(cardVisibleText(c))))if(!new RegExp('(?<!\\d)(?<!\\d[.,])'+escape(n)+'(?!\\d)(?![.,]\\d)').test(workSpaced))add('error','number_not_in_work',`${at}: ${n} does not appear in the work`,c.index);
   for(const q of quotesIn(cardVisibleText(c)))if(characters(q)>=CARD_LIMITS.quoteMin&&!workText.includes(q.replace(/\s+/g,'')))add('warning','quote_not_in_work',`${at}: “${q}” is not in the work as written; quote it exactly or drop the quotation marks`,c.index);
  }
 }
 const closing=cards.at(-1);
 if(site&&closing?.type==='closing'){
  const shown=cardVisibleText(closing),host=String(site.origin||'').replace(/^https?:\/\//,'').replace(/\/$/,'');
  if(!shown.includes(site.name)||(host&&!shown.includes(host)))add('error','brand_line',`The closing card must carry the site's name and address (${site.name} · ${host})`,closing.index);
 }
 return problems;
}

/** Whether a script may be drawn as final: no errors. */
export const cardScriptReady=problems=>!problems.some(p=>p.severity==='error');
