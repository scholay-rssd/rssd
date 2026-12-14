import {readFile,writeFile,mkdir,open,rename,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import p from '../contracts/rssd-v1.cjs';
import m from '../contracts/rssd-media.cjs';
import {markdownImageDetails} from './article-format.mjs';
import {fetchPublicBytes} from '../desktop/scripts/agent/notebook-images.mjs';
import {looksLikeCenterMediaPath,parseCenterMediaRef,registeredSourceMediaIds} from './rssd-center-media-ref.mjs';
const key=(origin,workspaceId,id)=>p.hash([origin,workspaceId,id]);
async function json(file){try{return JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw error;}}
async function save(file,value){await mkdir(dirname(file),{recursive:true,mode:0o700});const temp=file+'.'+randomUUID();await writeFile(temp,JSON.stringify(value),{mode:0o600});await rename(temp,file);}
async function orderMaterialMediaIds(directory){const receipt=directory?await json(join(directory,'order-materials.json')):null;return (receipt?.pages||[]).flatMap(page=>(page.images||[]).map(image=>image.id));}
// The Center keeps PNG, JPEG and WebP only (contracts/rssd-media.cjs). A public picture the writer chose in
// another format a browser shows, such as an icon's SVG, a GIF thumbnail or an AVIF photo, is converted once,
// here, before it is staged: SVG and GIF become PNG, AVIF/HEIF and TIFF become WebP. An SVG is drawn on white
// at no less than 512 px on its long side, so a 24 px icon stays legible; an animated GIF keeps its first frame.
// The media record names the original format. Bytes the contract refuses that are none of these, an HTML page
// among them, are refused as before. The Center's own check is unchanged.
const CONVERTED={svg:'png',gif:'png',heif:'webp',tiff:'webp'},PIXELS=64000000;
export async function importableImage(bytes){
 try{m.imageManifest(bytes);return {bytes,convertedFrom:null};}catch(refused){
  if(!Buffer.isBuffer(bytes)||bytes.length>m.MAX_BYTES)throw refused;
  const sharp=(await import('sharp')).default;
  let meta;try{meta=await sharp(bytes,{limitInputPixels:PIXELS}).metadata();}catch{throw refused;}
  const target=CONVERTED[meta.format];if(!target)throw refused;
  let converted;
  try{
   let image;
   if(meta.format==='svg'){
    const side=Math.max(meta.width||0,meta.height||0)||512,scale=Math.min(Math.max(1,512/side),4096/side);
    image=sharp(bytes,{limitInputPixels:PIXELS,density:Math.min(100000,Math.max(1,72*scale))}).flatten({background:'#ffffff'});
   }else image=sharp(bytes,{limitInputPixels:PIXELS}).rotate();
   converted=await (target==='png'?image.png():image.webp({quality:90})).toBuffer();
  }catch{throw refused;}
  m.imageManifest(converted);
  return {bytes:converted,convertedFrom:meta.format};
 }
}
export async function stageMedia({directory,origin,workspaceId,bytes,name='image',convertedFrom=null}){
 const manifest=m.imageManifest(bytes),id=m.mediaId(workspaceId,manifest.sha256),stem=key(origin,workspaceId,id);await mkdir(directory,{recursive:true,mode:0o700});
 const file=join(directory,stem+'.image'),temporary=file+'.'+randomUUID(),handle=await open(temporary,'wx',0o600);
 try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
 try{await rename(temporary,file);}finally{await rm(temporary,{force:true});}
 const record={version:1,id,origin,workspaceId,name:String(name).slice(0,300),manifest,...(convertedFrom?{convertedFrom}:{})};await save(join(directory,stem+'.json'),record);
 return {...record,url:origin+'/api/rssd/v1/media/'+id+'/raw'};
}
// A public picture fetched and made importable. A failure names the address, so the picture can be found, and is
// `refused` when trying again cannot help: the host answered 4xx other than 408 or 429, the address is no public
// picture address, its host name does not exist, the file is over the limit, or the bytes are no picture the Center
// keeps or this device converts. A timeout, a 5xx, 408 or 429 answer or a dropped connection is not refused.
const FINAL_FETCH_CODES=new Set(['picture_address_invalid','picture_address_private','picture_too_large','ENOTFOUND','ERR_INVALID_URL']);
const finalFetchFailure=error=>{const status=Number(error?.status);return status>=400&&status<500?status!==408&&status!==429:FINAL_FETCH_CODES.has(error?.code);};
const named=(error,url,refused)=>Object.assign(Error(String(error?.message||error)+'：'+url),{status:error?.status,code:error?.code,refused});
export async function publicImage(url,fetchBytes=fetchPublicBytes){
 let bytes;
 try{bytes=await fetchBytes(url,{maxBytes:m.MAX_BYTES});}catch(error){throw named(error,url,finalFetchFailure(error));}
 try{return await importableImage(bytes);}catch(error){throw named(error,url,error?.code!=='ERR_MODULE_NOT_FOUND');}
}
// Before a writing session ends, the producer has the device fetch each public picture of the notebook the way
// prepareEditionMedia will, and stage it in the job's media-sources.json, which the import then reuses instead of
// fetching it again. A picture that is refused (above) comes back as a finding for the writer to replace in the same
// session; one that may pass on another try does not, and the import fetches it again. Pictures already staged for
// this job, Center media and addresses that are not http(s) are left to the import, as before.
export async function checkNotebookPictures({notebook,home,directory,origin,workspaceId,signal,fetchBytes=fetchPublicBytes}){
 if(process.env.RSSD_ISOLATED_ACCEPTANCE==='1')return [];
 const mappingFile=join(directory,'media-sources.json'),mapping=await json(mappingFile)||{},findings=[];
 for(const block of Array.isArray(notebook?.blocks)?notebook.blocks:[]){
  if(block?.type!=='image'||typeof block.text!=='string')continue;
  // The address the import will read from the article's Markdown, which normalizes it.
  const src=markdownImageDetails('![]('+block.text+')')[0]?.src;
  if(!src||!/^https?:\/\//i.test(src)||mapping[src]||parseCenterMediaRef(src,{origin})||looksLikeCenterMediaPath(src))continue;
  signal?.throwIfAborted();
  try{
   const {bytes,convertedFrom}=await publicImage(src,fetchBytes);
   mapping[src]=await stageMedia({directory:join(home,'media'),origin,workspaceId,bytes,name:block.alt||'article-image',convertedFrom});
   await save(mappingFile,mapping);
  }catch(error){
   if(!error?.refused)continue;
   findings.push('图片文件无法下载或导入，换一张能直接下载的图片文件，图注的来源链接改成新图的出处页（'+String(error.message).slice(0,300)+'）：'+block.id);
  }
 }
 return findings;
}
// Markdown normalizes an image address (markdown-it percent-encodes it), and the article keeps it as written: both
// forms are replaced by the Center media address, or a picture written with raw Chinese characters stays external.
const addressForms=url=>{let raw=url;try{raw=decodeURI(url);}catch{}return raw===url?[url]:[url,raw];};
export async function prepareEditionMedia({edition,home,directory,client,workspaceId,signal,fetchBytes=fetchPublicBytes,source}){
 const mappingFile=join(directory,'media-sources.json'),mapping=await json(mappingFile)||{};
 const media=new Map([...(source?.media||[]),...(edition.media||[])].map(item=>[item.id,{id:item.id,alt:item.alt||''}]));
 let bodyMarkdown=edition.bodyMarkdown;
 for(const image of markdownImageDetails(bodyMarkdown)){
  signal?.throwIfAborted();
  const internal=parseCenterMediaRef(image.src,{origin:client.origin});
  if(internal){
    // An update keeps the source edition's images and may add this task's own
    // order-material screenshots (frozen in order-materials.json).
    const allowed=source?new Set([...registeredSourceMediaIds(source),...await orderMaterialMediaIds(directory)]):null;
    if(allowed&&!allowed.has(internal.id))throw Object.assign(Error('Image is not registered on the bound source edition'),{code:'media_ref_invalid'});
    const local=await json(join(home,'media',key(client.origin,workspaceId,internal.id)+'.json'));
    if(local&&(local.id!==internal.id||local.workspaceId!==workspaceId||local.origin!==client.origin))throw Object.assign(Error('Cached image belongs to a different center or workspace'),{code:'media_conflict'});
    const prior=media.get(internal.id);media.set(internal.id,{id:internal.id,alt:image.alt||prior?.alt||''});continue;
  }
  if(looksLikeCenterMediaPath(image.src))throw Object.assign(Error('Center media URL is not on the trusted origin or is an illegal path'),{code:'media_ref_invalid'});
  let asset=mapping[image.src];
  if(asset&&(asset.origin!==client.origin||asset.workspaceId!==workspaceId))throw Error('Cached image belongs to a different center or workspace');
  if(!asset){
   if(process.env.RSSD_ISOLATED_ACCEPTANCE==='1')throw Error('Isolated acceptance refuses public image fetch');
   const {bytes,convertedFrom}=await publicImage(image.src,fetchBytes);asset=await stageMedia({directory:join(home,'media'),origin:client.origin,workspaceId,bytes,name:image.alt||'article-image',convertedFrom});mapping[image.src]=asset;await save(mappingFile,mapping);
  }
  media.set(asset.id,{id:asset.id,alt:image.alt||''});bodyMarkdown=addressForms(image.src).reduce((text,form)=>text.replaceAll(form,asset.url),bodyMarkdown);
 }
 const metadata=structuredClone(edition.metadata||{});
 if(metadata.notebook&&metadata.notebookBodyHash===p.hash(edition.bodyMarkdown)){
  metadata.notebook.blocks=metadata.notebook.blocks.map(block=>({...block,text:Object.entries(mapping).reduce((text,[url,asset])=>addressForms(url).reduce((t,form)=>t.replaceAll(form,asset.url),text),block.text)}));
  metadata.notebookBodyHash=p.hash(bodyMarkdown);
 }
 if(metadata.platformContent){
  p.object(metadata.platformContent,'platform content');
  for(const content of Object.values(metadata.platformContent)){
   p.object(content,'platform content');const ids=new Set(p.array(content.mediaIds||[],'platform media',20).map(id=>p.id(id)));
   for(const url of p.array(content.mediaUrls||[],'platform media URLs',20)){
    signal?.throwIfAborted();p.text(url,'platform media URL',4096);
    const internal=parseCenterMediaRef(url,{origin:client.origin});
    if(internal){ids.add(internal.id);if(!media.has(internal.id))media.set(internal.id,{id:internal.id,alt:'Platform image'});continue;}
    if(looksLikeCenterMediaPath(url))throw Object.assign(Error('Center media URL is not on the trusted origin or is an illegal path'),{code:'media_ref_invalid'});
    p.publicUrl(url);let asset=mapping[url];
    if(asset&&(asset.origin!==client.origin||asset.workspaceId!==workspaceId))throw Error('Cached image belongs to a different center or workspace');
    if(!asset){const {bytes,convertedFrom}=await publicImage(url,fetchBytes);asset=await stageMedia({directory:join(home,'media'),origin:client.origin,workspaceId,bytes,name:'platform-image',convertedFrom});mapping[url]=asset;await save(mappingFile,mapping);}
    ids.add(asset.id);if(!media.has(asset.id))media.set(asset.id,{id:asset.id,alt:'Platform image'});
   }
   content.mediaIds=p.array([...ids],'platform media',20);delete content.mediaUrls;
  }
 }
 for(const id of p.referencedMediaIds(bodyMarkdown)){
  if(media.has(id))continue;
  throw Object.assign(Error('Article references media missing from its edition manifest'),{status:400,code:'missing_media'});
 }
 return {...edition,bodyMarkdown,metadata,media:[...media.values()]};
}
export function editionMediaComplete(edition){
 try{p.edition(edition);return true;}catch(error){if(error.code==='missing_media')return false;throw error;}
}
export async function completeStoredEdition({packet,home,directory,client,signal,source,fetchBytes}){
 const edition=packet.editions[0];
 if(editionMediaComplete(edition))return packet;
 const repaired=await prepareEditionMedia({edition,home,directory,client,workspaceId:packet.workspaceId,signal,source,...(fetchBytes?{fetchBytes}:{})});
 return p.submission({...packet,editions:[{...repaired,locale:edition.locale,translationOf:edition.translationOf}]});
}
export async function uploadPacketMedia({packet,directory,client}){
 for(const id of new Set(packet.editions.flatMap(e=>e.media.map(m=>m.id)))){
  let remote;try{remote=await client.request('/media/'+encodeURIComponent(id));}
  catch(error){
   if(error.status!==404)throw error;
   const stem=key(client.origin,packet.workspaceId,id),local=await json(join(directory,stem+'.json'));
   if(!local||local.id!==id||local.origin!==client.origin||local.workspaceId!==packet.workspaceId)throw Object.assign(Error('Required image is missing from this device and center'),{status:409,code:'missing_media'});
   const bytes=await readFile(join(directory,stem+'.image'));
   if(p.hash(m.imageManifest(bytes))!==p.hash(local.manifest)||m.mediaId(packet.workspaceId,local.manifest.sha256)!==id)throw Object.assign(Error('Local image checksum mismatch'),{status:409,code:'media_conflict'});
   remote=await client.request('/media',{method:'POST',body:{workspaceId:packet.workspaceId,name:local.name,...local.manifest,data:bytes.toString('base64')}});
   if(p.hash(remote.manifest)!==p.hash(local.manifest))throw Object.assign(Error('Center image receipt mismatch'),{status:409,code:'media_conflict'});
  }
  if(remote.id!==id||remote.workspaceId!==packet.workspaceId)throw Object.assign(Error('Center image identity mismatch'),{status:409,code:'media_conflict'});
 }
}
