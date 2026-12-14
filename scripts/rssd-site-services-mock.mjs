#!/usr/bin/env node
// A stand-in for a site's /api/ai and /api/account routes, for developing an application without a Center.
// It follows docs/app-sites.md: the same routes, headers, limits and error codes, with a canned
// answer instead of a model. Nothing leaves this machine and nothing is stored.
//
//   node scripts/rssd-site-services-mock.mjs [--port 8791] [--origin http://localhost:5173]
//        [--daily 3] [--daily-signed-in 30] [--per-minute 10] [--delay 40] [--models fast,deep] [--own-key]
//        [--no-registration]
//
// Point the application's dev server at it (proxy /api to this port), or give --origin so a page
// served from another port may call it directly.
// A question that starts with "/fail <code>" is refused with that error code, to try out each case.
// Accounts live in memory until the mock stops. The owner's "reset code" button is stood in for by
// POST /mock/reset-code {"email": …}, which only the mock has.
import {createServer} from 'node:http';
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const COOKIE='rssd-visitor-mock',ACCOUNT_COOKIE='rssd-account-mock',MINUTE=60000;
// The codes the Center's relay returns, with the status each carries.
export const ERRORS={
 service_unavailable:[403,'Service unavailable'],ai_session_required:[403,'请刷新页面后重试'],ai_sign_in_required:[403,'请登录后使用'],
 ai_invalid_request:[400,'请求格式不正确'],ai_request_rejected:[400,'模型服务拒绝了这次请求'],ai_request_too_large:[413,'请求内容过长'],
 ai_rate_limited:[429,'说得太快了，请稍后再问'],ai_daily_limit:[429,'今天的次数已用完，请明天再来'],ai_site_budget:[429,'本站的额度已用尽，请稍后再来'],
 ai_busy:[503,'现在使用的人较多，请稍后再试'],ai_upstream_unreachable:[502,'模型服务暂时连不上，请稍后再试'],ai_upstream_error:[502,'模型服务暂时不可用，请稍后再试'],
 ai_upstream_rejected:[502,'模型服务暂时不可用，请稍后再试'],ai_own_key_disabled:[403,'本站未开放自带密钥'],ai_own_key_endpoint:[403,'不支持这个模型服务地址'],
 ai_invalid_own_key:[400,'自带密钥格式不正确'],ai_own_key_rejected:[401,'Incorrect API key'],
 account_session_required:[403,'请刷新页面后重试'],account_invalid_request:[400,'请求格式不正确'],account_invalid_email:[400,'邮箱格式不正确'],
 account_invalid_password:[400,'密码需要 8 到 200 个字符'],account_registration_closed:[403,'本站暂未开放注册'],account_email_taken:[409,'这个邮箱已经注册，请直接登录'],
 account_sign_in_failed:[401,'邮箱或密码不正确'],account_sign_in_required:[401,'请先登录'],account_wrong_password:[403,'当前密码不正确'],
 account_reset_code_invalid:[403,'重置码无效或已过期'],account_rate_limited:[429,'操作过于频繁，请稍后再试'],
};
class Refusal extends Error{constructor(code){super(ERRORS[code][1]);this.code=code;this.status=ERRORS[code][0];}}
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const text=content=>typeof content==='string'?content:Array.isArray(content)?content.map(part=>typeof part?.text==='string'?part.text:'').join(''):'';

