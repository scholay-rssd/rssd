import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {attachAccount,ACCOUNT_FILES} from '../web/engine/account-page.mjs';
import {addSiteAnalytics} from '../web/engine/site-services.mjs';
import {buildAccountPages,createMockServer} from '../scripts/rssd-site-services-mock.mjs';
import {digest} from '../admin/model.mjs';
import {profiles} from '../scripts/site-config.mjs';

const site={id:'demo',name:'A & "B" <site>',origin:'https://demo.example',accent:'#8d593d',services:{account:{enabled:true,pool:'demo'}}};

test('a site with the account service gets its account pages, and only such a site',async t=>{
 const target=await mkdtemp(join(tmpdir(),'account-page-'));t.after(()=>rm(target,{recursive:true,force:true}));
 for(const other of [{...site,services:{}},{...site,services:{account:{enabled:false}}},{...site,apps:[{id:'app',name:'App',home:true}]}]){
  const manifest=await attachAccount({target,site:other,manifest:{hashes:{}}});
  assert.deepEqual(manifest,{hashes:{}});
 }
 const manifest=await attachAccount({target,site,manifest:{hashes:{'index.html':'x'}}});
 assert.deepEqual(Object.keys(manifest.hashes),['index.html',...ACCOUNT_FILES]);
 assert.deepEqual(manifest.account,{version:1,static:true});
 for(const file of ACCOUNT_FILES)assert.equal(manifest.hashes[file],digest(await readFile(join(target,file),'utf8')));
 const page=await readFile(join(target,'account/index.html'),'utf8'),asked=await readFile(join(target,'account/authorize/index.html'),'utf8');
 assert.match(page,/<title>账号 · A &amp; &quot;B&quot; &lt;site&gt;<\/title><link rel="canonical" href="https:\/\/demo\.example\/account\/">/);
 assert.match(asked,/<title>应用登录 · [^<]*<\/title><link rel="canonical" href="https:\/\/demo\.example\/account\/authorize\/">/);
 for(const html of [page,asked]){
  assert.match(html,/<body data-site-name="A &amp; &quot;B&quot; &lt;site&gt;" data-accent="#8d593d">/);
  assert.match(html,/<meta name="robots" content="noindex,nofollow">/);
  // Nothing inline and nothing from elsewhere: the pages fit a policy of the site's own files only.
  assert.doesNotMatch(html,/<style|style="|<script(?![^>]*\bsrc="\/account\/app\.js")|\son[a-z]+=|https?:\/\/(?!demo\.example)/);
 }
 const plain=await attachAccount({target,site:{...site,accent:'red;}body{display:none'},manifest:{hashes:{}}});
 assert.ok(plain.account);assert.doesNotMatch(await readFile(join(target,'account/index.html'),'utf8'),/data-accent/);
 // A site that names its notice page has it on both pages, for the box nobody signs in without ticking; others have none.
 assert.doesNotMatch(await readFile(join(target,'account/index.html'),'utf8'),/data-notice/);
 await attachAccount({target,site:{...site,services:{...site.services,account:{...site.services.account,notice:'/privacy/'}}},manifest:{hashes:{}}});
 for(const file of ['account/index.html','account/authorize/index.html'])assert.match(await readFile(join(target,file),'utf8'),/ data-notice="\/privacy\/">/);
 // With the version the notice states, both pages have that too. A version without a notice is nothing to agree to.
 await attachAccount({target,site:{...site,services:{...site.services,account:{...site.services.account,notice:'/privacy/'}}},manifest:{hashes:{}},noticeVersion:'2'});
 for(const file of ['account/index.html','account/authorize/index.html'])assert.match(await readFile(join(target,file),'utf8'),/ data-notice="\/privacy\/" data-notice-version="2">/);
 await attachAccount({target,site,manifest:{hashes:{}},noticeVersion:'2'});
 assert.doesNotMatch(await readFile(join(target,'account/index.html'),'utf8'),/data-notice/);
 const script=await readFile(join(target,'account/app.js'),'utf8');
 assert.match(script,/type:'checkbox',name:'agreed'/);assert.match(script,/required:true,type:'checkbox'/);
 assert.doesNotMatch(await readFile(join(target,'account/app.js'),'utf8'),/innerHTML|insertAdjacentHTML|document\.write|eval\(/);
});

test('account pages carry no analytics',()=>{
 const real=profiles[0],html='<html><head></head><body></body></html>';
 assert.match(addSiteAnalytics(html,{site:real,route:'/news/'}),/data-site-analytics/);
 for(const route of ['/account/','/account/authorize/','/en/account/'])assert.equal(addSiteAnalytics(html,{site:real,route}),html);
});

// Enough of a document for the page's script: elements that keep their children, text and listeners.
function fakePage({path,search='',answers,notice,noticeVersion}){
 class Node{
  constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.listeners={};this.className='';this.dataset={};this.disabled=false;this.own='';}
  set textContent(value){this.children=[];this.own=String(value);}
  get textContent(){return this.own+this.children.map(child=>typeof child==='string'?child:child.textContent).join('');}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.own='';this.children=[...nodes];}
  setAttribute(name,value){this.attributes[name]=value;}
  addEventListener(name,listener){this.listeners[name]=listener;}
  find(test){for(const child of this.children){if(typeof child==='string')continue;if(test(child))return child;const found=child.find(test);if(found)return found;}return null;}
 }
 const ids={view:new Node('div'),site:new Node('p'),title:new Node('h1'),lead:new Node('p')},body=new Node('body'),calls=[],left=[],replaced=[];
 Object.assign(body.dataset,{siteName:'Demo',...(notice?{notice}:{}),...(noticeVersion?{noticeVersion}:{})});
 const document={querySelector:selector=>ids[selector.slice(1)],createElement:tag=>new Node(tag),body,documentElement:{style:{setProperty(){}}}};
 const location={pathname:path,search,assign:address=>left.push(address)};
 const fetch=async(url,options={})=>{
  const body=options.body?JSON.parse(options.body):undefined;calls.push({url,method:options.method||'GET',csrf:options.headers?.['x-rssd-csrf'],body});
  const answer=answers[url];if(!answer)return new Response('{"error":{"code":"not_found","message":"none"}}',{status:404});
  const [status,data]=typeof answer==='function'?answer(body):answer;return new Response(JSON.stringify(data),{status});
 };
 const button=text=>ids.view.find(node=>node.tag==='button'&&node.textContent===text);
 const link=text=>ids.view.find(node=>node.tag==='a'&&node.textContent===text);
 const history={replaceState:(state,title,address)=>replaced.push(address)};
 const settle=async()=>{for(let i=0;i<20;i++)await new Promise(resolve=>setImmediate(resolve));};
 return {context:{document,location,fetch,history,URL,URLSearchParams,FormData:class{},Response,console},view:ids.view,title:ids.title,calls,left,replaced,button,link,settle};
}
const script=await readFile(new URL('../web/account/app.js',import.meta.url),'utf8');
const request='?client_id=ime&redirect_uri=xsime%3A%2F%2Fsign-in&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&state=state-0123456789';
const sent={clientId:'ime',redirectUri:'xsime://sign-in',codeChallenge:'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',codeChallengeMethod:'S256',state:'state-0123456789'};
const signedIn=[200,{csrf:'c1',signedIn:true,account:{email:'reader@example.test'},registration:true}];
const run=async options=>{const page=fakePage(options);vm.runInNewContext(script,page.context);await page.settle();return page;};

