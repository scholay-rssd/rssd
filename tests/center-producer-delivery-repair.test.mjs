// Writers, Grok Build among them, hand in articles without a body picture, with a full stop after a caption's
// link, or with broken JSON. The producer puts what its delivery check finds back to the writer in the same
// session, and records generation evidence only for an output it accepts, so that --resume writes a refused
// locale again instead of failing the same check on the same output.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import protocol from '../contracts/rssd-v1.cjs';
import writingDefaults from '../contracts/writing-defaults-v1.cjs';
import {buildWritingDefaultsCatalog,resolveWritingDefaults} from '../contracts/writing-defaults.mjs';
import {CENTER_ENGLISH_CAPTION_INSTRUCTIONS,CENTER_IMAGE_IMPORT_INSTRUCTIONS,DELIVERY_REPAIR_TURNS,centerOutputProblems,centerWritingPrompt,deliveryRepairPrompt,produceCenterEdition} from '../desktop/scripts/agent/center-producer.mjs';
import {recoverPersistedCenterEdition} from '../scripts/rssd-center-generation-evidence.mjs';
import {checkNotebookPictures} from '../scripts/rssd-device-media.mjs';

const origin='https://center.example';
const claim={id:'demand-repair',generation:1,kind:'write',workspaceId:'xsime',sectionId:'input-skins',workerId:'device-1',title:'深色候选窗主题',payload:{brief:'',policy:{}}};
const baseline=resolveWritingDefaults(buildWritingDefaultsCatalog({source:{repository:'scholay-rssd/rssd',commit:'a'.repeat(40),files:[{path:'contracts/writing-defaults.mjs',sha256:'b'.repeat(64)}]}}),'xsime','input-skins');
const frozen={version:3,demandId:claim.id,generation:claim.generation,scope:{workspaceId:'xsime',sectionId:'input-skins'},policyVersion:'v',policyHash:'c'.repeat(64),defaults:writingDefaults.compose(baseline),skills:baseline.skills,references:baseline.references};
const snapshot={...frozen,snapshotHash:protocol.hash(frozen)};

const article=blocks=>JSON.stringify({version:2,kind:'article',title:'深色候选窗主题',summary:'这个主题把候选窗改成深色。',skills:[],fields:{},groups:[],blocks:[{id:'body',type:'paragraph',state:'ready',text:'这个主题把候选窗改成深色，预编辑行放在候选词上方。',sourceIds:[]},...blocks],sources:[],blockNotes:{},internalNotes:{}});
const picture={id:'shot',type:'image',state:'ready',text:'https://example.org/skin.png',alt:'深色候选窗显示五个候选词和一行拼音预编辑文字',sourceIds:[]};
const caption=text=>({id:'shot-caption',type:'annotation',role:'caption',targetId:'shot',state:'ready',text,sourceIds:[]});
const good=article([picture,caption('图：深色候选窗。Someone，[skin repo](https://example.org/skin)')]);
const codeBlockOnly=article([{id:'tree',type:'markdown',state:'ready',text:'```text\ntheme.yaml\n└─ style\n```',sourceIds:[]}]);
const fullStop=article([picture,caption('图：深色候选窗。Someone，[skin repo](https://example.org/skin)。')]);

