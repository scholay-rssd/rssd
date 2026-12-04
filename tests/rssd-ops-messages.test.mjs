import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,stat,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {opsCommand,requireOpsContract,OPS_ACTIONS} from '../scripts/rssd-ops-messages.mjs';

const contract={contracts:{opsMessages:{version:1,actions:['install_release','resume_demand','status_report']}},capabilities:{opsDispatch:true,opsReceive:true}};
function fakeClient(replies={}){
 const calls=[];
 return {calls,request:async(path,options={})=>{calls.push({path,...options});
  if(path==='/coordination/overview')return replies.overview??contract;
  const key=(options.method||'GET')+' '+path.split('?')[0],reply=replies[key];
  if(reply instanceof Error)throw reply;
  return typeof reply==='function'?reply(options):key in replies?reply:{};
 }};
}
async function home(t){const dir=await mkdtemp(join(tmpdir(),'rssd-ops-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;}
const run=async(client,dir,args)=>{const out=[];const result=await opsCommand({client,home:dir,args,emit:v=>out.push(v)});return {result,out};};

test('the CLI knows exactly the Center allowlist and refuses a Center without the contract',async t=>{
 assert.deepEqual(OPS_ACTIONS,contract.contracts.opsMessages.actions);
 const dir=await home(t);
 await assert.rejects(run(fakeClient({overview:{contracts:{}}}),dir,['list']),/does not offer operations messages/);
 await assert.rejects(requireOpsContract(fakeClient({overview:{contracts:{opsMessages:{version:0,actions:[]}}}})),/does not offer/);
 // help needs no Center at all.
 const {out}=await run({request:async()=>{throw Error('no network');}},dir,['help']);
 assert.ok(out[0].commands.some(c=>c.startsWith('ops next')));
});

test('send posts one allowlisted action with params from a file and prints the requestId for replay',async t=>{
 const dir=await home(t),params=join(dir,'install.json');
 await writeFile(params,JSON.stringify({commit:'a'.repeat(40),runId:1,artifactId:2,artifactName:'rssd-headless-linux-x64-'+'a'.repeat(40),zipSha256:'b'.repeat(64),expiresAt:'2026-12-18T04:37:31Z'}));
 const client=fakeClient({'POST /ops/messages':o=>({id:'ops-1',state:'queued',action:o.body.action})});
 const {result}=await run(client,dir,['send','--target','grok','--action','install_release','--params',params,'--request-id','req-1']);
 assert.equal(result.requestId,'req-1');assert.equal(result.message.id,'ops-1');
 const post=client.calls.find(c=>c.method==='POST');
 assert.equal(post.path,'/ops/messages');
 assert.deepEqual(post.body,{requestId:'req-1',targetWorkerId:'grok',action:'install_release',params:JSON.parse(await readFile(params,'utf8'))});
 await assert.rejects(run(client,dir,['send','--target','grok','--action','run_shell']),/Unsupported action run_shell/);
 await assert.rejects(run(client,dir,['send','--action','status_report']),/Usage/);
 const generated=await run(fakeClient(),dir,['send','--target','grok','--action','status_report','--expires','2026-12-05T00:00:00Z']);
 assert.match(generated.result.requestId,/^[0-9a-f-]{36}$/);
});

test('list, show and cancel pass their filters and ids through',async t=>{
 const dir=await home(t),client=fakeClient({'GET /ops/messages':[],'GET /ops/messages/ops-9':{id:'ops-9'},'POST /ops/messages/ops-9/cancel':{id:'ops-9',state:'cancelled'}});
 await run(client,dir,['list','--state','queued,delivered','--target','grok','--stale','--limit','5']);
 assert.equal(client.calls.at(-1).path,'/ops/messages?state=queued%2Cdelivered&targetWorkerId=grok&limit=5&stale=true');
 assert.equal((await run(client,dir,['show','ops-9'])).result.id,'ops-9');
 assert.equal((await run(client,dir,['cancel','ops-9'])).result.state,'cancelled');
 await assert.rejects(run(client,dir,['show','../etc']),/Invalid message id/);
});

test('next keeps the ack token in a private file, never in the output, and result uses and removes it',async t=>{
 const dir=await home(t);
 const empty=await run(fakeClient({'POST /ops/messages/next':null}),dir,['next']);
 assert.deepEqual(empty.out,[{message:null}]);
 const token='rssd_ops_ack_'+'t'.repeat(32);
 const client=fakeClient({'POST /ops/messages/next':{message:{id:'ops-7',action:'status_report',params:{}},ackToken:token},'POST /ops/messages/ops-7/result':o=>({id:'ops-7',state:o.body.state})});
 const taken=await run(client,dir,['next']);
 assert.equal(JSON.stringify(taken.out).includes(token),false);
 assert.equal(taken.result.message.id,'ops-7');
 const file=join(dir,'ops','ops-7.ack.json');
 assert.equal((await stat(file)).mode&0o777,0o600);
 assert.equal(JSON.parse(await readFile(file,'utf8')).ackToken,token);
 const report=join(dir,'report.json');await writeFile(report,JSON.stringify({release:'0.16.14-x',claims:[]}));
 await assert.rejects(run(client,dir,['result','ops-7','--state','finished']),/Usage/);
 const reported=await run(client,dir,['result','ops-7','--state','done','--file',report]);
 assert.equal(reported.result.state,'done');
 const post=client.calls.find(c=>c.path==='/ops/messages/ops-7/result');
 assert.deepEqual(post.body,{ackToken:token,state:'done',result:{release:'0.16.14-x',claims:[]}});
 assert.deepEqual(await readdir(join(dir,'ops')),[]);
 // Without a token file this device did not take the message.
 await assert.rejects(run(client,dir,['result','ops-7','--state','done']),/only the device that ran `ops next`/);
});

test('a failed report keeps the token file so the same report can be sent again',async t=>{
 const dir=await home(t),token='rssd_ops_ack_'+'u'.repeat(32);
 let fail=true;
 const client=fakeClient({'POST /ops/messages/next':{message:{id:'ops-8'},ackToken:token},'POST /ops/messages/ops-8/result':()=>{if(fail)throw Error('Center is unreachable; the original request is retained');return {id:'ops-8',state:'failed'};}});
 await run(client,dir,['next']);
 await assert.rejects(run(client,dir,['result','ops-8','--state','failed']),/unreachable/);
 assert.ok(await stat(join(dir,'ops','ops-8.ack.json')));
 fail=false;
 assert.equal((await run(client,dir,['result','ops-8','--state','failed'])).result.state,'failed');
});
