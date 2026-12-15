import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import m from '../contracts/rssd-media.cjs';
import p from '../contracts/rssd-v1.cjs';
import {importableImage,prepareEditionMedia,stageMedia} from '../scripts/rssd-device-media.mjs';
import {CenterOutbox} from '../scripts/rssd-center-client.mjs';
import {ReceiverMedia} from '../receiver/media.mjs';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYZkAAAAASUVORK5CYII=','base64');
const missing=()=>Object.assign(Error('not found'),{status:404});
async function temp(t){const home=await mkdtemp(join(tmpdir(),'rssd-media-'));t.after(()=>rm(home,{recursive:true,force:true}));return home;}
test('device media survives a lost upload reply and is delivered once before the original submission',async t=>{
 const home=await temp(t),origin='https://center.example',stored=new Map();let downloads=0,uploads=0,submits=0;
 const client={origin,submission:async()=>{throw missing();},request:async(path,options)=>{
  if(options?.method==='POST'){uploads++;const body=options.body,manifest=m.decodeImage(body).manifest,id=m.mediaId(body.workspaceId,manifest.sha256);stored.set(id,{id,workspaceId:body.workspaceId,manifest});throw Error('response lost');}
  const value=stored.get(path.split('/').at(-1));if(!value)throw missing();return value;
 },submit:async packet=>{submits++;return {requestId:packet.requestId,workId:packet.workId,workspaceId:packet.workspaceId,status:'accepted',editions:packet.editions.map(e=>({locale:e.locale,revision:1,hash:p.hash(e)}))};}};
 const input={locale:'en',title:'Complete image',bodyMarkdown:'An image.\n\n![Evidence](https://images.example/figure.png)'};
 const options={edition:input,home,directory:join(home,'job'),client,workspaceId:'research',fetchBytes:async()=>{downloads++;return png;}};
 const edition=await prepareEditionMedia(options);await prepareEditionMedia(options);assert.equal(downloads,1);assert.match(edition.bodyMarkdown,/\/api\/rssd\/v1\/media\//);
 const outbox=new CenterOutbox({directory:join(home,'outbox'),client}),packet={requestId:'request-image',workId:'work-image',workspaceId:'research',sectionId:'methods',editions:[edition]};await outbox.enqueue(packet);
 assert.equal((await outbox.flushOne(packet.requestId)).state,'pending');assert.equal(submits,0);
 assert.equal((await outbox.flushOne(packet.requestId)).state,'accepted');assert.equal(uploads,1);assert.equal(submits,1);
});
test('media scope and byte integrity are enforced before a work can leave the outbox',async t=>{
 const home=await temp(t),origin='https://center.example',asset=await stageMedia({directory:join(home,'media'),origin,workspaceId:'research',bytes:png});
 const client={origin,submission:async()=>{throw missing();},request:async()=>({id:asset.id,workspaceId:'another-space',manifest:asset.manifest}),submit:async()=>{throw Error('must not submit');}};
 const outbox=new CenterOutbox({directory:join(home,'outbox'),client});await outbox.enqueue({requestId:'scope-image',workId:'scope',workspaceId:'research',sectionId:'methods',editions:[{locale:'en',title:'Private image',bodyMarkdown:'Body',media:[{id:asset.id}]}]});
 const result=await outbox.flushOne('scope-image');assert.equal(result.state,'needs_attention');assert.equal(result.error.code,'media_conflict');
 assert.throws(()=>m.decodeImage({...asset.manifest,data:Buffer.from('not an image').toString('base64')}));
});

test('platform-only images are cached and converted to scoped media IDs without entering the article body',async t=>{
 const home=await temp(t);let downloads=0;
 const input={locale:'en',title:'Text article',bodyMarkdown:'Complete body with no inline image.',metadata:{platformContent:{social:{text:'Platform post',mediaUrls:['https://images.example/platform.png'],settings:{visibility:'PUBLIC'}}}}};
 const options={edition:input,home,directory:join(home,'job'),client:{origin:'https://center.example'},workspaceId:'research',fetchBytes:async()=>{downloads++;return png;}};
 const result=await prepareEditionMedia(options);await prepareEditionMedia(options);assert.equal(downloads,1);assert.equal(result.bodyMarkdown,input.bodyMarkdown);assert.equal(result.media.length,1);
 assert.deepEqual(result.metadata.platformContent.social.mediaIds,[result.media[0].id]);assert.equal(result.metadata.platformContent.social.mediaUrls,undefined);assert.deepEqual(result.metadata.platformContent.social.settings,{visibility:'PUBLIC'});
 const original={...input,metadata:{platformContent:{social:{mediaUrls:['https://center.example/api/rssd/v1/media/'+result.media[0].id+'/raw']}}}};
 const reuse=await prepareEditionMedia({...options,edition:original});assert.equal(downloads,1);assert.deepEqual(reuse.metadata.platformContent.social.mediaIds,[result.media[0].id]);
});
test('receiver images are scoped to a private site store, content-addressed and idempotent',async t=>{
 const home=await temp(t),store=new ReceiverMedia(home),manifest=m.imageManifest(png);
 await assert.rejects(store.status(manifest.sha256),{status:404});assert.deepEqual(await store.accept(manifest.sha256,{...manifest,data:png.toString('base64')}),manifest);
 assert.deepEqual(await store.accept(manifest.sha256,{...manifest,data:png.toString('base64')}),manifest);assert.deepEqual(await store.bytes(manifest),png);
 await assert.rejects(store.accept('a'.repeat(64),{...manifest,data:png.toString('base64')}),{status:409});await assert.rejects(store.status('../not-a-hash'));
 assert.deepEqual(await readFile(join(home,manifest.path.split('/').at(-1))),png);
});
test('public pictures in SVG, GIF or AVIF are converted once on import; other bytes are refused with their address',async t=>{
 const home=await temp(t),origin='https://center.example',sharp=(await import('sharp')).default;
 const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M3 7l9 6 9-6" stroke="currentColor" fill="none"/></svg>');
 const gif=await sharp({create:{width:40,height:30,channels:3,background:'#336699'}}).gif().toBuffer();
 const avif=await sharp({create:{width:64,height:48,channels:3,background:'#993366'}}).avif().toBuffer();
 const files={'https://icons.example/mail.svg':svg,'https://images.example/thumb.gif':gif,'https://images.example/photo.avif':avif};let downloads=0;
 const options={edition:{locale:'en',title:'Converted pictures',bodyMarkdown:Object.keys(files).map((url,i)=>'Picture '+i+'.\n\n![Picture '+i+']('+url+')').join('\n\n')},home,directory:join(home,'job'),client:{origin},workspaceId:'research',fetchBytes:async url=>{downloads++;return files[url];}};
 const result=await prepareEditionMedia(options);await prepareEditionMedia(options);assert.equal(downloads,3);
 assert.equal(result.media.length,3);assert.doesNotMatch(result.bodyMarkdown,/(icons|images)\.example/);
 const mapping=JSON.parse(await readFile(join(home,'job','media-sources.json'),'utf8'));
 assert.deepEqual(Object.keys(files).map(url=>[mapping[url].convertedFrom,mapping[url].manifest.mime]),[['svg','image/png'],['gif','image/png'],['heif','image/webp']]);
 // The staged file is what the Center accepts, and a 24 px icon is drawn at 512 px on white.
 const staged=async url=>readFile(join(home,'media',p.hash([origin,'research',mapping[url].id])+'.image'));
 const icon=await staged('https://icons.example/mail.svg'),meta=await sharp(icon).metadata();
 assert.equal(m.imageManifest(icon).mime,'image/png');assert.deepEqual([meta.width,meta.height,meta.hasAlpha],[512,512,false]);
 assert.equal(JSON.parse(await readFile(join(home,'media',p.hash([origin,'research',mapping['https://icons.example/mail.svg'].id])+'.json'),'utf8')).convertedFrom,'svg');
 // PNG, JPEG and WebP stay byte for byte; an HTML page is still refused, naming the address.
 assert.deepEqual(await importableImage(png),{bytes:png,convertedFrom:null});
 await assert.rejects(prepareEditionMedia({...options,directory:join(home,'page'),edition:{locale:'en',title:'Page',bodyMarkdown:'![Page](https://example.org/page)'},fetchBytes:async()=>Buffer.from('<!doctype html><title>Not a picture</title>')}),
  {message:'Only PNG, JPEG and WebP images are accepted：https://example.org/page',code:'invalid_request'});
});
test('an SVG is drawn from its own bytes: files it points to are not read',async t=>{
 const home=await temp(t),sharp=(await import('sharp')).default,red=join(home,'red.png');
 await writeFile(red,await sharp({create:{width:20,height:20,channels:3,background:'#ff0000'}}).png().toBuffer());
 for(const href of ['file://'+red,red]){
  const {bytes}=await importableImage(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="20" height="20"><image xlink:href="${href}" width="20" height="20"/></svg>`));
  assert.deepEqual((await sharp(bytes).stats()).channels.slice(0,3).map(c=>c.min),[255,255,255],href);
 }
});
test('a picture over the site pixel limit is scaled down once on import, in its own format, and the record names its size',async t=>{
 const home=await temp(t),origin='https://center.example',sharp=(await import('sharp')).default;
 const limits={pixels:10000,scaledPixels:5000},make=format=>sharp({create:{width:200,height:100,channels:3,background:'#336699'}})[format]().toBuffer();
 for(const [format,mime] of [['png','image/png'],['jpeg','image/jpeg'],['webp','image/webp']]){
  const bytes=await make(format),result=await importableImage(bytes,limits),meta=await sharp(result.bytes).metadata();
  assert.equal(m.imageManifest(result.bytes).mime,mime,format);assert.deepEqual(result.scaledFrom,{width:200,height:100},format);
  assert.ok(meta.width*meta.height<=5000&&meta.width>=99&&meta.height>=49,format+' '+meta.width+'x'+meta.height);
 }
 // At or under the limit the bytes stay as they are.
 const small=await make('png');assert.deepEqual(await importableImage(small,{pixels:20000}),{bytes:small,convertedFrom:null});
 // A quarter-turn EXIF orientation keeps the shape the picture is shown with.
 const turned=await sharp({create:{width:200,height:100,channels:3,background:'#993366'}}).jpeg().withMetadata({orientation:6}).toBuffer();
 const upright=await sharp((await importableImage(turned,limits)).bytes).metadata();
 assert.ok(upright.height>upright.width&&upright.width*upright.height<=5000,upright.width+'x'+upright.height);
 const scaled=await importableImage(await make('png'),limits),asset=await stageMedia({directory:join(home,'media'),origin,workspaceId:'research',name:'Wide chart',...scaled});
 assert.deepEqual(JSON.parse(await readFile(join(home,'media',p.hash([origin,'research',asset.id])+'.json'),'utf8')).scaledFrom,{width:200,height:100});
});
test('a picture too large to decode is refused with its size and address',async t=>{
 const home=await temp(t),huge=Buffer.from(png);huge.writeUInt32BE(20000,16);huge.writeUInt32BE(20000,20);
 await assert.rejects(prepareEditionMedia({edition:{locale:'en',title:'Huge',bodyMarkdown:'![Huge](https://images.example/huge.png)'},home,directory:join(home,'job'),client:{origin:'https://center.example'},workspaceId:'research',fetchBytes:async()=>huge}),
  error=>/20000×20000/.test(error.message)&&error.message.endsWith('https://images.example/huge.png')&&error.refused===true);
});
