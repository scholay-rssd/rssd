// The account page of a site with no application of its own: sign in, register, change the password, delete
// the account, and agree to a client application (an input method, a phone application) signing in with this account.
// Where the site offers it, a visitor also signs in with an outside platform ("用 LINUX DO 登录"): a plain link to
// the site's own /api/account/oauth/…/start, which sends the browser to the platform and back here.
// The site forwards /api/account/* to the RSSD Center. Nothing is kept in the page but the CSRF value.
const view=document.querySelector('#view'),BASE='/api/account/';
const authorizing=/\/account\/authorize\/(?:index\.html)?$/.test(location.pathname);
// The page is in English for a browser whose language is not Chinese, on a site that has it in English too. What it then says of
// the site itself comes with that: the site's name, its home page, its own words and what its applications are called.
const ENGLISH=(()=>{
 const own=document.body.dataset.english,language=globalThis.navigator?.language||'zh';
 return own&&!/^(?:zh|yue)(?![a-z])/i.test(language)?JSON.parse(own):null;
})();
// Everything the page says is written in both languages, side by side.
const t=(chinese,english)=>ENGLISH?english:chinese;
const TITLE=authorizing?t('应用登录','App sign-in'):t('账号','Account');
let csrf=null,account=null;
// The platforms this page knows how to name. One the Center offers and the page does not know is not shown.
const PLATFORMS={linuxdo:'LINUX DO'};
// A platform sign-in comes back with only a code in the address; the words are here.
const SIGN_IN_ERRORS={
 account_identity_state:t('登录请求已过期，请重新开始。','That sign-in has expired. Please start again.'),
 account_identity_denied:t('登录没有完成：没有在对方的页面上同意。','Not signed in: it was not approved on the other site.'),
 account_identity_failed:t('登录没有完成，请再试一次。','Sign-in did not finish. Please try again.'),
 account_identity_unavailable:t('暂时连不上对方的服务，请稍后再试。','The other site cannot be reached right now. Please try again later.'),
 account_identity_inactive:t('那个账号还没有激活，不能用来登录。','That account is not active yet and cannot be used to sign in.'),
 account_identity_unknown:t('那个账号还没有绑定本站的账号。请先用邮箱登录，再到账号页绑定。','That account is not linked to an account here. Sign in with your email first, then link it on the account page.'),
 account_identity_taken:t('那个账号已经绑定了本站的另一个账号。','That account is already linked to another account here.'),
 account_identity_exists:t('这个账号已经绑定了另一个同类账号。','This account is already linked to another account of that kind.'),
 account_registration_closed:t('本站暂未开放注册。','Registration is closed for now.'),
 account_sign_in_failed:t('这个账号无法登录。','This account cannot sign in.'),
 account_rate_limited:t('操作过于频繁，请稍后再试。','Please wait a while before you try again.')};
// What the Center refuses comes with its own words, which are Chinese. These say the same in English, by the code.
const REFUSALS={
 service_unavailable:'This service is not available right now.',account_session_required:'Please reload the page and try again.',account_invalid_request:'That request is not valid. Please reload the page and try again.',
 account_invalid_email:'Please enter a valid email address.',account_invalid_password:'A password needs 8 to 200 characters.',account_registration_closed:'Registration is closed for now.',
 account_email_taken:'This email is already registered.',account_sign_in_failed:'Wrong email or password.',account_sign_in_required:'Please sign in first.',account_wrong_password:'Wrong password.',
 account_reset_code_invalid:'The reset code is wrong or has expired.',account_email_code_invalid:'The code is wrong or has expired.',account_email_codes_off:'This site does not send codes by email for now.',
 account_mail_failed:'The email could not be sent. Please try again later.',account_rate_limited:'Please wait a while before you try again.',account_no_password:'This account has no password yet.',
 account_credentials_set:'This account already has an email and a password.',account_reauth_required:'Please sign in again first, then delete the account.',account_client_unknown:'This app is not registered with this site.'};
