// The account page of a site with no application of its own: sign in, register, change the password, delete
// the account, and agree to a client application (an input method, a phone application) signing in with this account.
// Where the site offers it, a visitor also signs in with an outside platform ("用 LINUX DO 登录"): a plain link to
// the site's own /api/account/oauth/…/start, which sends the browser to the platform and back here.
// The site forwards /api/account/* to the RSSD Center. Nothing is kept in the page but the CSRF value.
const view=document.querySelector('#view'),BASE='/api/account/';
const authorizing=/\/account\/authorize\/(?:index\.html)?$/.test(location.pathname);
let csrf=null,account=null;
// The platforms this page knows how to name. One the Center offers and the page does not know is not shown.
const PLATFORMS={linuxdo:'LINUX DO'};
// A platform sign-in comes back with only a code in the address; the words are here.
const SIGN_IN_ERRORS={
 account_identity_state:'登录请求已过期，请重新开始。',account_identity_denied:'登录没有完成：没有在对方的页面上同意。',account_identity_failed:'登录没有完成，请再试一次。',
 account_identity_unavailable:'暂时连不上对方的服务，请稍后再试。',account_identity_inactive:'那个账号还没有激活，不能用来登录。',
 account_identity_unknown:'那个账号还没有绑定本站的账号。请先用邮箱登录，再到账号页绑定。',account_identity_taken:'那个账号已经绑定了本站的另一个账号。',
 account_identity_exists:'这个账号已经绑定了另一个同类账号。',account_registration_closed:'本站暂未开放注册。',account_sign_in_failed:'这个账号无法登录。',account_rate_limited:'操作过于频繁，请稍后再试。'};
const identityName=item=>PLATFORMS[item.platform]+'：'+item.label;
// What to call the signed-in account: its address, or who it is on the platform it came in through.
const accountName=()=>account.email||account.identities.map(identityName).join('、')||'已登录的账号';
// The start of a platform sign-in, coming back to this page as it is now.
const startAddress=(id,ticked)=>BASE+'oauth/'+id+'/start?return='+encodeURIComponent(location.pathname+location.search)+(agreed(ticked).notice?'&notice='+VERSION:'');
// The site's notice page, where it has one: signing in and registering then need the box ticked.
const NOTICE=/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(document.body.dataset.notice||'')?document.body.dataset.notice:'';
// The version that page states of itself. The Center is told it with the sign-in, only when the box was ticked for it,
// and only if its session says it takes one: a Center that does not know the field refuses the whole sign-in.
const VERSION=/^[A-Za-z0-9._-]{1,64}$/.test(document.body.dataset.noticeVersion||'')?document.body.dataset.noticeVersion:'';
const agreed=ticked=>NOTICE&&VERSION&&account.notice&&ticked?{notice:VERSION}:{};
// One box and never ticked beforehand. The site may add a few words of its own, such as who processes what is sent to its AI.
const AGREEMENT=document.body.dataset.agreement||'';
const agreement=()=>NOTICE&&el('label',{class:'agree'},el('input',{required:true,type:'checkbox',name:'agreed',value:'yes'}),
 el('span',{text:'我已阅读并同意'},el('a',{href:NOTICE,target:'_blank',rel:'noopener',text:'《隐私说明》'}),AGREEMENT&&'，'+AGREEMENT));
// What the site calls its switch for improving its AI; without it the page has none.
const IMPROVE=document.body.dataset.improve||'';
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
 const data=await response.json().catch(()=>null);
 const error=Error(typeof data?.error?.message==='string'?data.error.message:'暂时无法完成，请稍后再试');
 error.code=typeof data?.error?.code==='string'?data.error.code:response.status===404?'not_found':'account_error';return error;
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
 account={...account,signedIn:Boolean(data.signedIn),email:data.account?.email||null,identities:data.signedIn?account.identities:[],improve:data.signedIn?account.improve:null};
}
// What follows a sign-in on the account page. It is answered with little more than the address, and what else the page shows
// comes with the session. Should that not be had just now, the page shows what it knows.
async function home(){await open();return render(undefined,account.signedIn?undefined:SIGN_IN_ERRORS.account_identity_failed);}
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
  // A browser checks the fields before it sends a form by itself. One that a script sends is checked here.
  event.preventDefault();if(button.disabled||!node.reportValidity())return;
  button.disabled=true;button.textContent='请稍候…';status.replaceChildren();
  try{await run(Object.fromEntries(new FormData(node)));}
  catch(error){status.replaceChildren(note(error.message,'error'));button.disabled=false;button.textContent=action;}
 }},...fields.map(field=>Array.isArray(field)?el('label',{text:field[0]},el('input',{required:true,...field[1]})):field),status,el('div',{class:'actions'},button,...(extra||[])));
 return node;
}
const EMAIL=['邮箱',{type:'email',name:'email',autocomplete:'email',maxlength:'254'}];
const newPassword=label=>[label,{type:'password',name:'password',autocomplete:'new-password',minlength:'8',maxlength:'200'}];

