// In the Grok writing wave three articles were skipped after every fix had landed: the device could not download a
// picture the writer chose, and the writer never heard about it. The picture is fetched only after the writing session
// ends, and every --resume imported the same result again and failed within a minute. Wikimedia refused a thumbnail
// at a width it does not serve (400), Zenodo's file API refused `Accept: image/*` (406), and a corporate site refused
// all non-browser clients (403). The fetcher now asks for standard Wikimedia widths and accepts any file. The producer
// has the device fetch the pictures before the session ends, so a refused one goes back to the writer, and the import
// reuses what was fetched.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import protocol from '../contracts/rssd-v1.cjs';
import {PICTURE_ACCEPT,WIKIMEDIA_THUMBNAIL_WIDTHS,fetchPublicBytes,standardWikimediaThumbnail} from '../desktop/scripts/agent/notebook-images.mjs';
import {checkNotebookPictures,prepareEditionMedia} from '../scripts/rssd-device-media.mjs';
import {REJECTED_OUTPUT_KIND,setAsideRefusedEdition} from '../scripts/rssd-center-generation-evidence.mjs';

const origin='https://center.example',workspaceId='metho';
// The Center keeps a picture by its signature (contracts/rssd-media.cjs), so a PNG signature is enough here.
const PNG=Buffer.from([137,80,78,71,13,10,26,10,1,2,3,4]);
const fail=(message,extra={})=>Object.assign(Error(message),extra);

test('a Wikimedia thumbnail at a width Wikimedia does not serve is fetched at the largest standard width below it',()=>{
  const thumb=(name,width,prefix='')=>'https://upload.wikimedia.org/wikipedia/commons/thumb/7/7b/'+name+'/'+prefix+width+'px-'+name+(name.endsWith('.svg')?'.png':'');
  const name='Kaplan-Meier_by_treatment_in_AML.svg';
  // The address that Wikimedia answered with 400 in the wave.
  assert.equal(standardWikimediaThumbnail(thumb(name,1200)),thumb(name,960));
  assert.equal(standardWikimediaThumbnail(thumb(name,1280)),thumb(name,1280));
  assert.equal(standardWikimediaThumbnail(thumb('Scan.tif',1500,'lossy-page1-')),thumb('Scan.tif',1280,'lossy-page1-'));
  assert.equal(standardWikimediaThumbnail(thumb('%E5%9B%BE.png',700)),thumb('%E5%9B%BE.png',500));
  assert.equal(standardWikimediaThumbnail(thumb(name,10)),thumb(name,20));
  for(const width of WIKIMEDIA_THUMBNAIL_WIDTHS)assert.equal(standardWikimediaThumbnail(thumb(name,width)),thumb(name,width));
  // Originals, other hosts and anything that is no address stay as they are.
  for(const address of ['https://upload.wikimedia.org/wikipedia/commons/7/7b/Kaplan-Meier_by_treatment_in_AML.svg','https://example.org/thumb/a/1200px-a.png','not an address'])
    assert.equal(standardWikimediaThumbnail(address),address);
});

test('the fetcher prefers pictures but accepts any file, and names an address it will not fetch',async()=>{
  // Zenodo's file API answered 406 to image/* alone; what comes back is checked as a picture before it is used.
  assert.equal(PICTURE_ACCEPT,'image/*,*/*;q=0.8');
  for(const address of ['https://user:secret@example.org/a.png','https://example.org:8443/a.png','ftp://example.org/a.png'])
    await assert.rejects(fetchPublicBytes(address),{message:'图片地址格式无效',code:'picture_address_invalid'},address);
});

