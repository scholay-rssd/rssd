// Display copies for oversized published images.
//
// Registered originals stay byte-for-byte as published: their hashes bind
// Center gallery registration, visual review, exports and feeds. Pages instead
// show a resized WebP written beside the original, named by the original's hash
// and the encoding settings, so a copy in the previous release can be reused.
//
// The same pass corrects <img> width/height attributes whose proportions do
// not match the picture (templates often state a fixed 640x400 or 720x450).
// The stated width is kept and only the height follows the real proportions,
// so displayed sizes do not change but the browser reserves the right shape
// and layouts that follow a picture's own shape can rely on it.
//
// Small slots get small pictures. A card cover or a homepage thumbnail states a
// width of at most 640 pixels but used to load the whole original, often a
// 1080-pixel picture shown 150 pixels wide. Outside the article body such a
// slot shows a 640-pixel WebP named by the original's hash, and so do the
// covers of the feed index that the list's search draws in the browser.
// Article bodies keep their sources: publishers check a published body against
// the registered originals, and an older publisher only knows the display copy.
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {digest} from '../../admin/model.mjs';
import {byteHash} from './theme-homepage.mjs';
import {readImageSize} from './image-size.mjs';

export const DISPLAY_WIDTH=1600;
export const DISPLAY_MIN_BYTES=400*1024;
// WebP stores at most 16383 pixels a side: a very long picture is fitted within that height as well.
export const DISPLAY_MAX_HEIGHT=16383;
const QUALITY=82,VARIANT='w1600q82';
const original=/^([a-f0-9]{64})\.(png|jpg|webp)$/;
export const displayName=hash=>`${hash}.${VARIANT}.webp`;
export const THUMB_WIDTH=640;
// Covers are encoded once and then taken from the previous release. A site's
// first build under this pass encodes at most this many, so a publication is
// not held up; the rest follow in the next builds.
export const THUMB_BUDGET=300;
const THUMB_QUALITY=78,THUMB_VARIANT='w640q78',THUMB_MIN_BYTES=60*1024;
export const thumbName=hash=>`${hash}.${THUMB_VARIANT}.webp`;
const mediaSource=/^((?:https?:\/\/[^/"]+)?\/article-media\/)([a-f0-9]{64}\.(?:png|jpg|webp))$/;

// Where each <div class="article-body…"> starts and ends, counting nested divs.
export function articleBodyRanges(html){
  const ranges=[],open=/<div\s[^>]*\bclass="article-body\b[^"]*"[^>]*>/g;
  for(let m;(m=open.exec(html));){
    const tags=/<\/?div\b[^>]*>/g;tags.lastIndex=m.index+m[0].length;
    let depth=1,end=html.length;
    for(let t;depth&&(t=tags.exec(html));){depth+=t[0][1]==='/'?-1:1;if(!depth)end=t.index;}
    ranges.push([m.index,end]);open.lastIndex=end;
  }
  return ranges;
}
const statedWidth=tag=>{const w=/\swidth="(\d+)"/.exec(tag);return w?Number(w[1]):null;};
const smallSlot=tag=>{const w=statedWidth(tag);return w!==null&&w>0&&w<=THUMB_WIDTH;};
// The covers of a feed index: every object's cover.src that names an original.
function* indexCovers(value){
  if(Array.isArray(value)){for(const item of value)yield* indexCovers(item);return;}
  if(!value||typeof value!=='object')return;
  if(value.cover&&typeof value.cover==='object'&&typeof value.cover.src==='string')yield value.cover;
  for(const child of Object.values(value))yield* indexCovers(child);
}

async function loadEncoder(){
  try{return (await import('sharp')).default;}
  catch(error){console.warn('Display images skipped: image encoder unavailable ('+error.code+')');return null;}
}
async function previous(previousRoot,name){
  if(!previousRoot)return null;
  try{return await readFile(join(previousRoot,'article-media',name));}catch(error){if(error.code==='ENOENT')return null;throw error;}
}

export async function attachDisplayImages({target,manifest,previousRoot,encoder,thumbBudget=THUMB_BUDGET}){
  let names;
  try{names=await readdir(join(target,'article-media'));}catch(error){if(error.code==='ENOENT')return manifest;throw error;}
  const replace=new Map();let sharp=encoder,noEncoder=false;
  const encoderReady=async()=>{if(!sharp&&!noEncoder){sharp=await loadEncoder();noEncoder=!sharp;}return sharp;};
  for(const name of names.sort()){
    const match=original.exec(name);if(!match)continue;
    const bytes=await readFile(join(target,'article-media',name)),size=readImageSize(bytes);
    if(bytes.length<=DISPLAY_MIN_BYTES&&!(size?.width>DISPLAY_WIDTH))continue;
    const copy=displayName(match[1]);
    let derived=await previous(previousRoot,copy);
    if(!derived){
      if(!await encoderReady())break;
      // A picture the encoder cannot handle keeps its original on the pages; it does not fail the site build.
      try{derived=await sharp(bytes,{limitInputPixels:64000000}).rotate().resize({width:DISPLAY_WIDTH,height:DISPLAY_MAX_HEIGHT,fit:'inside',withoutEnlargement:true}).webp({quality:QUALITY,effort:4}).toBuffer();}
      catch(error){console.warn('Display image skipped: '+name+' ('+String(error.message).split('\n')[0].slice(0,200)+')');continue;}
    }
    // Keep the original when the copy would not save a meaningful amount.
    if(derived.length>bytes.length*0.8)continue;
    const path='article-media/'+copy;
    await writeFile(join(target,path),derived);
    manifest.hashes[path]=digest(derived);manifest.byteHashes={...manifest.byteHashes,[path]:byteHash(derived)};
    replace.set(name,copy);
  }
  const imgTag=/<img\b[^>]*>/g,source=/(\ssrc=")((?:https?:\/\/[^/"]+)?\/article-media\/)([a-f0-9]{64}\.(?:png|jpg|webp))(")/;
  const htmlFiles=[...new Set([...Object.keys(manifest.hashes),...Object.keys(manifest.byteHashes||{})].filter(f=>f.endsWith('.html')))];
  const outside=html=>{const bodies=articleBodyRanges(html);return index=>!bodies.some(([start,end])=>index>=start&&index<end);};
  // Small-slot pictures: first which originals pages and the feed index show small, then their copies.
  const wanted=new Set(),indexFile='content-feed-index.json';
  for(const file of htmlFiles){
    const html=await readFile(join(target,file),'utf8'),free=outside(html);
    for(const match of html.matchAll(imgTag)){const src=source.exec(match[0]);if(src&&smallSlot(match[0])&&free(match.index))wanted.add(src[3]);}
  }
  let index=null,indexText=null;
  try{indexText=await readFile(join(target,indexFile),'utf8');index=JSON.parse(indexText);}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;index=null;}
  if(index)for(const cover of indexCovers(index)){const m=mediaSource.exec(cover.src);if(m)wanted.add(m[2]);}
  const thumbs=new Map();let budget=thumbBudget;
  for(const name of [...wanted].sort()){
    let bytes;
    try{bytes=await readFile(join(target,'article-media',name));}catch(error){if(error.code==='ENOENT')continue;throw error;}
    const size=readImageSize(bytes);
    if(!(size?.width>THUMB_WIDTH)&&bytes.length<=THUMB_MIN_BYTES)continue;
    const copy=thumbName(original.exec(name)[1]);
    let derived=await previous(previousRoot,copy);
    if(!derived){
      if(budget<=0)continue;
      if(!await encoderReady())break;
      budget--;
      try{derived=await sharp(bytes,{limitInputPixels:64000000}).rotate().resize({width:THUMB_WIDTH,height:DISPLAY_MAX_HEIGHT,fit:'inside',withoutEnlargement:true}).webp({quality:THUMB_QUALITY,effort:4}).toBuffer();}
      catch(error){console.warn('Cover picture skipped: '+name+' ('+String(error.message).split('\n')[0].slice(0,200)+')');continue;}
    }
    if(derived.length>bytes.length*0.8)continue;
    const path='article-media/'+copy;
    await writeFile(join(target,path),derived);
    manifest.hashes[path]=digest(derived);manifest.byteHashes={...manifest.byteHashes,[path]:byteHash(derived)};
    thumbs.set(name,copy);
  }
  if(index&&thumbs.size){
    let changed=false;
    for(const cover of indexCovers(index)){const m=mediaSource.exec(cover.src);if(m&&thumbs.has(m[2])){cover.src=m[1]+thumbs.get(m[2]);changed=true;}}
    if(changed){
      const after=indexText.startsWith('{\n')?JSON.stringify(index,null,2)+(indexText.endsWith('\n')?'\n':''):JSON.stringify(index);
      await writeFile(join(target,indexFile),after);
      if(Object.hasOwn(manifest.hashes,indexFile))manifest.hashes[indexFile]=digest(after);
      if(Object.hasOwn(manifest.byteHashes||{},indexFile))manifest.byteHashes[indexFile]=byteHash(Buffer.from(after));
    }
  }
  // Only image sources and stated proportions change; links, feeds, social
  // cards and exports keep the original.
  const sizes=new Map();
  const sizeOf=async name=>{
    if(!sizes.has(name)){let size=null;try{size=readImageSize(await readFile(join(target,'article-media',name)));}catch(error){if(error.code!=='ENOENT')throw error;}sizes.set(name,size);}
    return sizes.get(name);
  };
  for(const file of htmlFiles){
    const before=await readFile(join(target,file),'utf8'),free=outside(before);
    let after='',last=0;
    for(const match of before.matchAll(imgTag)){
      let tag=match[0];const src=source.exec(tag);
      if(src){
        const thumb=thumbs.has(src[3])&&smallSlot(tag)&&free(match.index)?thumbs.get(src[3]):null;
        const name=thumb||replace.get(src[3])||src[3];
        if(name!==src[3])tag=tag.replace(source,(all,head,base,_,tail)=>head+base+name+tail);
        const size=await sizeOf(name),w=/\swidth="(\d+)"/.exec(tag),h=/\sheight="(\d+)"/.exec(tag);
        if(size&&w&&h&&Number(w[1])>0&&Number(h[1])>0){
          const height=Math.max(1,Math.round(Number(w[1])*size.height/size.width));
          if(Math.abs(height-Number(h[1]))>1)tag=tag.replace(/\sheight="\d+"/,` height="${height}"`);
        }
      }
      after+=before.slice(last,match.index)+tag;last=match.index+match[0].length;
    }
    after+=before.slice(last);
    if(after===before)continue;
    await writeFile(join(target,file),after);if(Object.hasOwn(manifest.hashes,file))manifest.hashes[file]=digest(after);
    if(Object.hasOwn(manifest.byteHashes||{},file))manifest.byteHashes[file]=byteHash(Buffer.from(after));
  }
  return manifest;
}
