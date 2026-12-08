import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {GROK_WRITER_POLICY,REFUSED_TOOL_RETRIES,formatAcpProcessExit,gitRepositoryAbove,parseCenterEdition,produceCenterEdition,redactAcpText,refusedToolLabel,refusedToolPrompt} from '../desktop/scripts/agent/center-producer.mjs';
import {AgentRegistry,packageCommand} from '../desktop/scripts/agent/agent-registry.mjs';
import {editorialContract} from '../scripts/rssd-editorial-contract.mjs';
const mountedSkills={snapshotHash:'a'.repeat(64),skills:[{id:'site-writing',version:'fixture-v1',contentHash:'b'.repeat(64),content:'Fixture domain rules'}]};
const fakeSkillSnapshot=async()=>mountedSkills;

test('progress text before the final article JSON is retained separately from the article',()=>{
 const article={notebook:{version:2,kind:'article',title:'Fixture',skills:[],fields:{},sources:[],blocks:[{id:'body',type:'paragraph',state:'ready',text:'Article body',sourceIds:[]}]},metadata:{}};
 const preface='Warning: Model metadata for `gpt-6.1-terra` not found. Defaulting to fallback metadata; this can degrade performance and cause issues.\n\n我会核对官方资料，并区分正文与私有备注。';
 assert.match(parseCenterEdition(preface+JSON.stringify(article),{}).bodyMarkdown,/Article body/);
 assert.throws(()=>parseCenterEdition(preface+JSON.stringify(article)+'\nUnrelated trailing text',{}),/完整的文章 JSON/);
 assert.throws(()=>parseCenterEdition('unexpected {not-json}\n'+JSON.stringify(article),{}),/完整的文章 JSON/);
});

test('the production adapter negotiates ACP, freezes policy and denies mutation permissions',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'rssd-acp-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const script=join(directory,'fixture.cjs');
 await writeFile(script,`
 const {createInterface}=require('node:readline');
 const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');let prompt;
 createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
 if(m.method==='initialize'){if(m.params.clientCapabilities.terminal!==false)throw Error('terminal enabled');send({id:m.id,result:{protocolVersion:1}});}
 if(m.method==='session/new')send({id:m.id,result:{sessionId:'fixture'}});
 if(m.method==='session/prompt'){prompt=m;
 send({id:900,method:'session/request_permission',params:{sessionId:'fixture',toolCall:{kind:'edit'},options:[{kind:'allow_once',optionId:'yes'}]}});}
 if(m.id===900){if(m.result.outcome.outcome!=='cancelled')throw Error('write allowed');
 send({id:901,method:'session/request_permission',params:{sessionId:'fixture',toolCall:{kind:'search'},options:[{kind:'allow_once',optionId:'yes'}]}});}
 if(m.id===901){if(m.result.outcome.optionId!=='yes')throw Error('search denied');
 const value={notebook:{version:2,kind:'article',title:'Fixture article',skills:[],fields:{},sources:[{id:'s',title:'Evidence',url:'https://example.org/evidence',summary:'Evidence',acquiredVia:'web',reviewed:false}],blocks:[{id:'body',type:'paragraph',state:'ready',text:'Full researched body',sourceIds:['s']}],blockNotes:{body:{notes:{verification:'Private verification'}}}},metadata:{}};
 send({method:'session/update',params:{sessionId:'fixture',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify(value)}}}});
 send({id:prompt.id,result:{stopReason:'end_turn'}});}
 });
 `);
 const brief=editorialContract({siteId:'legis',contentMode:'documentation',editorialRules:['保留法域与现行有效日期']});
 const edition=await produceCenterEdition({directory,agentId:'fixture',locale:'en',claim:{title:'Synthetic task',payload:{brief,policy:{instructions:'Frozen section rules'}}},imageTranslationInstructions:'Fixture frozen per-image suffix',writingPolicy:{version:'frozen-v1',instructions:'Frozen common rules'}},{registry:{launch:async()=>({command:process.execPath,args:[script],env:{}})},skillSnapshot:fakeSkillSnapshot,timeoutMs:10000});
 assert.match(edition.bodyMarkdown,/Full researched body/);assert.doesNotMatch(edition.bodyMarkdown,/Private verification/);
 assert.match(edition.bodyMarkdown,/### References/);assert.doesNotMatch(edition.bodyMarkdown,/参考文献/);
 assert.equal(edition.metadata.notebook.blockNotes.body.notes.verification,'Private verification');
 assert.equal(edition.metadata.notebook.modelSignatures[0].agentId,'fixture');
 assert.equal(edition.metadata.notebook.modelSignatures[0].modelId,null);
 const prompt=await readFile(join(directory,'en.prompt.txt'),'utf8');assert.match(prompt,/frozen-v1/);assert.match(prompt,/Frozen common rules/);assert.match(prompt,/Frozen section rules/);assert.match(prompt,/技术文档/);assert.match(prompt,/保留法域与现行有效日期/);assert.match(prompt,/本次只生成 en 一种语言/);assert.match(prompt,/Fixture domain rules/);assert.match(prompt,/Fixture frozen per-image suffix/);assert.match(prompt,/不超过 120 字/);assert.match(prompt,/合法原作标题不得截断/);assert.equal(edition.metadata.notebook.modelSignatures[0].writingSkillSnapshotHash,mountedSkills.snapshotHash);
 assert.match(await readFile(join(directory,'en.agent-output.txt'),'utf8'),/Full researched body/);
});