const identityName=item=>PLATFORMS[item.platform]+t('：',': ')+item.label;
// What to call the signed-in account: its address, or who it is on the platform it came in through.
const accountName=()=>account.email||account.identities.map(identityName).join(t('、',', '))||t('已登录的账号','Your account');
// The start of a platform sign-in, coming back to this page as it is now.
const startAddress=(id,ticked)=>BASE+'oauth/'+id+'/start?return='+encodeURIComponent(location.pathname+location.search)+(agreed(ticked).notice?'&notice='+VERSION:'');
// The site's notice page, where it has one: signing in and registering then need the box ticked.
const ownPage=path=>/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(path||'')?path:'';
const NOTICE=ownPage(document.body.dataset.notice);
// Its page with the terms of an account, where it has one. The same box covers both.
const TERMS=NOTICE&&ownPage(document.body.dataset.terms);
// The version those pages state of themselves. The Center is told it with the sign-in, only when the box was ticked for it,
// and only if its session says it takes one: a Center that does not know the field refuses the whole sign-in.
const VERSION=/^[A-Za-z0-9._-]{1,64}$/.test(document.body.dataset.noticeVersion||'')?document.body.dataset.noticeVersion:'';
const agreed=ticked=>NOTICE&&VERSION&&account.notice&&ticked?{notice:VERSION}:{};
// One box and never ticked beforehand. The site may add a few words of its own, such as who processes what is sent to its AI.
const AGREEMENT=(ENGLISH||document.body.dataset).agreement||'';
const beside=(href,text)=>el('a',{href,target:'_blank',rel:'noopener',text});
const agreement=()=>NOTICE&&el('label',{class:'agree'},el('input',{required:true,type:'checkbox',name:'agreed',value:'yes'}),
 el('span',{text:t('我已阅读并同意','I have read and agree to the ')},TERMS&&beside(TERMS,t('《用户协议》','Terms of Service')),TERMS&&t('和',' and the '),beside(NOTICE,t('《隐私说明》','Privacy Notice')),AGREEMENT&&t('，',', and ')+AGREEMENT,ENGLISH&&'.'));
// What the site calls its switch for improving its AI; without it the page has none.
const IMPROVE=(ENGLISH||document.body.dataset).improve||'';
// A platform sign-in starts with a link, so the box is checked here: unticked, the link asks for it and goes nowhere.
const platformLink=(id,text)=>el('a',{class:'button plain',href:startAddress(id),text,onclick:event=>{
 const box=NOTICE&&event.currentTarget.closest('.card')?.querySelector('input[name=agreed]');
 if(box&&!box.checked){event.preventDefault();box.reportValidity();}
 // Linking a platform to a signed-in account has no box, and says nothing of the notice.
 else if(box)event.currentTarget.href=startAddress(id,true);
}});

function el(tag,props,...children){
 const node=document.createElement(tag);
 for(const [key,value] of Object.entries(props||{})){if(key==='class')node.className=value;else if(key==='text')node.textContent=value;else if(key.startsWith('on'))node.addEventListener(key.slice(2),value);else if(value===true)node.setAttribute(key,'');else if(value!==false&&value!=null)node.setAttribute(key,value);}
 node.append(...children.filter(child=>child!=null&&child!==false));return node;
}
const show=(...nodes)=>view.replaceChildren(...nodes);
const card=(...children)=>el('section',{class:'card'},...children);
const note=(text,kind='hint')=>el('p',{class:kind,role:kind==='error'?'alert':'status',text});

