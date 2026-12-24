#!/usr/bin/env node
// A stand-in for a site's /api/ai and /api/account routes, for developing an application without a Center.
// It follows docs/app-sites.md: the same routes, headers, limits and error codes, with a canned
// answer instead of a model. Nothing leaves this machine and nothing is stored.
//
//   node scripts/rssd-site-services-mock.mjs [--port 8791] [--origin http://localhost:5173]
//        [--client ime=xsime://sign-in]
//        [--daily 3] [--daily-signed-in 30] [--per-minute 10] [--delay 40] [--models fast,deep] [--own-key]
//        [--no-registration] [--email-codes] [--account-pages] [--notice /privacy/] [--terms /terms/] [--agreement TEXT] [--improve TEXT]
//        [--english JSON] [--identities linuxdo] [--no-identity-create]
//        [--platform linuxdo[=http://127.0.0.1:5187]] [--daily-platform 100] [--platform-sandbox]
//
// Point the application's dev server at it (proxy /api to this port), or give --origin so a page
// served from another port may call it directly.
// A question that starts with "/fail <code>" is refused with that error code, to try out each case.
// Accounts live in memory until the mock stops. The owner's "reset code" button is stood in for by
// POST /mock/reset-code {"email": …}, which only the mock has. With --email-codes the site mails
// six-digit codes for registering and resetting a password; the mock prints each code instead of
// mailing it, and GET /mock/email-code?email=…&purpose=… returns the latest one.
// --account-pages also serves the engine's account pages at /account/ and /account/authorize/, so a
// client application can be taken through a whole sign-in in a browser without a site. --notice names the
// site's notice page, as `services.account.notice` does: the pages then ask for agreement before a sign-in, and
// send its version, 1 here. --terms names the page with the site's terms, which the same box then covers. The mock
// serves neither page, checks the form of a version and keeps none. --agreement and --improve are the
// site's own words of the same names: what else the box says, and the name of the switch for improving the site's AI.
// --english has the pages in English too, for a browser whose language is not Chinese, with the value of the same name:
// {} or {"agreement": …, "improve": …, "clients": {"ime": "XSIME"}}. What the mock itself answers stays Chinese, as at the Center.
// --identities linuxdo adds sign-in with an outside platform ("用 LINUX DO 登录", docs/app-platform-callers.md):
// GET /api/account/oauth/linuxdo/start and …/callback, both redirects, and POST /api/account/credentials.
// The mock is the platform too: its consent page is /mock/oauth/linuxdo/authorize, where you type who you are there.
// --platform linuxdo adds POST /api/ai/platform/linuxdo/chat, the route a linux.do mini app calls
// (docs/app-platform-callers.md): no cookie and no CSRF value, only `Authorization: Bearer <token>`
// signed by the forum. The mock is its own forum: POST /mock/platform/linuxdo/token
// {"sub": "1001", "channel": "production"} returns a token signed with a key made at start-up.
// An origin after "=" is the page that may call the route across origins, as the forum's pages do.
import {createServer} from 'node:http';
import {createHash,createHmac,generateKeyPairSync,randomBytes,sign as signWith,timingSafeEqual,verify} from 'node:crypto';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// The account pages a site's server serves, as web/engine/account-page.mjs writes them.
const PAGES={'/account/':['account/index.html','text/html; charset=utf-8'],'/account/authorize/':['account/authorize/index.html','text/html; charset=utf-8'],
 '/account/style.css':['account/style.css','text/css; charset=utf-8'],'/account/app.js':['account/app.js','text/javascript; charset=utf-8']};
