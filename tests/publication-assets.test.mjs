import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {openStore,createDocument,setReview,enqueue,claim,finish,saveDocument,snapshot} from '../admin/store.mjs';
import {buildSiteRelease} from '../web/engine/render-site.mjs';
import {profiles} from '../scripts/site-config.mjs';
import {publicationAssetBytes,prepareSnapshotAssets} from '../web/engine/publication-assets.mjs';
import {validateNews} from '../admin/news.mjs';
import sharp from 'sharp';
import {rssEntryTimes} from '../web/engine/rss-entry-times.mjs';
import {withPublicationLock} from '../admin/publication-lock.mjs';

const image=Buffer.from('89504e470d0a1a0a00000000','hex');
const path='/article-media/'+createHash('sha256').update(image).digest('hex')+'.png';
const asset={path,data:image.toString('base64')};
const article=id=>({id,title:id,summary:'摘要',markdown:'# 标题\n\n![图注]('+path+')',date:'2026-10-18',assets:[asset]});

test('compact jobs pin new revisions and reuse only published images without changing stored originals',async t=>{
  const root=await mkdtemp(join(tmpdir(),'publication-assets-')),db=openStore(join(root,'db.sqlite'));
  t.after(async()=>{db.close();await rm(root,{recursive:true,force:true});});
  const old=createDocument(db,'news',article('old-article'),'test');setReview(db,old.id,1,'approved','test');enqueue(db,old.id,1,'publish',Date.now(),'test');
  let job=claim(db);finish(db,job.id,{ok:true,hash:job.snapshot_hash,release:'admin-'+job.id});
  const fresh=createDocument(db,'news',article('new-article'),'test');setReview(db,fresh.id,1,'approved','test');enqueue(db,fresh.id,1,'publish',Date.now(),'test');
  // A newer private draft cannot influence this publication or its image bytes.
  saveDocument(db,fresh.id,{...article('new-article'),title:'private later draft'},1,'test');
  job=claim(db,{reusePublishedAssets:true});
  assert.deepEqual(job.snapshot.news.find(x=>x.id==='old-article').assets,[{path,fromPublished:true}]);
  assert.deepEqual(job.snapshot.news.find(x=>x.id==='new-article').assets,[asset]);
  assert.equal(job.snapshot.news.find(x=>x.id==='new-article').title,'new-article');
  assert.deepEqual(claim(db).snapshot,job.snapshot);
  assert.deepEqual(snapshot(db).news[0].assets,[asset]);
  assert.deepEqual(JSON.parse(db.prepare('SELECT payload FROM revisions WHERE document_id=? AND version=1').get(old.id).payload).assets,[asset]);
  const previous=join(root,'previous');await mkdir(join(previous,'article-media'),{recursive:true});await writeFile(join(previous,path.slice(1)),image);
  const target=join(root,'public'),site=profiles.find(s=>s.id==='pets');
  const manifest=await buildSiteRelease({job,source:process.cwd(),target,previousRoot:previous,site});
  assert.deepEqual(await readFile(join(target,path.slice(1))),image);
  assert(!(await readFile(join(target,'published-content.json'),'utf8')).includes('fromPublished'));
  assert(manifest.hashes[path.slice(1)]);
  finish(db,job.id,{ok:true,hash:job.snapshot_hash,release:manifest.release});
});

test('reused media requires the exact hash, existing file, and a safe path',async t=>{
  const root=await mkdtemp(join(tmpdir(),'publication-corrupt-'));t.after(()=>rm(root,{recursive:true,force:true}));
  await assert.rejects(publicationAssetBytes({path,fromPublished:true},root),{code:'ENOENT'});
  await mkdir(join(root,'article-media'));await writeFile(join(root,path.slice(1)),'corrupt');
  await assert.rejects(publicationAssetBytes({path,fromPublished:true},root),/校验失败/);
  await assert.rejects(publicationAssetBytes({path},root),/缺少/);
  await assert.rejects(publicationAssetBytes({path:'/article-media/../../secret',fromPublished:true},root),/路径无效/);
});