test('the authorize page leaves for a client only after the Center has named it',async()=>{
 // A client the site has not listed: an error, and the page stays where it is.
 let page=await run({path:'/account/authorize/',search:request,answers:{'/api/account/session':signedIn,'/api/account/authorize/check':[400,{error:{code:'account_client_unknown',message:'这个应用没有在本站登记'}}]}});
 assert.match(page.view.textContent,/这个登录请求无效/);assert.equal(page.button('同意并回到应用'),null);assert.deepEqual(page.left,[]);
 assert.deepEqual(page.calls.at(-1),{url:'/api/account/authorize/check',method:'POST',csrf:'c1',body:sent});

 // An address with a value missing asks the Center nothing.
 page=await run({path:'/account/authorize/',search:request.replace(/&state=[^&]*/,''),answers:{'/api/account/session':signedIn}});
 assert.match(page.view.textContent,/登录请求不完整/);assert.deepEqual(page.calls.map(call=>call.url),['/api/account/session']);assert.deepEqual(page.left,[]);

 // Signed out: the request is named and the visitor signs in first. Nothing to agree to yet.
 page=await run({path:'/account/authorize/',search:request,answers:{'/api/account/session':[200,{csrf:'c1',signedIn:false,registration:false}],'/api/account/authorize/check':[201,{client:{id:'ime',name:'犀术输入法'},signedIn:false}]}});
 assert.match(page.view.textContent,/「犀术输入法」想用你在本站的账号登录/);assert.ok(page.button('登录'));assert.equal(page.button('同意并回到应用'),null);assert.equal(page.button('还没有账号，去注册'),null);
 assert.equal(page.title.textContent,'应用登录');

 // Signed in and agreeing: the page goes to the address the Center answers with, not one it builds.
 const answers={'/api/account/session':signedIn,'/api/account/authorize/check':[201,{client:{id:'ime',name:'犀术输入法'},signedIn:true}],'/api/account/authorize':[201,{callback:'xsime://sign-in?code=rssd_code_x&state=state-0123456789'}]};
 page=await run({path:'/account/authorize/',search:request,answers});
 assert.match(page.view.textContent,/「犀术输入法」请求登录.*reader@example\.test/);assert.deepEqual(page.left,[]);
 await page.button('同意并回到应用').listeners.click();await page.settle();
 assert.deepEqual(page.left,['xsime://sign-in?code=rssd_code_x&state=state-0123456789']);assert.deepEqual(page.calls.at(-1).body,sent);assert.match(page.view.textContent,/已同意/);

 // Refusing tells the client so, at the address the Center accepted.
 page=await run({path:'/account/authorize/',search:request,answers});
 await page.button('取消').listeners.click();await page.settle();
 assert.deepEqual(page.left,['xsime://sign-in?error=access_denied&state=state-0123456789']);assert.equal(page.calls.some(call=>call.url==='/api/account/authorize'),false);

 // A refusal from the Center on agreeing is shown and the page stays.
 page=await run({path:'/account/authorize/',search:request,answers:{...answers,'/api/account/authorize':[429,{error:{code:'account_rate_limited',message:'操作太频繁，请稍后再试'}}]}});
 await page.button('同意并回到应用').listeners.click();await page.settle();
 assert.deepEqual(page.left,[]);assert.match(page.view.textContent,/操作太频繁/);assert.equal(page.button('同意并回到应用').disabled,false);
});

