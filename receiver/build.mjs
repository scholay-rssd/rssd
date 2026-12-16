import {readFile,writeFile,mkdir,rename,readlink,access,readdir,lstat,chmod,realpath,link,unlink,rm} from 'node:fs/promises';
import {join,dirname,relative} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fork} from 'node:child_process';
import p from '../contracts/rssd-v1.cjs';
import {contentKey,operation,visible,packetMedia} from '../contracts/rssd-publication.cjs';
import {buildSiteRelease} from '../web/engine/render-site.mjs';
import {activateRelease} from '../admin/worker.mjs';
import {verifyLive} from '../admin/release-verification.mjs';
import {digest} from '../admin/model.mjs';
import {byteHash} from '../web/engine/theme-homepage.mjs';
import {recordFields} from '../contracts/rssd-record.cjs';

export function snapshotForPackets(packets,site,baseline={},previousPackets=[]) {
  const snapshot=structuredClone({news:[],data:{year:[],history:[]},openSource:{items:[]},permalinks:{},editorialRecords:[],...baseline});
  const identity=baseline.rssdIdentity||{};
  const ids=new Map(packets.map(x=>[contentKey(x),identity[contentKey(x)]?.id||'rssd-'+contentKey(x).slice(0,32)]));
  // Tombstones must also mask the initial legacy snapshot. Removing only the
  // receiver's latest row would resurrect baseline content on the next build.
  for(const packet of packets.filter(packet=>!visible(packet))){
    const key=contentKey(packet),mapped=identity[key],id=ids.get(key),previous=previousPackets.find(x=>contentKey(x)===key);
    const record=previous?.content?.metadata?.record,kind=mapped?.kind||record?.kind||'news';
    snapshot.news=snapshot.news.filter(x=>x.id!==id);
    if(kind==='year')snapshot.data.year=snapshot.data.year.filter(x=>x.id!==id);
    if(kind==='history')snapshot.data.history=snapshot.data.history.filter(x=>x.id!==id);
    if(kind==='openSource')snapshot.openSource.items=snapshot.openSource.items.filter(x=>x.url!==mapped?.url&&x.url!==record?.fields?.url);
    snapshot.editorialRecords=snapshot.editorialRecords.filter(x=>x.documentId!==(mapped?.documentId||packet.workId));
    for(const [entry,path] of Object.entries(snapshot.permalinks))if(path===packet.route||entry===mapped?.key||entry==='news:'+id)delete snapshot.permalinks[entry];
  }
  const entries=packets.filter(visible).map(packet=>{
    const c=packet.content,id=ids.get(contentKey(packet)),section=site.sections.find(s=>s.id===packet.sectionId);
    const data={id,title:c.title,markdown:c.bodyMarkdown,summary:c.summary,locale:packet.locale,sectionId:packet.sectionId,
      category:c.metadata.category||section?.name||site.columns[1],author:c.metadata.author||site.author,date:c.metadata.date||'1970-01-01',
      sources:c.sources.map(s=>({label:s.title||'Source',url:s.url})),assets:[],revision:packet.revision};
    // A work's type and, for a note, the work it was rewritten from: that work's Chinese edition on this site.
    if(c.metadata.workType)data.workType=c.metadata.workType;
    if(c.metadata.tags)data.tags=[...c.metadata.tags];
    if(c.metadata.adaptedFrom){const source=contentKey({workId:c.metadata.adaptedFrom.workId,locale:'zh-CN'});data.adaptedFrom={articleId:identity[source]?.id||'rssd-'+source.slice(0,32),revision:c.metadata.adaptedFrom.revision};}
    // An article's card set: its pages are site media placed with the release.
    if(packet.cards)data.cards={revision:packet.cards.revision,pages:packet.cards.pages.map(page=>({src:page.path,width:page.width,height:page.height})),...(packet.cards.cover?{cover:{src:packet.cards.cover.path}}:{})};
    return {packet,data};
  });
  for(const {packet,data} of entries){
    const mapped=identity[contentKey(packet)];
    if(mapped?.kind&&mapped.kind!=='news'&&packet.locale==='zh-CN'&&!packet.content.metadata.record)throw Error('An existing structured record must retain its record fields');
    if(packet.content.metadata.record&&packet.locale==='zh-CN'){
      const record=packet.content.metadata.record,kind=record.kind;
      if(mapped&&mapped.kind!==kind)throw Error('A migrated record cannot change its content kind');
      const fields={...recordFields(record,packet.content),...(kind!=='openSource'?{id:data.id}:{}),sectionId:packet.sectionId,assets:[]};
      const key=kind+':'+(kind==='openSource'?fields.url:data.id),list=kind==='year'?snapshot.data.year:kind==='history'?snapshot.data.history:snapshot.openSource.items;
      const index=list.findIndex(x=>kind==='openSource'?x.url===(mapped?.url||fields.url):x.id===data.id);
      if(index>=0)list[index]=fields;else list.push(fields);
      if(mapped?.key&&mapped.key!==key)delete snapshot.permalinks[mapped.key];
      snapshot.permalinks[key]=packet.route;
      const descriptor={documentId:mapped?.documentId||packet.workId,kind,key,updated:new Date(data.date).getTime()||0};
      const descriptorIndex=snapshot.editorialRecords.findIndex(x=>x.documentId===descriptor.documentId);
      if(descriptorIndex>=0)snapshot.editorialRecords[descriptorIndex]=descriptor;else snapshot.editorialRecords.push(descriptor);
      continue;
    }
    // A v1 public packet does not carry a source revision; never infer it
    // from whichever Chinese revision happens to be present during this build.
    if(packet.locale==='en'){
      data.translationSourceStatus='unknown';
      // A shared work ID permits navigation, but does not prove a revision.
      const key=contentKey({workId:packet.workId,locale:'zh-CN'}),mappedSource=identity[key];
      const chinese=entries.find(entry=>entry.packet.workId===packet.workId&&entry.packet.locale==='zh-CN');
      if(chinese||mappedSource){
        const structured=chinese?.packet.content.metadata.record||(mappedSource?.kind&&mappedSource.kind!=='news');
        data.translationCandidateArticleId=structured?'record-'+(mappedSource?.documentId||packet.workId):(chinese?.data.id||mappedSource.id);
      }
    }
    // Migration uses a stable identity map; titles are never matching keys.
    const existing=snapshot.news.findIndex(x=>x.id===data.id);if(existing>=0)snapshot.news[existing]=data;else snapshot.news.push(data);
    snapshot.permalinks['news:'+data.id]=packet.route;
  }
  return snapshot;
}
/** Builds one release holding every request of the job and activates it. A job from the receiver store lists
 * its requests in `batch`; a job without one (a binding refresh) is the single request `id`. Returns the first
 * request's receipt; the others share its release (see `receiptFor`). */