test('pilot model mismatch stops before sending the writing prompt',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'rssd-acp-model-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const script=join(directory,'fixture.cjs'),marker=join(directory,'prompt-sent');
 await writeFile(script,`
 const fs=require('node:fs'),{createInterface}=require('node:readline');
 const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
 createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
 if(m.method==='initialize')send({id:m.id,result:{protocolVersion:1}});
 if(m.method==='session/new')send({id:m.id,result:{sessionId:'fixture',models:{currentModelId:'other-model'}}});
 if(m.method==='session/prompt')fs.writeFileSync(${JSON.stringify(marker)},'unexpected');
 });`);
 let checked=false;
 await assert.rejects(produceCenterEdition({directory,agentId:'codex',expectedModel:'gpt-6.1-terra',locale:'zh-CN',claim:{title:'Test',payload:{brief:'',policy:{}}}},{registry:{launch:async()=>({command:process.execPath,args:[script],env:{RSSD_CENTER_TOKEN:'sensitive'}})},skillSnapshot:fakeSkillSnapshot,timeoutMs:10000,pilotEnvironment:async(env,{cwd})=>{assert.equal(env.RSSD_CENTER_TOKEN,undefined);assert.equal(cwd,directory);checked=true;return env;}}),/未确认使用 gpt-6.1-terra/);
 assert.equal(checked,true);
 await assert.rejects(readFile(marker),{code:'ENOENT'});
});

test('AgentRegistry binds CODEX_PATH to the native CLI instead of a bundled @openai/codex',async t=>{
  const adapter=packageCommand('@agentclientprotocol/codex-acp','codex-acp');
  if(!adapter){t.skip('official Codex ACP adapter is not installed in this checkout');return;}
  const home=await mkdtemp(join(tmpdir(),'rssd-codex-path-'));t.after(()=>rm(home,{recursive:true,force:true}));
  const cli=join(home,'codex');
  await writeFile(cli,'#!/bin/sh\nexit 0\n',{mode:0o755});
  const registry=new AgentRegistry(join(home,'agents.json'));
  await writeFile(join(home,'agents.json'),JSON.stringify({version:1,agents:[{id:'codex',enabled:true,command:cli}]}));
  const launch=await registry.launch('codex');
  assert.equal(launch.command,process.execPath);
  assert.match(launch.args.join(' '),/codex-acp/);
  assert.equal(launch.env.CODEX_PATH,cli);
  assert.equal(launch.args.includes(cli),false);
});

test('ACP process diagnostics redact secrets and do not blame login or quota',()=>{
 assert.match(redactAcpText('token=super-secret Bearer abc.def'),/token=<redacted>/);
 assert.doesNotMatch(redactAcpText('token=super-secret'),/super-secret/);
 const message=formatAcpProcessExit({phase:'initialize',exitCode:1,stdoutBytes:0,stderr:"Cannot find module '@openai/codex/bin/codex.js'"});
 assert.match(message,/phase=initialize/);
 assert.match(message,/exitCode=1/);
 assert.match(message,/@openai\/codex\/bin\/codex\.js/);
 assert.doesNotMatch(message,/授权|额度/);
});