// Signing in, registering and setting a password with a reset code share one box that redraws itself, so
// it works the same on the account page and below a client's request. `done` is what follows a sign-in made here.
function signedOut(message,kind='notice',done=home){
 const box=el('div');
 const draw=(mode,message,kind='notice')=>{
  const link=(text,next)=>el('button',{type:'button',class:'link',text,onclick:()=>draw(next)});
  const chosen={
   signIn:{title:'登录',action:'登录',fields:[EMAIL,['密码',{type:'password',name:'password',autocomplete:'current-password',maxlength:'200'}],agreement()],run:v=>post('sign-in',{email:v.email,password:v.password,...agreed(v.agreed)}).then(done)},
   register:account.emailCodes
    ?{title:'注册',action:'注册并登录',hint:'先给邮箱寄一个六位验证码，填好后再设密码。',fields:[EMAIL,emailCode('register'),newPassword('密码（至少 8 个字符）'),agreement()],
      run:v=>post('register',{email:v.email,code:v.code.trim(),password:v.password,...agreed(v.agreed)}).then(done)}
    :{title:'注册',action:'注册并登录',hint:'邮箱只用来登录，本站不会给它发信，也不验证它。请记好密码。',fields:[EMAIL,newPassword('密码（至少 8 个字符）'),agreement()],run:v=>post('register',{email:v.email,password:v.password,...agreed(v.agreed)}).then(done)},
   // With mailed codes, a forgotten password is reset by mail; the owner's reset code still works.
   mail:{title:'找回密码',action:'设新密码',hint:'给注册时的邮箱寄一个六位验证码，用它设新密码。',fields:[EMAIL,emailCode('reset'),newPassword('新密码（至少 8 个字符）')],
    run:v=>post('password/reset',{email:v.email,code:v.code.trim(),password:v.password}).then(()=>draw('signIn','新密码已设好，请用它登录。'))},
   reset:{title:'用重置码设新密码',action:'设新密码',hint:'忘记密码时，请联系站长取得重置码。重置码 24 小时内有效，只能用一次。',fields:[['重置码',{type:'text',name:'code',autocomplete:'off',spellcheck:'false',maxlength:'200'}],newPassword('新密码（至少 8 个字符）')],
    run:v=>post('password/reset',{code:v.code.trim(),password:v.password}).then(()=>draw('signIn','新密码已设好，请用它登录。'))}
  }[mode];
  // Signing in and registering are one step with a platform: whoever has no account here yet gets one.
  const others=['signIn','register'].includes(mode)&&account.providers.length>0&&el('div',{class:'others'},
   ...account.providers.map(id=>platformLink(id,'用 '+PLATFORMS[id]+' 登录')),
   note(account.registration?'第一次这样登录会为你建一个本站账号，不用另设密码。':'只有已经绑定过的账号能这样登录。'));
  box.replaceChildren(card(el('h2',{text:chosen.title}),chosen.hint&&note(chosen.hint),message&&note(message,kind),form(chosen),others,
   el('p',{class:'links'},mode!=='signIn'&&link('已有账号，去登录','signIn'),mode==='signIn'&&account.registration&&link('还没有账号，去注册','register'),mode==='signIn'&&link('忘记密码',account.emailCodes?'mail':'reset'),mode==='mail'&&link('用站长给的重置码','reset'))));
 };
 draw('signIn',message,kind);return box;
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
  return card(el('label',{class:'agree switch'},box,el('span',{text:IMPROVE})),failed,note('关掉后，对话只为安全审核保留 30 天。'));
 })();
 const change=el('div',{},el('button',{type:'button',class:'plain',text:'更改密码',onclick:()=>change.replaceChildren(form({action:'更改密码',
  fields:[['现在的密码',{type:'password',name:'current',autocomplete:'current-password',maxlength:'200'}],newPassword('新密码（至少 8 个字符）')],
  run:v=>post('password',v).then(()=>render('密码已更改，其他设备和应用里的登录已全部退出。'))}))}));
 // An account that came in through a platform has no address and no password until it sets them here.
 const credentials=el('div',{},note('这个账号现在只能用 '+(account.identities.map(item=>PLATFORMS[item.platform]).join('、')||'第三方账号')+' 登录。那边的账号用不了的时候，这个账号也就进不来了，站长也没有办法帮你找回。设置邮箱和密码后，两种方式都能登录。'),
  el('button',{type:'button',class:'plain',text:'设置邮箱和密码',onclick:()=>credentials.replaceChildren(form({action:'设置邮箱和密码',
   fields:[EMAIL,account.emailCodes&&emailCode('register'),newPassword('密码（至少 8 个字符）')].filter(Boolean),
   run:async v=>{const data=await call('credentials',account.emailCodes?{email:v.email,code:v.code.trim(),password:v.password}:{email:v.email,password:v.password});
    account={...account,email:data.account?.email||null};render('邮箱和密码已设置，以后也可以用它们登录。');},
   extra:[el('button',{type:'button',class:'plain',text:'取消',onclick:()=>render()})]}))}));
 // Which platforms the account is linked to, and a way to link one the site offers. There is no unlinking yet.
 const free=account.providers.filter(id=>!account.identities.some(item=>item.platform===id));
 const linked=(account.identities.length>0||free.length>0)&&card(el('h2',{text:'第三方登录'}),
  ...account.identities.map(item=>el('p',{class:'lead',text:'已绑定 '+identityName(item)})),
  free.length>0&&el('div',{class:'others'},...free.map(id=>platformLink(id,'绑定 '+PLATFORMS[id])),note('绑定后，也可以用它登录这个账号。绑定之后暂时不能解除。')));
 // Without a password, deleting needs a sign-in with the platform in the last ten minutes instead: the link starts one.
 const again=()=>el('div',{},note('为了确认是你本人，请先重新登录一次，10 分钟内回到这里再注销。','warning'),el('div',{class:'others'},...account.identities.map(item=>platformLink(item.platform,'重新用 '+PLATFORMS[item.platform]+' 登录'))));
 const removeNow=el('div',{},el('button',{type:'button',class:'plain danger',text:'注销账号',onclick:()=>removeNow.replaceChildren(
  note('注销后，这个账号会立即永久删除，不能恢复：所有共用这个账号的网站和应用都无法再用它登录，已登录的设备和应用也会全部退出。以后再用同一个第三方账号登录，得到的是一个新账号。','warning'),
  form({action:'永久注销账号',danger:true,fields:[],
   run:()=>post('delete',{}).then(()=>show(signedOut('账号已注销。')),error=>{if(error.code!=='account_reauth_required')throw error;removeNow.replaceChildren(again());}),
   extra:[el('button',{type:'button',class:'plain',text:'取消',onclick:()=>render()})]}))}));
 // Deleting asks for the password and says first what goes: the account is the pool's, so it goes for every site
 // and application that signs in with it, and it cannot be brought back.
 const remove=el('div',{},el('button',{type:'button',class:'plain danger',text:'注销账号',onclick:()=>remove.replaceChildren(
  note('注销后，这个账号会立即永久删除，不能恢复：所有共用这个账号的网站和应用都无法再用它登录，已登录的设备和应用也会全部退出。同一个邮箱以后可以重新注册，但那是一个新账号。','warning'),
  form({action:'永久注销账号',danger:true,fields:[['输入密码确认',{type:'password',name:'password',autocomplete:'current-password',maxlength:'200'}]],
   run:v=>post('delete',{password:v.password}).then(()=>show(signedOut('账号已注销。'))),
   extra:[el('button',{type:'button',class:'plain',text:'取消',onclick:()=>render()})]}))}));
 return [card(el('div',{class:'me'},el('span',{},el('b',{text:accountName()}),allowance),out),status),improving,
  account.email?card(el('h2',{text:'密码'}),message&&note(message,'notice'),change):card(el('h2',{text:'邮箱和密码'}),message&&note(message,'notice'),credentials),
  linked,card(el('h2',{text:'注销账号'}),account.email?remove:removeNow)].filter(Boolean);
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
 catch(error){return card(note(['account_client_unknown','account_invalid_request'].includes(error.code)?'这个登录请求无效，请回到应用重新开始。':error.message,'error'));}
 const title=el('h2',{text:'「'+client.name+'」想用你的账号登录'});
 // The button is for a browser that does not open the application by itself. It is no link, since the address holds the
 // code: somebody could be talked into copying a link and sending it to whoever began this sign-in.
 const leave=(address,text)=>{show(card(el('p',{class:'lead',role:'status',text}),el('p',{class:'links'},el('button',{type:'button',class:'link',text:'没有反应？点这里回到应用',onclick:()=>location.assign(address)}))));location.assign(address);};
 const back=async()=>leave((await call('authorize',request)).callback,'已登录，正在回到应用。之后可以关闭这个页面。');
 // Where the client was not let through: the question, with the reason, so that nobody has to sign in again. If the sign-in
 // itself is gone, the page starts over with that reason.
 const lost=error=>['account_session_required','account_sign_in_required','account_required'].includes(error.code);
 const ask=error=>{
  const status=el('div',{},error&&note(error,'error'));
  const go=el('button',{type:'button',text:'用这个账号继续',onclick:async()=>{
   go.disabled=refuse.disabled=true;status.replaceChildren();
   try{await back();}catch(error){if(lost(error))return start(error.message);status.replaceChildren(note(error.message,'error'));go.disabled=refuse.disabled=false;}
  }});
  const refuse=el('button',{type:'button',class:'plain',text:'取消',onclick:()=>{
   const to=new URL(request.redirectUri);to.searchParams.set('error','access_denied');to.searchParams.set('state',request.state);
   leave(to.toString(),'已取消，正在回到应用。之后可以关闭这个页面。');
  }});
  return card(title,el('p',{class:'lead'},'当前账号：',el('b',{text:accountName()})),note('如果你没有在那个应用里点过登录，请选取消。'),status,el('div',{class:'actions'},go,refuse));
 };
 if(account.signedIn)return ask(failed);
 const done=()=>account.signedIn&&NOTICE?back().catch(error=>lost(error)?start(error.message):show(ask(error.message))):render();
 return [card(title,el('p',{class:'lead',text:'登录后会回到那个应用。如果你没有在那个应用里点过登录，请关闭这个页面。'})),signedOut(failed,'error',done)];
}