// Builds those pages into a temporary folder and returns it, for the `pages` option.
export async function buildAccountPages({name='Mock site',origin='http://127.0.0.1',accent,notice,terms,agreement,improve,english,noticeVersion='1'}={}){
 const {attachAccount}=await import('../web/engine/account-page.mjs');
 const target=await mkdtemp(join(tmpdir(),'rssd-account-pages-'));
 await attachAccount({target,site:{name,origin,accent,services:{account:{enabled:true,pool:'mock',notice,terms,agreement,improve,english}}},manifest:{hashes:{}},noticeVersion});
 return target;
}
// The application ID the mock's forum knows; a real one is assigned by the platform.
export const MOCK_APP_ID='00000000-0000-7000-8000-000000000000';
const COOKIE='rssd-visitor-mock',ACCOUNT_COOKIE='rssd-account-mock',MINUTE=60000;
// The codes the Center's relay returns, with the status each carries.
export const ERRORS={
 service_unavailable:[403,'Service unavailable'],ai_session_required:[403,'请刷新页面后重试'],ai_sign_in_required:[403,'请登录后使用'],
 ai_invalid_request:[400,'请求格式不正确'],ai_request_rejected:[400,'模型服务拒绝了这次请求'],ai_request_too_large:[413,'请求内容过长'],
 ai_rate_limited:[429,'说得太快了，请稍后再问'],ai_daily_limit:[429,'今天的次数已用完，请明天再来'],ai_site_budget:[429,'本站的额度已用尽，请稍后再来'],
 ai_busy:[503,'现在使用的人较多，请稍后再试'],ai_upstream_unreachable:[502,'模型服务暂时连不上，请稍后再试'],ai_upstream_error:[502,'模型服务暂时不可用，请稍后再试'],
 ai_upstream_rejected:[502,'模型服务暂时不可用，请稍后再试'],ai_own_key_disabled:[403,'本站未开放自带密钥'],ai_own_key_endpoint:[403,'不支持这个模型服务地址'],
 ai_invalid_own_key:[400,'自带密钥格式不正确'],ai_own_key_rejected:[401,'Incorrect API key'],ai_content_refused:[400,'这段内容没有通过审核，请换个说法再试'],
 account_session_required:[403,'请刷新页面后重试'],account_invalid_request:[400,'请求格式不正确'],account_invalid_email:[400,'邮箱格式不正确'],
 account_invalid_password:[400,'密码需要 8 到 200 个字符'],account_registration_closed:[403,'本站暂未开放注册'],account_email_taken:[409,'这个邮箱已经注册，请直接登录'],
 account_sign_in_failed:[401,'邮箱或密码不正确'],account_sign_in_required:[401,'请先登录'],account_wrong_password:[403,'当前密码不正确'],
 account_reset_code_invalid:[403,'重置码无效或已过期'],account_email_code_invalid:[403,'验证码不正确或已过期'],account_email_codes_off:[403,'本站暂不发送邮件验证码'],account_rate_limited:[429,'操作过于频繁，请稍后再试'],
 platform_auth_failed:[401,'授权校验没有通过，请刷新页面后再试'],platform_auth_unavailable:[503,'暂时无法校验授权，请稍后再试'],
 account_no_password:[409,'这个账号还没有设置密码'],account_credentials_set:[409,'这个账号已经有邮箱和密码'],account_reauth_required:[403,'请先重新登录一次，再注销账号'],
 account_identity_state:[403,'登录请求已过期，请重新开始'],account_identity_denied:[403,'LINUX DO 登录没有完成'],account_identity_failed:[502,'LINUX DO 登录没有完成，请再试一次'],
 account_identity_unknown:[403,'这个 LINUX DO 账号还没有绑定本站的账号，请先用邮箱登录，再到账号页绑定'],account_identity_taken:[409,'这个 LINUX DO 账号已经绑定了本站的另一个账号'],
 account_identity_exists:[409,'这个账号已经绑定了另一个 LINUX DO 账号'],
 account_client_unknown:[400,'这个应用没有在本站登记'],account_grant_invalid:[400,'请重新登录'],account_token_invalid:[401,'登录已过期'],
};
const MESSAGES_ERRORS={400:'invalid_request_error',401:'authentication_error',403:'permission_error',404:'not_found_error',413:'request_too_large',429:'rate_limit_error',503:'overloaded_error'};
class Refusal extends Error{constructor(code){super(ERRORS[code][1]);this.code=code;this.status=ERRORS[code][0];}}
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const text=content=>typeof content==='string'?content:Array.isArray(content)?content.map(part=>typeof part?.text==='string'?part.text:'').join(''):'';