// A writer that answers the nth prompt of its session with replies[n], and the last reply after that.
// With fetchBytes, the producer gets the worker's picture check (checkNotebookPictures) over that host.
async function job(t,replies,{locale='zh-CN',fetchBytes=null,followUp=null}={}){
  const directory=await mkdtemp(join(tmpdir(),'rssd-delivery-repair-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const script=join(directory,'writer.cjs'),log=join(directory,'prompts.jsonl'),file=join(directory,'replies.json');
  await writeFile(file,JSON.stringify(replies));
  await writeFile(join(directory,'writing-skills.json'),JSON.stringify(snapshot));
  await writeFile(script,`
  const fs=require('node:fs'),{createInterface}=require('node:readline');const replies=JSON.parse(fs.readFileSync(${JSON.stringify(file)},'utf8'));let n=0;
  const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
  createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
   if(m.method==='initialize')send({id:m.id,result:{protocolVersion:1}});
   if(m.method==='session/new')send({id:m.id,result:{sessionId:'s'}});
   if(m.method==='session/prompt'){fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(m.params.prompt[0].text)+'\\n');
    send({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:replies[Math.min(n++,replies.length-1)]}}}});
    send({id:m.id,result:{stopReason:'end_turn'}});}
  });`);
  const events=[];
  const pictures=fetchBytes?{check:notebook=>checkNotebookPictures({notebook,home:directory,directory,origin,workspaceId:claim.workspaceId,fetchBytes})}:null;
  const run=()=>produceCenterEdition({claim,locale,workId:'work-repair',directory,home:directory,agentId:'fixture',origin,pictures,followUp,onEvent:event=>events.push(event),writingPolicy:{version:'v',instructions:'i'}},
    {registry:{launch:async()=>({command:process.execPath,args:[script],env:{}})},skillSnapshot:async()=>snapshot,timeoutMs:10000});
  const prompts=async()=>(await readFile(log,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  const evidence=async()=>JSON.parse(await readFile(join(directory,locale+'.generation-evidence.json'),'utf8'));
  const hasEvidence=async()=>(await readdir(directory)).includes(locale+'.generation-evidence.json');
  return {directory,events,run,prompts,evidence,hasEvidence};
}
const recover=directory=>recoverPersistedCenterEdition({directory,locale:'zh-CN',origin,workspaceId:claim.workspaceId,sectionId:claim.sectionId,agentId:'fixture',demandId:claim.id,generation:claim.generation,workerId:claim.workerId});

test('a missing body picture is put back to the writer in the same session, and only the final output is signed',async t=>{
  const {directory,events,run,prompts,evidence}=await job(t,[codeBlockOnly,good]);
  const edition=await run();
  assert.match(edition.bodyMarkdown,/!\[深色候选窗显示五个候选词和一行拼音预编辑文字\]\(https:\/\/example\.org\/skin\.png\)/);
  const [writing,repair,...rest]=await prompts();
  assert.equal(rest.length,0);
  // The writing prompt says the device imports pictures, so a writer that sees no pixels still adds one.
  assert.ok(writing.includes(CENTER_IMAGE_IMPORT_INSTRUCTIONS));
  assert.match(repair,/正文图片少于本栏要求的 1 张/);assert.match(repair,/设备在交稿前下载、核对并登记每张图/);assert.match(repair,/代码块、表格和文字示意不算图片/);assert.match(repair,/从头完整输出最终 JSON 对象/);
  assert.deepEqual(events.filter(e=>e.type==='delivery_repair'),[{type:'delivery_repair',locale:'zh-CN',turn:1,issues:['正文图片少于本栏要求的 1 张']}]);
  assert.equal(await readFile(join(directory,'zh-CN.agent-output.attempt-1.txt'),'utf8'),codeBlockOnly);
  assert.equal(await readFile(join(directory,'zh-CN.agent-output.txt'),'utf8'),good);
  assert.equal((await evidence()).outputSha256,protocol.hash(good));
});

test('a caption with a full stop after its link is shown to the writer as written',async t=>{
  const {run,prompts}=await job(t,[fullStop,good]);
  await run();
  const [,repair]=await prompts();
  assert.match(repair,/图注只能写一句图题.*：shot。现在的图注是：图：深色候选窗。Someone，\[skin repo\]\(https:\/\/example\.org\/skin\)。/);
  assert.match(repair,/链接之后不加句号或任何文字/);
  assert.match(repair,/本栏需要读者看到真实对象/);
});

test('a caption that links the picture file itself is put back before the import turns it into a media URL',async t=>{
  const {run,prompts,evidence}=await job(t,[article([picture,caption('图：深色候选窗。Someone，[skin repo](https://example.org/skin.png)')]),good]);
  await run();
  const [writing,repair]=await prompts();
  assert.match(writing,/图注的来源链接指向图片所在的网页（出处页），不填 image\.text 里的图片文件地址/);
  assert.match(repair,/图注的来源链接须指向该图自己的出处页，不能是图片文件的地址：shot。现在的图注是：图：深色候选窗。Someone，\[skin repo\]\(https:\/\/example\.org\/skin\.png\)/);
  assert.match(repair,/出处页是图片所在的网页，不是 image 块里的图片文件地址/);
  assert.equal((await evidence()).outputSha256,protocol.hash(good));
});

test('an English edition is told the English caption form, and a caption in the Chinese form is put back',async t=>{
  const labelled=article([picture,caption('图：Dark candidate window. Someone, [skin repo](https://example.org/skin)')]);
  const english=article([picture,caption('Figure: Dark candidate window. Someone, [skin repo](https://example.org/skin)')]);
  const {events,run,prompts,evidence}=await job(t,[labelled,english],{locale:'en'});
  await run();
  const [writing,repair]=await prompts();
  assert.ok(writing.includes(CENTER_ENGLISH_CAPTION_INSTRUCTIONS));
  assert.deepEqual(events.filter(e=>e.type==='delivery_repair').map(e=>e.issues),[['英文稿的图注须用英文格式（Title. Creator, [Source](出处页)，可加 Figure: 前缀），不写“图：”，不用中文标点：shot']]);
  assert.match(repair,/Title\. Creator, \[Source\]\(该图的出处页\)，可加前缀 Figure: ”：图题一句，以句号结束；用英文标点，不写“图：”；/);
  assert.equal((await evidence()).outputSha256,protocol.hash(english));
});

test('a result that is not one complete JSON object is put back too',async t=>{
  const {run,prompts}=await job(t,['先核对资料。'+good+'\n已完成。',good]);
  assert.match((await run()).bodyMarkdown,/example\.org\/skin\.png/);
  const [,repair]=await prompts();
  assert.match(repair,/结果不是一个完整的 JSON 对象（对象第 \d+ 个字符附近无法解析：…/);
});

test('an output still refused after the repair turns gets no generation evidence, and --resume writes the locale again',async t=>{
  const {directory,run,prompts,hasEvidence}=await job(t,[codeBlockOnly]);
  await assert.rejects(run(),{code:'writing_delivery_incomplete',message:'正文图片少于本栏要求的 1 张'});
  assert.equal((await prompts()).length,1+DELIVERY_REPAIR_TURNS);
  assert.equal(await hasEvidence(),false);
  for(let turn=1;turn<=DELIVERY_REPAIR_TURNS;turn++)assert.equal(await readFile(join(directory,'zh-CN.agent-output.attempt-'+turn+'.txt'),'utf8'),codeBlockOnly);
  // Before, the output was signed first: resume recovered it and failed the same check in a second.
  const resumed=await recover(directory);
  assert.equal(resumed.edition,null);assert.deepEqual(resumed.rejected.issues,['正文图片少于本栏要求的 1 张']);
  assert.deepEqual(await recover(directory),{edition:null,recovered:false});
});

test('a repair turn that leaves broken JSON is refused without evidence; an output that never parsed keeps its evidence',async t=>{
  const broke=await job(t,[codeBlockOnly,'图片已补上。']);
  await assert.rejects(broke.run(),{code:'writing_delivery_incomplete',message:/结果不是一个完整的 JSON 对象/});
  assert.equal(await broke.hasEvidence(),false);
  assert.match((await recover(broke.directory)).rejected.issues.join(),/不是可解析的结果/);
  // A formatting slip from the start stays recoverable from its evidence, as before.
  const never=await job(t,['还在核对资料。']);
  await assert.rejects(never.run(),/完整的文章 JSON/);
  assert.equal((await never.prompts()).length,1+DELIVERY_REPAIR_TURNS);
  assert.equal((await never.evidence()).outputSha256,protocol.hash('还在核对资料。'));
});

test('the check and the follow-up follow the frozen rules, the locale and the source',()=>{
  const context=snapshot.defaults;
  const checked=centerOutputProblems(good,context);
  assert.equal(checked.parsed,true);assert.deepEqual(checked.issues,[]);assert.deepEqual(checked.notebook.blocks.map(b=>b.id),['body','shot','shot-caption']);
  assert.deepEqual(centerOutputProblems(codeBlockOnly,context).issues,['正文图片少于本栏要求的 1 张']);
  assert.equal(centerOutputProblems('no object',context).issues[0],'结果不是一个完整的 JSON 对象（回复里没有 JSON 对象）');
  assert.deepEqual(centerOutputProblems(codeBlockOnly,undefined).issues,[]);
  // English follows the English caption form; a translation keeps the source's pictures.
  const english=deliveryRepairPrompt({issues:['图片缺少关联图注：shot'],locale:'en',source:{payload:{}},images:{sourceMode:'source-or-illustration'}});
  assert.match(english,/Title\. Creator, \[Source\]/);assert.match(english,/沿用原稿的图片/);assert.doesNotMatch(english,/真实对象|设备在交稿前下载/);
  // Findings that are not about pictures carry no picture guidance.
  assert.doesNotMatch(deliveryRepairPrompt({issues:['公开正文篇幅须为 800–1200 汉字（目标 1000），当前 300'],locale:'zh-CN'}),/图片：|图注恰好/);
  // Only original writing is told how pictures are imported; a translation or update reuses its source.
  const writingSkills={...snapshot,skills:baseline.skills};
  assert.ok(centerWritingPrompt({claim,locale:'zh-CN',writingPolicy:{version:'v',instructions:'i'},writingSkills}).includes(CENTER_IMAGE_IMPORT_INSTRUCTIONS));
  assert.ok(!centerWritingPrompt({claim,locale:'en',source:{payload:{title:'原稿'}},writingPolicy:{version:'v',instructions:'i'},writingSkills}).includes(CENTER_IMAGE_IMPORT_INSTRUCTIONS));
  // Every English edition is told the English caption form; a Chinese one is not.
  assert.ok(centerWritingPrompt({claim,locale:'en',source:{payload:{title:'原稿'}},writingPolicy:{version:'v',instructions:'i'},writingSkills}).includes(CENTER_ENGLISH_CAPTION_INSTRUCTIONS));
  assert.ok(!centerWritingPrompt({claim,locale:'zh-CN',writingPolicy:{version:'v',instructions:'i'},writingSkills}).includes(CENTER_ENGLISH_CAPTION_INSTRUCTIONS));
  // The locale reaches the frozen rules: without one, either caption form passes, as at Center.
  const labelled=article([picture,caption('图：Dark candidate window. Someone, [skin repo](https://example.org/skin)')]);
  assert.deepEqual(centerOutputProblems(labelled,context).issues,[]);
  assert.deepEqual(centerOutputProblems(labelled,context,{locale:'zh-CN'}).issues,['中文稿的图注须用中文格式（图：图题。作者，[来源](出处页)）：shot']);
});

test('--resume sets aside a signed output whose captions do not fit the edition\'s language',async t=>{
  // An English output signed by an earlier producer, which checked captions without the locale: a signed run's
  // output is swapped for one with a Chinese-form caption, and its evidence made to match.
  const labelled=article([picture,caption('图：Dark candidate window. Someone, [skin repo](https://example.org/skin)')]);
  const english=article([picture,caption('Figure: Dark candidate window. Someone, [skin repo](https://example.org/skin)')]);
  const {directory,run,evidence}=await job(t,[english],{locale:'en'});
  await run();
  await writeFile(join(directory,'en.agent-output.txt'),labelled);
  await writeFile(join(directory,'en.generation-evidence.json'),JSON.stringify({...await evidence(),outputSha256:protocol.hash(labelled)}));
  const resumed=await recoverPersistedCenterEdition({directory,locale:'en',origin,workspaceId:claim.workspaceId,sectionId:claim.sectionId,agentId:'fixture',demandId:claim.id,generation:claim.generation,workerId:claim.workerId});
  assert.equal(resumed.edition,null);
  assert.deepEqual(resumed.rejected.issues,['英文稿的图注须用英文格式（Title. Creator, [Source](出处页)，可加 Figure: 前缀），不写“图：”，不用中文标点：shot']);
});

// A host that refuses some pictures for good (403), and a PNG for the rest: the Center keeps a picture by its signature.
const PNG=Buffer.from([137,80,78,71,13,10,26,10,1,2,3,4]);
const refusing=(...names)=>{const calls=[];return {calls,fetchBytes:async url=>{calls.push(url);if(names.some(name=>url.endsWith('/'+name)))throw Object.assign(Error('图片服务响应 403'),{status:403});return PNG;}};};

test('a picture its host refuses goes back to the writer in the same session, and the import reuses the one that downloads',async t=>{
  const moved=article([{...picture,text:'https://example.org/skin-2.png'},caption('图：深色候选窗。Someone，[skin repo](https://example.org/skin)')]);
  const {calls,fetchBytes}=refusing('skin.png');
  const {directory,events,run,prompts,hasEvidence}=await job(t,[good,moved],{fetchBytes});
  const edition=await run();
  assert.match(edition.bodyMarkdown,/\(https:\/\/example\.org\/skin-2\.png\)/);
  const [,repair,...rest]=await prompts();
  assert.equal(rest.length,0);
  // The finding names the picture and the host's answer, and the writer sees the caption it has to change with it.
  assert.match(repair,/图片文件无法下载或导入，换一张能直接下载的图片文件，图注的来源链接改成新图的出处页（图片服务响应 403：https:\/\/example\.org\/skin\.png）：shot。现在的图注是：图：深色候选窗。Someone，\[skin repo\]\(https:\/\/example\.org\/skin\)/);
  assert.match(repair,/text 填你实际读到的图片文件本身的公开直接地址/);
  assert.deepEqual(events.filter(e=>e.type==='delivery_repair').map(e=>e.issues.length),[1]);
  assert.ok(await hasEvidence());
  // Each picture is fetched once; what the import will reuse is kept for this job.
  assert.deepEqual(calls,['https://example.org/skin.png','https://example.org/skin-2.png']);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(directory,'media-sources.json'),'utf8'))),['https://example.org/skin-2.png']);
});