async function job(t){
  const home=await mkdtemp(join(tmpdir(),'rssd-picture-check-'));t.after(()=>rm(home,{recursive:true,force:true}));
  const directory=join(home,'jobs','job');await import('node:fs/promises').then(fs=>fs.mkdir(directory,{recursive:true}));
  return {home,directory};
}
const image=(id,text)=>({id,type:'image',state:'ready',text,alt:'图 '+id,sourceIds:[]});
// A host per outcome: a picture, a final refusal, an HTML page, and answers that may pass on another try.
function host(){
  const calls=[];
  const fetchBytes=async url=>{
    calls.push(url);
    if(/\/ok\.png$|%E5%9B%BE\.png$/.test(url))return PNG;
    if(url.endsWith('/blocked.png'))throw fail('图片服务响应 403',{status:403});
    if(url.endsWith('/gone.png'))throw fail('图片服务响应 404',{status:404});
    if(url.endsWith('/page.png'))return Buffer.from('<!doctype html><title>Not a picture</title>');
    if(url.endsWith('/busy.png'))throw fail('图片服务响应 503',{status:503});
    if(url.endsWith('/limited.png'))throw fail('搜图服务暂时限流，请稍后重试',{status:429});
    if(url.endsWith('/slow.png'))throw fail('图片服务响应超时，请重试');
    if(url.endsWith('/expired.png'))throw fail('certificate has expired',{code:'CERT_HAS_EXPIRED'});
    if(url.endsWith('/proxied.png'))throw fail('self-signed certificate in certificate chain',{code:'SELF_SIGNED_CERT_IN_CHAIN'});
    throw Error('unexpected fetch '+url);
  };
  return {calls,fetchBytes};
}

test('before a session ends, the device fetches each public picture; one refused for good is a finding for the writer',async t=>{
  const {home,directory}=await job(t),{calls,fetchBytes}=host();
  const notebook={blocks:[
    {id:'body',type:'paragraph',state:'ready',text:'正文。',sourceIds:[]},
    image('ok','https://example.org/ok.png'),image('blocked','https://example.org/blocked.png'),image('gone','https://example.org/gone.png'),
    image('page','https://example.org/page.png'),image('busy','https://example.org/busy.png'),image('limited','https://example.org/limited.png'),
    image('slow','https://example.org/slow.png'),image('expired','https://example.org/expired.png'),image('proxied','https://example.org/proxied.png'),
    image('han','https://example.org/图.png'),
    // Center media and addresses that are not http(s) are the import's, as before.
    image('center',origin+'/api/rssd/v1/media/'+'a'.repeat(64)+'/raw'),image('relative','/api/rssd/v1/media/'+'b'.repeat(64)+'/raw'),
  ]};
  const findings=await checkNotebookPictures({notebook,home,directory,origin,workspaceId,fetchBytes});
  // Each finding names the picture last, as caption findings do, so the repair turn shows its caption.
  assert.deepEqual(findings.map(f=>f.match(/：([^：\s]+)$/)[1]),['blocked','gone','page','expired']);
  assert.match(findings[0],/^图片文件无法下载或导入，换一张能直接下载的图片文件，图注的来源链接改成新图的出处页（图片服务响应 403：https:\/\/example\.org\/blocked\.png）：blocked$/);
  assert.match(findings[2],/Only PNG, JPEG and WebP images are accepted/);
  // A host whose own certificate expired stays that way; a chain this device cannot verify may be a proxy here.
  assert.match(findings[3],/certificate has expired：https:\/\/example\.org\/expired\.png）：expired$/);
  // The import reads the address from Markdown, which normalizes it; the check fetches and keys the same address.
  assert.deepEqual(calls,['ok','blocked','gone','page','busy','limited','slow','expired','proxied','%E5%9B%BE'].map(n=>'https://example.org/'+n+'.png'));
  const mapping=JSON.parse(await readFile(join(directory,'media-sources.json'),'utf8'));
  assert.deepEqual(Object.keys(mapping).sort(),['https://example.org/%E5%9B%BE.png','https://example.org/ok.png']);
  const id=mapping['https://example.org/ok.png'].id;
  assert.equal(mapping['https://example.org/ok.png'].url,origin+'/api/rssd/v1/media/'+id+'/raw');
  assert.equal((await readdir(join(home,'media'))).filter(name=>name.endsWith('.image')).length,1);
  // A second check fetches only what was not kept: refusals and answers that may pass now.
  calls.length=0;
  await checkNotebookPictures({notebook,home,directory,origin,workspaceId,fetchBytes});
  assert.deepEqual(calls,['blocked','gone','page','busy','limited','slow','expired','proxied'].map(n=>'https://example.org/'+n+'.png'));
});