// What a platform sign-in that did not work left in the address. Read once and taken out of the address, so that
// reloading or sharing the page does not show it again.
function signInError(){
 const query=new URLSearchParams(location.search),code=query.get('account_error');
 if(!code)return null;
 query.delete('account_error');const rest=query.toString();
 globalThis.history?.replaceState?.(null,'',location.pathname+(rest?'?'+rest:''));
 return SIGN_IN_ERRORS[code]||'登录没有完成，请再试一次。';
}
// Draws the page for the present state. `message` is shown once; `failed` is what a platform sign-in left behind.
async function render(message,failed){
 if(!authorizing)return show(...[account.signedIn?signedIn(message):signedOut(failed,'error')].flat());
 const request=clientRequest();
 if(!request)return show(card(note('这个登录请求不完整，请回到应用重新开始。','error')));
 show(note('正在确认登录请求…'));show(...[await authorize(request,failed)].flat());
}
// `said`: why the page starts over, shown above what it then has to say.
async function start(said){
 const site=document.body.dataset.siteName;
 if(site)document.querySelector('#site').textContent=site+' / 账号';
 if(document.body.dataset.accent)document.documentElement.style.setProperty('--accent',document.body.dataset.accent);
 if(authorizing){document.querySelector('#title').textContent='应用登录';document.querySelector('#lead').textContent='';}
 const status=await open();
 if(status==='off')return show(card(el('p',{class:'lead',text:'本站尚未开放登录。'})));
 if(status==='error')return show(card(el('p',{class:'lead',text:'暂时无法确认登录状态。'}),el('div',{class:'actions'},el('button',{type:'button',class:'plain',text:'再试一次',onclick:()=>start(said)}))));
 const failed=said||signInError();
 // Signed in all the same (linking a platform to this account did not work): the reason goes above the page.
 if(failed&&account.signedIn&&!authorizing)return show(card(note(failed,'error')),...signedIn());
 await render(undefined,failed);
}
start();
