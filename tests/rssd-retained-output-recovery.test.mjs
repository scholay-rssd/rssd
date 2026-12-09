// In the Grok writing wave two kinds of retained writer output failed every --resume within about a second, and the
// supervisor skipped the order after three attempts:
// - 缺少生成证明: a complete output kept without generation evidence, when a turn timed out after the whole answer;
// - 无法按原证明解析: an output with evidence that cannot be read under it, because it never parsed in its session or
//   its notebook breaks the format. Most never-parsed outputs were a cut answer followed by the whole answer again;
//   the reader now takes the last copy of such a reply (rssd#241), and resume recovers them instead.
// Resume now sets either aside, with its evidence when it has some, and the same generation writes the locale again.
// Evidence of another job, or for other bytes, still stops before anything is moved.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import protocol from '../contracts/rssd-v1.cjs';
import {buildWritingDefaultsCatalog,resolveWritingDefaults} from '../contracts/writing-defaults.mjs';
import {CenterError} from '../scripts/rssd-center-client.mjs';
import {GENERATION_UNRECOVERABLE,MISSING_EVIDENCE_ISSUE,REJECTED_OUTPUT_KIND,persistGenerationEvidence,recoverPersistedCenterEdition} from '../scripts/rssd-center-generation-evidence.mjs';
import {runProductionTurn} from '../scripts/rssd-production-worker.mjs';

const context={origin:'https://center.example',workspaceId:'metho',sectionId:'methods',agentId:'cursor',demandId:'demand-retained',generation:1,workerId:'device-1'};
const signature={runId:'run-retained',agentId:'cursor',agentName:'Cursor',startedAt:'2026-12-07T23:00:00Z',completedAt:'2026-12-07T23:20:00Z',action:'write',status:'completed',modelId:'auto',modelName:'Auto'};
const baseline=resolveWritingDefaults(buildWritingDefaultsCatalog({source:{repository:'scholay-rssd/rssd',commit:'a'.repeat(40),files:[{path:'contracts/writing-defaults.mjs',sha256:'b'.repeat(64)}]}}),'metho','methods');
const snapshotFor=({demandId,generation})=>{const body={version:3,demandId,generation,scope:{workspaceId:'metho',sectionId:'methods'},policyVersion:'fixture',policyHash:'c'.repeat(64),defaults:{baseline},skills:baseline.skills,references:baseline.references};return {...body,snapshotHash:protocol.hash(body)};};

const image={id:'figure',type:'image',state:'ready',text:'https://example.org/figure.png',alt:'白底折线图展示三组样本在十二周内的均值变化趋势',sourceIds:[]};
const caption=text=>({id:'figure-caption',type:'annotation',role:'caption',targetId:'figure',state:'ready',text,sourceIds:[]});
const output=({captionText='Figure: Mean change by group. A team, [Example](https://example.org/figure)',blocks=[],...notebook}={})=>JSON.stringify({version:2,kind:'article',title:'Example',summary:'Summary',skills:[],fields:{},groups:[],
  blocks:[{id:'body',type:'paragraph',state:'ready',text:'Public body.',sourceIds:[]},...blocks,image,caption(captionText)],sources:[],blockNotes:{},internalNotes:{},...notebook});
const valid=output();
const brokenCaption=output({captionText:'Figure: Mean change by group. A team, [Example](https://example.org/figure), CC BY 4.0'});
// The writer began the object, was cut off, and wrote the whole object again in the same turn: read from its last copy.
const rewritten='我先核对资料。'+valid.slice(0,120)+valid;
// The writer wrote the whole object, began it again and was cut off: the last copy is incomplete, so it never parses.
const restarted='我先核对资料。'+valid+valid.slice(0,120);