test('the import reuses what the check fetched, and marks a picture refused for good as refused',async t=>{
  const {home,directory}=await job(t),{calls,fetchBytes}=host();
  await checkNotebookPictures({notebook:{blocks:[image('ok','https://example.org/ok.png'),image('han','https://example.org/图.png')]},home,directory,origin,workspaceId,fetchBytes});
  calls.length=0;
  const bodyMarkdown='正文。\n\n![图 ok](https://example.org/ok.png)\n\n![图 han](https://example.org/图.png)';
  const notebook={blocks:[image('ok','https://example.org/ok.png'),image('han','https://example.org/图.png')]};
  const client={origin},edition={title:'Example',summary:'Summary',bodyMarkdown,media:[],metadata:{notebook,notebookBodyHash:protocol.hash(bodyMarkdown)}};
  const imported=await prepareEditionMedia({edition,home,directory,client,workspaceId,fetchBytes});
  assert.deepEqual(calls,[]);
  assert.equal(imported.media.length,1);
  // An address written with raw Chinese characters is replaced too, in the body and in the notebook.
  assert.doesNotMatch(imported.bodyMarkdown,/example\.org/);
  assert.ok(imported.metadata.notebook.blocks.every(block=>block.text.startsWith(origin+'/api/rssd/v1/media/')));
  for(const [name,refused] of [['blocked',true],['gone',true],['page',true],['busy',false],['limited',false],['slow',false],['expired',true],['proxied',false]]){
    const failing={...edition,bodyMarkdown:'正文。\n\n![图](https://example.org/'+name+'.png)'};
    await assert.rejects(prepareEditionMedia({edition:failing,home,directory,client,workspaceId,fetchBytes}),error=>error.refused===refused&&error.message.endsWith('：https://example.org/'+name+'.png'),name);
  }
});

test('an isolated acceptance run fetches nothing before the import',async t=>{
  const {home,directory}=await job(t),{calls,fetchBytes}=host(),before=process.env.RSSD_ISOLATED_ACCEPTANCE;
  process.env.RSSD_ISOLATED_ACCEPTANCE='1';
  t.after(()=>{if(before===undefined)delete process.env.RSSD_ISOLATED_ACCEPTANCE;else process.env.RSSD_ISOLATED_ACCEPTANCE=before;});
  assert.deepEqual(await checkNotebookPictures({notebook:{blocks:[image('blocked','https://example.org/blocked.png')]},home,directory,origin,workspaceId,fetchBytes}),[]);
  assert.deepEqual(calls,[]);
});

test('a refused result is set aside with its output, its evidence and its notebook repair record',async t=>{
  const {directory}=await job(t),raw='{"version":2}',tag=protocol.hash(raw).slice(0,16);
  await writeFile(join(directory,'en.agent-output.txt'),raw);
  await writeFile(join(directory,'en.generation-evidence.json'),'{"outputSha256":"'+protocol.hash(raw)+'"}');
  await writeFile(join(directory,'en.normalization.json'),'{"version":1}');
  await writeFile(join(directory,'en.result.json'),'{"title":"Example"}');
  const issues=['图片无法导入：图片服务响应 403：https://example.org/blocked.png'];
  const record=await setAsideRefusedEdition({directory,locale:'en',demandId:'demand-1',generation:2,issues});
  assert.deepEqual(record,{version:1,kind:REJECTED_OUTPUT_KIND,locale:'en',demandId:'demand-1',generation:2,outputSha256:protocol.hash(raw),issues,
    output:'en.agent-output.rejected-'+tag+'.txt',evidence:'en.generation-evidence.rejected-'+tag+'.json',result:'en.result.rejected-'+tag+'.json',normalization:'en.normalization.rejected-'+tag+'.json'});
  assert.deepEqual((await readdir(directory)).sort(),['en.agent-output.rejected-'+tag+'.txt','en.generation-evidence.rejected-'+tag+'.json','en.normalization.rejected-'+tag+'.json','en.rejected-output-'+tag+'.json','en.result.rejected-'+tag+'.json'].sort());
  assert.deepEqual(JSON.parse(await readFile(join(directory,'en.rejected-output-'+tag+'.json'),'utf8')),record);
  // A result whose output is already set aside moves under its own tag.
  const result='{"title":"Again"}',own=protocol.hash(result).slice(0,16);
  await writeFile(join(directory,'en.result.json'),result);
  const alone=await setAsideRefusedEdition({directory,locale:'en',demandId:'demand-1',generation:2,issues});
  assert.equal(alone.result,'en.result.rejected-'+own+'.json');
  assert.equal(await readFile(join(directory,alone.result),'utf8'),result);
  assert.deepEqual(JSON.parse(await readFile(join(directory,'en.rejected-output-'+own+'.json'),'utf8')),alone);
});
