// A writer's turn can end without a stop reason after its whole answer has arrived. In the Grok writing wave Grok
// Build ran past the 30-minute limit with a complete article in hand, and the producer kept the output without
// generation evidence, so every --resume stopped on it. A writer can also exit, or answer the prompt with an error,
// after its last chunk. The producer now uses such an output when it passes every check, and records evidence that
// names how the turn ended. Anything else fails without evidence, and --resume sets it aside. The producer also puts
// what the notebook check refuses back to the writer in the same session, instead of signing an output that only
// fails after the session.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import protocol from '../contracts/rssd-v1.cjs';
import writingDefaults from '../contracts/writing-defaults-v1.cjs';
import {buildWritingDefaultsCatalog,resolveWritingDefaults} from '../contracts/writing-defaults.mjs';
import {DELIVERY_REPAIR_TURNS,TURN_END_CODES,produceCenterEdition} from '../desktop/scripts/agent/center-producer.mjs';
import {recoverPersistedCenterEdition} from '../scripts/rssd-center-generation-evidence.mjs';

const origin='https://center.example';
const claim={id:'demand-turn-end',generation:1,kind:'write',workspaceId:'xsime',sectionId:'input-skins',workerId:'device-1',title:'深色候选窗主题',payload:{brief:'',policy:{}}};
const baseline=resolveWritingDefaults(buildWritingDefaultsCatalog({source:{repository:'scholay-rssd/rssd',commit:'a'.repeat(40),files:[{path:'contracts/writing-defaults.mjs',sha256:'b'.repeat(64)}]}}),'xsime','input-skins');
const frozen={version:3,demandId:claim.id,generation:claim.generation,scope:{workspaceId:'xsime',sectionId:'input-skins'},policyVersion:'v',policyHash:'c'.repeat(64),defaults:writingDefaults.compose(baseline),skills:baseline.skills,references:baseline.references};
const snapshot={...frozen,snapshotHash:protocol.hash(frozen)};

const picture={id:'shot',type:'image',state:'ready',text:'https://example.org/skin.png',alt:'深色候选窗显示五个候选词和一行拼音预编辑文字',sourceIds:[]};
const caption={id:'shot-caption',type:'annotation',role:'caption',targetId:'shot',state:'ready',text:'图：深色候选窗。Someone，[skin repo](https://example.org/skin)',sourceIds:[]};
const article=({blocks=[picture,caption],internalNotes={}}={})=>JSON.stringify({version:2,kind:'article',title:'深色候选窗主题',summary:'这个主题把候选窗改成深色。',skills:[],fields:{},groups:[],blocks:[{id:'body',type:'paragraph',state:'ready',text:'这个主题把候选窗改成深色，预编辑行放在候选词上方。',sourceIds:[]},...blocks],sources:[],blockNotes:{},internalNotes});
const good=article();
const noPicture=article({blocks:[]});
// Two outputs refused in the wave: private notes wrapped in one more `notes` object.
const wrappedNotes=article({internalNotes:{notes:{writing:'按选题写。'}}});

