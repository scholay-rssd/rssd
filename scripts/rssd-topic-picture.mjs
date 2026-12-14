// A pool topic may name the pictures its article will use. They are checked when the topic is queued, the way the
// writing device will fetch and import them later, and written into the brief's 配图 section, so the writer starts
// with pictures that are known to download. A topic whose picture fails is not queued: whoever chose the topic
// replaces the picture and sends the list again.
import {createHash} from 'node:crypto';

export const MAX_TOPIC_PICTURES=6;
const KEYS=['url','page','creator','title'];
const address=(value,name)=>{
 let url;try{url=new URL(String(value));}catch{throw Error('picture.'+name+' is not an address');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('picture.'+name+' must be a public http(s) address');
 return url.href;
};
const line=(value,name,max)=>{
 if(typeof value!=='string'||!value.trim()||value.length>max||/[\r\n]/.test(value))throw Error('picture.'+name+' is one line of at most '+max+' characters');
 return value.trim();
};

/** The pictures a topic names, checked for form only: `picture` is one {url, page, creator?, title?} or a list
 * of them. `url` is the picture file and `page` the page it comes from, which the caption links to. */
export function topicPictures(topic){
 if(topic?.picture==null)return [];
 const list=Array.isArray(topic.picture)?topic.picture:[topic.picture];
 if(!list.length||list.length>MAX_TOPIC_PICTURES)throw Error('A topic names 1 to '+MAX_TOPIC_PICTURES+' pictures');
 const seen=new Set();
 return list.map(item=>{
  if(!item||typeof item!=='object'||Array.isArray(item))throw Error('A topic picture is an object');
  const unknown=Object.keys(item).filter(key=>!KEYS.includes(key));if(unknown.length)throw Error('Unknown picture field: '+unknown.join(', '));
  const url=address(item.url,'url'),page=address(item.page,'page');
  // A caption links to the page a picture comes from, never to the picture file (docs/writing-defaults.md).
  if(page===url)throw Error('picture.page is the page the picture comes from, not the picture file');
  if(seen.has(url))throw Error('The same picture is listed twice');seen.add(url);
  return {url,page,...(item.creator!=null?{creator:line(item.creator,'creator',200)}:{}),...(item.title!=null?{title:line(item.title,'title',200)}:{})};
 });
}

const FORMATS={'image/png':'PNG','image/jpeg':'JPEG','image/webp':'WebP'};
/** Fetches one picture and makes it importable, as the writing device does. `fetchImage(url)` resolves to
 * {bytes, convertedFrom} or throws; a thrown error with `refused` means another try cannot help. Returns the
 * picture with what was found: {…picture, format, width, height, bytes, sha256, convertedFrom}. */
export async function verifyTopicPicture(picture,{fetchImage,measure}){
 let found;
 try{found=await fetchImage(picture.url);}
 catch(error){throw Object.assign(Error(String(error?.message||error).slice(0,300)),{refused:error?.refused===true});}
 const size=await measure(found.bytes);
 return {...picture,format:FORMATS[size.mime]||size.mime,width:size.width,height:size.height,bytes:found.bytes.length,
  sha256:createHash('sha256').update(found.bytes).digest('hex'),...(found.convertedFrom?{convertedFrom:found.convertedFrom}:{})};
}

const SECTION=/^## 配图[ \t]*\n/m;
/** The brief with its 配图 section stating the checked pictures. What the section said before follows them as a
 * note. The text has no date in it, so the same list sent again gives the same demand. */
export function briefWithPictures(brief,pictures){
 if(!pictures.length)return brief;
 const lines=['用下面'+(pictures.length>1?'这 '+pictures.length+' 张图':'这张图')+'，入池时已验证能下载和导入。图片地址照抄，图注的来源链接指向出处页，不指向图片文件。'];
 pictures.forEach((picture,index)=>{
  lines.push((pictures.length>1?(index+1)+'. ':'- ')+'图片文件：'+picture.url+'（'+picture.format+'，'+picture.width+'×'+picture.height+(picture.convertedFrom?'，原格式 '+picture.convertedFrom.toUpperCase()+'，设备导入时转换':'')+'）');
  lines.push('  出处页：'+picture.page);
  if(picture.creator)lines.push('  作者或机构：'+picture.creator);
  if(picture.title)lines.push('  图题参考：'+picture.title);
 });
 const stated=lines.join('\n');
 const match=SECTION.exec(brief);
 if(!match)return brief.trimEnd()+'\n\n## 配图\n'+stated;
 const start=match.index+match[0].length,rest=brief.slice(start),next=rest.search(/^## /m);
 const old=(next<0?rest:rest.slice(0,next)).trim(),tail=next<0?'':rest.slice(next);
 return brief.slice(0,start)+stated+(old?'\n\n补充说明：'+old:'')+(tail?'\n\n'+tail:'');
}
