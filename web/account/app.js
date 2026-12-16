// The account page of a site with no application of its own: sign in, register, change the password, delete
// the account, and agree to a client application (an input method, a phone application) signing in with this account.
// The site forwards /api/account/* to the RSSD Center. Nothing is kept in the page but the CSRF value.
const view=document.querySelector('#view'),BASE='/api/account/';
const authorizing=/\/account\/authorize\/(?:index\.html)?$/.test(location.pathname);
let csrf=null,account=null;

function el(tag,props,...children){
 const node=document.createElement(tag);
 for(const [key,value] of Object.entries(props||{})){if(key==='class')node.className=value;else if(key==='text')node.textContent=value;else if(key.startsWith('on'))node.addEventListener(key.slice(2),value);else if(value===true)node.setAttribute(key,'');else if(value!==false&&value!=null)node.setAttribute(key,value);}
 node.append(...children.filter(child=>child!=null&&child!==false));return node;
}
const show=(...nodes)=>view.replaceChildren(...nodes);
const card=(...children)=>el('section',{class:'card'},...children);
const note=(text,kind='hint')=>el('p',{class:kind,role:kind==='error'?'alert':'status',text});

async function failure(response){
 const data=await response.json().catch(()=>null);
 const error=Error(typeof data?.error?.message==='string'?data.error.message:'暂时无法完成，请稍后再试');
 error.code=typeof data?.error?.code==='string'?data.error.code:response.status===404?'not_found':'account_error';return error;
}
// off: the site has no account service; error: it could not be reached just now.
async function open(){
 csrf=null;account=null;let response;
 try{response=await fetch(BASE+'session',{credentials:'same-origin',headers:{accept:'application/json'}});}catch{return 'error';}
 if(!response.ok){const error=await failure(response);return response.status===404||error.code==='service_unavailable'?'off':'error';}
 const data=await response.json().catch(()=>null);
 if(typeof data?.csrf!=='string'||!data.csrf)return 'off';
 csrf=data.csrf;account={signedIn:Boolean(data.signedIn),email:data.account?.email||null,registration:Boolean(data.registration),emailCodes:Boolean(data.emailCodes)};return 'ready';
}
const send=(route,body)=>fetch(BASE+route,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json',accept:'application/json','x-rssd-csrf':csrf},body:JSON.stringify(body||{})});
async function call(route,body){
 let response;
 try{
  response=await send(route,body);
  // The visitor cookie ran out or was cleared: take a new session and send once more.
  if(response.status===403&&(await failure(response.clone())).code==='account_session_required'){
   const signedIn=account?.signedIn;
   if(await open()!=='ready')throw Object.assign(Error('请刷新页面后重试'),{code:'account_session_required'});
   if(signedIn&&!account.signedIn)throw Object.assign(Error('登录已过期，请重新登录'),{code:'account_required'});
   response=await send(route,body);
  }
 }catch(error){if(error.code)throw error;throw Object.assign(Error('网络不通，请稍后再试'),{code:'account_network'});}
 if(!response.ok)throw await failure(response);
 return response.json().catch(()=>({}));
}
// Sign-in, sign-out and password calls answer with the new sign-in state.
async function post(route,body){
 const data=await call(route,body);
 account={...account,signedIn:Boolean(data.signedIn),email:data.account?.email||null};
}
// The mailed-code field: the code and a button that mails one to the address in the same form. The Center
// allows one mail a minute per address, so the button waits that long before it may be used again.
function emailCode(purpose){
 const status=el('span',{class:'sent'}),button=el('button',{type:'button',class:'plain',text:'发送验证码',onclick:async()=>{
  const email=button.closest('form')?.elements.email;
  if(!email?.reportValidity())return;
  button.disabled=true;status.replaceChildren();
  try{
   await call('email-code',{email:email.value.trim(),purpose});
   status.textContent='验证码已寄出，15 分钟内有效。';
   let left=60;const tick=setInterval(()=>{left-=1;button.textContent=left>0?`${left} 秒后可重发`:'重新发送';if(left<=0){clearInterval(tick);button.disabled=false;}},1000);
   button.textContent=`${left} 秒后可重发`;
  }catch(error){status.replaceChildren(note(error.message,'error'));button.disabled=false;}
 }});
 return el('label',{text:'邮箱验证码'},el('span',{class:'code'},el('input',{required:true,type:'text',name:'code',inputmode:'numeric',autocomplete:'one-time-code',pattern:'[0-9]{6}',maxlength:'6',spellcheck:'false'}),button),status);
}

// One form at a time. `run` does the work; a failure shows under the fields and the form can be sent again.
function form({fields,action,run,extra,danger}){
 const status=el('div'),button=el('button',{type:'submit',text:action,...(danger?{class:'danger'}:{})});
 const node=el('form',{onsubmit:async event=>{
  event.preventDefault();if(button.disabled)return;
  button.disabled=true;button.textContent='请稍候…';status.replaceChildren();
  try{await run(Object.fromEntries(new FormData(node)));}
  catch(error){status.replaceChildren(note(error.message,'error'));button.disabled=false;button.textContent=action;}
 }},...fields.map(field=>Array.isArray(field)?el('label',{text:field[0]},el('input',{required:true,...field[1]})):field),status,el('div',{class:'actions'},button,...(extra||[])));
 return node;
}
const EMAIL=['邮箱',{type:'email',name:'email',autocomplete:'email',maxlength:'254'}];
const newPassword=label=>[label,{type:'password',name:'password',autocomplete:'new-password',minlength:'8',maxlength:'200'}];

// Signing in, registering and setting a password with a reset code share one box that redraws itself, so
// it works the same on the account page and above a client's request.
function signedOut(message){
 const box=el('div');
 const draw=(mode,message)=>{
  const link=(text,next)=>el('button',{type:'button',class:'link',text,onclick:()=>draw(next)});
  const chosen={
   signIn:{title:'登录',action:'登录',fields:[EMAIL,['密码',{type:'password',name:'password',autocomplete:'current-password',maxlength:'200'}]],run:v=>post('sign-in',v).then(()=>render())},
   register:account.emailCodes
    ?{title:'注册',action:'注册并登录',hint:'先给邮箱寄一个六位验证码，填好后再设密码。',fields:[EMAIL,emailCode('register'),newPassword('密码（至少 8 个字符）')],
      run:v=>post('register',{email:v.email,code:v.code.trim(),password:v.password}).then(()=>render())}
    :{title:'注册',action:'注册并登录',hint:'邮箱只用来登录，本站不会给它发信，也不验证它。请记好密码。',fields:[EMAIL,newPassword('密码（至少 8 个字符）')],run:v=>post('register',v).then(()=>render())},
   // With mailed codes, a forgotten password is reset by mail; the owner's reset code still works.
   mail:{title:'找回密码',action:'设新密码',hint:'给注册时的邮箱寄一个六位验证码，用它设新密码。',fields:[EMAIL,emailCode('reset'),newPassword('新密码（至少 8 个字符）')],
    run:v=>post('password/reset',{email:v.email,code:v.code.trim(),password:v.password}).then(()=>draw('signIn','新密码已设好，请用它登录。'))},
   reset:{title:'用重置码设新密码',action:'设新密码',hint:'忘记密码时，请联系站长取得重置码。重置码 24 小时内有效，只能用一次。',fields:[['重置码',{type:'text',name:'code',autocomplete:'off',spellcheck:'false',maxlength:'200'}],newPassword('新密码（至少 8 个字符）')],
    run:v=>post('password/reset',{code:v.code.trim(),password:v.password}).then(()=>draw('signIn','新密码已设好，请用它登录。'))}
  }[mode];
  box.replaceChildren(card(el('h2',{text:chosen.title}),chosen.hint&&note(chosen.hint),message&&note(message,'notice'),form(chosen),
   el('p',{class:'links'},mode!=='signIn'&&link('已有账号，去登录','signIn'),mode==='signIn'&&account.registration&&link('还没有账号，去注册','register'),mode==='signIn'&&link('忘记密码',account.emailCodes?'mail':'reset'),mode==='mail'&&link('用站长给的重置码','reset'))));
 };
 draw('signIn',message);return box;
}

function signedIn(message){
 const allowance=el('small',{text:'已登录'}),status=el('div');
 // Today's AI allowance comes from the AI service's session; a site without it shows nothing more.
 fetch('/api/ai/session',{credentials:'same-origin',headers:{accept:'application/json'}}).then(r=>r.ok?r.json():null).then(data=>{
  if(data?.signedIn&&Number.isFinite(data.limit)&&Number.isFinite(data.remaining))allowance.textContent=`今天可用 AI ${data.limit} 次，还剩 ${data.remaining} 次`;
 }).catch(()=>{});
 const out=el('button',{type:'button',class:'plain',text:'退出',onclick:async()=>{
  out.disabled=true;status.replaceChildren();
  try{await post('sign-out');render();}catch(error){status.replaceChildren(note(error.message,'error'));out.disabled=false;}
 }});
 const change=el('div',{},el('button',{type:'button',class:'plain',text:'更改密码',onclick:()=>change.replaceChildren(form({action:'更改密码',
  fields:[['现在的密码',{type:'password',name:'current',autocomplete:'current-password',maxlength:'200'}],newPassword('新密码（至少 8 个字符）')],
  run:v=>post('password',v).then(()=>render('密码已更改，其他设备和应用里的登录已全部退出。'))}))}));
 // Deleting asks for the password and says first what goes: the account is the pool's, so it goes for every site
 // and application that signs in with it, and it cannot be brought back.
 const remove=el('div',{},el('button',{type:'button',class:'plain danger',text:'注销账号',onclick:()=>remove.replaceChildren(
  note('注销后，这个账号会立即永久删除，不能恢复：所有共用这个账号的网站和应用都无法再用它登录，已登录的设备和应用也会全部退出。同一个邮箱以后可以重新注册，但那是一个新账号。','warning'),
  form({action:'永久注销账号',danger:true,fields:[['输入密码确认',{type:'password',name:'password',autocomplete:'current-password',maxlength:'200'}]],
   run:v=>post('delete',{password:v.password}).then(()=>show(signedOut('账号已注销。'))),
   extra:[el('button',{type:'button',class:'plain',text:'取消',onclick:()=>render()})]}))}));
 return [card(el('div',{class:'me'},el('span',{},el('b',{text:account.email}),allowance),out),status),card(el('h2',{text:'密码'}),message&&note(message,'notice'),change),
  card(el('h2',{text:'注销账号'}),remove)];
}

// A client application's request, from the address. All five values or it is not a request.
function clientRequest(){
 const query=new URLSearchParams(location.search);
 const request={clientId:query.get('client_id'),redirectUri:query.get('redirect_uri'),codeChallenge:query.get('code_challenge'),codeChallengeMethod:query.get('code_challenge_method'),state:query.get('state')};
 return Object.values(request).every(value=>typeof value==='string'&&value)?request:null;
}
// The Center says which application is asking; one that is not listed for this site stops here and the
// page never leaves for its address. Only then may the visitor agree or refuse.
async function authorize(request){
 let client;
 try{client=(await call('authorize/check',request)).client;}
 catch(error){return card(note(['account_client_unknown','account_invalid_request'].includes(error.code)?'这个登录请求无效，请回到应用重新开始。':error.message,'error'));}
 const name='「'+client.name+'」';
 if(!account.signedIn)return [card(el('p',{class:'lead',text:name+'想用你在本站的账号登录。请先登录，再决定是否同意。'})),signedOut()];
 const leave=(address,text)=>{show(card(el('p',{class:'lead',role:'status',text})));location.assign(address);};
 const status=el('div');
 const agree=el('button',{type:'button',text:'同意并回到应用',onclick:async()=>{
  agree.disabled=refuse.disabled=true;status.replaceChildren();
  try{leave((await call('authorize',request)).callback,'已同意，正在回到应用。之后可以关闭这个页面。');}
  catch(error){status.replaceChildren(note(error.message,'error'));agree.disabled=refuse.disabled=false;}
 }});
 const refuse=el('button',{type:'button',class:'plain',text:'取消',onclick:()=>{
  const back=new URL(request.redirectUri);back.searchParams.set('error','access_denied');back.searchParams.set('state',request.state);
  leave(back.toString(),'已取消，正在回到应用。之后可以关闭这个页面。');
 }});
 return card(el('h2',{text:name+'请求登录'}),el('p',{class:'lead'},'同意后，'+name+'可以用 ',el('b',{text:account.email}),' 这个账号使用本站的服务。它看不到你的密码。'),
  note('如果你没有在那个应用里点过登录，请选取消。'),status,el('div',{class:'actions'},agree,refuse));
}

// Draws the page for the present state. `message` is shown once to a signed-in visitor.
async function render(message){
 if(!authorizing)return show(...[account.signedIn?signedIn(message):signedOut()].flat());
 const request=clientRequest();
 if(!request)return show(card(note('这个登录请求不完整，请回到应用重新开始。','error')));
 show(note('正在确认登录请求…'));show(...[await authorize(request)].flat());
}
async function start(){
 const site=document.body.dataset.siteName;
 if(site)document.querySelector('#site').textContent=site+' / 账号';
 if(document.body.dataset.accent)document.documentElement.style.setProperty('--accent',document.body.dataset.accent);
 if(authorizing){document.querySelector('#title').textContent='应用登录';document.querySelector('#lead').textContent='';}
 const status=await open();
 if(status==='off')return show(card(el('p',{class:'lead',text:'本站尚未开放登录。'})));
 if(status==='error')return show(card(el('p',{class:'lead',text:'暂时无法确认登录状态。'}),el('div',{class:'actions'},el('button',{type:'button',class:'plain',text:'再试一次',onclick:start}))));
 await render();
}
start();