test('the account page shows the state the site reports',async()=>{
 // The same address values on the account page itself are not a request.
 let page=await run({path:'/account/',search:request,answers:{'/api/account/session':signedIn,'/api/ai/session':[200,{signedIn:true,limit:300,remaining:298}]}});
 assert.match(page.view.textContent,/reader@example\.test/);assert.match(page.view.textContent,/今天可用 AI 300 次，还剩 298 次/);assert.ok(page.button('退出'));assert.ok(page.button('更改密码'));
 assert.equal(page.calls.some(call=>call.url.includes('authorize')),false);
 // Deleting the account says first that it goes for good, for every site and application of the pool, and asks for the password.
 await page.button('注销账号').listeners.click();
 assert.match(page.view.textContent,/立即永久删除，不能恢复/);assert.match(page.view.textContent,/所有共用这个账号的网站和应用/);
 assert.ok(page.button('永久注销账号'));assert.match(page.view.textContent,/输入密码确认/);
 await page.button('取消').listeners.click();await page.settle();assert.equal(page.button('永久注销账号'),null);assert.ok(page.button('注销账号'));
 // A page asking a client's sign-in has nothing to delete.
 const asking=await run({path:'/account/authorize/',search:request,answers:{'/api/account/session':signedIn,'/api/account/authorize/check':[201,{client:{id:'ime',name:'犀术输入法'},signedIn:true}]}});
 assert.equal(asking.button('注销账号'),null);

 page=await run({path:'/account/',answers:{'/api/account/session':[200,{csrf:'c1',signedIn:false,registration:true}]}});
 assert.ok(page.button('登录'));assert.ok(page.button('还没有账号，去注册'));assert.ok(page.button('忘记密码'));
 await page.button('还没有账号，去注册').listeners.click();
 assert.ok(page.button('注册并登录'));assert.match(page.view.textContent,/不会给它发信/);

 // With mailed codes the register form asks for one, and a forgotten password is reset by mail; the owner's
 // reset code is still one link away.
 page=await run({path:'/account/',answers:{'/api/account/session':[200,{csrf:'c1',signedIn:false,registration:true,emailCodes:true}]}});
 await page.button('还没有账号，去注册').listeners.click();
 assert.ok(page.button('发送验证码'));assert.match(page.view.textContent,/邮箱验证码/);assert.doesNotMatch(page.view.textContent,/不会给它发信/);
 await page.button('已有账号，去登录').listeners.click();await page.button('忘记密码').listeners.click();
 assert.match(page.view.textContent,/找回密码/);assert.ok(page.button('发送验证码'));assert.ok(page.button('用站长给的重置码'));
 await page.button('用站长给的重置码').listeners.click();
 assert.match(page.view.textContent,/用重置码设新密码/);assert.equal(page.button('发送验证码'),null);

 page=await run({path:'/account/',answers:{}});
 assert.match(page.view.textContent,/本站尚未开放登录/);
 page=await run({path:'/account/',answers:{'/api/account/session':[503,{error:{code:'upstream_unavailable',message:'x'}}]}});
 assert.match(page.view.textContent,/暂时无法确认登录状态/);assert.ok(page.button('再试一次'));

 // Signing out: an expired visitor cookie is renewed once, and a sign-in lost meanwhile is said so.
 let sessions=0;
 page=await run({path:'/account/',answers:{'/api/account/session':()=>++sessions===1?signedIn:[200,{csrf:'c2',signedIn:false,registration:true}],'/api/account/sign-out':[403,{error:{code:'account_session_required',message:'请刷新页面后重试'}}]}});
 await page.button('退出').listeners.click();await page.settle();
 assert.match(page.view.textContent,/登录已过期，请重新登录/);assert.equal(page.calls.filter(call=>call.url==='/api/account/sign-out').length,1);
});