async function job(t,{raw,evidence=false,snapshot=true,evidenceFor={}}={}){
  const directory=await mkdtemp(join(tmpdir(),'rssd-retained-output-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  if(snapshot)await writeFile(join(directory,'writing-skills.json'),JSON.stringify(snapshotFor(context)));
  await writeFile(join(directory,'en.agent-output.txt'),raw);
  if(evidence)await persistGenerationEvidence({directory,locale:'en',output:raw,signature,...context,...evidenceFor});
  return directory;
}
const recover=directory=>recoverPersistedCenterEdition({directory,locale:'en',...context});
const tagOf=raw=>protocol.hash(raw).slice(0,16);
const names=async directory=>(await readdir(directory)).sort();

// The common end of every set-aside: bytes and record kept, nothing active left, and the next resume writes again.
async function assertSetAside(directory,result,raw,{evidence}){
  const tag=tagOf(raw);
  assert.equal(result.edition,null);assert.equal(result.recovered,false);
  assert.equal(result.rejected.kind,REJECTED_OUTPUT_KIND);assert.equal(result.rejected.outputSha256,protocol.hash(raw));
  assert.equal(result.rejected.output,'en.agent-output.rejected-'+tag+'.txt');
  assert.equal(await readFile(join(directory,result.rejected.output),'utf8'),raw);
  assert.deepEqual(JSON.parse(await readFile(join(directory,'en.rejected-output-'+tag+'.json'),'utf8')),result.rejected);
  if(evidence){
    // The evidence moves with the bytes it binds and still matches them.
    assert.equal(result.rejected.evidence,'en.generation-evidence.rejected-'+tag+'.json');
    assert.equal(JSON.parse(await readFile(join(directory,result.rejected.evidence),'utf8')).outputSha256,protocol.hash(raw));
  }else assert.equal(result.rejected.evidence,undefined);
  assert.ok(!(await names(directory)).some(name=>name==='en.agent-output.txt'||name==='en.generation-evidence.json'||name==='en.normalization.json'));
  assert.deepEqual(await recover(directory),{edition:null,recovered:false});
}

test('a complete output that passes the frozen rules but has no evidence is set aside, and the locale is written again',async t=>{
  const directory=await job(t,{raw:valid});
  const result=await recover(directory);
  assert.deepEqual(result.rejected.issues,[MISSING_EVIDENCE_ISSUE]);
  assert.equal(result.rejected.writingSkillSnapshotHash,snapshotFor(context).snapshotHash);
  await assertSetAside(directory,result,valid,{evidence:false});
});

test('an output that wrote its answer again after a cut is recovered from its last copy, as the whole answer would be',async t=>{
  const plain=await recover(await job(t,{raw:valid,evidence:true}));
  const directory=await job(t,{raw:rewritten,evidence:true}),before=await names(directory);
  const result=await recover(directory);
  assert.equal(result.recovered,true);assert.equal(result.rejected,undefined);
  assert.deepEqual(result.edition,plain.edition);
  assert.equal(result.evidence.outputSha256,protocol.hash(rewritten));
  assert.deepEqual(await names(directory),before);
});

test('an output that never parsed is set aside together with its evidence',async t=>{
  const directory=await job(t,{raw:restarted,evidence:true});
  const result=await recover(directory);
  assert.match(result.rejected.issues[0],/^保留的模型输出无法按原证明解析：智能体没有返回完整的文章 JSON/);
  await assertSetAside(directory,result,restarted,{evidence:true});
});

test('an output whose notebook breaks the format is set aside together with its evidence',async t=>{
  for(const [raw,finding] of [
    [output({internalNotes:{notes:{writing:'按选题写。'}}}),/internalNotes：内部备注字段无效：notes/],
    [output({blocks:[{id:'part',type:'heading',state:'ready',text:'方法',sourceIds:[]}]}),/blocks\.1\.level：标题级数须为 1–6/],
  ]){
    const directory=await job(t,{raw,evidence:true});
    const result=await recover(directory);
    assert.match(result.rejected.issues[0],finding);
    await assertSetAside(directory,result,raw,{evidence:true});
  }
});

test('an output signed before the rules were checked first, which breaks them, is set aside together with its evidence',async t=>{
  const directory=await job(t,{raw:brokenCaption,evidence:true});
  const result=await recover(directory);
  assert.match(result.rejected.issues.join(),/图注只能写一句图题/);
  await assertSetAside(directory,result,brokenCaption,{evidence:true});
  // Without the frozen rules there is nothing to check it against, and it is recovered as before.
  const unchecked=await job(t,{raw:brokenCaption,evidence:true,snapshot:false});
  assert.equal((await recover(unchecked)).recovered,true);
});

test('evidence of another job, or for other bytes, still stops before anything is set aside',async t=>{
  for(const [label,options] of [
    ['evidence of another demand',{raw:restarted,evidence:true,evidenceFor:{demandId:'demand-other'}}],
    ['evidence of another worker',{raw:restarted,evidence:true,evidenceFor:{workerId:'device-other'}}],
  ]){
    const directory=await job(t,options),before=await names(directory);
    await assert.rejects(recover(directory),{code:GENERATION_UNRECOVERABLE},label);
    assert.deepEqual(await names(directory),before,label);
  }
  const directory=await job(t,{raw:valid,evidence:true});
  await writeFile(join(directory,'en.agent-output.txt'),restarted);
  await assert.rejects(recover(directory),{code:GENERATION_UNRECOVERABLE,message:/与生成证明不一致/});
  assert.equal(await readFile(join(directory,'en.agent-output.txt'),'utf8'),restarted);
});

test('a set-aside that stopped before it moved the output completes on the next resume',async t=>{
  const directory=await job(t,{raw:restarted,evidence:true});
  const first=await recover(directory);
  // As if the device stopped after the record was written and the evidence moved.
  await rename(join(directory,first.rejected.output),join(directory,'en.agent-output.txt'));
  const again=await recover(directory);
  assert.deepEqual(again.rejected,first.rejected);
  await assertSetAside(directory,again,restarted,{evidence:true});
});

async function worker(t){
  const home=await mkdtemp(join(tmpdir(),'rssd-retained-worker-'));t.after(()=>rm(home,{recursive:true,force:true}));
  const task={id:context.demandId,generation:context.generation,workspaceId:'metho',sectionId:'methods',state:'claimed',title:'Example',kind:'write',claimToken:'claim-retained',workerId:context.workerId,payload:{requiredLocales:['en'],submittedLocales:[],policy:{version:1,targets:[]}}};
  const receipts=new Map(),packets=[];
  const client={origin:context.origin,activeClaim:async()=>task,claim:async()=>task,
    work:async()=>{throw new CenterError('Not found',{status:404});},heartbeat:async()=>{},
    changeDemand:async(id,action)=>{task.state=action.action==='resume'?'claimed':action.action;},
    submission:async id=>{if(receipts.has(id))return receipts.get(id);throw new CenterError('Not found',{status:404});},
    submit:async packet=>{packets.push(packet);task.payload.submittedLocales.push(...packet.editions.map(e=>e.locale));const result={status:'accepted',requestId:packet.requestId,workId:packet.workId,workspaceId:packet.workspaceId,publicationIds:[],demandState:'completed',editions:packet.editions.map(e=>({locale:e.locale,revision:1,hash:protocol.hash(e)}))};receipts.set(packet.requestId,result);return result;}};
  return {home,client,packets,directory:join(home,'jobs',protocol.hash(task.id+':'+task.generation))};
}

test('--resume writes the locale again instead of failing on a retained output',async t=>{
  for(const [label,raw,evidence,issue] of [
    ['缺少生成证明',valid,false,MISSING_EVIDENCE_ISSUE],
    ['无法按原证明解析',restarted,true,/^保留的模型输出无法按原证明解析/],
  ]){
    const {home,client,packets,directory}=await worker(t),events=[];let produced=0;
    // The first run keeps the output the way the producer did before, and stops on the turn's timeout.
    const producer=async({claim,locale,directory,origin})=>{
      if(++produced>1)return {title:'Example',bodyMarkdown:'Public body written again.',summary:'Summary'};
      await writeFile(join(directory,'writing-skills.json'),JSON.stringify(snapshotFor({demandId:claim.id,generation:claim.generation})));
      await writeFile(join(directory,locale+'.agent-output.txt'),raw);
      if(evidence)await persistGenerationEvidence({directory,locale,sectionId:claim.sectionId,origin,workspaceId:claim.workspaceId,output:raw,signature,agentId:'cursor',demandId:claim.id,generation:claim.generation,workerId:claim.workerId});
      throw Object.assign(Error('智能体执行超时，已有输出保留在设备上'),{code:'acp_timeout'});
    };
    const options={client,home,producer,agentId:'cursor',workspaceIds:['metho'],sectionIds:['methods'],onEvent:event=>events.push(event)};
    await assert.rejects(runProductionTurn(options),/智能体执行超时/,label);
    const result=await runProductionTurn({...options,resume:true});
    assert.equal(result.state,'accepted',label);assert.equal(produced,2,label);
    assert.equal(packets.length,1,label);assert.equal(packets[0].editions[0].bodyMarkdown,'Public body written again.',label);
    const rejected=events.filter(event=>event.type==='output_rejected');
    assert.equal(rejected.length,1,label);assert.equal(rejected[0].outputSha256,protocol.hash(raw),label);
    if(typeof issue==='string')assert.deepEqual(rejected[0].issues,[issue],label);else assert.match(rejected[0].issues[0],issue,label);
    assert.equal(await readFile(join(directory,'en.agent-output.rejected-'+tagOf(raw)+'.txt'),'utf8'),raw,label);
  }
});

// After every other fix, the wave still skipped articles whose picture the host refused: the import failed after the
// session, and each resume imported the same stored result again. The worker now hands the producer a picture check
// over the import's own host, and an import that a picture's host refuses for good sets the result aside.
test('a stored result whose picture its host refuses is set aside at the import, and resume writes the locale again',async t=>{
  const {home,client,packets,directory}=await worker(t),events=[],raw='{"version":2,"kind":"article"}';let produced=0,finding=null;
  const fetchPicture=async url=>{if(url.endsWith('/blocked.png'))throw Object.assign(Error('图片服务响应 403'),{status:403});throw Error('unexpected fetch '+url);};
  const producer=async({locale,directory,pictures})=>{
    finding??=await pictures.check({blocks:[{id:'chart',type:'image',state:'ready',text:'https://example.org/blocked.png'}]});
    if(++produced>1)return {title:'Example',bodyMarkdown:'Public body written again.',summary:'Summary'};
    await writeFile(join(directory,locale+'.agent-output.txt'),raw);
    return {title:'Example',bodyMarkdown:'Public body.\n\n![A chart](https://example.org/blocked.png)',summary:'Summary'};
  };
  const options={client,home,producer,fetchPicture,agentId:'cursor',workspaceIds:['metho'],sectionIds:['methods'],onEvent:event=>events.push(event)};
  await assert.rejects(runProductionTurn(options),{message:'图片无法导入，稿件已放到一边，续写时重写本语言：图片服务响应 403：https://example.org/blocked.png'});
  // The producer's check runs over the same host, so the writer would have been told in its session.
  assert.match(finding[0],/（图片服务响应 403：https:\/\/example\.org\/blocked\.png）：chart$/);
  const tag=tagOf(raw),names=await readdir(directory);
  assert.ok(!names.includes('en.result.json')&&!names.includes('en.agent-output.txt'));
  assert.equal(await readFile(join(directory,'en.agent-output.rejected-'+tag+'.txt'),'utf8'),raw);
  const record=JSON.parse(await readFile(join(directory,'en.rejected-output-'+tag+'.json'),'utf8'));
  assert.equal(record.result,'en.result.rejected-'+tag+'.json');
  assert.match(JSON.parse(await readFile(join(directory,record.result),'utf8')).bodyMarkdown,/blocked\.png/);
  assert.deepEqual(events.filter(event=>event.type==='output_rejected').map(event=>[event.outputSha256,event.issues]),
    [[protocol.hash(raw),['图片无法导入：图片服务响应 403：https://example.org/blocked.png']]]);
  const result=await runProductionTurn({...options,resume:true});
  assert.equal(result.state,'accepted');assert.equal(produced,2);
  assert.equal(packets.length,1);assert.equal(packets[0].editions[0].bodyMarkdown,'Public body written again.');
});
