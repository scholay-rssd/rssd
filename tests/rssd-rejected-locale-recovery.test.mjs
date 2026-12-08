// rssd#196: a later locale whose model output broke the frozen delivery rules was
// refused by the producer before any generation evidence was written. The same
// generation must be able to write that locale again. An output without evidence
// that passes those rules is set aside too (tests/rssd-retained-output-recovery.test.mjs);
// only one without the intact frozen rules of this generation still stops without a rerun.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import protocol from '../contracts/rssd-v1.cjs';
import {buildWritingDefaultsCatalog,resolveWritingDefaults} from '../contracts/writing-defaults.mjs';
import {GENERATION_UNRECOVERABLE,REJECTED_OUTPUT_KIND,recoverPersistedCenterEdition} from '../scripts/rssd-center-generation-evidence.mjs';

const context={origin:'https://center.example',workspaceId:'metho',sectionId:'methods',agentId:'cursor',demandId:'demand-196',generation:1,workerId:'device-1'};
const baseline=resolveWritingDefaults(buildWritingDefaultsCatalog({source:{repository:'scholay-rssd/rssd',commit:'a'.repeat(40),files:[{path:'contracts/writing-defaults.mjs',sha256:'b'.repeat(64)}]}}),'metho','methods');
const image={id:'figure',type:'image',state:'ready',text:'https://example.org/figure.png',alt:'白底折线图展示三组样本在十二周内的均值变化趋势'};
const caption=text=>({id:'figure-caption',type:'annotation',role:'caption',targetId:'figure',state:'ready',text});
const output=captionText=>JSON.stringify({notebook:{version:2,kind:'article',title:'Example',blocks:[{id:'body',type:'paragraph',state:'ready',text:'Public body.'},image,caption(captionText)]},summary:'Summary'});
const broken=output('Figure: Mean change by group. A team, [Example](https://example.org/figure), CC BY 4.0');
const valid=output('Figure: Mean change by group. A team, [Example](https://example.org/figure)');

async function job(t,{raw,snapshot=true,generation=context.generation,tamper=false}={}){
  const directory=await mkdtemp(join(tmpdir(),'rssd-rejected-locale-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  if(snapshot){
    const body={version:3,demandId:context.demandId,generation,scope:{workspaceId:'metho',sectionId:'methods'},policyVersion:'fixture',policyHash:'c'.repeat(64),defaults:{baseline},skills:baseline.skills,references:baseline.references};
    const file={...body,snapshotHash:protocol.hash(body)};if(tamper)file.defaults={baseline:{...baseline,images:{...baseline.images,minimum:0}}};
    await writeFile(join(directory,'writing-skills.json'),JSON.stringify(file));
  }
  await writeFile(join(directory,'en.prompt.txt'),'prompt');
  await writeFile(join(directory,'en.agent-output.txt'),raw);
  return directory;
}
const recover=directory=>recoverPersistedCenterEdition({directory,locale:'en',...context});

test('an output the producer refused under the frozen rules is set aside and the locale may be written again',async t=>{
  const directory=await job(t,{raw:broken});
  const result=await recover(directory);
  assert.equal(result.edition,null);assert.equal(result.recovered,false);
  const tag=protocol.hash(broken).slice(0,16);
  assert.equal(result.rejected.kind,REJECTED_OUTPUT_KIND);assert.equal(result.rejected.outputSha256,protocol.hash(broken));
  assert.match(result.rejected.issues.join(),/图注只能写一句图题/);
  // The original bytes are kept under a new name with a record; nothing is signed or edited.
  assert.equal(await readFile(join(directory,'en.agent-output.rejected-'+tag+'.txt'),'utf8'),broken);
  assert.deepEqual(JSON.parse(await readFile(join(directory,'en.rejected-output-'+tag+'.json'),'utf8')),result.rejected);
  await assert.rejects(readFile(join(directory,'en.agent-output.txt')),{code:'ENOENT'});
  assert.ok(!(await readdir(directory)).some(name=>name.includes('generation-evidence')));
  // The next resume finds no retained output and lets the producer write en again.
  assert.deepEqual(await recover(directory),{edition:null,recovered:false});
});

test('an unparseable output refused under the frozen rules is set aside too',async t=>{
  const directory=await job(t,{raw:'model progress text without a result'});
  const result=await recover(directory);
  assert.equal(result.recovered,false);assert.match(result.rejected.issues.join(),/不是可解析的结果/);
});

test('outputs without evidence and without the intact frozen rules of this generation still stop without a rerun',async t=>{
  for(const [label,options] of [
    ['no frozen rules snapshot',{raw:broken,snapshot:false}],
    ['no frozen rules snapshot, output passes',{raw:valid,snapshot:false}],
    ['snapshot of another generation',{raw:broken,generation:2}],
    ['snapshot altered after it was frozen',{raw:broken,tamper:true}],
  ]){
    const directory=await job(t,options);
    await assert.rejects(recover(directory),{code:GENERATION_UNRECOVERABLE,message:/缺少设备记录的生成证明/},label);
    assert.equal(await readFile(join(directory,'en.agent-output.txt'),'utf8'),options.raw,label);
    assert.ok(!(await readdir(directory)).some(name=>name.includes('rejected')),label);
  }
});