export function createMockServer({origin=null,daily=3,dailySignedIn=30,registration=true,emailCodes=false,clients=[],accessSeconds=3600,perMinute=10,delay=40,models=['mock-model'],ownKey=false,maxBodyBytes=1048576,pages=null,platform=null,identities=[],identityCreate=true,now=Date.now}={}){
 const secret=randomBytes(32),sign=value=>createHmac('sha256',secret).update(value).digest('hex');
 const used=new Map(),recent=new Map(),accounts=new Map(),sessions=new Map(),codes=new Map(),failures=new Map(),mailed=new Map();
 // A client's sign-ins: codes waiting to be traded, and the tokens it holds.
 const grants=new Map(),held=new Set();
 // Sign-in with an outside platform. An account is kept under its address; one made by a platform sign-in has
 // none yet and is kept under "platform:number" until it adds one. links: platform user -> account, with the name there.
 // fresh: when a session was started by a platform sign-in. offered: codes the mock's own consent page has handed out.
 const links=new Map(),fresh=new Map(),offered=new Map(),OAUTH_COOKIE='rssd-oauth-mock';
 const emailOf=key=>key.includes('@')?key:null;
 const identitiesOf=key=>[...links].filter(([,link])=>link.account===key).map(([id,link])=>({platform:id.split(':')[0],label:link.label}));
 const shown=key=>({email:emailOf(key)});
 // The account as `session`, `token` and `me` all tell it. improveOff: accounts that do not let the site keep their
 // conversations to improve its AI; the mock keeps none of anybody.
 const improveOff=new Set(),told=key=>({...shown(key),identities:identitiesOf(key),membership:null,improve:!improveOff.has(key)});
 const day=()=>new Date(now()).toISOString().slice(0,10);
 const cookie=(request,name)=>(request.headers.cookie||'').split(/;\s*/).find(part=>part.startsWith(name+'='))?.slice(name.length+1)||'';
 const visitorOf=request=>{
  const value=cookie(request,COOKIE),[v,signature]=value.split('.');
  return /^[a-f0-9]{48}$/.test(v||'')&&equal(signature,sign('cookie:'+v))?v:null;
 };
 // An outside platform's users (docs/app-platform-callers.md). platform: {id, origin, appId, daily, sandbox}.
 // The mock stands in for the platform too: it signs the tokens it later checks, the way linux.do signs a mini app's.
 const PLATFORM_ROUTE=platform?'/api/ai/platform/'+platform.id+'/chat':null,forum=platform?generateKeyPairSync('ec',{namedCurve:'prime256v1'}):null;
 const forumKid=forum?createHash('sha256').update(forum.publicKey.export({type:'spki',format:'der'})).digest('hex'):null;
 const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 // The audience is the address the mock was reached at; a real site's is its registered home.
 const selfOrigin=request=>'http://'+request.headers.host;
 const platformToken=(request,{sub='1001',channel='production',expiresIn=600,appId=platform.appId,path=PLATFORM_ROUTE,trustLevel=1}={})=>{
  const at=Math.floor(now()/1000),head=b64({alg:'ES256',typ:'mini-app-access+jwt',kid:forumKid});
  const body=b64({iss:'https://linux.do',aud:selfOrigin(request),sub:String(sub),trust_level:trustLevel,app_id:appId,version:'0.0.0',channel,scopes:['network.request'],iat:at,nbf:at,exp:at+expiresIn,
   jti:randomBytes(16).toString('hex'),htm:'POST',htu:selfOrigin(request)+path,query_keys:[]});
  return 'Bearer '+head+'.'+body+'.'+signWith('sha256',Buffer.from(head+'.'+body),{key:forum.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
 };
 // The checks that matter to an application under development; the Center's are stricter (rssd/platform-linuxdo.cjs there).
 const platformUser=request=>{
  const refuse=()=>{throw new Refusal('platform_auth_failed');};
  const value=request.headers.authorization;if(typeof value!=='string'||!value.startsWith('Bearer ')||request.url.includes('?'))refuse();
  const parts=value.slice(7).split('.');if(parts.length!==3)refuse();
  let head,claims,good;
  try{head=JSON.parse(Buffer.from(parts[0],'base64url'));claims=JSON.parse(Buffer.from(parts[1],'base64url'));
   good=verify('sha256',Buffer.from(parts[0]+'.'+parts[1]),{key:forum.publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(parts[2],'base64url'));}catch{refuse();}
  const at=Math.floor(now()/1000);
  if(!good||head?.alg!=='ES256'||head.typ!=='mini-app-access+jwt'||head.kid!==forumKid||claims?.iss!=='https://linux.do'||claims.aud!==selfOrigin(request)||claims.app_id!==platform.appId
   ||!(claims.channel==='production'||claims.channel==='sandbox'&&platform.sandbox)||!Array.isArray(claims.scopes)||claims.scopes.length!==1||claims.scopes[0]!=='network.request'
   ||claims.htm!=='POST'||claims.htu!==selfOrigin(request)+PLATFORM_ROUTE||!(claims.exp>at)||!(claims.iat<=at+5)||claims.exp-claims.iat>900||typeof claims.sub!=='string'||!/^[1-9][0-9]{0,19}$/.test(claims.sub))refuse();
  return claims.sub;
 };
 // The forum's pages call from the forum's origin: the route allows that one origin and no credentials.
 const platformCors=()=>platform?.origin?{'Access-Control-Allow-Origin':platform.origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type',Vary:'Origin'}:{};
 // A page served from another port needs these; behind a dev-server proxy the request is same-origin.
 const cors=request=>request.platformRoute?platformCors():origin&&request.headers.origin===origin?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true',Vary:'Origin'}:{};
 const json=(request,response,status,body,headers={})=>{response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...cors(request),...headers});response.end(JSON.stringify(body));};
 // Who is asking: the signed-in account, else the visitor. As in the Center, the allowance follows the account.
 const accountOf=request=>{const email=sessions.get(cookie(request,ACCOUNT_COOKIE));return email&&accounts.has(email)?email:null;};
 // A client shows its user's access token instead of cookies. undefined: no token shown. A token that is not good is refused.
 const bearerOf=request=>{
  const value=request.headers.authorization;
  if(typeof value!=='string'||!/^Bearer rssd_at_/i.test(value))return undefined;
  const found=[...held].find(item=>equal(item.access,value.slice(7))&&item.accessExpires>now()&&accounts.has(item.email));
  if(!found)throw new Refusal('account_token_invalid');
  return found;
 };
 const caller=(request,visitor)=>{const account=bearerOf(request)?.email||accountOf(request);return account?{account,subject:'account:'+account,limit:dailySignedIn}:{account:null,subject:'visitor:'+visitor,limit:daily};};
 const session=(request,response)=>{
  let visitor=visitorOf(request),headers={};const client=Boolean(bearerOf(request));
  if(!visitor&&!client){visitor=randomBytes(24).toString('hex');headers['Set-Cookie']=`${COOKIE}=${visitor}.${sign('cookie:'+visitor)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;}
  const who=caller(request,visitor),count=used.get(day()+':'+who.subject)||0;
  json(request,response,200,{csrf:visitor?sign('csrf:'+visitor):null,signedIn:Boolean(who.account),day:day(),limit:who.limit,remaining:Math.max(0,who.limit-count),ownKey},headers);
 };
 // format is 'chat' (OpenAI-compatible) or 'messages'; the Center turns the latter into the former and back.
 // platformSub: the platform user a platform route has already identified; such a request has no cookie or CSRF value either.
 const chat=async(request,response,raw,format='chat',platformSub=null)=>{
  // A client with a good token is not a page: no cookie, no CSRF value.
  const client=platformSub?null:bearerOf(request),visitor=platformSub?'platform:'+platformSub:client?'client:'+client.email:visitorOf(request);
  if(!client&&!platformSub&&(!visitor||!equal(request.headers['x-rssd-csrf'],sign('csrf:'+visitor))||origin&&request.headers.origin&&request.headers.origin!==origin))throw new Refusal('ai_session_required');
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
  const who=platformSub?{account:null,platform:true,subject:'platform:'+platform.id+':'+platformSub,limit:platform.daily}:caller(request,visitor),key=day()+':'+who.subject,count=used.get(key)||0;
  if(!own){
   if(who.limit<=0)throw new Refusal(who.account||who.platform?'ai_daily_limit':'ai_sign_in_required');
   if(count>=who.limit)throw new Refusal('ai_daily_limit');
   used.set(key,count+1);
  }
  // Like the Center, a paid answer names the model the caller asked for, never the site's.
  const model=own?String(body.model||models[0]):typeof body.model==='string'&&body.model.trim()&&body.model.length<=200&&!/[\x00-\x1f\x7f]/.test(body.model)?body.model:'default';
  const answer=`（本地假服务）收到：${question.slice(0,200)||'空白的问题'}。这里是一段固定的回答，用来检查界面的流式显示。`;
  const id='chatcmpl-mock-'+randomBytes(6).toString('hex'),created=Math.floor(now()/1000),usage={prompt_tokens:Math.ceil(raw.length/4),completion_tokens:answer.length,total_tokens:Math.ceil(raw.length/4)+answer.length};
  if(format==='messages'){
   const message={id:'msg_mock'+randomBytes(6).toString('hex'),type:'message',role:'assistant',model};
   const counted={input_tokens:usage.prompt_tokens,output_tokens:usage.completion_tokens};
   if(!body.stream)return json(request,response,200,{...message,content:[{type:'text',text:answer}],stop_reason:'end_turn',stop_sequence:null,usage:counted});
   response.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no',...cors(request)});
   const event=(type,data={})=>response.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n');
   event('message_start',{message:{...message,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:0,output_tokens:0}}});
   event('content_block_start',{index:0,content_block:{type:'text',text:''}});
   for(const piece of answer.match(/.{1,4}/gsu)){
    if(response.destroyed)return;
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
    event('content_block_delta',{index:0,delta:{type:'text_delta',text:piece}});
   }
   event('content_block_stop',{index:0});event('message_delta',{delta:{stop_reason:'end_turn',stop_sequence:null},usage:counted});event('message_stop');return response.end();
  }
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
 // The version of the site's notice a visitor ticked, where the page sends one.
 const noticeOf=value=>{if(value!==undefined&&(typeof value!=='string'||!/^[A-Za-z0-9._-]{1,64}$/.test(value)))throw new Refusal('account_invalid_request');};
 const setPassword=(email,secret)=>{const salt=randomBytes(16).toString('hex');accounts.set(email,{salt,hash:digest(salt,secret)});for(const [token,owner] of sessions)if(owner===email)sessions.delete(token);for(const item of held)if(item.email===email)held.delete(item);for(const [code,grant] of grants)if(grant.email===email)grants.delete(code);};
 // Deleting an account, as at the Center: the account, its sessions, client tokens, codes and mailed codes.
 const forget=email=>{accounts.delete(email);improveOff.delete(email);for(const [id,link] of links)if(link.account===email)links.delete(id);for(const [token,owner] of sessions)if(owner===email)sessions.delete(token);for(const item of held)if(item.email===email)held.delete(item);
  for(const [code,grant] of grants)if(grant.email===email)grants.delete(code);for(const [code,owner] of codes)if(owner===email)codes.delete(code);for(const key of mailed.keys())if(key.endsWith(':'+email))mailed.delete(key);};
 const matches=(email,secret)=>{const account=accounts.get(email);return Boolean(account?.hash)&&typeof secret==='string'&&equal(account.hash,digest(account.salt,secret));};
 const signedInAs=(email,via=false)=>{const token='rssd_acct_'+randomBytes(32).toString('base64url');sessions.set(token,email);if(via)fresh.set(token,now());return {'Set-Cookie':`${ACCOUNT_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=5184000`};};
 const signedOut={'Set-Cookie':`${ACCOUNT_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`};
 const account=(request,response,route,raw)=>{
  let visitor=visitorOf(request);
  if(request.method==='GET'&&route==='session'){
   const headers={};
   if(!visitor){visitor=randomBytes(24).toString('hex');headers['Set-Cookie']=`${COOKIE}=${visitor}.${sign('cookie:'+visitor)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`;}
   const email=accountOf(request);
   return json(request,response,200,{csrf:sign('csrf:'+visitor),signedIn:Boolean(email),account:email?told(email):null,registration,emailCodes,providers:identities,notice:true},headers);
  }
  if(request.method==='GET'&&route==='me'){const found=bearerOf(request);if(!found)throw new Refusal('account_token_invalid');return json(request,response,200,{account:told(found.email),client:{id:found.clientId}});}
  if(request.method!=='POST')return false;
  // The client's own calls: no cookie and no page.
  // `spent` holds the refresh tokens this sign-in has used up, through every refresh.
  const issue=(email,clientId,spent=[])=>{
   const item={email,clientId,spent,access:'rssd_at_'+randomBytes(32).toString('base64url'),refresh:'rssd_rt_'+randomBytes(32).toString('base64url'),accessExpires:now()+accessSeconds*1000};
   held.add(item);return {tokenType:'Bearer',accessToken:item.access,expiresIn:accessSeconds,refreshToken:item.refresh,account:told(email)};
  };
  if(route==='token'){
   let body;try{body=JSON.parse(raw.toString('utf8'));}catch{throw new Refusal('account_invalid_request');}
   if(body?.grantType==='authorization_code'){
    fields(raw,['grantType','code','codeVerifier','clientId','redirectUri','deviceName']);
    const grant=grants.get(body.code);grants.delete(body.code);
    if(!grant||grant.expires<=now()||grant.clientId!==body.clientId||grant.redirectUri!==body.redirectUri||typeof body.codeVerifier!=='string'||!/^[-._~A-Za-z0-9]{43,128}$/.test(body.codeVerifier)
     ||createHash('sha256').update(body.codeVerifier).digest('base64url')!==grant.challenge||!accounts.has(grant.email))throw new Refusal('account_grant_invalid');
    return json(request,response,201,issue(grant.email,grant.clientId));
   }
   if(body?.grantType==='refresh_token'){
    fields(raw,['grantType','refreshToken','clientId']);
    const item=[...held].find(found=>equal(found.refresh,body.refreshToken)&&found.clientId===body.clientId&&accounts.has(found.email));
    // A refresh token is used once. One that was replaced and is shown again was copied or replayed,
    // so the sign-in it belonged to ends, as at the Center.
    if(!item){
     for(const found of held)if(typeof body.refreshToken==='string'&&found.spent.some(old=>equal(old,body.refreshToken)))held.delete(found);
     throw new Refusal('account_grant_invalid');
    }
    held.delete(item);return json(request,response,201,issue(item.email,item.clientId,[...item.spent,item.refresh]));
   }
   throw new Refusal('account_invalid_request');
  }
  if(route==='token/revoke'){const body=fields(raw,['refreshToken']);for(const item of held)if(equal(item.refresh,body.refreshToken))held.delete(item);return json(request,response,201,{signedIn:false});}
  // The switch for improving the site's AI, from a page with its cookie or from a client with its token.
  const improve=email=>{const body=fields(raw,['agree','notice']);noticeOf(body.notice);if(typeof body.agree!=='boolean')throw new Refusal('account_invalid_request');
   improveOff[body.agree?'delete':'add'](email);return json(request,response,201,{improve:body.agree});};
  if(route==='improve'&&/^Bearer /i.test(request.headers.authorization||'')){const found=bearerOf(request);if(!found)throw new Refusal('account_token_invalid');return improve(found.email);}
  // Deleting an account from a client: its access token names the account, no page and no cookie.
 if(route==='delete'&&/^Bearer /i.test(request.headers.authorization||'')){
  const found=bearerOf(request);if(!found)throw new Refusal('account_token_invalid');
  const body=fields(raw,['password']);if(!accounts.get(found.email).hash)throw new Refusal('account_reauth_required');
  if(!matches(found.email,body.password))throw new Refusal('account_wrong_password');
  forget(found.email);return json(request,response,201,{deleted:true,signedIn:false,account:null});
 }
 if(!visitor||!equal(request.headers['x-rssd-csrf'],sign('csrf:'+visitor))||origin&&request.headers.origin&&request.headers.origin!==origin)throw new Refusal('account_session_required');
  if(route==='authorize/check'||route==='authorize'){
   const body=fields(raw,['clientId','redirectUri','codeChallenge','codeChallengeMethod','state']),client=clients.find(item=>item.id===body.clientId);
   if(!client||!client.redirectUris.includes(body.redirectUri))throw new Refusal('account_client_unknown');
   if(body.codeChallengeMethod!=='S256'||!/^[-_A-Za-z0-9]{43}$/.test(body.codeChallenge||'')||!/^[-._~A-Za-z0-9]{8,200}$/.test(body.state||''))throw new Refusal('account_invalid_request');
   const email=accountOf(request);
   if(route==='authorize/check')return json(request,response,201,{client:{id:client.id,name:client.name},signedIn:Boolean(email),account:email?shown(email):null});
   if(!email)throw new Refusal('account_sign_in_required');
   const code='rssd_code_'+randomBytes(32).toString('base64url'),callback=new URL(body.redirectUri);
   grants.set(code,{email,clientId:client.id,redirectUri:body.redirectUri,challenge:body.codeChallenge,expires:now()+5*MINUTE});
   callback.searchParams.set('code',code);callback.searchParams.set('state',body.state);
   return json(request,response,201,{callback:callback.toString()});
  }
  // A mailed code: 15 minutes, used once, five wrong tries. The real service also limits how often one is sent.
  const spend=(email,purpose,code)=>{
   const key=purpose+':'+email,item=mailed.get(key);
   if(!item||item.expires<=now()||item.tries>=5)return false;
   if(!equal(item.code,code)){item.tries+=1;return false;}
   mailed.delete(key);return true;
  };
  if(route==='email-code'){
   if(!emailCodes)throw new Refusal('account_email_codes_off');
   const body=fields(raw,['email','purpose']),email=address(body.email);
   if(!['register','reset'].includes(body.purpose))throw new Refusal('account_invalid_request');
   // An account that has no address yet may confirm the one it is adding, also where registration is closed.
   if(body.purpose==='register'&&!registration&&!(accountOf(request)&&!emailOf(accountOf(request))))throw new Refusal('account_registration_closed');
   if(body.purpose==='register'&&accounts.has(email))throw new Refusal('account_email_taken');
   if(body.purpose==='register'||accounts.has(email)){
    const code=String(randomBytes(4).readUInt32BE()%1000000).padStart(6,'0');
    mailed.set(body.purpose+':'+email,{code,expires:now()+15*MINUTE,tries:0});
    console.log(`[mock mail] ${body.purpose} code for ${email}: ${code}`);
   }
   return json(request,response,201,{sent:true,expiresIn:900});
  }
  if(route==='register'){
   if(!registration)throw new Refusal('account_registration_closed');
   const body=fields(raw,emailCodes?['email','password','code','notice']:['email','password','notice']),email=address(body.email),secret=secretOf(body.password);
   noticeOf(body.notice);
   if(emailCodes&&!spend(email,'register',body.code))throw new Refusal('account_email_code_invalid');
   if(accounts.has(email))throw new Refusal('account_email_taken');
   setPassword(email,secret);
   return json(request,response,201,{signedIn:true,account:{email}},signedInAs(email));
  }
  if(route==='sign-in'){
   const body=fields(raw,['email','password','notice']),email=address(body.email),failed=(failures.get(email)||[]).filter(at=>at>now()-15*MINUTE);
   noticeOf(body.notice);
   if(failed.length>=10)throw new Refusal('account_rate_limited');
   if(!matches(email,body.password)){failures.set(email,[...failed,now()]);throw new Refusal('account_sign_in_failed');}
   return json(request,response,201,{signedIn:true,account:{email}},signedInAs(email));
  }
  if(route==='credentials'){
   const key=accountOf(request);if(!key)throw new Refusal('account_sign_in_required');
   const body=fields(raw,emailCodes?['email','password','code']:['email','password']),email=address(body.email),secret=secretOf(body.password);
   if(emailOf(key))throw new Refusal('account_credentials_set');
   if(emailCodes&&!spend(email,'register',body.code))throw new Refusal('account_email_code_invalid');
   if(accounts.has(email))throw new Refusal('account_email_taken');
   // The account moves under its address; its sessions, client sign-ins and links follow it.
   const salt=randomBytes(16).toString('hex');accounts.delete(key);accounts.set(email,{salt,hash:digest(salt,secret)});if(improveOff.delete(key))improveOff.add(email);
   for(const [token,owner] of sessions)if(owner===key)sessions.set(token,email);
   for(const item of held)if(item.email===key)item.email=email;for(const grant of grants.values())if(grant.email===key)grant.email=email;for(const link of links.values())if(link.account===key)link.account=email;
   return json(request,response,201,{signedIn:true,account:{email,identities:identitiesOf(email)}});
  }
  if(route==='improve'){const email=accountOf(request);if(!email)throw new Refusal('account_sign_in_required');return improve(email);}
  if(route==='sign-out'){sessions.delete(cookie(request,ACCOUNT_COOKIE));return json(request,response,201,{signedIn:false,account:null},signedOut);}
  if(route==='password'){
   const email=accountOf(request);if(!email)throw new Refusal('account_sign_in_required');
   const body=fields(raw,['current','password']),secret=secretOf(body.password);
   if(!accounts.get(email).hash)throw new Refusal('account_no_password');
   if(!matches(email,body.current))throw new Refusal('account_wrong_password');
   setPassword(email,secret);
   return json(request,response,201,{signedIn:true,account:{email}},signedInAs(email));
  }
  if(route==='delete'){
  const email=accountOf(request);if(!email)throw new Refusal('account_sign_in_required');
  const body=fields(raw,['password']);
  // Without a password: only just after a sign-in with the platform, as at the Center (ten minutes).
  if(!accounts.get(email).hash){if(!(fresh.get(cookie(request,ACCOUNT_COOKIE))>now()-10*MINUTE))throw new Refusal('account_reauth_required');}
  else if(!matches(email,body.password))throw new Refusal('account_wrong_password');
  forget(email);return json(request,response,201,{deleted:true,signedIn:false,account:null},signedOut);
 }
 if(route==='password/reset'&&raw&&/"email"/.test(raw.toString('utf8'))){
   const body=fields(raw,['email','code','password']),email=address(body.email),secret=secretOf(body.password);
   if(!emailCodes||!spend(email,'reset',body.code)||!accounts.has(email))throw new Refusal('account_email_code_invalid');
   setPassword(email,secret);
   return json(request,response,201,{signedIn:false,account:null},signedOut);
  }
  if(route==='password/reset'){
   const body=fields(raw,['code','password']),secret=secretOf(body.password),email=codes.get(body.code);
   if(typeof body.code!=='string'||!email||!accounts.has(email))throw new Refusal('account_reset_code_invalid');
   codes.delete(body.code);setPassword(email,secret);
   return json(request,response,201,{signedIn:false,account:null},signedOut);
  }
  return false;
 };
 // Sign-in with an outside platform: two addresses the browser itself opens. Both answer with a redirect, and
 // what goes wrong comes back to the site as ?account_error=CODE, as from the Center.
 const returnPath=value=>{
  if(typeof value!=='string'||value.length>500||!/^\/(?![\/\\])[\x21-\x7e]*$/.test(value)||value.includes('\\'))return '/account/';
  const url=new URL(value,'http://mock.invalid');return url.origin==='http://mock.invalid'?url.pathname+url.search:'/account/';
 };
 const go=(response,location,cookies=[])=>{response.writeHead(302,{Location:location,'Cache-Control':'no-store','Set-Cookie':cookies});response.end();};
 const oauthCookie=(value,age)=>`${OAUTH_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}`;
 const oauth=(request,response,id,step,query)=>{
  if(!identities.includes(id))throw new Refusal('service_unavailable');
  const refused=(back,error,cookies)=>{
   if(!(error instanceof Refusal))throw error;
   const url=new URL(back,'http://mock.invalid');url.searchParams.set('account_error',error.code);return go(response,url.pathname+url.search,cookies);
  };
  if(step==='start'){
   const state=randomBytes(24).toString('base64url'),back=returnPath(query.get('return'));
   try{noticeOf(query.get('notice')??undefined);}catch(error){return refused(back,error);}
   const body=state+'.'+Buffer.from(back).toString('base64url')+'.'+(now()+10*MINUTE);
   return go(response,'/mock/oauth/'+id+'/authorize?'+new URLSearchParams({state,redirect_uri:'/api/account/oauth/'+id+'/callback'}),[oauthCookie(body+'.'+sign('oauth:'+body),600)]);
  }
  const [state,back64,expires,signature]=cookie(request,OAUTH_COOKIE).split('.'),kept=state&&equal(signature,sign('oauth:'+state+'.'+back64+'.'+expires))&&Number(expires)>now();
  const back=kept?returnPath(Buffer.from(back64,'base64url').toString('utf8')):'/account/',cookies=[oauthCookie('',0)];
  try{
   if(!kept||!equal(query.get('state')||'',state))throw new Refusal('account_identity_state');
   const code=query.get('code');if(!code)throw new Refusal('account_identity_denied');
   const who=offered.get(code);offered.delete(code);if(!who)throw new Refusal('account_identity_failed');
   const link=links.get(id+':'+who.subject),me=accountOf(request);
   if(me){
    // Signed in already: the platform user is linked to this account, and two accounts are never merged.
    if(link&&link.account!==me)throw new Refusal('account_identity_taken');
    if(!link){if([...links].some(([key,item])=>item.account===me&&key.startsWith(id+':')))throw new Refusal('account_identity_exists');links.set(id+':'+who.subject,{account:me,label:who.label});}
    else{link.label=who.label;sessions.delete(cookie(request,ACCOUNT_COOKIE));cookies.push(signedInAs(me,true)['Set-Cookie']);}
   }else if(link){link.label=who.label;cookies.push(signedInAs(link.account,true)['Set-Cookie']);}
   else{
    if(!registration)throw new Refusal('account_registration_closed');
    if(!identityCreate)throw new Refusal('account_identity_unknown');
    const key=id+':'+who.subject;accounts.set(key,{salt:null,hash:null});links.set(key,{account:key,label:who.label});cookies.push(signedInAs(key,true)['Set-Cookie']);
   }
   return go(response,back,cookies);
  }catch(error){return refused(back,error,cookies);}
 };
 // Only in the mock: the platform's own consent page. Whoever you say you are there, you are.
 const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const consent=(response,id,query)=>{
  const state=query.get('state')||'',callback='/api/account/oauth/'+id+'/callback';
  response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
  response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>假的 ${esc(id)} 授权页</title>
<main><h1>假的授权页（只在本地假服务里有）</h1><p>真实的平台会在这里让你登录并同意。这里填什么，你就是谁。</p>
<form method="get" action="/mock/oauth/${esc(id)}/approve"><input type="hidden" name="state" value="${esc(state)}">
<p><label>用户编号 <input name="sub" value="1001" inputmode="numeric" pattern="[1-9][0-9]{0,19}" required></label></p>
<p><label>用户名 <input name="name" value="mock-user" maxlength="100" required></label></p>
<p><button>同意</button> <a href="${esc(callback+'?'+new URLSearchParams({error:'access_denied',state}))}">拒绝</a></p></form></main></html>`);
 };
 const approve=(response,id,query)=>{
  const subject=query.get('sub')||'',label=(query.get('name')||'').trim().slice(0,100);
  if(!/^[1-9][0-9]{0,19}$/.test(subject))throw new Refusal('account_identity_failed');
  const code='mock_code_'+randomBytes(16).toString('hex');offered.set(code,{subject,label:label||subject});
  go(response,'/api/account/oauth/'+id+'/callback?'+new URLSearchParams({code,state:query.get('state')||''}));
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
 const server=createServer(async(request,response)=>{
  const path=new URL(request.url,'http://localhost').pathname;
  request.platformRoute=Boolean(platform)&&path===PLATFORM_ROUTE;
  try{
   if(request.platformRoute){
    // The preflight carries no token; the request itself is judged by the token alone.
    if(request.method==='OPTIONS'){response.writeHead(204,{...platformCors(),'Access-Control-Max-Age':'600'});return response.end();}
    if(request.method==='POST'){
     const sub=platformUser(request),chunks=[];let size=0;
     for await(const part of request){size+=part.length;if(size<=4*1024*1024)chunks.push(part);}
     if(size>4*1024*1024)throw new Refusal('ai_request_too_large');
     return await chat(request,response,Buffer.concat(chunks),'chat',sub);
    }
   }
   if(platform&&request.method==='POST'&&path==='/mock/platform/'+platform.id+'/token'){
    const body=JSON.parse((await read(request)).toString('utf8')||'{}');
    return json(request,response,200,{authorization:platformToken(request,{sub:body.sub,channel:body.channel,expiresIn:body.expiresIn}),expiresIn:body.expiresIn??600});
   }
   if(request.method==='OPTIONS'&&origin){response.writeHead(204,{...cors(request),'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, X-RSSD-CSRF, Authorization','Access-Control-Max-Age':'600'});return response.end();}
   if(pages&&request.method==='GET'&&PAGES[path]){
    const [file,type]=PAGES[path];
    response.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'"});
    return response.end(await readFile(join(pages,file)));
   }
   if(request.method==='GET'&&path==='/api/ai/session')return session(request,response);
   // /api/ai/v1/chat/completions is the same route under the address an OpenAI-style client asks for.
   // /api/ai/messages (and /api/ai/v1/messages) is the same relay for clients that speak the messages format.
   const format=['/api/ai/chat','/api/ai/v1/chat/completions'].includes(path)?'chat':['/api/ai/messages','/api/ai/v1/messages'].includes(path)?'messages':null;
   if(request.method==='POST'&&format){
    const chunks=[];let size=0;
    for await(const part of request){size+=part.length;if(size<=4*1024*1024)chunks.push(part);}
    if(size>4*1024*1024)throw new Refusal('ai_request_too_large');
    return await chat(request,response,Buffer.concat(chunks),format);
   }
   const signIn=request.method==='GET'&&path.match(/^\/api\/account\/oauth\/([a-z][a-z0-9-]*)\/(start|callback)$/),query=new URL(request.url,'http://localhost').searchParams;
   if(signIn)return oauth(request,response,signIn[1],signIn[2],query);
   const forum=request.method==='GET'&&path.match(/^\/mock\/oauth\/([a-z][a-z0-9-]*)\/(authorize|approve)$/);
   if(forum&&identities.includes(forum[1]))return forum[2]==='authorize'?consent(response,forum[1],query):approve(response,forum[1],query);
   if(path.startsWith('/api/account/')&&['GET','POST'].includes(request.method)){
    if(account(request,response,path.slice('/api/account/'.length),request.method==='POST'?await read(request):null)!==false)return;
   }
   if(request.method==='POST'&&path==='/mock/reset-code')return resetCode(request,response,await read(request));
   if(request.method==='GET'&&path==='/mock/email-code'){
    const query=new URL(request.url,'http://localhost').searchParams,item=mailed.get(query.get('purpose')+':'+String(query.get('email')||'').trim().toLowerCase());
    return item?json(request,response,200,{code:item.code}):json(request,response,404,{error:{code:'not_found',message:'No code was mailed to that address'}});
   }
   json(request,response,404,{error:{code:'not_found',message:'The mock serves /api/ai/session, /api/ai/chat, /api/ai/messages and the /api/account routes of docs/app-sites.md, and with --platform the route of docs/app-platform-callers.md'}});
  }catch(error){
   if(response.headersSent)return response.end();
   if(error instanceof Refusal&&/\/messages$/.test(path))return json(request,response,error.status,{type:'error',error:{type:MESSAGES_ERRORS[error.status]||'api_error',code:error.code,message:error.message}});
   if(error instanceof Refusal)return json(request,response,error.status,{error:{code:error.code,message:error.message}});
   json(request,response,500,{error:{code:'mock_error',message:String(error?.message||error)}});
  }
 });
 // For tests: a token as the mock's forum signs it, with any claim changed.
 if(platform)server.platformToken=(base,claims)=>platformToken({headers:{host:new URL(base).host}},claims);
 return server;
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
  else if(name==='--email-codes')result.emailCodes=true;
  else if(name==='--identities'){result.identities=value().split(',').map(item=>item.trim()).filter(Boolean);if(result.identities.some(id=>id!=='linuxdo'))throw Error('--identities knows linuxdo only');}
  else if(name==='--no-identity-create')result.identityCreate=false;
  else if(name==='--account-pages')result.accountPages=true;
  else if(['--notice','--terms','--agreement','--improve'].includes(name))result[name.slice(2)]=value();
  else if(name==='--english')result.english=JSON.parse(value());
  else if(name==='--client'){
   // --client id=redirect-uri[,redirect-uri]  (repeatable)
   const [id,uris]=value().split(/=(.*)/s);if(!/^[a-z][a-z0-9-]{1,48}$/.test(id||'')||!uris)throw Error('--client needs id=redirect-uri');
   (result.clients??=[]).push({id,name:id,redirectUris:uris.split(',').filter(Boolean)});
  }
  else if(name==='--per-minute')result.perMinute=Number(value());
  else if(name==='--delay')result.delay=Number(value());
  else if(name==='--models')result.models=value().split(',').filter(Boolean);
  else if(name==='--own-key')result.ownKey=true;
  else if(name==='--platform'){
   // --platform id[=origin of the page that calls across origins]
   const [id,from]=value().split(/=(.*)/s);if(id!=='linuxdo')throw Error('--platform knows linuxdo only');
   result.platform={...result.platform,id,origin:from?new URL(from).origin:null};
  }
  else if(name==='--daily-platform')result.platform={...result.platform,daily:Number(value())};
  else if(name==='--platform-sandbox')result.platform={...result.platform,sandbox:true};
  else throw Error('Unknown option '+name);
 }
 for(const key of ['port','daily','dailySignedIn','perMinute','delay'])if(result[key]!==undefined&&!(Number.isSafeInteger(result[key])&&result[key]>=0))throw Error('--'+key+' needs a whole number');
 if(result.models&&!result.models.length)throw Error('--models needs at least one name');
 if(result.platform){
  if(!result.platform.id)throw Error('--daily-platform and --platform-sandbox need --platform');
  result.platform={appId:MOCK_APP_ID,daily:100,sandbox:false,...result.platform};
  if(!(Number.isSafeInteger(result.platform.daily)&&result.platform.daily>=0))throw Error('--daily-platform needs a whole number');
 }
 return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let parsed;try{parsed=options(process.argv.slice(2));}catch(error){console.error(error.message);process.exit(2);}
 const {port=8791,accountPages,notice,terms,agreement,improve,english,...rest}=parsed;
 if(accountPages)rest.pages=await buildAccountPages({origin:'http://127.0.0.1:'+port,notice,terms,agreement,improve,english});
 // Loopback only: this is a development aid, not a service.
 createMockServer(rest).listen(port,'127.0.0.1',()=>console.log(`Site services mock: http://127.0.0.1:${port}/api/ai/* and /api/account/*`+(rest.pages?`, pages at /account/`:'')+(rest.platform?`, ${rest.platform.id} users at /api/ai/platform/${rest.platform.id}/chat`:'')));
}
