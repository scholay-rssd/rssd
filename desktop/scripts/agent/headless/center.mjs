import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {saveCenterConnection,loadCenterConnection,CenterOutbox} from '../../../../scripts/rssd-center-client.mjs';
import {completeStoredEdition} from '../../../../scripts/rssd-device-media.mjs';
import {runProductionTurn} from '../../../../scripts/rssd-production-worker.mjs';
import {produceCenterEdition} from '../center-producer.mjs';
import {deviceLogin} from '../../../../scripts/rssd-device-login.mjs';
import {enqueueStoreOnlyTranslate,enqueueTranslateContinuation,requireStoreOnlyContract,storeOnlyClaimBody} from '../../../../scripts/rssd-translate-continuation.mjs';

import {centerHome} from '../../runtime/center-home.mjs';
import {migrateCenterCache} from '../../../../scripts/space-rename.mjs';
export {centerHome};
export const CENTER_WORK_PRODUCER=produceCenterEdition;
export async function centerCommand(argv,{emit=value=>console.log(JSON.stringify(value))}={}){
  const [command,...args]=argv,home=centerHome();
  // A renamed workspace must not keep failing local access checks on this machine.
  for(const moved of migrateCenterCache(home))if(moved.stale.length)console.error(`Center files still name ${moved.from} (left unchanged): ${moved.stale.join(', ')}`);
  const flag=name=>{const i=args.indexOf(name);return i<0?undefined:args[i+1];};
  const values=name=>args.flatMap((value,i)=>value===name?[args[i+1]]:[]).filter(Boolean);
  if(command==='login'){
    if(!args[0])throw Error('Usage: center login <https://center> [--name device-name]');
    const controller=new AbortController(),stop=()=>controller.abort();process.once('SIGINT',stop);process.once('SIGTERM',stop);
    try{const granted=await deviceLogin({origin:args[0],name:flag('--name')||'RSSD Linux',emit,signal:controller.signal});const result=await saveCenterConnection(home,{origin:args[0],token:granted.token});emit({state:'connected',...result});return result;}
    finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
  }
  if(command==='connect'){
    const tokenFile=flag('--token-file');if(!args[0]||!tokenFile)throw Error('Usage: center connect <https://center> --token-file <private-file>');
    const result=await saveCenterConnection(home,{origin:args[0],token:(await readFile(tokenFile,'utf8')).trim()});emit(result);return result;
  }
  if(command==='personas-export'){
    // The upload file for the Center's persona library, compiled by the persona library's own code. It needs
    // no Center connection. The file is private: keep it out of every repository.
    const library=flag('--library'),out=flag('--out');if(!library||!out)throw Error('Usage: center personas-export --library <persona-library-directory> --out <private-file.json>');
    const {personaUpload}=await import('../../../../scripts/rssd-persona-library.mjs');
    const upload=await personaUpload(resolve(library));
    await writeFile(resolve(out),JSON.stringify(upload,null,1)+'\n',{mode:0o600});
    const result={file:resolve(out),personas:upload.personas.map(({snapshot,founderName})=>({id:snapshot.preset.id,revision:snapshot.preset.revision,founder:founderName}))};emit(result);return result;
  }
  if(!command||command==='help'||command==='--help'){
    emit({commands:['login <origin> [--name device-name]','connect <origin> --token-file <file>','browser-login <https://site> (sign in once in a visible window for signed-in web materials)','status','registry','demands [--workspace id] [--section id] [--states a,b] [--type article|note] [--since iso] [--search text] [--limit n] [--offset n] [--total]','withdraw --id demandId','personas --pack persona-pack.json [--check]','personas-export --library dir --out file.json','pool-leads [--platform id] [--query text] [--limit n]','pool-add --workspace id --section id --file topics.json --by person|agent [--agent id] [--agent-name name] [--model id] [--model-name name] [--run id] [--locales zh-CN,en] [--dry-run]','store-en --work workId [--revision n]','enqueue-translate --work workId [--revision n]','claim --workspace id [--section id] [--id demandId] [--store-only]','submit <packet.json> [--store-only]','recover [requestId] [--retry]','retry-website --workspace id --request-key key --job-id id','work --agent id --workspace id [--section id] [--id demandId] [--once] [--resume] [--store-only]','ops send|list|show|cancel|next|result … (center ops help)']});return;
  }
  if(command==='browser-login'){
    if(!args[0])throw Error('Usage: center browser-login <https://site>');
    const {browserLogin}=await import('../resources/web.mjs');
    const result=await browserLogin(args[0],{home,onReady:({profile,url})=>emit({state:'waiting',url,profile,next:'Sign in in the window that opened, then close it.'})});
    emit(result);return result;
  }
  const {client,identity}=await loadCenterConnection(home),outbox=new CenterOutbox({directory:join(home,'outbox'),client});
  if(command==='status'){const entries=await outbox.list();const result={origin:client.origin,identity,outbox:entries.map(e=>({requestId:e.requestId,workId:e.packet.workId,state:e.state,error:e.error,receipt:e.receipt}))};emit(result);return result;}
  if(command==='registry'){const result=await client.registry();emit(result);return result;}
  if(command==='ops'){
    // Operations messages relayed through the Center: allowlisted maintenance actions, see scripts/rssd-ops-messages.mjs.
    const {opsCommand}=await import('../../../../scripts/rssd-ops-messages.mjs');
    return opsCommand({client,home,args,emit});
  }
  if(command==='demands'){
    // Without the new flags this lists a workspace's demands as before. --total returns {items,total,limit,offset}.
    const number=name=>flag(name)===undefined?undefined:Number(flag(name));
    const result=await client.demands({workspaceId:flag('--workspace'),sectionId:flag('--section'),states:flag('--states'),workType:flag('--type'),updatedSince:flag('--since'),search:flag('--search'),limit:number('--limit'),offset:number('--offset'),...(args.includes('--total')?{withTotal:true}:{})});
    emit(result);return result;
  }
  if(command==='withdraw'){
    const id=flag('--id');if(!id)throw Error('Usage: center withdraw --id <queued demandId>');
    const result=await client.changeDemand(id,{action:'cancel'});emit(result);return result;
  }
  if(command==='personas'){
    // The roster of a persona pack (ID and name only) and, with --check, the Center's section bindings against it.
    const pack=flag('--pack');if(!pack)throw Error('Usage: center personas --pack <persona-pack.json> [--check]');
    const {readPersonaRoster,checkPersonaBindings}=await import('../../../../scripts/rssd-persona-roster.mjs');
    const roster=await readPersonaRoster(resolve(pack));
    const result=args.includes('--check')?{roster,bindings:checkPersonaBindings(await client.registry(),roster)}:{roster};emit(result);return result;
  }
  if(command==='pool-leads'){
    // Hot-board terms as topic leads. They suggest topics; they are not sources.
    const {fetchSignalLeads}=await import('../../../../scripts/rssd-topic-leads.mjs');
    const limit=flag('--limit');
    const result=await fetchSignalLeads({platformId:flag('--platform'),query:flag('--query'),...(limit===undefined?{}:{limit:Number(limit)})});emit(result);return result;
  }
  if(command==='pool-add'){
    const workspaceId=flag('--workspace'),sectionId=flag('--section'),file=flag('--file');
    const usage='Usage: center pool-add --workspace <id> --section <id> --file <topics.json> --by person|agent [--agent id] [--agent-name name] [--model id] [--model-name name] [--run id] [--locales zh-CN,en] [--require-picture] [--dry-run]';
    if(!workspaceId||!sectionId||!file)throw Error(usage);
    // Who places the batch is recorded on every order: a person, or the agent that chose the topics and its model.
    const by=flag('--by'),dryRun=args.includes('--dry-run');
    if(!by&&!dryRun)throw Error('Say who places these orders with --by person or --by agent --agent <id> --model <id>. '+usage);
    if(by==='agent'&&!flag('--agent'))throw Error('--by agent needs --agent <id>. '+usage);
    const optional=(key,name)=>flag(name)?{[key]:flag(name)}:{};
    const origin=by?{by,...(by==='agent'?{agentId:flag('--agent'),agentName:flag('--agent-name')||flag('--agent'),...optional('modelId','--model'),...optional('modelName','--model-name'),...optional('runId','--run')}:{}),at:new Date().toISOString()}:undefined;
    const [{fillTopicPool,poolSectionPolicy,poolSummary},{profiles}]=await Promise.all([import('../../../../scripts/rssd-topic-pool.mjs'),import('../../../../scripts/site-config.mjs')]);
    const data=JSON.parse(await readFile(resolve(file),'utf8')),topics=Array.isArray(data)?data:data?.topics,locales=flag('--locales');
    // A topic's pictures are fetched and converted here exactly as the writing device will do it, so a picture
    // that is refused is found when the topic is chosen, not in the writer's session.
    const [{publicImage},{default:sharp}]=await Promise.all([import('../../../../scripts/rssd-device-media.mjs'),import('sharp')]);
    const checkPicture={fetchImage:url=>publicImage(url),measure:async bytes=>{const meta=await sharp(bytes).metadata();return {mime:'image/'+meta.format,width:meta.width,height:meta.height};}};
    const results=await fillTopicPool({client,workspaceId,sectionId,topics,policy:poolSectionPolicy(profiles,workspaceId,sectionId),origin,dryRun,checkPicture,requirePicture:args.includes('--require-picture'),...(locales?{requiredLocales:locales.split(',').map(x=>x.trim()).filter(Boolean)}:{})});
    const result={workspaceId,sectionId,summary:poolSummary(results),results};emit(result);return result;
  }
  if(command==='enqueue-translate'){
    if(args.includes('--store-only'))throw Error('enqueue-translate may publish; use center store-en for one existing work stored as English only');
    const workIds=values('--work');if(workIds.length!==1)throw Error('Usage: center enqueue-translate --work <workId> [--revision n]');
    const revisionFlag=flag('--revision');
    const result=await enqueueTranslateContinuation({client,workId:workIds[0],...(revisionFlag===undefined?{}:{revision:Number(revisionFlag)})});
    emit(result);return result;
  }
  if(command==='store-en'){
    const workIds=values('--work');if(workIds.length!==1)throw Error('Usage: center store-en --work <existingWorkId> [--revision n]');
    const revisionFlag=flag('--revision');
    const result=await enqueueStoreOnlyTranslate({client,workId:workIds[0],...(revisionFlag===undefined?{}:{revision:Number(revisionFlag)})});
    emit(result);return result;
  }
  if(command==='claim'){
    const storeOnly=args.includes('--store-only');
    if(storeOnly)await requireStoreOnlyContract(client);
    const result=await client.claim(storeOnly?storeOnlyClaimBody({workspaceIds:values('--workspace'),sectionIds:values('--section'),demandId:flag('--id')}):{workspaceIds:values('--workspace'),sectionIds:values('--section'),demandId:flag('--id')});
    emit(result);return result;
  }
  if(command==='submit'){
    const packetFile=args.find(value=>value&&!value.startsWith('--'));if(!packetFile)throw Error('Provide a complete submission JSON file');
    const storeOnly=args.includes('--store-only');
    if(storeOnly)await requireStoreOnlyContract(client);
    const packet=await completeStoredEdition({packet:JSON.parse(await readFile(packetFile,'utf8')),home,directory:home,client});
    const entry=await outbox.enqueue(packet,{storeOnly});const result=await outbox.flushOne(entry.requestId);emit(result);return result;
  }
  if(command==='recover'){const result=args[0]&&!args[0].startsWith('--')?await outbox.flushOne(args[0],{retry:args.includes('--retry')}):await outbox.flush();emit(result);return result;}
  if(command==='retry-website'){
    const workspaceId=flag('--workspace'),requestKey=flag('--request-key'),jobId=flag('--job-id');
    if(!workspaceId||!requestKey||!jobId)throw Error('Usage: center retry-website --workspace id --request-key key --job-id id');
    const result=await client.editorialRetry(workspaceId,requestKey,{jobId});emit(result);return result;
  }
  if(command!=='work')throw Error('Unknown center command');
  const agentId=flag('--agent'),workspaceIds=values('--workspace'),storeOnly=args.includes('--store-only');
  if(!agentId||!workspaceIds.length)throw Error('Select --agent and at least one --workspace before starting work');
  if(storeOnly&&!flag('--id'))throw Error('Usage: center work --agent <id> --workspace <id> --id <demandId> --once --store-only');
  const controller=new AbortController(),stop=()=>controller.abort();process.once('SIGINT',stop);process.once('SIGTERM',stop);
  let resume=args.includes('--resume');
  try{
    do{
      const result=await runProductionTurn({client,home,agentId,workspaceIds,sectionIds:values('--section'),demandId:flag('--id'),resume,storeOnly,signal:controller.signal,producer:CENTER_WORK_PRODUCER,onEvent:event=>{if(event.type!=='agent_output')emit(event);}});
      resume=false;
      emit(result);if(args.includes('--once')||['blocked','pending'].includes(result.state))return result;
      if(result.state==='idle')await new Promise(resolve=>{const done=()=>{clearTimeout(timer);controller.signal.removeEventListener('abort',done);resolve();};const timer=setTimeout(done,15000);controller.signal.addEventListener('abort',done,{once:true});});
    }while(!controller.signal.aborted);
  }finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))centerCommand(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