export async function buildAndActivate({job,site,source,base,baseline,media,bindingStore,render=renderInProcess,makePublic=publicModes,verify=manifest=>verifyLive(manifest,site.origin,false)}) {
  const current=join(base,'current'),items=job.batch||[{id:job.id,packet:job.packet,operationSequence:job.operationSequence}];
  const verifyRelease=async manifest=>{
    await verify(manifest);
    for(const item of items.filter(item=>!visible(item.packet))){
      const response=await fetch(site.origin+item.packet.route,{redirect:'error',signal:AbortSignal.timeout(30000)});
      await response.body?.cancel();
      if(![404,410].includes(response.status))throw Error('Removed edition is still publicly accessible');
    }
  };
  // A lost SQLite acknowledgement after activation is recovered by inspecting
  // the exact activated artifact before starting another build.
  if(job.resume){
    try{
      const active=JSON.parse(await readFile(join(current,'release.json'),'utf8'));
      const activeIds=active.rssd?.requestIds||[active.rssd?.requestId];
      let same=items.every(item=>activeIds.includes(item.id));
      for(const item of items)if(same)same=p.hash(JSON.parse(await readFile(join(current,'rssd-content',contentKey(item.packet)+'.json'),'utf8')))===p.hash(item.packet);
      if(same&&(!(job.packets||[]).some(x=>x.locale==='en'&&visible(x))||active.rssd.translationBindingPolicy===1)&&(!job.bindingRefresh||active.rssd.bindingRefresh===job.bindingRefresh)){
        try{await verifyRelease(active);return receiptFor(items[0],active.release,site);}
        catch(error){
          if(/^admin-[a-zA-Z0-9-]+$/.test(active.previousRelease||'')){
            const previous=join(base,'releases',active.previousRelease);await access(join(previous,'index.html'));
            await activateRelease({base,release:previous,verify:async()=>{}});
          }
          throw error;
        }
      }
    }catch(error){if(error.code!=='ENOENT')throw error;}
  }
  const buildId=randomUUID(),release='admin-'+buildId,stage=join(base,'releases','.building-'+buildId),target=join(base,'releases',release);
  await removeStaleStages(join(base,'releases'));
  await mkdir(stage,{recursive:true});
  // A failed build removes its unfinished folder: each one is a whole copy of the site.
  let manifest;
  try{
    const mediaHashes={},mediaByteHashes={};
    for(const asset of new Map(job.packets.flatMap(p=>packetMedia(p).map(a=>[a.path,a]))).values()){
      if(!media)throw Error('Publication media store is unavailable');const bytes=await media.bytes(asset),path=asset.path.slice(1);
      await mkdir(dirname(join(stage,path)),{recursive:true});await writeFile(join(stage,path),bytes);mediaHashes[path]=digest(bytes);mediaByteHashes[path]=byteHash(bytes);
    }
    const snapshot=snapshotForPackets(job.packets,site,baseline,job.previousPackets);
    for(const packet of job.packets.filter(x=>x.locale==='en'&&visible(x))){const id=baseline?.rssdIdentity?.[contentKey(packet)]?.id||'rssd-'+contentKey(packet).slice(0,32),view=snapshot.news.find(x=>x.id===id&&x.locale==='en');if(!view)throw Error('English view missing');delete view.translationOf;const binding=bindingStore?bindingStore.lookup(packet):{state:'unknown'};view.translationSourceStatus=binding.state;if(binding.state==='verified'){view.translationSourceHashVersion=binding.binding.sourceHashVersion;view.translationOf={articleId:binding.binding.sourceArticleId,revision:binding.binding.sourceRevision,sha256:binding.binding.sourceRenderHash};}}
    const snapshotHash=p.hash(snapshot);
    manifest=await render({job:{id:buildId,snapshot,snapshot_hash:snapshotHash},target:stage,source,previousRoot:current,site});
    Object.assign(manifest.hashes,mediaHashes);manifest.byteHashes={...manifest.byteHashes,...mediaByteHashes};
    for(const packet of job.packets){
      const path='rssd-content/'+contentKey(packet)+'.json',bytes=JSON.stringify(packet);await mkdir(dirname(join(stage,path)),{recursive:true});await writeFile(join(stage,path),bytes);manifest.hashes[path]=p.hash(bytes);
    }
    // Fail before activation when the renderer omitted a requested edition.
    for(const {packet} of items){
      if(visible(packet))await access(join(stage,packet.route.slice(1),'index.html'));
      else {try{await access(join(stage,packet.route.slice(1),'index.html'));throw Error('Renderer retained a removed edition');}catch(error){if(error.code!=='ENOENT')throw error;}}
    }
    manifest.rssd={requestId:job.id,requestIds:items.map(item=>item.id),packetHash:p.hash(job.packet),operation:operation(job.packet),operationSequence:job.operationSequence,translationBindingPolicy:1,...(job.bindingRefresh?{bindingRefresh:job.bindingRefresh}:{})};
    try{manifest.previousRelease=(await readlink(current)).split(/[\\/]/).at(-1);}catch(error){if(error.code!=='ENOENT')throw error;}
    await writeFile(join(stage,'release.json'),JSON.stringify(manifest));await makePublic(stage);
    await linkUnchanged(stage,{base,current});await rename(stage,target);
  }catch(error){await rm(stage,{recursive:true,force:true}).catch(()=>{});throw error;}
  await activateRelease({base,release:target,verify:()=>verifyRelease(manifest)});
  return receiptFor(items[0],release,site);
}
/** Renders a release in a child process (see render-process.mjs). A whole-site render takes the CPU for many
 * seconds and most of the service's memory; in a child the receiver's own requests are still answered during it,
 * and the memory is returned when it ends. */