test('academic builds materialize compact and newly staged media, including English-only images',async t=>{
 const root=await mkdtemp(join(tmpdir(),'academic-compact-assets-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const previous=join(root,'previous'),target=join(root,'public');await mkdir(join(previous,'article-media'),{recursive:true});await writeFile(join(previous,path.slice(1)),image);
 const site={...profiles.find(s=>s.id==='scholay-today'),languages:['zh-CN','en']};
 const chinese={...article('compact-article'),assets:[{path,fromPublished:true}]};
 const english={...article('english-only-image'),locale:'en',assets:[{path,fromPublished:true}]};
 const snapshot={news:[chinese,english],data:{year:[{id:'fixture-year',title:'会议',start:'2026-11-01',summary:'会议摘要',sourceName:'官网',sourceUrl:'https://example.org/event',provenance:'已核验官网'}],history:[{id:'fixture-history',title:'历史',dateKey:'01-01',year:2000,factSummary:'历史摘要',historicalSignificance:'意义',sources:[{label:'来源',url:'https://example.org/history'}]}]},openSource:{items:[{title:'工具',date:'2026-11-01',summary:'工具摘要',value:'用途',url:'https://example.org/tool'}]},permalinks:{'news:english-only-image':'/en/news/english-only-image/'}};
 const before=JSON.stringify(snapshot),manifest=await buildSiteRelease({job:{id:'compact',snapshot,snapshot_hash:'fixture'},source:process.cwd(),target,previousRoot:previous,site});
 assert.equal(JSON.stringify(snapshot),before);assert.deepEqual(await readFile(join(target,path.slice(1))),image);assert.equal(manifest.byteHashes[path.slice(1)],createHash('sha256').update(image).digest('hex'));
 const staged=join(root,'staged');await mkdir(join(staged,'article-media'),{recursive:true});await writeFile(join(staged,path.slice(1)),image);
 await buildSiteRelease({job:{id:'new-stage',snapshot:{...snapshot,news:[{...chinese,assets:[]}]},snapshot_hash:'fixture'},source:process.cwd(),target:staged,site});
 assert.match(await readFile(join(staged,'news/compact-article/index.html'),'utf8'),/article-media/);
});

// The academic site holds hundreds of pictures. Its renderer used to receive each one as base64 inside the
// snapshot, which ran the renderer out of memory and applied the upload limits to published pictures.
test('the academic renderer gets each picture by path, so large and many pictures build',async t=>{
 const root=await mkdtemp(join(tmpdir(),'academic-by-path-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const target=join(root,'public');await mkdir(join(target,'article-media'),{recursive:true});
 const place=async bytes=>{const name=createHash('sha256').update(bytes).digest('hex')+'.png';await writeFile(join(target,'article-media',name),bytes);return '/article-media/'+name;};
 const raw=Buffer.alloc(900*600*3);for(let i=0;i<raw.length;i++)raw[i]=(i*2654435761>>>13)&255;
 const large=await sharp(raw,{raw:{width:900,height:600,channels:3}}).png({compressionLevel:0}).toBuffer();
 assert(large.length>1400000*3/4,'larger than one uploaded picture may be');
 const paths=[await place(large)];
 for(let i=0;i<13;i++)paths.push(await place(await sharp({create:{width:20+i,height:10,channels:3,background:'#fff'}}).png().toBuffer()));
 const site={...profiles.find(s=>s.id==='scholay-today'),languages:['zh-CN','en']};
 const news={id:'many-pictures',title:'多图文章',summary:'摘要',markdown:'# 多图文章\n\n'+paths.map((x,i)=>'![图 '+i+']('+x+')').join('\n\n'),date:'2026-12-01',assets:[]};
 const snapshot={news:[news],data:{year:[{id:'fixture-year',title:'会议',start:'2026-11-01',summary:'会议摘要',body:'![会场]('+paths[1]+')',sectionId:'calendar',sourceName:'官网',sourceUrl:'https://example.org/event',provenance:'已核验官网'}],history:[{id:'fixture-history',title:'历史',dateKey:'01-01',year:2000,factSummary:'历史摘要',historicalSignificance:'意义',sources:[{label:'来源',url:'https://example.org/history'}]}]},openSource:{items:[{title:'工具',date:'2026-11-01',summary:'工具摘要',value:'用途',url:'https://example.org/tool'}]},permalinks:{}};

 const prepared=await prepareSnapshotAssets(snapshot,{target,byPath:true});
 assert.deepEqual(prepared.news[0].assets,paths.map(path=>({path,fromPublished:true})));
 assert.deepEqual(prepared.data.year[0].assets,[{path:paths[1],fromPublished:true}]);
 assert(!JSON.stringify(prepared).includes(large.toString('base64').slice(0,64)),'no picture bytes travel in the snapshot');

 const manifest=await buildSiteRelease({job:{id:'by-path',snapshot,snapshot_hash:'fixture'},source:process.cwd(),target,site});
 const page=await readFile(join(target,'news/many-pictures/index.html'),'utf8');
 for(const path of paths)assert(page.includes(path.slice('/article-media/'.length,-4)),'every picture is on the page');
 const calendar=JSON.parse(await readFile(join(target,'data.json'),'utf8')).year[0];
 assert.match(calendar.bodyHtml,/width="20" height="10"/,'sizes are read from the placed files');
 assert.equal(calendar.assets,undefined);
 assert.deepEqual(await readFile(join(target,paths[0].slice(1))),large);
 assert.equal(manifest.byteHashes[paths[0].slice(1)],createHash('sha256').update(large).digest('hex'));
 // A feed entry's saved hash still covers the picture bytes, as when they travelled inline: otherwise the first
 // build after this change would date every illustrated entry as just updated and reorder the feeds.
 const route='/news/many-pictures/',inline=[];for(const x of paths)inline.push({path:x,data:(await readFile(join(target,x.slice(1)))).toString('base64')});
 const earlier=rssEntryTimes();earlier.updated(route,{...validateNews({...news,assets:paths.map(x=>({path:x,fromPublished:true}))},null,undefined,{publishedAssets:true}),assets:inline});
 assert.equal(JSON.parse(await readFile(join(target,'rss-entry-state.json'),'utf8')).entries[route].hash,earlier.entries[route].hash);
 // A picture the body cites must exist: a missing file fails the build instead of publishing a broken page.
 const missing='/article-media/'+'0'.repeat(64)+'.png';
 await assert.rejects(prepareSnapshotAssets({...snapshot,news:[{...news,markdown:'# 标题\n\n![缺]('+missing+')'}]},{target:join(root,'other'),previousRoot:join(root,'none'),byPath:true}),{code:'ENOENT'});
});

test('only a site build may list a placed picture by path; uploads keep their limits',()=>{
 const base={id:'by-path-article',title:'标题',summary:'摘要',markdown:'# 标题\n\n![图]('+path+')',date:'2026-12-01'};
 const listed=[{path,fromPublished:true}];
 assert.deepEqual(validateNews({...base,assets:listed},null,undefined,{publishedAssets:true}).assets,listed);
 assert.throws(()=>validateNews({...base,assets:listed}),/图片数据无效/,'an upload must carry its bytes');
 assert.deepEqual(validateNews({...base,assets:[asset]},null,undefined,{publishedAssets:true}).assets,[asset],'inline bytes are still accepted and checked');
 const many=Array.from({length:13},(_,i)=>({path:'/article-media/'+String(i).padStart(64,'a')+'.png',fromPublished:true}));
 const body='# 标题\n\n'+many.map(x=>'![图]('+x.path+')').join('\n\n');
 assert.equal(validateNews({...base,markdown:body,assets:many},null,undefined,{publishedAssets:true}).assets.length,13);
 assert.throws(()=>validateNews({...base,markdown:body,assets:many}),/最多包含 12 张/);
 for(const bad of [{path:'/article-media/../secret.png',fromPublished:true},{path:'/elsewhere/'+'a'.repeat(64)+'.png',fromPublished:true},{path,fromPublished:'yes'},{path,fromPublished:true,data:''},{path}])
  assert.throws(()=>validateNews({...base,assets:[bad]},null,undefined,{publishedAssets:true}),error=>error.statusCode===400);
 assert.throws(()=>validateNews({...base,assets:[]},null,undefined,{publishedAssets:true}),/未打包的本地图片/,'a body picture must still be listed');
});

test('flock serializes independent publication attempts and releases on failure',{skip:process.platform!=='linux'},async t=>{
  const root=await mkdtemp(join(tmpdir(),'publication-lock-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const lock=join(root,'lock');await writeFile(lock,'');let called=false;
  await assert.rejects(withPublicationLock(lock,async()=>{
    await withPublicationLock(lock,async()=>{called=true;});assert.equal(called,false);throw Error('failed job');
  }),/failed job/);
  await withPublicationLock(lock,async()=>{called=true;});assert.equal(called,true);
});
