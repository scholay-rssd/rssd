#!/usr/bin/env node
// A stand-in for a site's /api/ai routes, for developing an application without a Center.
// It follows docs/app-sites.md: the same routes, headers, limits and error codes, with a canned
// answer instead of a model. Nothing leaves this machine and nothing is stored.
//
//   node scripts/rssd-site-services-mock.mjs [--port 8791] [--origin http://localhost:5173]
//        [--daily 3] [--per-minute 10] [--delay 40] [--models fast,deep] [--own-key]
//
// Point the application's dev server at it (proxy /api to this port), or give --origin so a page
// served from another port may call it directly.
// A question that starts with "/fail <code>" is refused with that error code, to try out each case.
import {createServer} from 'node:http';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const COOKIE='rssd-visitor-mock',MINUTE=60000;
// The codes the Center's relay returns, with the status each carries.
export const ERRORS={
 service_unavailable:[403,'Service unavailable'],ai_session_required:[403,'请刷新页面后重试'],ai_sign_in_required:[403,'请登录后使用'],
 ai_invalid_request:[400,'请求格式不正确'],ai_request_rejected:[400,'模型服务拒绝了这次请求'],ai_request_too_large:[413,'请求内容过长'],
 ai_rate_limited:[429,'说得太快了，请稍后再问'],ai_daily_limit:[429,'今天的次数已用完，请明天再来'],ai_site_budget:[429,'本站的额度已用尽，请稍后再来'],
 ai_busy:[503,'现在使用的人较多，请稍后再试'],ai_upstream_unreachable:[502,'模型服务暂时连不上，请稍后再试'],ai_upstream_error:[502,'模型服务暂时不可用，请稍后再试'],
 ai_upstream_rejected:[502,'模型服务暂时不可用，请稍后再试'],ai_own_key_disabled:[403,'本站未开放自带密钥'],ai_own_key_endpoint:[403,'不支持这个模型服务地址'],
 ai_invalid_own_key:[400,'自带密钥格式不正确'],ai_own_key_rejected:[401,'Incorrect API key'],
};
class Refusal extends Error{constructor(code){super(ERRORS[code][1]);this.code=code;this.status=ERRORS[code][0];}}
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const text=content=>typeof content==='string'?content:Array.isArray(content)?content.map(part=>typeof part?.text==='string'?part.text:'').join(''):'';

export function createMockServer({origin=null,daily=3,perMinute=10,delay=40,models=['mock-model'],ownKey=false,maxBodyBytes=1048576,now=Date.now}={}){
 const secret=randomBytes(32),sign=value=>createHmac('sha256',secret).update(value).digest('hex');
 const used=new Map(),recent=new Map();
 const day=()=>new Date(now()).toISOString().slice(0,10);
 const visitorOf=request=>{
  const value=(request.headers.cookie||'').split(/;\s*/).find(part=>part.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)||'',[v,signature]=value.split('.');
  return /^[a-f0-9]{48}$/.test(v||'')&&equal(signature,sign('cookie:'+v))?v:null;
 };
 // A page served from another port needs these; behind a dev-server proxy the request is same-origin.
 const cors=request=>origin&&request.headers.origin===origin?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true',Vary:'Origin'}:{};
 const json=(request,response,status,body,headers={})=>{response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...cors(request),...headers});response.end(JSON.stringify(body));};
 const session=(request,response)=>{
  let visitor=visitorOf(request),headers={};
  if(!visitor){visitor=randomBytes(24).toString('hex');headers['Set-Cookie']=`${COOKIE}=${visitor}.${sign('cookie:'+visitor)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;}
  const count=used.get(day()+':'+visitor)||0;
  json(request,response,200,{csrf:sign('csrf:'+visitor),signedIn:false,day:day(),limit:daily,remaining:Math.max(0,daily-count),models,defaultModel:models[0],ownKey},headers);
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
  const key=day()+':'+visitor,count=used.get(key)||0;
  if(!own){
   if(daily<=0)throw new Refusal('ai_sign_in_required');
   if(count>=daily)throw new Refusal('ai_daily_limit');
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
   json(request,response,404,{error:{code:'not_found',message:'The mock serves GET /api/ai/session and POST /api/ai/chat'}});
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
  else if(name==='--per-minute')result.perMinute=Number(value());
  else if(name==='--delay')result.delay=Number(value());
  else if(name==='--models')result.models=value().split(',').filter(Boolean);
  else if(name==='--own-key')result.ownKey=true;
  else throw Error('Unknown option '+name);
 }
 for(const key of ['port','daily','perMinute','delay'])if(result[key]!==undefined&&!(Number.isSafeInteger(result[key])&&result[key]>=0))throw Error('--'+key+' needs a whole number');
 if(result.models&&!result.models.length)throw Error('--models needs at least one name');
 return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let parsed;try{parsed=options(process.argv.slice(2));}catch(error){console.error(error.message);process.exit(2);}
 const {port=8791,...rest}=parsed;
 // Loopback only: this is a development aid, not a service.
 createMockServer(rest).listen(port,'127.0.0.1',()=>console.log(`Site services mock: http://127.0.0.1:${port}/api/ai/session and /api/ai/chat`));
}