test('the mock serves the pages under a policy of the site\'s own files',async t=>{
 const pages=await buildAccountPages({name:'Mock'}),server=createMockServer({pages});t.after(()=>rm(pages,{recursive:true,force:true}));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 const base='http://127.0.0.1:'+server.address().port;
 for(const [path,type] of [['/account/','text/html'],['/account/authorize/','text/html'],['/account/style.css','text/css'],['/account/app.js','text/javascript']]){
  const response=await fetch(base+path);assert.equal(response.status,200);assert.ok(response.headers.get('content-type').startsWith(type));
  assert.match(response.headers.get('content-security-policy'),/default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'/);await response.arrayBuffer();
 }
 assert.equal((await fetch(base+'/account/other')).status,404);
 const bare=createMockServer();await new Promise(resolve=>bare.listen(0,'127.0.0.1',resolve));t.after(()=>bare.close());
 assert.equal((await fetch('http://127.0.0.1:'+bare.address().port+'/account/')).status,404);
});

// A form sent the way a click on its button sends it, with these values in its fields.
const submit=async(page,text,values={})=>{
 page.context.FormData=class{[Symbol.iterator](){return Object.entries(values)[Symbol.iterator]();}};
 const form=page.view.find(node=>node.tag==='form'&&node.find(child=>child.tag==='button'&&child.textContent===text));
 await form.listeners.submit({preventDefault(){}});await page.settle();
};
const START='/api/account/oauth/linuxdo/start?return=';
test('a site that offers a platform shows the way in as a plain link back to this page',async()=>{
 const out=more=>[200,{csrf:'c1',signedIn:false,registration:true,providers:['linuxdo','unheard-of'],...more}];
 let page=await run({path:'/account/',answers:{'/api/account/session':out()}});
 // A link to the site's own address, nothing loaded from the platform, and nothing for a platform the page does not know.
 assert.equal(page.link('用 LINUX DO 登录').attributes.href,START+encodeURIComponent('/account/'));assert.match(page.view.textContent,/第一次这样登录会为你建一个本站账号/);
 assert.doesNotMatch(page.view.textContent,/unheard-of/);
 await page.button('还没有账号，去注册').listeners.click();assert.ok(page.link('用 LINUX DO 登录'));
 await page.button('已有账号，去登录').listeners.click();await page.button('忘记密码').listeners.click();assert.equal(page.link('用 LINUX DO 登录'),null);
 page=await run({path:'/account/',answers:{'/api/account/session':out({registration:false})}});
 assert.ok(page.link('用 LINUX DO 登录'));assert.match(page.view.textContent,/只有已经绑定过的账号能这样登录/);
 page=await run({path:'/account/',answers:{'/api/account/session':[200,{csrf:'c1',signedIn:false,registration:true}]}});
 assert.equal(page.link('用 LINUX DO 登录'),null);assert.doesNotMatch(page.view.textContent,/LINUX DO/);
 // On a client's request the link comes back to the request, whole.
 page=await run({path:'/account/authorize/',search:request,answers:{'/api/account/session':out(),'/api/account/authorize/check':[201,{client:{id:'ime',name:'犀术输入法'},signedIn:false}]}});
 assert.equal(page.link('用 LINUX DO 登录').attributes.href,START+encodeURIComponent('/account/authorize/'+request));
});

test('the version of the notice goes with a sign-in the box was ticked for, and with nothing else',async()=>{
 const out=[200,{csrf:'c1',signedIn:false,registration:true,providers:['linuxdo'],notice:true}],done=[201,{signedIn:true,account:{email:'reader@example.test'}}];
 const answers={'/api/account/session':out,'/api/account/sign-in':done,'/api/account/register':done},typed={email:'reader@example.test',password:'correct horse'};
 const last=(page,route)=>page.calls.filter(call=>call.url==='/api/account/'+route).at(-1).body;
 // The link's own handler: `ticked` is the box in the same card, undefined where the card has none.
 const follow=(page,text,ticked)=>{
  const link=page.link(text),at={href:link.attributes.href,closest:()=>({querySelector:()=>ticked===undefined?null:{checked:ticked,reportValidity(){at.asked=true;}}})};
  let stopped=false;link.listeners.click({currentTarget:at,preventDefault(){stopped=true;}});return {href:at.href,stopped,asked:Boolean(at.asked)};
 };
 const asks={path:'/account/',answers,notice:'/privacy/',noticeVersion:'2'};
 let page=await run(asks);await submit(page,'登录',{...typed,agreed:'yes'});assert.deepEqual(last(page,'sign-in'),{...typed,notice:'2'});
 page=await run(asks);await page.button('还没有账号，去注册').listeners.click();await submit(page,'注册并登录',{...typed,agreed:'yes'});assert.deepEqual(last(page,'register'),{...typed,notice:'2'});
 page=await run({...asks,answers:{...answers,'/api/account/session':[200,{...out[1],emailCodes:true}]}});
 await page.button('还没有账号，去注册').listeners.click();await submit(page,'注册并登录',{...typed,code:' 123456 ',agreed:'yes'});assert.deepEqual(last(page,'register'),{...typed,code:'123456',notice:'2'});
 // A platform's link: unticked it goes nowhere and asks for the box; ticked, the version is in its address.
 page=await run(asks);
 assert.deepEqual(follow(page,'用 LINUX DO 登录',false),{href:START+encodeURIComponent('/account/'),stopped:true,asked:true});
 assert.deepEqual(follow(page,'用 LINUX DO 登录',true),{href:START+encodeURIComponent('/account/')+'&notice=2',stopped:false,asked:false});
 // Linking a platform to an account that is signed in asks for nothing and says nothing.
 page=await run({...asks,answers:{...answers,'/api/account/session':[200,{csrf:'c1',signedIn:true,account:{email:'reader@example.test',identities:[]},registration:true,providers:['linuxdo'],notice:true}]}});
 assert.deepEqual(follow(page,'绑定 LINUX DO',undefined),{href:START+encodeURIComponent('/account/'),stopped:false,asked:false});
 // Without a notice, without its version, with one the Center would refuse, or at a Center that does not say it takes
 // one (it would refuse the sign-in itself), a sign-in is as it was.
 const silent={answers:{...answers,'/api/account/session':[200,{...out[1],notice:undefined}]}};
 for(const none of [{notice:undefined,noticeVersion:undefined},{noticeVersion:undefined},{notice:undefined},{noticeVersion:'第二版'},silent]){
  page=await run({...asks,...none});assert.equal(follow(page,'用 LINUX DO 登录',true).href,START+encodeURIComponent('/account/'));
  await submit(page,'登录',{...typed,agreed:'yes'});assert.deepEqual(last(page,'sign-in'),typed);
 }
});

test('a platform sign-in that did not work is explained once and leaves the address clean',async()=>{
 const out=[200,{csrf:'c1',signedIn:false,registration:true,providers:['linuxdo']}];
 let page=await run({path:'/account/',search:'?account_error=account_identity_unknown',answers:{'/api/account/session':out}});
 assert.match(page.view.textContent,/还没有绑定本站的账号/);assert.deepEqual(page.replaced,['/account/']);
 const shown=page.view.find(node=>node.className==='error');assert.equal(shown.attributes.role,'alert');
 page=await run({path:'/account/',search:'?account_error=something_new',answers:{'/api/account/session':out}});
 assert.match(page.view.textContent,/登录没有完成，请再试一次/);
 // The rest of the address stays: a client's request is still a request.
 page=await run({path:'/account/authorize/',search:request+'&account_error=account_registration_closed',answers:{'/api/account/session':out,'/api/account/authorize/check':[201,{client:{id:'ime',name:'犀术输入法'},signedIn:false}]}});
 assert.match(page.view.textContent,/本站暂未开放注册/);assert.deepEqual(page.replaced,['/account/authorize/'+request]);assert.ok(page.button('登录'));
 // Linking that did not work leaves the visitor signed in, with the reason above the page.
 page=await run({path:'/account/',search:'?account_error=account_identity_taken',answers:{'/api/account/session':[200,{csrf:'c1',signedIn:true,account:{email:'reader@example.test',identities:[]},registration:true,providers:['linuxdo']}]}});
 assert.match(page.view.textContent,/已经绑定了本站的另一个账号/);assert.ok(page.button('退出'));assert.ok(page.link('绑定 LINUX DO'));
});

test('an account links a platform, and one that came in through a platform sets an address or is deleted without a password',async()=>{
 const withEmail=[200,{csrf:'c1',signedIn:true,account:{email:'reader@example.test',identities:[]},registration:true,providers:['linuxdo']}];
 let page=await run({path:'/account/',answers:{'/api/account/session':withEmail}});
 assert.equal(page.link('绑定 LINUX DO').attributes.href,START+encodeURIComponent('/account/'));assert.match(page.view.textContent,/暂时不能解除/);assert.ok(page.button('更改密码'));
 page=await run({path:'/account/',answers:{'/api/account/session':[200,{csrf:'c1',signedIn:true,account:{email:'reader@example.test',identities:[{platform:'linuxdo',label:'neo'}]},registration:true,providers:['linuxdo']}]}});
 assert.match(page.view.textContent,/已绑定 LINUX DO：neo/);assert.equal(page.link('绑定 LINUX DO'),null);
 // A site that offers no platform and an account linked to none: nothing about it.
 page=await run({path:'/account/',answers:{'/api/account/session':signedIn}});assert.doesNotMatch(page.view.textContent,/第三方登录/);

 // No address: named by who it is there, no password to change, and a plain warning about getting back in.
 const bare=[200,{csrf:'c1',signedIn:true,account:{email:null,identities:[{platform:'linuxdo',label:'neo'}]},registration:true,providers:['linuxdo']}];
 let deletes=0;
 page=await run({path:'/account/',answers:{'/api/account/session':bare,'/api/account/delete':()=>++deletes===1?[403,{error:{code:'account_reauth_required',message:'请先重新登录一次，再注销账号'}}]:[201,{deleted:true,signedIn:false,account:null}]}});
 assert.match(page.view.textContent,/LINUX DO：neo/);assert.equal(page.button('更改密码'),null);assert.match(page.view.textContent,/站长也没有办法帮你找回/);
 await page.button('设置邮箱和密码').listeners.click();assert.ok(page.view.find(node=>node.tag==='input'&&node.attributes.name==='email'));assert.ok(page.view.find(node=>node.tag==='input'&&node.attributes.name==='password'));
 await page.button('取消').listeners.click();await page.settle();
 // Deleting asks for no password. Too long after the platform sign-in, it asks for that sign-in again.
 await page.button('注销账号').listeners.click();
 assert.match(page.view.textContent,/立即永久删除，不能恢复/);assert.match(page.view.textContent,/得到的是一个新账号/);assert.doesNotMatch(page.view.textContent,/输入密码确认/);
 await submit(page,'永久注销账号');
 assert.deepEqual(page.calls.at(-1),{url:'/api/account/delete',method:'POST',csrf:'c1',body:{}});
 assert.match(page.view.textContent,/请先重新登录一次，10 分钟内回到这里再注销/);assert.equal(page.link('重新用 LINUX DO 登录').attributes.href,START+encodeURIComponent('/account/'));
 // Fresh from the platform, it goes.
 page=await run({path:'/account/',answers:{'/api/account/session':bare,'/api/account/delete':[201,{deleted:true,signedIn:false,account:null}]}});
 await page.button('注销账号').listeners.click();await submit(page,'永久注销账号');
 assert.match(page.view.textContent,/账号已注销/);assert.ok(page.button('登录'));
 // With mailed codes, the address it adds is proved first.
 page=await run({path:'/account/',answers:{'/api/account/session':[200,{...bare[1],emailCodes:true}]}});
 await page.button('设置邮箱和密码').listeners.click();assert.ok(page.button('发送验证码'));
});