export function createMockServer({origin=null,daily=3,dailySignedIn=30,registration=true,perMinute=10,delay=40,models=['mock-model'],ownKey=false,maxBodyBytes=1048576,now=Date.now}={}){
 const secret=randomBytes(32),sign=value=>createHmac('sha256',secret).update(value).digest('hex');
 const used=new Map(),recent=new Map(),accounts=new Map(),sessions=new Map(),codes=new Map(),failures=new Map();
 const day=()=>new Date(now()).toISOString().slice(0,10);
 const cookie=(request,name)=>(request.headers.cookie||'').split(/;\s*/).find(part=>part.startsWith(name+'='))?.slice(name.length+1)||'';
 const visitorOf=request=>{
  const value=cookie(request,COOKIE),[v,signature]=value.split('.');
  return /^[a-f0-9]{48}$/.test(v||'')&&equal(signature,sign('cookie:'+v))?v:null;
 };
 // A page served from another port needs these; behind a dev-server proxy the request is same-origin.
 const cors=request=>origin&&request.headers.origin===origin?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true',Vary:'Origin'}:{};
 const json=(request,response,status,body,headers={})=>{response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...cors(request),...headers});response.end(JSON.stringify(body));};
 // Who is asking: the signed-in account, else the visitor. As in the Center, the allowance follows the account.
 const accountOf=request=>{const email=sessions.get(cookie(request,ACCOUNT_COOKIE));return email&&accounts.has(email)?email:null;};
 const caller=(request,visitor)=>{const account=accountOf(request);return account?{account,subject:'account:'+account,limit:dailySignedIn}:{account:null,subject:'visitor:'+visitor,limit:daily};};
 const session=(request,response)=>{
  let visitor=visitorOf(request),headers={};
  if(!visitor){visitor=randomBytes(24).toString('hex');headers['Set-Cookie']=`${COOKIE}=${visitor}.${sign('cookie:'+visitor)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;}
  const who=caller(request,visitor),count=used.get(day()+':'+who.subject)||0;
  json(request,response,200,{csrf:sign('csrf:'+visitor),signedIn:Boolean(who.account),day:day(),limit:who.limit,remaining:Math.max(0,who.limit-count),models,defaultModel:models[0],ownKey},headers);
 };
 const chat=async(request,response,raw)=>{
  const visitor=visitorOf(request);
  if(!visitor||!equal(request.headers['x-rssd-csrf'],sign('csrf:'+visitor))||origin&&request.headers.origin&&request.headers.origin!==origin)throw new Refusal('ai_session_required');
  if(raw.length>maxBodyBytes)throw new Refusal('ai_request_too_large');
  let body;try{body=JSON.parse(raw.toString('utf8'));}catch{throw new Refusal('ai_invalid_request');}
  if(!body||typeof body!=='object'||!Array.isArray(body.messages)||!body.messages.length||body.stream!==undefined&&typeof body.stream!=='boolean')throw new Refusal('ai_invalid_request');
  const question=text([...body.messages].reverse().find(message=>message?.role==='user')?.content).trim();
  const asked=question.match(/^\/fail\s+(\w+)/);
  if(asked){if(!ERRORS[asked[1]])throw new Refusal('ai_invalid_request');throw new Refusal(asked[1]);}
  const own=body.api_key!==undefined||body.base_url!==undefined;
  if(own&&!ownKey)throw new Refusal('ai_own_key_disabled');
  const stamps=(recent.get(visitor)||[]).filter(at=>at>now()-MINUTE);
  if(stamps.length>=perMinute)throw new Refusal('ai_rate_limited');
  recent.set(visitor,[...stamps,now()]);
  const who=caller(request,visitor),key=day()+':'+who.subject,count=used.get(key)||0;
  if(!own){
   if(who.limit<=0)throw new Refusal(who.account?'ai_daily_limit':'ai_sign_in_required');
   if(count>=who.limit)throw new Refusal('ai_daily_limit');
   used.set(key,count+1);
  }
  const model=own?String(body.model||models[0]):models.includes(body.model)?body.model:models[0];
  const answer=`（本地假服务）收到：${question.slice(0,200)||'空白的问题'}。这里是一段固定的回答，用来检查界面的流式显示。`;
  const id='chatcmpl-mock-'+randomBytes(6).toString('hex'),created=Math.floor(now()/1000),usage={prompt_tokens:Math.ceil(raw.length/4),completion_tokens:answer.length,total_tokens:Math.ceil(raw.length/4)+answer.length};
  if(!body.stream)return json(request,response,200,{id,object:'chat.completion',created,model,choices:[{index:0,message:{role:'assistant',content:answer},finish_reason:'stop'}],usage});
  response.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no',...cors(request)});
  const send=value=>response.write('data: '+(typeof value==='string'?value:JSON.stringify(value))+'\n\n');
  const chunk=(delta,finish=null)=>({id,object:'chat.completion.chunk',created,model,choices:[{index:0,delta,finish_reason:finish}]});
  send(chunk({role:'assistant',content:''}));
  for(const piece of answer.match(/.{1,4}/gsu)){
   if(response.destroyed)return;
   if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
   send(chunk({content:piece}));
  }
  send(chunk({},'stop'));send({id,object:'chat.completion.chunk',created,model,choices:[],usage});send('[DONE]');response.end();
 };
 // Accounts. The same routes, checks and codes as the Center's, kept in memory.
 const digest=(salt,secret)=>createHash('sha256').update(salt+':'+secret.normalize('NFKC')).digest('hex');
 const address=value=>{
  const email=typeof value==='string'?value.trim().toLowerCase():'';
  if(email.length>254||!/^[^\s@<>"',;:\\]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(email))throw new Refusal('account_invalid_email');
  return email;
 };
 const secretOf=value=>{if(typeof value!=='string'||value.length<8||value.length>200||/[\x00-\x1f\x7f]/.test(value))throw new Refusal('account_invalid_password');return value;};
 const fields=(raw,names)=>{
  let body;try{body=JSON.parse(raw.toString('utf8'));}catch{throw new Refusal('account_invalid_request');}
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!names.includes(key)))throw new Refusal('account_invalid_request');
  return body;
 };
 const setPassword=(email,secret)=>{const salt=randomBytes(16).toString('hex');accounts.set(email,{salt,hash:digest(salt,secret)});for(const [token,owner] of sessions)if(owner===email)sessions.delete(token);};
 const matches=(email,secret)=>{const account=accounts.get(email);return Boolean(account)&&typeof secret==='string'&&equal(account.hash,digest(account.salt,secret));};
 const signedInAs=email=>{const token='rssd_acct_'+randomBytes(32).toString('base64url');sessions.set(token,email);return {'Set-Cookie':`${ACCOUNT_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=5184000`};};
 const signedOut={'Set-Cookie':`${ACCOUNT_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`};
 const account=(request,response,route,raw)=>{
  let visitor=visitorOf(request);
  if(request.method==='GET'&&route==='session'){
   const headers={};
   if(!visitor){visitor=randomBytes(24).toString('hex');headers['Set-Cookie']=`${COOKIE}=${visitor}.${sign('cookie:'+visitor)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;}
   const email=accountOf(request);
   return json(request,response,200,{csrf:sign('csrf:'+visitor),signedIn:Boolean(email),account:email?{email}:null,registration},headers);
  }
  if(request.method!=='POST')return false;
  if(!visitor||!equal(request.headers['x-rssd-csrf'],sign('csrf:'+visitor))||origin&&request.headers.origin&&request.headers.origin!==origin)throw new Refusal('account_session_required');
  if(route==='register'){
   if(!registration)throw new Refusal('account_registration_closed');
   const body=fields(raw,['email','password']),email=address(body.email),secret=secretOf(body.password);
   if(accounts.has(email))throw new Refusal('account_email_taken');
   setPassword(email,secret);
   return json(request,response,201,{signedIn:true,account:{email}},signedInAs(email));
  }
  if(route==='sign-in'){
   const body=fields(raw,['email','password']),email=address(body.email),failed=(failures.get(email)||[]).filter(at=>at>now()-15*MINUTE);
   if(failed.length>=10)throw new Refusal('account_rate_limited');
   if(!matches(email,body.password)){failures.set(email,[...failed,now()]);throw new Refusal('account_sign_in_failed');}
   return json(request,response,201,{signedIn:true,account:{email}},signedInAs(email));
  }
  if(route==='sign-out'){sessions.delete(cookie(request,ACCOUNT_COOKIE));return json(request,response,201,{signedIn:false,account:null},signedOut);}
  if(route==='password'){
   const email=accountOf(request);if(!email)throw new Refusal('account_sign_in_required');
   const body=fields(raw,['current','password']),secret=secretOf(body.password);
   if(!matches(email,body.current))throw new Refusal('account_wrong_password');
   setPassword(email,secret);
   return json(request,response,201,{signedIn:true,account:{email}},signedInAs(email));
  }
  if(route==='password/reset'){
   const body=fields(raw,['code','password']),secret=secretOf(body.password),email=codes.get(body.code);
   if(typeof body.code!=='string'||!email||!accounts.has(email))throw new Refusal('account_reset_code_invalid');
   codes.delete(body.code);setPassword(email,secret);
   return json(request,response,201,{signedIn:false,account:null},signedOut);
  }
  return false;
 };
 // Only in the mock: what the owner's "reset code" button in the Center does.
 const resetCode=(request,response,raw)=>{
  let email;try{email=address(JSON.parse(raw.toString('utf8')).email);}catch{throw new Refusal('account_invalid_email');}
  if(!accounts.has(email))return json(request,response,404,{error:{code:'not_found',message:'No such account in the mock'}});
  for(const [code,owner] of codes)if(owner===email)codes.delete(code);
  const code='rssd_reset_'+randomBytes(24).toString('base64url');codes.set(code,email);
  json(request,response,200,{email,code});
 };
 const read=async request=>{
  const chunks=[];let size=0;
  for await(const part of request){size+=part.length;if(size<=65536)chunks.push(part);}
  if(size>65536)throw new Refusal('account_invalid_request');
  return Buffer.concat(chunks);
 };
 return createServer(async(request,response)=>{
  const path=new URL(request.url,'http://localhost').pathname;
  try{
   if(request.method==='OPTIONS'&&origin){response.writeHead(204,{...cors(request),'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, X-RSSD-CSRF','Access-Control-Max-Age':'600'});return response.end();}
   if(request.method==='GET'&&path==='/api/ai/session')return session(request,response);
   if(request.method==='POST'&&path==='/api/ai/chat'){
    const chunks=[];let size=0;
    for await(const part of request){size+=part.length;if(size<=4*1024*1024)chunks.push(part);}
    if(size>4*1024*1024)throw new Refusal('ai_request_too_large');
    return await chat(request,response,Buffer.concat(chunks));
   }
   if(path.startsWith('/api/account/')&&['GET','POST'].includes(request.method)){
    if(account(request,response,path.slice('/api/account/'.length),request.method==='POST'?await read(request):null)!==false)return;
   }
   if(request.method==='POST'&&path==='/mock/reset-code')return resetCode(request,response,await read(request));
   json(request,response,404,{error:{code:'not_found',message:'The mock serves /api/ai/session, /api/ai/chat and the /api/account routes of docs/app-sites.md'}});
  }catch(error){
   if(response.headersSent)return response.end();
   if(error instanceof Refusal)return json(request,response,error.status,{error:{code:error.code,message:error.message}});
   json(request,response,500,{error:{code:'mock_error',message:String(error?.message||error)}});
  }
 });
}

function options(argv){
 const result={};
 for(let i=0;i<argv.length;i++){
  const name=argv[i],value=()=>{if(argv[i+1]===undefined)throw Error(name+' needs a value');return argv[++i];};
  if(name==='--port')result.port=Number(value());
  else if(name==='--origin')result.origin=new URL(value()).origin;
  else if(name==='--daily')result.daily=Number(value());
  else if(name==='--daily-signed-in')result.dailySignedIn=Number(value());
  else if(name==='--no-registration')result.registration=false;
  else if(name==='--per-minute')result.perMinute=Number(value());
  else if(name==='--delay')result.delay=Number(value());
  else if(name==='--models')result.models=value().split(',').filter(Boolean);
  else if(name==='--own-key')result.ownKey=true;
  else throw Error('Unknown option '+name);
 }
 for(const key of ['port','daily','dailySignedIn','perMinute','delay'])if(result[key]!==undefined&&!(Number.isSafeInteger(result[key])&&result[key]>=0))throw Error('--'+key+' needs a whole number');
 if(result.models&&!result.models.length)throw Error('--models needs at least one name');
 return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let parsed;try{parsed=options(process.argv.slice(2));}catch(error){console.error(error.message);process.exit(2);}
 const {port=8791,...rest}=parsed;
 // Loopback only: this is a development aid, not a service.
 createMockServer(rest).listen(port,'127.0.0.1',()=>console.log(`Site services mock: http://127.0.0.1:${port}/api/ai/* and /api/account/*`));
}