test('an ACP RPC error after the child dies keeps redacted diagnostics and does not blame login or quota',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'rssd-acp-rpc-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const script=join(directory,'rpc-exit.cjs');
 await writeFile(script,`
 const {createInterface}=require('node:readline');
 process.stderr.write("dummy-codex argv=app-server\\ntoken=super-secret\\n");
 createInterface({input:process.stdin}).on('line',line=>{
  const m=JSON.parse(line);
  if(m.method==='initialize')process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,error:{message:'Codex process has exited with code 1:\\\\ndummy-codex argv=app-server\\\\ntoken=super-secret'}})+'\\n');
 });
 `);
 let error;
 try{
  await produceCenterEdition({directory,agentId:'codex',locale:'en',handshakeOnly:true,claim:{title:'Synthetic',payload:{brief:'',policy:{}}},writingPolicy:{version:'v',instructions:'i'}},{registry:{launch:async()=>({command:process.execPath,args:[script],env:{CODEX_PATH:'/tmp/rssd-dummy-codex/codex'}})},skillSnapshot:fakeSkillSnapshot,timeoutMs:5000});
 }catch(caught){error=caught;}
 assert.equal(error?.code,'acp_rpc');
 assert.equal(error.diagnostics.phase,'initialize');
 assert.match(error.diagnostics.stderr,/dummy-codex argv=app-server/);
 assert.match(error.message,/token=<redacted>/);
 assert.doesNotMatch(error.message,/super-secret/);
 assert.doesNotMatch(error.message,/授权|额度/);
});

test('a child that exits before ACP handshake keeps stderr and exitCode without a quota diagnosis',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'rssd-acp-exit-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const script=join(directory,'die.cjs');
 await writeFile(script,'process.stderr.write("Cannot find module \'@openai/codex/bin/codex.js\'\\ntoken=super-secret\\n");process.exit(1);\n');
 let error;
 try{
  await produceCenterEdition({directory,agentId:'codex',locale:'en',claim:{title:'Synthetic',payload:{brief:'',policy:{}}},writingPolicy:{version:'v',instructions:'i'}},{registry:{launch:async()=>({command:process.execPath,args:[script],env:{}})},skillSnapshot:fakeSkillSnapshot,timeoutMs:5000});
 }catch(caught){error=caught;}
 assert.equal(error?.code,'acp_exited');
 assert.equal(error.diagnostics.exitCode,1);
 assert.match(error.diagnostics.phase,/^(spawn|initialize)$/);
 assert.equal(error.diagnostics.stdoutBytes,0);
 assert.match(error.message,/@openai\/codex\/bin\/codex\.js/);
 assert.match(error.message,/token=<redacted>/);
 assert.doesNotMatch(error.message,/super-secret/);
 assert.doesNotMatch(error.message,/授权|额度/);
});

test('Antigravity is a built-in writer launched as its own ACP server',async t=>{
  const home=await mkdtemp(join(tmpdir(),'rssd-agy-'));t.after(()=>rm(home,{recursive:true,force:true}));
  const cli=join(home,'agy');
  await writeFile(cli,'#!/bin/sh\nexit 0\n',{mode:0o755});
  const registry=new AgentRegistry(join(home,'agents.json'));
  const agy=(await registry.definitions()).find(a=>a.id==='agy');
  assert.deepEqual([agy.name,agy.command,agy.args],['Antigravity','agy',['acp']]);
  await writeFile(join(home,'agents.json'),JSON.stringify({version:1,agents:[{id:'agy',enabled:true,command:cli}]}));
  const launch=await registry.launch('agy');
  assert.deepEqual([launch.command,launch.args],[cli,['acp']]);
});

test('an agent with a required session mode is switched into it before the prompt, or not used at all',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'rssd-acp-mode-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const script=join(directory,'mode.cjs');
 await writeFile(script,`
 const {createInterface}=require('node:readline');const offer=process.argv[2]==='offer';let mode='default';
 const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
 createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
 if(m.method==='initialize')send({id:m.id,result:{protocolVersion:1}});
 if(m.method==='session/new')send({id:m.id,result:{sessionId:'s',modes:{currentModeId:'default',availableModes:offer?[{id:'default'},{id:'ask'}]:[{id:'default'}]}}});
 if(m.method==='session/set_mode'){mode=m.params.modeId;send({id:m.id,result:{}});}
 if(m.method==='session/prompt'){if(mode!=='ask')throw Error('prompted outside ask mode');
  const value={notebook:{version:2,kind:'article',title:'Fixture',skills:[],fields:{},sources:[],blocks:[{id:'body',type:'paragraph',state:'ready',text:'Read-only body',sourceIds:[]}]},metadata:{}};
  send({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify(value)}}}});
  send({id:m.id,result:{stopReason:'end_turn'}});}
 });
 `);
 const run=offer=>produceCenterEdition({directory,agentId:'grok',locale:'en',claim:{title:'Synthetic',payload:{brief:'',policy:{}}},writingPolicy:{version:'v',instructions:'i'}},{registry:{launch:async()=>({command:process.execPath,args:[script,offer?'offer':'none'],env:{},agent:{id:'grok',name:'Grok Build',sessionMode:'ask'}})},skillSnapshot:fakeSkillSnapshot,timeoutMs:10000});
 assert.match((await run(true)).bodyMarkdown,/Read-only body/);
 await assert.rejects(run(false),/不提供只读会话模式 ask/);
 const grok=(await new AgentRegistry(join(directory,'agents.json')).definitions()).find(a=>a.id==='grok');
 assert.deepEqual([grok.args,grok.sessionMode],[['agent','stdio'],'ask']);
});

