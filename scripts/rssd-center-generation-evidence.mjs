import {readFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import protocol from '../contracts/rssd-v1.cjs';
import writingDefaults from '../contracts/writing-defaults-v1.cjs';
import {writeCenterJson} from './rssd-center-client.mjs';
import {trustedCenterOrigin} from './rssd-center-media-ref.mjs';
import {INTERNAL_NOTE_FIELDS} from '../contracts/article-internal-notes.mjs';

export const GENERATION_EVIDENCE_KIND='center-generation-evidence';
export const GENERATION_UNRECOVERABLE='generation_unrecoverable';

function fail(message,code=GENERATION_UNRECOVERABLE){throw Object.assign(Error(message),{code,status:409});}
async function readText(path){try{return await readFile(path,'utf8');}catch(error){if(error.code==='ENOENT')return null;throw error;}}
async function readJson(path){
  const text=await readText(path);
  if(text==null)return null;
  try{return JSON.parse(text);}
  catch{fail('生成证明不是完整 JSON，不能恢复或重跑模型');}
}

export function sourceBindFrom(source){
  if(!source)return null;
  const payload=source.payload||source;
  const revision=Number.isInteger(source.revision)?source.revision:Number.isInteger(payload.revision)?payload.revision:null;
  const locale=typeof source.locale==='string'?source.locale:typeof payload.locale==='string'?payload.locale:null;
  const workId=source.workId||payload.workId||source.translationOf?.workId||payload.translationOf?.workId||null;
  return {workId:workId||null,locale:locale||null,revision,hash:protocol.hash(payload)};
}

export function taskBindFrom({demandId,generation,workerId}={}){
  if(typeof demandId!=='string'||!demandId)fail('生成证明缺少 demand 绑定');
  if(!Number.isInteger(generation))fail('生成证明缺少 generation 绑定');
  if(typeof workerId!=='string'||!workerId)fail('生成证明缺少 worker 绑定');
  return {demandId:protocol.id(demandId,'demandId'),generation,workerId};
}

// Structural adapter record only: runId/agentId/timestamps written by the
// device after the provider session. This is a local trust boundary, not a
// cryptographic signature, and does not stop an attacker who can rewrite the
// job directory.
export function authenticGenerationSignature(signature,{agentId}={}){
  if(!signature||typeof signature!=='object'||Array.isArray(signature))return false;
  if(signature.status!=='completed'||typeof signature.runId!=='string'||!signature.runId)return false;
  if(typeof signature.agentId!=='string'||!signature.agentId)return false;
  if(agentId&&signature.agentId!==agentId)return false;
  if(typeof signature.startedAt!=='string'||typeof signature.completedAt!=='string')return false;
  return true;
}

export function generationEvidenceRecord({locale,sectionId,origin,workspaceId,output,signature,source,agentId,demandId,generation,workerId}){
  if(!authenticGenerationSignature(signature,{agentId}))fail('设备记录的生成证明缺少真实会话签名，不能从正文伪造','generation_evidence_invalid');
  protocol.locale(locale);
  return {
    version:1,
    kind:GENERATION_EVIDENCE_KIND,
    notFromAgentBody:true,
    locale,
    sectionId:sectionId||null,
    origin:trustedCenterOrigin(origin),
    workspaceId:protocol.id(workspaceId,'workspaceId'),
    outputSha256:protocol.hash(String(output||'')),
    signature:structuredClone(signature),
    sourceBind:sourceBindFrom(source),
    taskBind:taskBindFrom({demandId,generation,workerId}),
  };
}

export async function persistGenerationEvidence({directory,locale,sectionId,origin,workspaceId,output,signature,source,agentId,demandId,generation,workerId}){
  const file=join(directory,locale+'.generation-evidence.json');
  const record=generationEvidenceRecord({locale,sectionId,origin,workspaceId,output,signature,source,agentId,demandId,generation,workerId});
  const prior=await readJson(file);
  if(prior&&protocol.canonical(prior)!==protocol.canonical(record))fail('已有生成证明与本次会话不一致，已保留等待核对');
  if(!prior)await writeCenterJson(file,record);
  return record;
}

export const REJECTED_OUTPUT_KIND='center-rejected-output';

// The producer checks a model output against the frozen delivery rules before it
// records generation evidence. An output kept without evidence that breaks those
// same rules was therefore refused by the producer itself and never submitted:
// it is set aside with a record, and the same generation may write that locale
// again. Any other output without evidence stays an unrecoverable stop.
async function quarantineRejectedOutput({directory,locale,raw,demandId,generation}){
  let snapshot;try{snapshot=JSON.parse(await readText(join(directory,'writing-skills.json')));}catch{return null;}
  if(snapshot?.version!==3||!snapshot.defaults||snapshot.demandId!==demandId||snapshot.generation!==generation)return null;
  const {snapshotHash,...body}=snapshot;if(snapshotHash!==protocol.hash(body))return null;
  const {parseCenterResult}=await import('../desktop/scripts/agent/center-producer.mjs');
  let issues;try{issues=writingDefaults.deliveryIssues(parseCenterResult(raw),snapshot.defaults);}catch(error){issues=['模型输出不是可解析的结果：'+String(error.message).slice(0,200)];}
  if(!Array.isArray(issues)||!issues.length)return null;
  const outputSha256=protocol.hash(raw),tag=outputSha256.slice(0,16);
  const record={version:1,kind:REJECTED_OUTPUT_KIND,locale,demandId,generation,outputSha256,writingSkillSnapshotHash:snapshotHash,issues:issues.map(issue=>String(issue).slice(0,500)).slice(0,20),output:locale+'.agent-output.rejected-'+tag+'.txt'};
  const recordFile=join(directory,locale+'.rejected-output-'+tag+'.json'),prior=await readJson(recordFile);
  if(prior&&protocol.canonical(prior)!==protocol.canonical(record))fail('已有作废记录与保留的模型输出不一致，已保留等待核对');
  if(!prior)await writeCenterJson(recordFile,record);
  await rename(join(directory,locale+'.agent-output.txt'),join(directory,record.output));
  return record;
}

export async function recoverPersistedCenterEdition({directory,locale,source,origin,workspaceId,sectionId,agentId,demandId,generation,workerId,sourceHash,strictRegisteredImages=false}){
  const raw=await readText(join(directory,locale+'.agent-output.txt'));
  const evidence=await readJson(join(directory,locale+'.generation-evidence.json'));
  if(!raw)return {edition:null,recovered:false};
  if(!evidence){
    if(await readText(join(directory,locale+'.image-plan.json'))!=null)return {edition:null,recovered:false};
    const rejected=await quarantineRejectedOutput({directory,locale,raw,demandId,generation});
    if(rejected)return {edition:null,recovered:false,rejected};
    fail('保留的模型输出缺少设备记录的生成证明，不能从正文伪造签名，也不得重跑模型');
  }
  if(evidence.kind!==GENERATION_EVIDENCE_KIND||evidence.notFromAgentBody!==true||evidence.version!==1)fail('生成证明格式无效，不能恢复');
  if(evidence.outputSha256!==protocol.hash(raw))fail('保留的模型输出与生成证明不一致，不能恢复');
  if(!authenticGenerationSignature(evidence.signature,{agentId}))fail('生成证明的签名不真实，不能从正文补签名或重跑模型');
  if(evidence.locale!==locale||evidence.origin!==trustedCenterOrigin(origin)||evidence.workspaceId!==protocol.id(workspaceId,'workspaceId'))fail('生成证明的中心 origin 或工作空间与当前任务不一致');
  if(sectionId&&evidence.sectionId&&evidence.sectionId!==sectionId)fail('生成证明的栏目与当前任务不一致');
  const expectedTask=taskBindFrom({demandId,generation,workerId});
  if(protocol.canonical(evidence.taskBind)!==protocol.canonical(expectedTask))fail('生成证明的 demand/generation/worker 与当前任务不一致，不能跨 job 重放');
  const expectedBind=sourceBindFrom(source);
  if(protocol.canonical(evidence.sourceBind)!==protocol.canonical(expectedBind))fail('生成证明的原稿绑定与当前 source 不一致，不能恢复');
  if(sourceHash&&evidence.sourceBind.hash!==sourceHash)fail('生成证明的原稿 hash 与当前 demand 绑定不一致，不能恢复');
  const {parseCenterEdition,parseCenterResult}=await import('../desktop/scripts/agent/center-producer.mjs');
  const {centerRecordContext}=await import('../desktop/scripts/agent/center-record.mjs');
  const recordContext=centerRecordContext({claim:{id:demandId,workspaceId:evidence.workspaceId,sectionId:sectionId||evidence.sectionId},source});
  let extraMediaIds=[];try{extraMediaIds=JSON.parse(await readFile(join(directory,'order-materials.json'),'utf8')).pages.flatMap(page=>page.images.map(image=>image.id));}catch(error){if(error.code!=='ENOENT')throw error;}
  const context={source,locale,sectionId:sectionId||evidence.sectionId,signature:evidence.signature,origin:evidence.origin,workspaceId:evidence.workspaceId,strictRegisteredImages,extraMediaIds,...recordContext};
  let edition,repair;
  try{
    try{edition=parseCenterEdition(raw,context);}
    catch(originalError){
      // Some providers return the five private note fields directly under a
      // block id. Only repair that unambiguous missing wrapper. Unknown keys,
      // mixed structures and non-string values must still fail validation.
      const parsed=parseCenterResult(raw),notes=parsed?.notebook?.blockNotes,repaired=[];
      if(!notes||typeof notes!=='object'||Array.isArray(notes))throw originalError;
      for(const [id,entry] of Object.entries(notes)){
        if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.hasOwn(entry,'notes'))continue;
        const fields=Object.entries(entry);
        if(fields.length&&fields.every(([key,value])=>Object.hasOwn(INTERNAL_NOTE_FIELDS,key)&&typeof value==='string')){
          notes[id]={notes:entry};repaired.push(id);
        }
      }
      if(!repaired.length)throw originalError;
      edition=parseCenterEdition(JSON.stringify(parsed),context);
      repair={version:1,kind:'wrap-flat-block-notes',originalOutputSha256:evidence.outputSha256,blockIds:repaired};
      const file=join(directory,locale+'.normalization.json'),prior=await readJson(file);
      if(prior&&protocol.canonical(prior)!==protocol.canonical(repair))fail('原备注修复记录不一致，已保留等待核对');
      if(!prior)await writeCenterJson(file,repair);
    }
  }catch(error){
    if(error.code===GENERATION_UNRECOVERABLE)throw error;
    fail('保留的模型输出无法按原证明解析，不能重跑模型');
  }
  return {edition,recovered:true,evidence,...(repair?{repair}:{})};
}