async function failure(response){
 const data=await response.json().catch(()=>null),code=typeof data?.error?.code==='string'?data.error.code:response.status===404?'not_found':'account_error';
 const said=ENGLISH?Object.hasOwn(REFUSALS,code)&&REFUSALS[code]:data?.error?.message;
 return Object.assign(Error(typeof said==='string'?said:t('暂时无法完成，请稍后再试','That did not work. Please try again later.')),{code});
}
// off: the site has no account service; error: it could not be reached just now. Either leaves what the page knows as it was.
async function open(){
 let response;
 try{response=await fetch(BASE+'session',{credentials:'same-origin',headers:{accept:'application/json'}});}catch{return 'error';}
 if(!response.ok){const error=await failure(response);return response.status===404||error.code==='service_unavailable'?'off':'error';}
 const data=await response.json().catch(()=>null);
 if(typeof data?.csrf!=='string'||!data.csrf)return 'off';
 const known=list=>(Array.isArray(list)?list:[]).filter(item=>typeof item?.label==='string'&&Object.hasOwn(PLATFORMS,item?.platform));
 csrf=data.csrf;account={signedIn:Boolean(data.signedIn),email:data.account?.email||null,registration:Boolean(data.registration),emailCodes:Boolean(data.emailCodes),notice:data.notice===true,
  providers:(Array.isArray(data.providers)?data.providers:[]).filter(id=>Object.hasOwn(PLATFORMS,id)),identities:known(data.account?.identities),
  // Whether its conversations may improve the site's AI. A Center that does not say so has no switch to turn.
  improve:typeof data.account?.improve==='boolean'?data.account.improve:null};return 'ready';
}
const send=(route,body)=>fetch(BASE+route,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json',accept:'application/json','x-rssd-csrf':csrf},body:JSON.stringify(body||{})});
async function call(route,body){
 let response;
 try{
  response=await send(route,body);
  // The visitor cookie ran out or was cleared: take a new session and send once more.
  if(response.status===403&&(await failure(response.clone())).code==='account_session_required'){
   const signedIn=account?.signedIn;
   if(await open()!=='ready')throw Object.assign(Error(t('请刷新页面后重试','Please reload the page and try again.')),{code:'account_session_required'});
   if(signedIn&&!account.signedIn)throw Object.assign(Error(t('登录已过期，请重新登录','Your sign-in has expired. Please sign in again.')),{code:'account_required'});
   response=await send(route,body);
  }
 }catch(error){if(error.code)throw error;throw Object.assign(Error(t('网络不通，请稍后再试','No connection. Please try again later.')),{code:'account_network'});}
 if(!response.ok)throw await failure(response);
 return response.json().catch(()=>({}));
}
// Sign-in, sign-out and password calls answer with the new sign-in state.
async function post(route,body){
 const data=await call(route,body);
 account={...account,signedIn:Boolean(data.signedIn),email:data.account?.email||null,identities:data.signedIn?account.identities:[],improve:data.signedIn?account.improve:null};
}
// What follows a sign-in on the account page. It is answered with little more than the address, and what else the page shows
// comes with the session. Should that not be had just now, the page shows what it knows.
async function home(){await open();return render(undefined,account.signedIn?undefined:SIGN_IN_ERRORS.account_identity_failed);}
// The mailed-code field: the code and a button that mails one to the address in the same form. The Center
// allows one mail a minute per address, so the button waits that long before it may be used again.
function emailCode(purpose){
 const status=el('span',{class:'sent'}),button=el('button',{type:'button',class:'plain',text:t('发送验证码','Send code'),onclick:async()=>{
  const email=button.closest('form')?.elements.email;
  if(!email?.reportValidity())return;
  button.disabled=true;status.replaceChildren();
  try{
   await call('email-code',{email:email.value.trim(),purpose});
   status.textContent=t('验证码已寄出，15 分钟内有效。','Code sent. It is valid for 15 minutes.');
   let left=60;const waiting=()=>t(`${left} 秒后可重发`,`Resend in ${left} s`),tick=setInterval(()=>{left-=1;button.textContent=left>0?waiting():t('重新发送','Resend');if(left<=0){clearInterval(tick);button.disabled=false;}},1000);
   button.textContent=waiting();
  }catch(error){status.replaceChildren(note(error.message,'error'));button.disabled=false;}
 }});
 return el('label',{text:t('邮箱验证码','Code from the email')},el('span',{class:'code'},el('input',{required:true,type:'text',name:'code',inputmode:'numeric',autocomplete:'one-time-code',pattern:'[0-9]{6}',maxlength:'6',spellcheck:'false'}),button),status);
}

// One form at a time. `run` does the work; a failure shows under the fields and the form can be sent again.
function form({fields,action,run,extra,danger}){
 const status=el('div'),button=el('button',{type:'submit',text:action,...(danger?{class:'danger'}:{})});
 const node=el('form',{onsubmit:async event=>{
  // A browser checks the fields before it sends a form by itself. One that a script sends is checked here.
  event.preventDefault();if(button.disabled||!node.reportValidity())return;
  button.disabled=true;button.textContent=t('请稍候…','One moment…');status.replaceChildren();
  try{await run(Object.fromEntries(new FormData(node)));}
  catch(error){status.replaceChildren(note(error.message,'error'));button.disabled=false;button.textContent=action;}
 }},...fields.map(field=>Array.isArray(field)?el('label',{text:field[0]},el('input',{required:true,...field[1]})):field),status,el('div',{class:'actions'},button,...(extra||[])));
 return node;
}
const EMAIL=[t('邮箱','Email'),{type:'email',name:'email',autocomplete:'email',maxlength:'254'}];
const PASSWORD=t('密码（至少 8 个字符）','Password (at least 8 characters)'),NEW_PASSWORD=t('新密码（至少 8 个字符）','New password (at least 8 characters)');
const newPassword=label=>[label,{type:'password',name:'password',autocomplete:'new-password',minlength:'8',maxlength:'200'}];

// Signing in, registering and setting a password with a reset code share one box that redraws itself, so
// it works the same on the account page and below a client's request. `done` is what follows a sign-in made here.
function signedOut(message,kind='notice',done=home){
 const box=el('div');
 const draw=(mode,message,kind='notice')=>{
  const link=(text,next)=>el('button',{type:'button',class:'link',text,onclick:()=>draw(next)}),renewed=()=>draw('signIn',t('新密码已设好，请用它登录。','Your new password is set. Sign in with it.'));
  const chosen={
   signIn:{title:t('登录','Sign in'),action:t('登录','Sign in'),fields:[EMAIL,[t('密码','Password'),{type:'password',name:'password',autocomplete:'current-password',maxlength:'200'}],agreement()],run:v=>post('sign-in',{email:v.email,password:v.password,...agreed(v.agreed)}).then(done)},
   register:account.emailCodes
    ?{title:t('注册','Register'),action:t('注册并登录','Register and sign in'),hint:t('先给邮箱寄一个六位验证码，填好后再设密码。','We first email you a six-digit code. Enter it, then choose a password.'),
      fields:[EMAIL,emailCode('register'),newPassword(PASSWORD),agreement()],
      run:v=>post('register',{email:v.email,code:v.code.trim(),password:v.password,...agreed(v.agreed)}).then(done)}
    :{title:t('注册','Register'),action:t('注册并登录','Register and sign in'),hint:t('邮箱只用来登录，本站不会给它发信，也不验证它。请记好密码。','Your email is only for signing in. This site does not check it or write to it, so please remember your password.'),
      fields:[EMAIL,newPassword(PASSWORD),agreement()],run:v=>post('register',{email:v.email,password:v.password,...agreed(v.agreed)}).then(done)},
   // With mailed codes, a forgotten password is reset by mail; the owner's reset code still works.
   mail:{title:t('找回密码','Reset your password'),action:t('设新密码','Set new password'),hint:t('给注册时的邮箱寄一个六位验证码，用它设新密码。','We send a six-digit code to the email you registered with. Use it to set a new password.'),
    fields:[EMAIL,emailCode('reset'),newPassword(NEW_PASSWORD)],run:v=>post('password/reset',{email:v.email,code:v.code.trim(),password:v.password}).then(renewed)},
   reset:{title:t('用重置码设新密码','Set a new password with a reset code'),action:t('设新密码','Set new password'),hint:t('忘记密码时，请联系站长取得重置码。重置码 24 小时内有效，只能用一次。','Forgot your password? Ask the site owner for a reset code. It is valid for 24 hours and works once.'),
    fields:[[t('重置码','Reset code'),{type:'text',name:'code',autocomplete:'off',spellcheck:'false',maxlength:'200'}],newPassword(NEW_PASSWORD)],run:v=>post('password/reset',{code:v.code.trim(),password:v.password}).then(renewed)}
  }[mode];
  // Signing in and registering are one step with a platform: whoever has no account here yet gets one.
  const others=['signIn','register'].includes(mode)&&account.providers.length>0&&el('div',{class:'others'},
   ...account.providers.map(id=>platformLink(id,t(`用 ${PLATFORMS[id]} 登录`,`Sign in with ${PLATFORMS[id]}`))),
   note(account.registration?t('第一次这样登录会为你建一个本站账号，不用另设密码。','The first time, this creates an account here for you, with no password to set.'):t('只有已经绑定过的账号能这样登录。','This works only for accounts that are already linked.')));
  box.replaceChildren(card(el('h2',{text:chosen.title}),chosen.hint&&note(chosen.hint),message&&note(message,kind),form(chosen),others,
   el('p',{class:'links'},mode!=='signIn'&&link(t('已有账号，去登录','Have an account? Sign in'),'signIn'),mode==='signIn'&&account.registration&&link(t('还没有账号，去注册','No account yet? Register'),'register'),
    mode==='signIn'&&link(t('忘记密码','Forgot password'),account.emailCodes?'mail':'reset'),mode==='mail'&&link(t('用站长给的重置码','Use a reset code from the site owner'),'reset'))));
 };
 draw('signIn',message,kind);return box;
}

function signedIn(message){
 const allowance=el('small',{text:t('已登录','Signed in')}),status=el('div');
 // Today's AI allowance comes from the AI service's session; a site without it shows nothing more.
 fetch('/api/ai/session',{credentials:'same-origin',headers:{accept:'application/json'}}).then(r=>r.ok?r.json():null).then(data=>{
  if(data?.signedIn&&Number.isFinite(data.limit)&&Number.isFinite(data.remaining))allowance.textContent=t(`今天可用 AI ${data.limit} 次，还剩 ${data.remaining} 次`,`AI today: ${data.remaining} of ${data.limit} requests left`);
 }).catch(()=>{});
 const out=el('button',{type:'button',class:'plain',text:t('退出','Sign out'),onclick:async()=>{
  out.disabled=true;status.replaceChildren();
  try{await post('sign-out');render();}catch(error){status.replaceChildren(note(error.message,'error'));out.disabled=false;}
 }});
 // Whether the site may keep this account's conversations to improve its AI: it may until the visitor turns it off, and
 // turning it off deletes them. What a review for safety keeps is not among them, which the line below says.
 const improving=IMPROVE&&account.improve!==null&&(()=>{
  let on=account.improve;
  const failed=el('div'),box=el('input',{type:'checkbox',role:'switch',onchange:async()=>{
   box.disabled=true;failed.replaceChildren();
   // Read first and kept then: the call may have taken a new session, and with it a new `account`.
   try{const {improve}=await call('improve',{agree:box.checked,...(VERSION?{notice:VERSION}:{})});on=account.improve=improve===true;}
   catch(error){failed.replaceChildren(note(error.message,'error'));}
   // What the Center said last, whatever was clicked.
   box.checked=on;box.disabled=false;
  }});
  box.checked=on;
  return card(el('label',{class:'agree switch'},box,el('span',{text:IMPROVE})),failed,note(t('关掉后，对话只为安全审核保留 30 天。','When off, conversations are kept for 30 days for safety review only.')));
 })();
 const change=el('div',{},el('button',{type:'button',class:'plain',text:t('更改密码','Change password'),onclick:()=>change.replaceChildren(form({action:t('更改密码','Change password'),
  fields:[[t('现在的密码','Current password'),{type:'password',name:'current',autocomplete:'current-password',maxlength:'200'}],newPassword(NEW_PASSWORD)],
  run:v=>post('password',v).then(()=>render(t('密码已更改，其他设备和应用里的登录已全部退出。','Password changed. Every other device and app has been signed out.')))}))}));
 // An account that came in through a platform has no address and no password until it sets them here.
 const only=account.identities.map(item=>PLATFORMS[item.platform]).join(t('、',', '))||t('第三方账号','an outside account');
 const credentials=el('div',{},note(t(`这个账号现在只能用 ${only} 登录。那边的账号用不了的时候，这个账号也就进不来了，站长也没有办法帮你找回。设置邮箱和密码后，两种方式都能登录。`,`You can only sign in to this account with ${only}. If you lose access there, you lose this account too, and the site owner cannot get it back for you. Set an email and a password to have a second way in.`)),
  el('button',{type:'button',class:'plain',text:t('设置邮箱和密码','Set email and password'),onclick:()=>credentials.replaceChildren(form({action:t('设置邮箱和密码','Set email and password'),
   fields:[EMAIL,account.emailCodes&&emailCode('register'),newPassword(PASSWORD)].filter(Boolean),
   run:async v=>{const data=await call('credentials',account.emailCodes?{email:v.email,code:v.code.trim(),password:v.password}:{email:v.email,password:v.password});
    account={...account,email:data.account?.email||null};render(t('邮箱和密码已设置，以后也可以用它们登录。','Email and password set. You can now sign in with them too.'));},
   extra:[el('button',{type:'button',class:'plain',text:t('取消','Cancel'),onclick:()=>render()})]}))}));
 // Which platforms the account is linked to, and a way to link one the site offers. There is no unlinking yet.
 const free=account.providers.filter(id=>!account.identities.some(item=>item.platform===id));
 const linked=(account.identities.length>0||free.length>0)&&card(el('h2',{text:t('第三方登录','Other ways to sign in')}),
  ...account.identities.map(item=>el('p',{class:'lead',text:t('已绑定 ','Linked to ')+identityName(item)})),
  free.length>0&&el('div',{class:'others'},...free.map(id=>platformLink(id,t(`绑定 ${PLATFORMS[id]}`,`Link ${PLATFORMS[id]}`))),note(t('绑定后，也可以用它登录这个账号。绑定之后暂时不能解除。','Once linked, you can also sign in with it. It cannot be unlinked for now.'))));
 const DELETE=t('注销账号','Delete account'),GONE=t('注销后，这个账号会立即永久删除，不能恢复：所有共用这个账号的网站和应用都无法再用它登录，已登录的设备和应用也会全部退出。','This deletes the account at once and for good. No site or app that shares it can sign in with it any more, and every device and app is signed out.');
 // Without a password, deleting needs a sign-in with the platform in the last ten minutes instead: the link starts one.
 const again=()=>el('div',{},note(t('为了确认是你本人，请先重新登录一次，10 分钟内回到这里再注销。','To confirm it is you, sign in again, then come back here within 10 minutes to delete the account.'),'warning'),
  el('div',{class:'others'},...account.identities.map(item=>platformLink(item.platform,t(`重新用 ${PLATFORMS[item.platform]} 登录`,`Sign in with ${PLATFORMS[item.platform]} again`)))));
 const removeNow=el('div',{},el('button',{type:'button',class:'plain danger',text:DELETE,onclick:()=>removeNow.replaceChildren(
  note(GONE+t('以后再用同一个第三方账号登录，得到的是一个新账号。',' If you later sign in with the same outside account, you get a new account here.'),'warning'),
  form({action:t('永久注销账号','Delete for good'),danger:true,fields:[],
   run:()=>post('delete',{}).then(()=>show(signedOut(t('账号已注销。','Your account has been deleted.'))),error=>{if(error.code!=='account_reauth_required')throw error;removeNow.replaceChildren(again());}),
   extra:[el('button',{type:'button',class:'plain',text:t('取消','Cancel'),onclick:()=>render()})]}))}));
 // Deleting asks for the password and says first what goes: the account is the pool's, so it goes for every site
 // and application that signs in with it, and it cannot be brought back.
 const remove=el('div',{},el('button',{type:'button',class:'plain danger',text:DELETE,onclick:()=>remove.replaceChildren(
  note(GONE+t('同一个邮箱以后可以重新注册，但那是一个新账号。',' You can register the same email again later, but that is a new account.'),'warning'),
  form({action:t('永久注销账号','Delete for good'),danger:true,fields:[[t('输入密码确认','Enter your password to confirm'),{type:'password',name:'password',autocomplete:'current-password',maxlength:'200'}]],
   run:v=>post('delete',{password:v.password}).then(()=>show(signedOut(t('账号已注销。','Your account has been deleted.')))),
   extra:[el('button',{type:'button',class:'plain',text:t('取消','Cancel'),onclick:()=>render()})]}))}));
 return [card(el('div',{class:'me'},el('span',{},el('b',{text:accountName()}),allowance),out),status),improving,
  account.email?card(el('h2',{text:t('密码','Password')}),message&&note(message,'notice'),change):card(el('h2',{text:t('邮箱和密码','Email and password')}),message&&note(message,'notice'),credentials),
  linked,card(el('h2',{text:DELETE}),account.email?remove:removeNow)].filter(Boolean);
}

// A client application's request, from the address. All five values or it is not a request.
function clientRequest(){
 const query=new URLSearchParams(location.search);
 const request={clientId:query.get('client_id'),redirectUri:query.get('redirect_uri'),codeChallenge:query.get('code_challenge'),codeChallengeMethod:query.get('code_challenge_method'),state:query.get('state')};
 return Object.values(request).every(value=>typeof value==='string'&&value)?request:null;
}
// The Center says which application is asking; one that is not listed for this site stops here and the
// page never leaves for its address. Only then may the visitor agree or refuse. Whoever signs in or registers right
// here, under the application's name and with the box ticked, agrees with that and goes back to it at once. Only the form's
// own answer says that this happened: a visitor who was signed in already, or who comes back from a platform, is asked. So
// is everybody where the site has no box: a password manager can send such a form with nobody there.
async function authorize(request,failed){
 let client;
 try{client=(await call('authorize/check',request)).client;}
 catch(error){return card(note(['account_client_unknown','account_invalid_request'].includes(error.code)?t('这个登录请求无效，请回到应用重新开始。','This sign-in request is not valid. Go back to the app and start again.'):error.message,'error'));}
 // The Center has one name for an application. The site may have another for it in English.
 const named=ENGLISH&&Object.hasOwn(ENGLISH.clients||{},client.id)?ENGLISH.clients[client.id]:client.name;
 const title=el('h2',{text:t(`「${named}」想用你的账号登录`,`“${named}” wants to sign in with your account`)});
 // The button is for a browser that does not open the application by itself. It is no link, since the address holds the
 // code: somebody could be talked into copying a link and sending it to whoever began this sign-in.
 const leave=(address,text)=>{show(card(el('p',{class:'lead',role:'status',text}),el('p',{class:'links'},el('button',{type:'button',class:'link',text:t('没有反应？点这里回到应用','Nothing happening? Go back to the app'),onclick:()=>location.assign(address)}))));location.assign(address);};
 const back=async()=>leave((await call('authorize',request)).callback,t('已登录，正在回到应用。之后可以关闭这个页面。','Signed in. Taking you back to the app. You can then close this page.'));
 // Where the client was not let through: the question, with the reason, so that nobody has to sign in again. If the sign-in
 // itself is gone, the page starts over with that reason.
 const lost=error=>['account_session_required','account_sign_in_required','account_required'].includes(error.code);
 const ask=error=>{
  const status=el('div',{},error&&note(error,'error'));
  // One thing at a time: nobody goes back with the account they are just leaving.
  const hold=on=>{for(const button of [go,refuse,other])button.disabled=on;};
  const go=el('button',{type:'button',text:t('用这个账号继续','Continue with this account'),onclick:async()=>{
   hold(true);status.replaceChildren();
   try{await back();}catch(error){if(lost(error))return start(error.message);status.replaceChildren(note(error.message,'error'));hold(false);}
  }});
  const refuse=el('button',{type:'button',class:'plain',text:t('取消','Cancel'),onclick:()=>{
   const to=new URL(request.redirectUri);to.searchParams.set('error','access_denied');to.searchParams.set('state',request.state);
   leave(to.toString(),t('已取消，正在回到应用。之后可以关闭这个页面。','Canceled. Taking you back to the app. You can then close this page.'));
  }});
  // Signing out in the application leaves this browser signed in, so whoever wants another account changes it here: the
  // browser is signed out, and the form comes. It comes as well if the sign-in turns out to be gone already.
  const other=el('button',{type:'button',class:'link',text:t('换一个账号','Use another account'),onclick:async()=>{
   hold(true);status.replaceChildren();
   try{await post('sign-out');}catch(error){if(account.signedIn){status.replaceChildren(note(error.message,'error'));return hold(false);}}
   return render();
  }});
  return card(title,el('p',{class:'lead'},t('当前账号：','Current account: '),el('b',{text:accountName()})),note(t('如果你没有在那个应用里点过登录，请选取消。','If you did not start this in that app, choose Cancel.')),status,el('div',{class:'actions'},go,refuse),el('p',{class:'links'},other));
 };
 if(account.signedIn)return ask(failed);
 const done=()=>account.signedIn&&NOTICE?back().catch(error=>lost(error)?start(error.message):show(ask(error.message))):render();
 return [card(title,el('p',{class:'lead',text:t('登录后会回到那个应用。如果你没有在那个应用里点过登录，请关闭这个页面。','Signing in takes you back to that app. If you did not start this in that app, close this page.')})),signedOut(failed,'error',done)];
}

// What a platform sign-in that did not work left in the address. Read once and taken out of the address, so that
// reloading or sharing the page does not show it again.
function signInError(){
 const query=new URLSearchParams(location.search),code=query.get('account_error');
 if(!code)return null;
 query.delete('account_error');const rest=query.toString();
 globalThis.history?.replaceState?.(null,'',location.pathname+(rest?'?'+rest:''));
 return SIGN_IN_ERRORS[code]||SIGN_IN_ERRORS.account_identity_failed;
}
// Draws the page for the present state. `message` is shown once; `failed` is what a platform sign-in left behind.
async function render(message,failed){
 if(!authorizing)return show(...[account.signedIn?signedIn(message):signedOut(failed,'error')].flat());
 const request=clientRequest();
 if(!request)return show(card(note(t('这个登录请求不完整，请回到应用重新开始。','This sign-in request is incomplete. Go back to the app and start again.'),'error')));
 show(note(t('正在确认登录请求…','Checking the sign-in request…')));show(...[await authorize(request,failed)].flat());
}
// `said`: why the page starts over, shown above what it then has to say.
async function start(said){
 const site=ENGLISH?ENGLISH.site:document.body.dataset.siteName;
 if(site)document.querySelector('#site').textContent=site+t(' / 账号',' / Account');
 if(document.body.dataset.accent)document.documentElement.style.setProperty('--accent',document.body.dataset.accent);
 if(authorizing){document.querySelector('#title').textContent=TITLE;document.querySelector('#lead').textContent='';}
 const status=await open();
 if(status==='off')return show(card(el('p',{class:'lead',text:t('本站尚未开放登录。','Sign-in is not open on this site yet.')})));
 if(status==='error')return show(card(el('p',{class:'lead',text:t('暂时无法确认登录状态。','Could not check whether you are signed in.')}),el('div',{class:'actions'},el('button',{type:'button',class:'plain',text:t('再试一次','Try again'),onclick:()=>start(said)}))));
 const failed=said||signInError();
 // Signed in all the same (linking a platform to this account did not work): the reason goes above the page.
 if(failed&&account.signedIn&&!authorizing)return show(card(note(failed,'error')),...signedIn());
 await render(undefined,failed);
}
// What stands in the page before this script runs is Chinese.
if(ENGLISH){
 const way=document.querySelector('#home');way.textContent='← Home';way.setAttribute('href',ENGLISH.home);
 document.documentElement.lang='en';document.title=TITLE+' · '+ENGLISH.site;document.querySelector('#title').textContent=TITLE;
 show(note('Checking your sign-in…'));
}
start();