// A writer that answers the nth prompt with replies[n] (the last one after that). A reply is its text, or
// {text, end, late}: end is end_turn (default), hang (never answers the prompt), exit (the process exits) or error (a
// JSON-RPC error after the text); late is streamed when the producer cancels the turn.
async function job(t,replies,{timeoutMs=1500}={}){
  const directory=await mkdtemp(join(tmpdir(),'rssd-turn-end-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const script=join(directory,'writer.cjs'),log=join(directory,'prompts.jsonl'),cancels=join(directory,'cancels.log'),file=join(directory,'replies.json');
  await writeFile(file,JSON.stringify(replies));
  await writeFile(join(directory,'writing-skills.json'),JSON.stringify(snapshot));
  await writeFile(script,`
  const fs=require('node:fs'),{createInterface}=require('node:readline');const replies=JSON.parse(fs.readFileSync(${JSON.stringify(file)},'utf8'));let n=0,late=null;
  const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
  const chunk=text=>send({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
  createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
   if(m.method==='initialize')send({id:m.id,result:{protocolVersion:1}});
   if(m.method==='session/new')send({id:m.id,result:{sessionId:'s'}});
   if(m.method==='session/cancel'){fs.appendFileSync(${JSON.stringify(cancels)},'cancel\\n');if(late)chunk(late);}
   if(m.method==='session/prompt'){fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(m.params.prompt[0].text)+'\\n');
    const reply=replies[Math.min(n++,replies.length-1)],{text,end='end_turn'}=typeof reply==='string'?{text:reply}:reply;
    chunk(text);late=reply.late||null;
    if(end==='end_turn')send({id:m.id,result:{stopReason:'end_turn'}});
    if(end==='error')send({id:m.id,error:{code:-32603,message:'Rate limited'}});
    if(end==='exit')setTimeout(()=>process.exit(0),200);
   }
  });`);
  const events=[];
  const run=()=>produceCenterEdition({claim,locale:'zh-CN',workId:'work-turn-end',directory,home:directory,agentId:'fixture',origin,onEvent:event=>events.push(event),writingPolicy:{version:'v',instructions:'i'}},
    {registry:{launch:async()=>({command:process.execPath,args:[script],env:{}})},skillSnapshot:async()=>snapshot,timeoutMs});
  const prompts=async()=>(await readFile(log,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  const cancelled=async()=>{try{return (await readFile(cancels,'utf8')).trim().split('\n').length;}catch{return 0;}};
  const evidence=async()=>JSON.parse(await readFile(join(directory,'zh-CN.generation-evidence.json'),'utf8'));
  const hasEvidence=async()=>(await readdir(directory)).includes('zh-CN.generation-evidence.json');
  const saved=()=>readFile(join(directory,'zh-CN.agent-output.txt'),'utf8');
  return {directory,events,run,prompts,cancelled,evidence,hasEvidence,saved};
}
const recover=directory=>recoverPersistedCenterEdition({directory,locale:'zh-CN',origin,workspaceId:claim.workspaceId,sectionId:claim.sectionId,agentId:'fixture',demandId:claim.id,generation:claim.generation,workerId:claim.workerId});
const turnEnds=events=>events.filter(event=>event.type==='turn_ended_early');

test('a writer that times out after its whole answer has arrived: the output is used, and its evidence says so',async t=>{
  const {directory,events,run,prompts,cancelled,evidence,saved}=await job(t,[{text:good,end:'hang',late:'\n以上是全文。'}]);
  const edition=await run();
  assert.match(edition.bodyMarkdown,/!\[深色候选窗显示五个候选词和一行拼音预编辑文字\]\(https:\/\/example\.org\/skin\.png\)/);
  assert.equal(edition.metadata.notebook.modelSignatures.at(-1).status,'completed');
  assert.equal((await prompts()).length,1);
  // The writer is told to stop, and what it sends after the cut changes nothing that was checked, saved or signed.
  assert.equal(await cancelled(),1);
  assert.equal(await saved(),good);
  const record=await evidence();
  assert.equal(record.outputSha256,protocol.hash(good));assert.equal(record.turnEnd,'acp_timeout');
  assert.deepEqual(turnEnds(events),[{type:'turn_ended_early',locale:'zh-CN',turnEnd:'acp_timeout'}]);
  // Should the worker stop after this, --resume recovers the same edition from that evidence.
  const resumed=await recover(directory);
  assert.equal(resumed.recovered,true);assert.equal(resumed.edition.bodyMarkdown,edition.bodyMarkdown);
});

test('a writer that exits or answers with an error after its whole answer has arrived: the output is used too',async t=>{
  assert.deepEqual(TURN_END_CODES,['acp_timeout','acp_exited','acp_rpc']);
  for(const [end,code] of [['exit','acp_exited'],['error','acp_rpc']]){
    const {events,run,evidence}=await job(t,[{text:good,end}]);
    assert.match((await run()).bodyMarkdown,/example\.org\/skin\.png/,end);
    assert.equal((await evidence()).turnEnd,code,end);
    assert.deepEqual(turnEnds(events).map(event=>event.turnEnd),[code],end);
  }
});

test('a repair turn that times out after the corrected answer has arrived is used',async t=>{
  const {run,prompts,evidence,saved}=await job(t,[noPicture,{text:good,end:'hang'}]);
  assert.match((await run()).bodyMarkdown,/example\.org\/skin\.png/);
  const [,repair,...rest]=await prompts();
  assert.match(repair,/正文图片少于本栏要求的 1 张/);assert.equal(rest.length,0);
  assert.equal(await saved(),good);assert.equal((await evidence()).turnEnd,'acp_timeout');
});

test('a turn cut short with an incomplete or refused answer fails without evidence and no repair turn; --resume sets it aside',async t=>{
  const partial=await job(t,[{text:good.slice(0,200),end:'hang'}]);
  await assert.rejects(partial.run(),{code:'acp_timeout'});
  assert.equal((await partial.prompts()).length,1);assert.equal(await partial.hasEvidence(),false);
  assert.equal(await partial.saved(),good.slice(0,200));
  const unreadable=await recover(partial.directory);
  assert.equal(unreadable.edition,null);assert.match(unreadable.rejected.issues.join(),/不是可解析的结果/);
  // A session whose turn never ended cannot take a repair prompt, so a refused answer is not put back.
  const refused=await job(t,[{text:noPicture,end:'hang'}]);
  await assert.rejects(refused.run(),{code:'acp_timeout'});
  assert.equal((await refused.prompts()).length,1);assert.equal(await refused.hasEvidence(),false);
  assert.deepEqual((await recover(refused.directory)).rejected.issues,['正文图片少于本栏要求的 1 张']);
  assert.deepEqual(await recover(refused.directory),{edition:null,recovered:false});
});

test('what the notebook check refuses goes back to the writer in the same session',async t=>{
  const {events,run,prompts,evidence}=await job(t,[wrappedNotes,good]);
  assert.match((await run()).bodyMarkdown,/example\.org\/skin\.png/);
  const [,repair]=await prompts();
  assert.match(repair,/结构不符合交付格式：internalNotes：内部备注字段无效：notes/);assert.match(repair,/从头完整输出最终 JSON 对象/);
  assert.deepEqual(events.filter(event=>event.type==='delivery_repair').map(event=>event.issues),[['结构不符合交付格式：internalNotes：内部备注字段无效：notes']]);
  assert.equal((await evidence()).outputSha256,protocol.hash(good));
});

test('a notebook the writer leaves broken keeps its evidence, and --resume sets it aside with that evidence',async t=>{
  const {directory,run,prompts,evidence}=await job(t,[wrappedNotes]);
  await assert.rejects(run(),/内部备注字段无效：notes/);
  assert.equal((await prompts()).length,1+DELIVERY_REPAIR_TURNS);
  const record=await evidence();assert.equal(record.outputSha256,protocol.hash(wrappedNotes));assert.equal(record.turnEnd,undefined);
  // Before, every resume failed here with 无法按原证明解析 in about a second.
  const resumed=await recover(directory);
  assert.equal(resumed.edition,null);assert.match(resumed.rejected.issues[0],/^保留的模型输出无法按原证明解析：internalNotes：内部备注字段无效：notes/);
  assert.deepEqual(JSON.parse(await readFile(join(directory,resumed.rejected.evidence),'utf8')),record);
  assert.deepEqual(await recover(directory),{edition:null,recovered:false});
});