export function renderInProcess(args,{timeoutMs=RENDER_TIMEOUT_MS}={}){
  return new Promise((resolve,reject)=>{
    const child=fork(new URL('./render-process.mjs',import.meta.url),{serialization:'advanced',stdio:['ignore','inherit','inherit','ipc']});
    let reply=null,settled=false;
    const done=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);if(error){child.kill('SIGKILL');reject(error);}else resolve(value);};
    const timer=setTimeout(()=>done(Error('Site render took longer than '+Math.round(timeoutMs/60000)+' minutes')),timeoutMs);
    child.on('message',message=>{reply=message;});
    child.on('error',error=>done(error));
    child.on('close',(code,signal)=>{
      if(reply?.manifest)return done(null,reply.manifest);
      if(reply?.error)return done(Object.assign(Error(reply.error),reply.code?{code:reply.code}:{}));
      done(Error('Site renderer exited without a result ('+(signal||'code '+code)+')'));
    });
    child.send(args,error=>{if(error)done(error);});
  });
}
export const RENDER_TIMEOUT_MS=30*60*1000;
/** Unfinished build folders older than this were left by a receiver killed mid-build: a render ends within its timeout. */
export const STALE_STAGE_MS=2*RENDER_TIMEOUT_MS;
/** Removes `.building-*` folders in `releases` that no build can still be writing. A crash or kill of the
 * receiver skips the cleanup in `buildAndActivate`, and each folder is a whole copy of the site. */
