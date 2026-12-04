// One receiver process serving a group of sites: requests, credentials, builds,
// failures and replicas stay per site, and a rebuild picks one site of the group.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {profiles} from '../scripts/site-config.mjs';
import {sectionsForSite} from '../contracts/site-sections.mjs';
import p from '../contracts/rssd-v1.cjs';
const artifact=resolve(process.env.RSSD_RECEIVER_ARTIFACT_DIR||'.');
const {createReceiver}=await import(pathToFileURL(join(artifact,'receiver/server.mjs')));
const {rebuildSite}=await import(pathToFileURL(join(artifact,'receiver/rebuild-site.mjs')));

const ids=['metho','legis'];
async function group(t,build){
  const dir=await mkdtemp(join(tmpdir(),'rssd-receiver-group-'));
  const sites=ids.map(id=>({...profiles.find(s=>s.id===id),origin:'http://127.0.0.1:9',languages:['zh-CN','en']}));
  const tokens=Object.fromEntries(ids.map(id=>[id,'fixture-only-'+id+'-token-not-real-1234567890']));
  const config={home:join(dir,'state'),source:artifact,sites:sites.map(site=>({site,publicRoot:join(dir,'public',site.id),tokenHash:p.hash(tokens[site.id])}))};
  const receiver=await createReceiver({config,build});
  t.after(async()=>{await receiver.app.close().catch(()=>{});await rm(dir,{recursive:true,force:true});});
  const article=(site,id)=>({version:1,requestId:id,siteId:site.id,workspaceId:site.spaceId,sectionId:sectionsForSite(site)[0].id,workId:'work-'+id,locale:'en',revision:1,contentHash:'a'.repeat(64),route:'/en/news/'+id+'/',content:{locale:'en',title:'Article '+id,bodyMarkdown:'Body of '+id+'.',metadata:{date:'2026-12-04'}}});
  const url=(id,rest='')=>'/api/rssd-receiver/v1/sites/'+id+rest,auth=id=>({authorization:'Bearer '+tokens[id]});
  const submit=async(site,id)=>{const r=await receiver.app.inject({method:'POST',url:url(site.id,'/submissions'),headers:auth(site.id),payload:article(site,id)});assert.equal(r.statusCode,200,r.body);return r.json();};
  const receipt=async(siteId,id)=>(await receiver.app.inject({url:url(siteId,'/submissions/'+id),headers:auth(siteId)})).json();
  return {dir,config,receiver,sites,url,auth,submit,receipt};
}

test('a receiver group keeps credentials, queues and failed builds per site',async t=>{
  const built=[];
  const {receiver,sites:[metho,legis],url,auth,submit,receipt}=await group(t,async({job,site})=>{
    built.push(site.id+':'+job.batch.map(item=>item.id).join(','));
    if(site.id==='metho')throw Error('Simulated broken metho build');
    return {release:'release-'+site.id};
  });
  // A site's token opens only that site.
  assert.equal((await receiver.app.inject({url:url('legis','/status'),headers:auth('metho')})).statusCode,401);
  assert.equal((await receiver.app.inject({url:url('metho','/status'),headers:auth('legis')})).statusCode,401);
  assert.equal((await receiver.app.inject({url:url('legis','/status'),headers:auth('legis')})).statusCode,200);
  assert.equal((await receiver.app.inject({url:url('unknown','/status'),headers:auth('legis')})).statusCode,401);
  await submit(metho,'m1');await submit(legis,'l1');
  // Each site's request lives in its own store.
  assert.equal(receiver.sites.get('metho').store.receipt('m1').state,'queued');
  assert.throws(()=>receiver.sites.get('legis').store.receipt('m1'));
  await receiver.tick();
  assert.deepEqual(built,['metho:m1','legis:l1']);
  // metho's failure does not fail legis.
  assert.equal((await receipt('metho','m1')).state,'failed');
  const ok=await receipt('legis','l1');assert.equal(ok.state,'success',ok.error);assert.equal(ok.release,'release-legis');
});

test('replicas keep running while a site of the group is building',async t=>{
  let finish;const blocked=new Promise(r=>{finish=r;});let started;const building=new Promise(r=>{started=r;});
  const {receiver,sites:[metho],submit}=await group(t,async()=>{started();await blocked;return {release:'release-slow'};});
  const replicated=[];for(const id of ids)receiver.sites.get(id).guestbook={tick:async()=>{replicated.push(id);}};
  await submit(metho,'slow');
  const build=receiver.buildTick();await building;
  await receiver.mirrorTick();
  assert.deepEqual(replicated.sort(),[...ids].sort());
  finish();await build;
  assert.equal(receiver.sites.get('metho').store.receipt('slow').state,'success');
});

test('rebuild-site selects one site from a group configuration',async t=>{
  const {receiver,config,sites:[metho,legis],submit}=await group(t,async({site})=>({release:'first-'+site.id}));
  await submit(metho,'m1');await submit(legis,'l1');await receiver.tick();
  await receiver.app.close();
  const rebuilt=[];
  const result=await rebuildSite({config,siteId:'legis',jobTag:'switch-test',build:async({job,site})=>{rebuilt.push(site.id+':'+job.id+':'+job.packet.requestId);return {release:'rebuilt-'+site.id};}});
  assert.deepEqual(result,{site:'legis',release:'rebuilt-legis'});
  assert.deepEqual(rebuilt,['legis:switch-test-legis:l1']);
  await assert.rejects(rebuildSite({config,siteId:'pets',jobTag:'switch-test',build:async()=>({release:'x'})}),/not in this receiver configuration/);
  await assert.rejects(rebuildSite({config,siteId:'legis',jobTag:'bad tag/..',build:async()=>({release:'x'})}),/Invalid job tag/);
});