test('Grok writes under a project policy that denies MCP tools, shell commands and edits, and only outside git repositories',async t=>{
 const root=await mkdtemp(join(tmpdir(),'rssd-acp-grok-policy-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const script=join(root,'grok.cjs'),seen=join(root,'seen.jsonl');
 // Records what the agent finds at start: the folder-trust switch and the project policy in its cwd.
 await writeFile(script,`
 const fs=require('node:fs'),{createInterface}=require('node:readline');
 let policy=null;try{policy=fs.readFileSync('.grok/config.toml','utf8');}catch{}
 fs.appendFileSync(${JSON.stringify(seen)},JSON.stringify({trust:process.env.GROK_FOLDER_TRUST??null,policy})+'\\n');
 const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
 createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
 if(m.method==='initialize')send({id:m.id,result:{protocolVersion:1}});
 if(m.method==='session/new')send({id:m.id,result:{sessionId:'s',modes:{currentModeId:'default',availableModes:[{id:'default'},{id:'ask'}]}}});
 if(m.method==='session/set_mode')send({id:m.id,result:{}});
 if(m.method==='session/prompt'){
  const value={notebook:{version:2,kind:'article',title:'Fixture',skills:[],fields:{},sources:[],blocks:[{id:'body',type:'paragraph',state:'ready',text:'Policy body',sourceIds:[]}]},metadata:{}};
  send({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify(value)}}}});
  send({id:m.id,result:{stopReason:'end_turn'}});}
 });
 `);
 const run=async(agentId,directory)=>{await mkdir(directory,{recursive:true});return produceCenterEdition({directory,agentId,locale:'en',claim:{title:'Synthetic',payload:{brief:'',policy:{}}},writingPolicy:{version:'v',instructions:'i'}},{registry:{launch:async()=>({command:process.execPath,args:[script],env:{},agent:{id:agentId,name:agentId,...(agentId==='grok'?{sessionMode:'ask'}:{})}})},skillSnapshot:fakeSkillSnapshot,timeoutMs:10000});};
 const seenRuns=async()=>(await readFile(seen,'utf8').catch(()=>'')).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
 assert.equal(GROK_WRITER_POLICY,'[permission]\ndeny = ["MCPTool(*)", "Bash", "Edit", "Write"]\n');
 const grok=join(root,'grok-order');
 assert.match((await run('grok',grok)).bodyMarkdown,/Policy body/);
 assert.deepEqual(await seenRuns(),[{trust:'0',policy:GROK_WRITER_POLICY}]);
 assert.equal((await stat(join(grok,'.grok','config.toml'))).mode&0o777,0o600);
 // Other agents are left as they are: no Grok policy and no folder-trust switch.
 const other=join(root,'other-order');
 await run('fixture',other);
 assert.deepEqual((await seenRuns())[1],{trust:process.env.GROK_FOLDER_TRUST??null,policy:null});
 await assert.rejects(stat(join(other,'.grok')),{code:'ENOENT'});
 // Inside a git repository Grok would also load the repository's hooks, MCP servers and instructions.
 const repository=join(root,'repository'),nested=join(repository,'center','jobs','order');
 await mkdir(join(repository,'.git'),{recursive:true});
 assert.equal(gitRepositoryAbove(nested),repository);
 assert.equal(gitRepositoryAbove(grok),null);
 await assert.rejects(run('grok',nested),/git 仓库内/);
 await assert.rejects(stat(join(nested,'.grok')),{code:'ENOENT'});
 assert.equal((await seenRuns()).length,2);
 // A git worktree or submodule marks its root with a .git file instead of a folder.
 const worktree=join(root,'worktree');await mkdir(join(worktree,'jobs'),{recursive:true});await writeFile(join(worktree,'.git'),'gitdir: elsewhere\n');
 assert.equal(gitRepositoryAbove(join(worktree,'jobs')),worktree);
});

test('a turn that a refused tool call cancelled is continued in the same session, a few times at most',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'rssd-acp-refused-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const script=join(directory,'refusing.cjs'),log=join(directory,'prompts.jsonl');
 // Like Grok Build: a refused tool call ends the whole turn as cancelled.
 await writeFile(script,`
 const fs=require('node:fs'),{createInterface}=require('node:readline');const mode=process.argv[2];let prompts=0,prompt;
 const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
 const say=text=>send({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
 createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
 if(m.method==='initialize')send({id:m.id,result:{protocolVersion:1}});
 if(m.method==='session/new')send({id:m.id,result:{sessionId:'s'}});
 if(m.method==='session/prompt'){prompt=m;prompts++;fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(m.params.prompt[0].text)+'\\n');
  if(mode==='plain'){send({id:m.id,result:{stopReason:'cancelled'}});return;}
  if(mode==='always'||prompts===1){say('Checking existing works first. ');send({id:900+prompts,method:'session/request_permission',params:{sessionId:'s',toolCall:{kind:'other',title:'RSSD Center__rssd_works'},options:[{kind:'allow_once',optionId:'yes'},{kind:'reject_once',optionId:'no'}]}});return;}
  const value={notebook:{version:2,kind:'article',title:'Fixture',skills:[],fields:{},sources:[],blocks:[{id:'body',type:'paragraph',state:'ready',text:'Body written after the refusal',sourceIds:[]}]},metadata:{}};
  say(JSON.stringify(value));send({id:m.id,result:{stopReason:'end_turn'}});}
 if(m.result&&m.id>900){if(m.result.outcome.outcome!=='cancelled')throw Error('connector allowed');send({id:prompt.id,result:{stopReason:'cancelled'}});}
 });
 `);
 const run=async(mode,events=[])=>{await rm(log,{force:true});return produceCenterEdition({directory,agentId:'fixture',locale:'en',onEvent:event=>events.push(event),claim:{title:'Synthetic',payload:{brief:'',policy:{}}},writingPolicy:{version:'v',instructions:'i'}},{registry:{launch:async()=>({command:process.execPath,args:[script,mode],env:{}})},skillSnapshot:fakeSkillSnapshot,timeoutMs:10000});};
 const prompts=async()=>(await readFile(log,'utf8')).trim().split('\n').map(line=>JSON.parse(line));

 const events=[];
 assert.match((await run('once',events)).bodyMarkdown,/Body written after the refusal/);
 const [writing,followUp,...rest]=await prompts();
 assert.equal(rest.length,0);
 assert.match(writing,/连接器、MCP 和其他工具的调用会被拒绝/);
 assert.match(followUp,/RSSD Center__rssd_works/);assert.match(followUp,/从头完整输出/);
 assert.deepEqual(events.filter(e=>e.type==='tool_refused'),[{type:'tool_refused',tools:['RSSD Center__rssd_works'],retry:1}]);
 assert.doesNotMatch(await readFile(join(directory,'en.agent-output.txt'),'utf8'),/Checking existing works/);

 await assert.rejects(run('always'),/^Error: 智能体已停止：本单不可用的工具 RSSD Center__rssd_works$/);
 assert.equal((await prompts()).length,1+REFUSED_TOOL_RETRIES);

 await assert.rejects(run('plain'),error=>error.message==='智能体已停止');
 assert.equal((await prompts()).length,1);
});

test('refused tools are named briefly and without secrets in the follow-up',()=>{
 assert.equal(refusedToolLabel({kind:'other',title:'RSSD Center__rssd_works'}),'RSSD Center__rssd_works');
 assert.equal(refusedToolLabel({kind:'execute'}),'execute');
 assert.equal(refusedToolLabel({}),'未命名工具');
 assert.doesNotMatch(refusedToolLabel({title:'curl -H "Authorization: Bearer abc.def" https://example.org'}),/abc\.def/);
 assert.ok(refusedToolLabel({title:'x'.repeat(500)}).length<=120);
 assert.match(refusedToolPrompt(['a','b']),/（a、b）/);
});
