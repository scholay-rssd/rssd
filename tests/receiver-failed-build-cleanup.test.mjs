import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readdir,rm,utimes,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildAndActivate,removeStaleStages,STALE_STAGE_MS} from '../receiver/build.mjs';

const site={id:'example',origin:'https://example.test',sections:[],columns:['',''],author:'Example'};
const job={id:'job-1',batch:[],packets:[],packet:{}};

async function folder(t){
  const base=await mkdtemp(join(tmpdir(),'rssd-failed-build-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  await mkdir(join(base,'releases'),{recursive:true});
  return base;
}
async function stage(releases,name,ageMs){
  const path=join(releases,name);await mkdir(path);await writeFile(join(path,'index.html'),'partial');
  const when=new Date(Date.now()-ageMs);await utimes(path,when,when);
}

test('a failed build removes its unfinished folder', async t=>{
  const base=await folder(t);
  const render=async({target})=>{await writeFile(join(target,'index.html'),'half a site');throw Error('Simulated render crash');};
  await assert.rejects(buildAndActivate({job,site,base,baseline:{},render}),/Simulated render crash/);
  assert.deepEqual(await readdir(join(base,'releases')),[]);
});

test('a build sweeps folders left by a killed receiver and keeps recent ones', async t=>{
  const base=await folder(t),releases=join(base,'releases');
  await stage(releases,'.building-old',STALE_STAGE_MS+60_000);
  await stage(releases,'.building-recent',60_000);
  await mkdir(join(releases,'admin-kept'));
  const when=new Date(Date.now()-10*STALE_STAGE_MS);await utimes(join(releases,'admin-kept'),when,when);
  const render=async()=>{throw Error('Simulated render crash');};
  await assert.rejects(buildAndActivate({job,site,base,baseline:{},render}),/Simulated render crash/);
  assert.deepEqual((await readdir(releases)).sort(),['.building-recent','admin-kept']);
});

test('the sweep ignores other names and a missing releases folder', async t=>{
  const base=await folder(t),releases=join(base,'releases');
  await stage(releases,'.building-../x'.replace('/','_'),STALE_STAGE_MS*2);
  await writeFile(join(releases,'.building-file'),'not a folder');
  assert.deepEqual(await removeStaleStages(releases),[]);
  assert.deepEqual(await removeStaleStages(join(base,'absent')),[]);
});
