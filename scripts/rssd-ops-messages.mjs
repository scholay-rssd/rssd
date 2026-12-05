// `rssd center ops`: operations messages, the Center relay that hands one allowlisted maintenance action to one
// device and carries its report back (rssd-center rssd/OPS-MESSAGES.md). A sender uses send, list, show and
// cancel; a receiving device uses next and result. The one-time ackToken that `next` returns is kept in a private
// file under the Center home and never printed, so it stays out of logs and model transcripts; `result` reads it.
import {mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

export const OPS_ACTIONS=Object.freeze(['install_release','resume_demand','status_report']);
const RESULT_STATES=['done','failed','refused'];
const ID=/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const id=(value,name)=>{if(typeof value!=='string'||!ID.test(value))throw Error('Invalid '+name);return value;};
const ackFile=(home,messageId)=>join(home,'ops',id(messageId,'message id')+'.ack.json');

export const OPS_USAGE=['ops send --target <workerId> --action <install_release|resume_demand|status_report> [--params <file.json>] [--request-id id] [--expires iso]',
 'ops list [--state a,b] [--target workerId] [--since iso] [--stale] [--limit n]','ops show <id>','ops cancel <id>',
 'ops next','ops result <id> --state <done|failed|refused> [--file <result.json>]'];

// Fail closed against a Center that does not offer operations messages, rather than guessing from a 404.
export async function requireOpsContract(client){
 const overview=await client.request('/coordination/overview');
 const contract=overview?.contracts?.opsMessages;
 if(!contract||!Number.isInteger(contract.version)||contract.version<1||!Array.isArray(contract.actions))throw Error('This Center does not offer operations messages; update the Center first');
 return {contract,capabilities:overview.capabilities||{}};
}

export async function opsCommand({client,home,args,emit=value=>console.log(JSON.stringify(value))}){
 const [command,...rest]=args;
 const flag=name=>{const i=rest.indexOf(name);return i<0?undefined:rest[i+1];};
 const positional=()=>rest.find(value=>value&&!value.startsWith('--'));
 const done=result=>{emit(result);return result;};
 if(!command||command==='help'||command==='--help')return done({commands:OPS_USAGE});
 await requireOpsContract(client);
 const path=suffix=>'/ops/messages'+suffix;
 if(command==='send'){
  const targetWorkerId=flag('--target'),action=flag('--action');
  if(!targetWorkerId||!action)throw Error('Usage: center '+OPS_USAGE[0]);
  if(!OPS_ACTIONS.includes(action))throw Error('Unsupported action '+action+'; use one of '+OPS_ACTIONS.join(', '));
  const file=flag('--params'),params=file?JSON.parse(await readFile(resolve(file),'utf8')):{};
  const requestId=flag('--request-id')||randomUUID(),expiresAt=flag('--expires');
  // Print the requestId first: after a timeout, sending again with it returns the original message.
  const sent=await client.request(path(''),{method:'POST',body:{requestId,targetWorkerId:id(targetWorkerId,'target'),action,params,...(expiresAt?{expiresAt}:{})}});
  return done({requestId,message:sent});
 }
 if(command==='list'){
  const query=new URLSearchParams(Object.entries({state:flag('--state'),targetWorkerId:flag('--target'),updatedSince:flag('--since'),limit:flag('--limit'),...(rest.includes('--stale')?{stale:'true'}:{})}).filter(([,v])=>v!==undefined));
  return done(await client.request(path('?'+query)));
 }
 if(command==='show')return done(await client.request(path('/'+encodeURIComponent(id(positional(),'message id')))));
 if(command==='cancel')return done(await client.request(path('/'+encodeURIComponent(id(positional(),'message id'))+'/cancel'),{method:'POST',body:{}}));
 if(command==='next'){
  const taken=await client.request(path('/next'),{method:'POST',body:{}});
  if(!taken)return done({message:null});
  const {ackToken,message}=taken;
  await mkdir(join(home,'ops'),{recursive:true,mode:0o700});
  await writeFile(ackFile(home,message.id),JSON.stringify({messageId:message.id,ackToken,takenAt:new Date().toISOString()})+'\n',{mode:0o600,flag:'wx'});
  return done({message});
 }
 if(command==='result'){
  const messageId=id(positional(),'message id'),state=flag('--state');
  if(!RESULT_STATES.includes(state))throw Error('Usage: center '+OPS_USAGE[5]);
  const file=flag('--file'),result=file?JSON.parse(await readFile(resolve(file),'utf8')):{};
  let saved;
  try{saved=JSON.parse(await readFile(ackFile(home,messageId),'utf8'));}
  catch{throw Error('No taken message '+messageId+' on this device; only the device that ran `ops next` can report it');}
  const reported=await client.request(path('/'+encodeURIComponent(messageId)+'/result'),{method:'POST',body:{ackToken:saved.ackToken,state,result}});
  await rm(ackFile(home,messageId),{force:true});
  return done(reported);
 }
 throw Error('Unknown ops command '+command+'; use '+OPS_USAGE.map(u=>u.split(' ')[1]).join(', '));
}