test('a picture still refused after the repair turns leaves the output without evidence, so resume writes the locale again',async t=>{
  const {fetchBytes}=refusing('skin.png');
  const {events,run,hasEvidence}=await job(t,[good],{fetchBytes});
  await assert.rejects(run(),{code:'writing_delivery_incomplete',message:/图片服务响应 403/});
  assert.equal(events.filter(e=>e.type==='delivery_repair').length,DELIVERY_REPAIR_TURNS);
  assert.equal(await hasEvidence(),false);
});

test('a picture that may pass on another try is no finding, and the import fetches it again',async t=>{
  for(const failure of [{message:'图片服务响应 503',status:503},{message:'图片服务响应超时，请重试'}]){
    const {directory,run,prompts,hasEvidence}=await job(t,[good],{fetchBytes:async()=>{throw Object.assign(Error(failure.message),failure);}});
    await run();
    assert.equal((await prompts()).length,1,failure.message);
    assert.ok(await hasEvidence(),failure.message);
    assert.equal((await readdir(directory)).includes('media-sources.json'),false,failure.message);
  }
});

// followUp: the second language in the session that wrote the first.
const englishArticle=JSON.stringify({...JSON.parse(article([picture,caption('Figure: Dark candidate window. Someone, [skin repo](https://example.org/skin)')])),title:'A dark candidate window',summary:'This theme makes the candidate window dark.'});
test('a second language is written in the same session, from the accepted article, with its own signature and evidence',async t=>{
  const editions=[],followUp={locale:'en',onEdition:edition=>{editions.push(edition);}};
  const labelled=article([picture,caption('图：Dark candidate window. Someone, [skin repo](https://example.org/skin)')]);
  const {directory,events,run,prompts}=await job(t,[codeBlockOnly,good,labelled,englishArticle],{followUp});
  const edition=await run(),all=await prompts();
  assert.equal(edition.title,'深色候选窗主题');assert.equal(editions.length,1);assert.equal(editions[0].title,'A dark candidate window');
  // Writing, its repair, the second language, its repair: one session, and the rules are not sent again.
  assert.equal(all.length,4);
  assert.match(all[2],/同一篇作品的 en 版/);assert.ok(all[2].includes(CENTER_ENGLISH_CAPTION_INSTRUCTIONS));
  assert.ok(!all[2].includes(snapshot.defaults.instructions));assert.ok(!all[2].includes('预编辑行放在候选词上方'));
  assert.deepEqual(events.filter(e=>e.type==='delivery_repair').map(e=>e.locale),['zh-CN','en']);
  const signatures=editions[0].metadata.notebook.modelSignatures;
  assert.equal(signatures.length,2);assert.notEqual(signatures[0].runId,signatures[1].runId);
  assert.equal(edition.metadata.notebook.modelSignatures.length,1);
  for(const [locale,text] of [['zh-CN',good],['en',englishArticle]]){
    assert.equal(await readFile(join(directory,locale+'.agent-output.txt'),'utf8'),text);
    assert.equal(JSON.parse(await readFile(join(directory,locale+'.generation-evidence.json'),'utf8')).outputSha256,protocol.hash(text));
  }
});

test('a second language that fails leaves the first edition as it is',async t=>{
  const editions=[],followUp={locale:'en',onEdition:edition=>{editions.push(edition);}};
  const {directory,events,run}=await job(t,[good,'写不出来'],{followUp});
  assert.equal((await run()).title,'深色候选窗主题');assert.equal(editions.length,0);
  assert.equal(events.filter(e=>e.type==='follow_up_failed').length,1);
  assert.equal(await readFile(join(directory,'zh-CN.agent-output.txt'),'utf8'),good);
  assert.ok((await readdir(directory)).includes('zh-CN.generation-evidence.json'));
});

test('a second language needs an original article and another language',async t=>{
  const {run}=await job(t,[good],{followUp:{locale:'zh-CN',onEdition(){}}});
  await assert.rejects(run(),/须是另一种语言/);
});