export async function removeStaleStages(releases,{now=Date.now(),maxAge=STALE_STAGE_MS}={}){
  let names;try{names=await readdir(releases);}catch(error){if(error.code==='ENOENT')return [];throw error;}
  const removed=[];
  for(const name of names){
    if(!/^\.building-[a-zA-Z0-9-]+$/.test(name))continue;
    const path=join(releases,name),info=await lstat(path).catch(()=>null);
    if(!info?.isDirectory()||now-info.mtimeMs<maxAge)continue;
    await rm(path,{recursive:true,force:true});removed.push(name);
  }
  return removed;
}
/** Renders in this process; for tests and tools that do not need a separate one. */
export const renderHere=args=>buildSiteRelease(args);
// The service keeps a private umask for its state; the web server reads releases as another user.
export async function publicModes(path){
  const info=await lstat(path);
  // A release contains independent public regular files only. Refuse links
  // and special files before chmod so permissions outside the build cannot change.
  if(info.isFile()&&info.nlink===1)return chmod(path,0o644);
  if(!info.isDirectory())throw Error('Unexpected file type in public release: '+path);
  await chmod(path,0o755);for(const name of await readdir(path))await publicModes(join(path,name));
}
/** Every release is a whole site, and a publication changes few of its files. A file of the new release that is
 * byte for byte the same as the live release's file at the same path becomes a hard link to it, so a release costs
 * the disk only what changed (the pictures alone are most of a site, and the writing batches publish every few
 * minutes). The previous release is never written: it has to be a folder in this site's `releases`, only regular
 * files are linked, and any file that cannot be linked keeps its own copy. The root `index.html` and
 * `release.json` always keep their own copies; activation checks those two by inode. Returns what was shared. */
export async function linkUnchanged(stage,{base,current}){
  const shared={files:0,bytes:0};let previous;
  try{previous=await realpath(current);}catch(error){if(error.code==='ENOENT')return shared;throw error;}
  if(dirname(previous)!==await realpath(join(base,'releases'))||!(await lstat(previous)).isDirectory())return shared;
  const walk=async folder=>{
    for(const entry of await readdir(folder,{withFileTypes:true})){
      const path=join(folder,entry.name),name=relative(stage,path);
      if(entry.isDirectory()){await walk(path);continue;}
      if(!entry.isFile()||name==='index.html'||name==='release.json')continue;
      try{
        const old=join(previous,name),[mine,theirs]=await Promise.all([lstat(path),lstat(old)]);
        if(!theirs.isFile()||theirs.size!==mine.size||(theirs.mode&0o777)!==(mine.mode&0o777)||mine.nlink!==1)continue;
        if(!(await readFile(old)).equals(await readFile(path)))continue;
        const temporary=path+'.rssd-link';await link(old,temporary);
        try{await rename(temporary,path);}catch(error){await unlink(temporary).catch(()=>{});throw error;}
        shared.files+=1;shared.bytes+=mine.size;
      }catch{/* keep this file's own copy */}
    }
  };
  await walk(stage);
  return shared;
}
/** The receipt of one request, `{id,packet,operationSequence}`, whose content is in `release`. */
export function receiptFor(item,release,site){return {requestId:item.id,contentHash:item.packet.contentHash,packetHash:p.hash(item.packet),revision:item.packet.revision,operation:operation(item.packet),operationSequence:item.operationSequence,release,url:site.origin+item.packet.route,publicUrl:site.origin+'/rssd-content/'+contentKey(item.packet)+'.json'};}
