import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {attachAccount,ACCOUNT_FILES} from '../web/engine/account-page.mjs';
import {loadLanguagePack} from '../web/engine/language-pack.mjs';
import {buildSiteRelease} from '../web/engine/render-site.mjs';
import {addSiteAnalytics} from '../web/engine/site-services.mjs';
import {buildAccountPages,createMockServer,ERRORS} from '../scripts/rssd-site-services-mock.mjs';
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
 // Terms stand on both pages beside the notice, and nowhere without one.
 await attachAccount({target,site:{...site,services:{...site.services,account:{...site.services.account,notice:'/privacy/',terms:'/terms/'}}},manifest:{hashes:{}},noticeVersion:'2_1'});
 for(const file of ['account/index.html','account/authorize/index.html'])assert.match(await readFile(join(target,file),'utf8'),/ data-terms="\/terms\/" data-notice="\/privacy\/" data-notice-version="2_1">/);
 await attachAccount({target,site:{...site,services:{...site.services,account:{...site.services.account,terms:'/terms/'}}},manifest:{hashes:{}}});assert.doesNotMatch(await readFile(join(target,'account/index.html'),'utf8'),/data-terms/);
 // The site's own words are on both pages, as text. What the box says besides is nothing without the notice it is about.
 const words={agreement:'发给 "A" 的内容会交给 <B> 处理',improve:'帮助改进 "A"'},withWords=more=>({...site,services:{...site.services,account:{...site.services.account,...words,...more}}});
 await attachAccount({target,site:withWords({notice:'/privacy/'}),manifest:{hashes:{}},noticeVersion:'2'});
 for(const file of ['account/index.html','account/authorize/index.html'])
  assert.match(await readFile(join(target,file),'utf8'),/ data-notice="\/privacy\/" data-notice-version="2" data-agreement="发给 &quot;A&quot; 的内容会交给 &lt;B&gt; 处理" data-improve="帮助改进 &quot;A&quot;">/);
 await attachAccount({target,site:withWords({}),manifest:{hashes:{}}});
 const only=await readFile(join(target,'account/index.html'),'utf8');assert.doesNotMatch(only,/data-agreement/);assert.match(only,/ data-improve="/);
 await attachAccount({target,site,manifest:{hashes:{}}});assert.doesNotMatch(await readFile(join(target,'account/index.html'),'utf8'),/data-improve/);
 const script=await readFile(join(target,'account/app.js'),'utf8');
 assert.match(script,/type:'checkbox',name:'agreed'/);assert.match(script,/required:true,type:'checkbox'/);
 assert.doesNotMatch(await readFile(join(target,'account/app.js'),'utf8'),/innerHTML|insertAdjacentHTML|document\.write|eval\(/);
});

// What a page's body says of the site in English, as the page's script reads it.
const inEnglish=html=>JSON.parse(html.match(/ data-english="([^"]*)"/)[1].replace(/&(quot|amp|lt|gt|#39);/g,(all,name)=>({quot:'"',amp:'&',lt:'<',gt:'>','#39':"'"}[name])));
test('a site that has the pages in English too says in them what it is called and its own words in English; other pages stay as they are',async t=>{
 const target=await mkdtemp(join(tmpdir(),'account-english-'));t.after(()=>rm(target,{recursive:true,force:true}));
 const build=async(account,{hashes={},...more}={})=>{
  await attachAccount({target,site:{...site,services:{account:{...site.services.account,...account}}},manifest:{hashes},...more});
  return Promise.all(['account/index.html','account/authorize/index.html'].map(file=>readFile(join(target,file),'utf8')));
 };
 const words={notice:'/privacy/',agreement:'发给 "A" 的内容会交给 <B> 处理',improve:'帮助改进 "A"'},english={agreement:'what I send to "A" will be passed to <B>',improve:'Help improve A & co',clients:{app:"A's app"}};
 for(const html of await build({...words,english},{noticeVersion:'2',englishName:'A & "B"'})){
  assert.deepEqual(inEnglish(html),{site:'A & "B"',home:'/',...english});
  // The page itself is the Chinese one, with the Chinese words beside the English. The policy allows nothing inline.
  assert.match(html,/<html lang="zh-CN">/);assert.match(html,/ data-agreement="发给 &quot;A&quot; 的内容会交给 &lt;B&gt; 处理" data-improve="帮助改进 &quot;A&quot;" data-english="/);
  assert.doesNotMatch(html,/<style|style="|<script(?![^>]*\bsrc="\/account\/app\.js")/);
 }
 // A site with nothing to say, and with no name in English: the name it has. Where it has an English home page, that is its home.
 for(const html of await build({english:{}}))assert.deepEqual(inEnglish(html),{site:site.name,home:'/'});
 for(const html of await build({english:{}},{hashes:{'en/index.html':'x'}}))assert.equal(inEnglish(html).home,'/en/');
 // Without `english` there is not a word of it. What says that the page needs JavaScript is no script's to translate: with
 // `english` it is there in both languages.
 const [before,after]=[await build(words),await build({...words,english})],note='<p class="error" lang="en">Signing in on this page needs JavaScript.</p></noscript>';
 for(const [index,html] of before.entries()){
  assert.doesNotMatch(html,/english|lang="en"/);assert.match(html,/<noscript><p class="error">[^<]*<\/p><\/noscript>/);
  assert.ok(after[index].includes(note));assert.equal(after[index].replace(/ data-english="[^"]*"/,'').replace(note,'</noscript>'),html);
 }
});

test('a built site gives its account pages the English name and home page it has elsewhere',async t=>{
 const target=await mkdtemp(join(tmpdir(),'account-built-'));t.after(()=>rm(target,{recursive:true,force:true}));
 const profile=profiles.find(item=>item.id==='xsime'),name=(await loadLanguagePack(resolve('.'),'xsime')).locales.en.name;assert.notEqual(name,profile.name);
 const snapshot={news:[],data:{year:[],history:[]},openSource:{items:[]},permalinks:{}},services={...profile.services,account:{enabled:true,pool:'demo',english:{}}};
 for(const [languages,home] of [[undefined,'/'],[['zh-CN','en'],'/en/']]){
  const folder=join(target,home==='/'?'zh':'en');
  await buildSiteRelease({job:{id:'account-built',snapshot,snapshot_hash:'fixture'},target:folder,source:resolve('.'),site:{...profile,languages,services}});
  for(const file of ['account/index.html','account/authorize/index.html'])assert.deepEqual(inEnglish(await readFile(join(folder,file),'utf8')),{site:name,home});
 }
});

test('account pages carry no analytics',()=>{
 const real=profiles[0],html='<html><head></head><body></body></html>';
 assert.match(addSiteAnalytics(html,{site:real,route:'/news/'}),/data-site-analytics/);
 for(const route of ['/account/','/account/authorize/','/en/account/'])assert.equal(addSiteAnalytics(html,{site:real,route}),html);
});

// Enough of a document for the page's script: elements that keep their children, text and listeners.
function fakePage({path,search='',answers,language,...words}){
 class Node{
  constructor(tag){this.tag=tag;this.children=[];this.attributes={};this.listeners={};this.className='';this.dataset={};this.disabled=false;this.own='';}
  set textContent(value){this.children=[];this.own=String(value);}
  get textContent(){return this.own+this.children.map(child=>typeof child==='string'?child:child.textContent).join('');}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.own='';this.children=[...nodes];}
  setAttribute(name,value){this.attributes[name]=value;}
  addEventListener(name,listener){this.listeners[name]=listener;}
  // What a browser says of a form whose required fields are filled in and ticked, unless the test says they are not.
  reportValidity(){return this.valid!==false;}
  find(test){for(const child of this.children){if(typeof child==='string')continue;if(test(child))return child;const found=child.find(test);if(found)return found;}return null;}
 }
 const ids={home:new Node('a'),view:new Node('div'),site:new Node('p'),title:new Node('h1'),lead:new Node('p')},body=new Node('body'),calls=[],left=[],replaced=[],ticks=[];
 // notice, noticeVersion, agreement, improve, english: what the page's body says of the site (web/engine/account-page.mjs).
 for(const [name,value] of Object.entries({siteName:'Demo',...words}))if(value)body.dataset[name]=value;
 const document={querySelector:selector=>ids[selector.slice(1)],createElement:tag=>new Node(tag),body,title:'账号 · Demo',documentElement:{lang:'zh-CN',style:{setProperty(){}}}};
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
 const context={document,location,fetch,history,URL,URLSearchParams,FormData:class{},Response,console,setInterval:run=>ticks.push(run),clearInterval(){ticks.length=0;},...(language===undefined?{}:{navigator:{language}})};
 return {context,document,...ids,calls,left,replaced,ticks,button,link,settle};
}
const script=await readFile(new URL('../web/account/app.js',import.meta.url),'utf8');
const request='?client_id=ime&redirect_uri=xsime%3A%2F%2Fsign-in&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&state=state-0123456789';
const sent={clientId:'ime',redirectUri:'xsime://sign-in',codeChallenge:'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',codeChallengeMethod:'S256',state:'state-0123456789'};
const signedIn=[200,{csrf:'c1',signedIn:true,account:{email:'reader@example.test'},registration:true}];
const run=async options=>{const page=fakePage(options);vm.runInNewContext(script,page.context);await page.settle();return page;};
// A form sent the way a click on its button sends it, with these values in its fields.
const submit=async(page,text,values={},{valid=true}={})=>{
 page.context.FormData=class{[Symbol.iterator](){return Object.entries(values)[Symbol.iterator]();}};
 const form=page.view.find(node=>node.tag==='form'&&node.find(child=>child.tag==='button'&&child.textContent===text));
 form.valid=valid;await form.listeners.submit({preventDefault(){}});await page.settle();
};
// Everything somebody could copy off the page: its text, and what its elements say of themselves.
const onPage=page=>{const all=[page.view.textContent];(function walk(node){for(const child of node.children)if(typeof child!=='string'){all.push(...Object.values(child.attributes).map(String));walk(child);}})(page.view);return all.join('\n');};

test('the authorize page leaves for a client only after the Center has named it',async()=>{
 // A client the site has not listed: an error, and the page stays where it is.
 let page=await run({path:'/account/authorize/',search:request,answers:{'/api/account/session':signedIn,'/api/account/authorize/check':[400,{error:{code:'account_client_unknown',message:'这个应用没有在本站登记'}}]}});
 assert.match(page.view.textContent,/这个登录请求无效/);assert.equal(page.button('用这个账号继续'),null);assert.equal(page.button('登录'),null);assert.deepEqual(page.left,[]);
 assert.deepEqual(page.calls.at(-1),{url:'/api/account/authorize/check',method:'POST',csrf:'c1',body:sent});

 // An address with a value missing asks the Center nothing.
 page=await run({path:'/account/authorize/',search:request.replace(/&state=[^&]*/,''),answers:{'/api/account/session':signedIn}});
 assert.match(page.view.textContent,/登录请求不完整/);assert.deepEqual(page.calls.map(call=>call.url),['/api/account/session']);assert.deepEqual(page.left,[]);

 // Signed out: the request is named above the sign-in, with what signing in leads to.
 page=await run({path:'/account/authorize/',search:request,answers:{'/api/account/session':[200,{csrf:'c1',signedIn:false,registration:false}],'/api/account/authorize/check':[201,{client:{id:'ime',name:'犀术输入法'},signedIn:false}]}});
 assert.match(page.view.textContent,/^「犀术输入法」想用你的账号登录登录后会回到那个应用。如果你没有在那个应用里点过登录，请关闭这个页面。/);assert.ok(page.button('登录'));assert.equal(page.button('用这个账号继续'),null);assert.equal(page.button('还没有账号，去注册'),null);assert.deepEqual(page.left,[]);
 assert.equal(page.title.textContent,'应用登录');

 // Signed in already: asked, and only then to the address the Center answers with, not one the page builds.
 const answers={'/api/account/session':signedIn,'/api/account/authorize/check':[201,{client:{id:'ime',name:'犀术输入法'},signedIn:true}],'/api/account/authorize':[201,{callback:'xsime://sign-in?code=rssd_code_x&state=state-0123456789'}]};
 page=await run({path:'/account/authorize/',search:request,answers});
 assert.match(page.view.textContent,/「犀术输入法」想用你的账号登录.*reader@example\.test.*如果你没有在那个应用里点过登录，请选取消/);assert.deepEqual(page.left,[]);assert.equal(page.calls.some(call=>call.url==='/api/account/authorize'),false);
 await page.button('用这个账号继续').listeners.click();await page.settle();
 assert.deepEqual(page.left,['xsime://sign-in?code=rssd_code_x&state=state-0123456789']);assert.deepEqual(page.calls.at(-1).body,sent);assert.match(page.view.textContent,/已登录，正在回到应用/);
 // A browser that does not open the application by itself has a button for it. The code is nowhere on the page, where
 // the visitor could be asked to copy it for somebody else.
 assert.doesNotMatch(onPage(page),/rssd_code|xsime:/);
 await page.button('没有反应？点这里回到应用').listeners.click();assert.deepEqual(page.left,Array(2).fill('xsime://sign-in?code=rssd_code_x&state=state-0123456789'));

 // Refusing tells the client so, at the address the Center accepted.
 page=await run({path:'/account/authorize/',search:request,answers});
 await page.button('取消').listeners.click();await page.settle();
 assert.deepEqual(page.left,['xsime://sign-in?error=access_denied&state=state-0123456789']);assert.equal(page.calls.some(call=>call.url==='/api/account/authorize'),false);

 // A refusal from the Center on agreeing is shown and the page stays.
 page=await run({path:'/account/authorize/',search:request,answers:{...answers,'/api/account/authorize':[429,{error:{code:'account_rate_limited',message:'操作太频繁，请稍后再试'}}]}});
 await page.button('用这个账号继续').listeners.click();await page.settle();
 assert.deepEqual(page.left,[]);assert.match(page.view.textContent,/操作太频繁/);assert.equal(page.button('用这个账号继续').disabled,false);
});

test('whoever signs in or registers for a client goes straight back to it, and nobody else does',async()=>{
 const out=more=>[200,{csrf:'c1',signedIn:false,account:null,registration:true,...more}],done=[201,{signedIn:true,account:{email:'reader@example.test'}}];
 const callback='xsime://sign-in?code=rssd_code_x&state=state-0123456789',typed={email:'reader@example.test',password:'correct horse'};
 const answers={'/api/account/session':out(),'/api/account/authorize/check':[201,{client:{id:'ime',name:'犀术输入法'},signedIn:false}],'/api/account/sign-in':done,'/api/account/register':done,'/api/account/password/reset':[201,{signedIn:false,account:null}],'/api/account/authorize':[201,{callback}]};
 const asks={path:'/account/authorize/',search:request,answers,notice:'/privacy/'},urls=page=>page.calls.map(call=>call.url.replace('/api/account/','')),asked=page=>urls(page).includes('authorize');
 // Signing in: the request that was checked is the one that is agreed to, after the sign-in and without a question.
 let page=await run(asks);await submit(page,'登录',typed);
 assert.deepEqual(urls(page),['session','authorize/check','sign-in','authorize']);assert.deepEqual(page.calls.at(-1),{url:'/api/account/authorize',method:'POST',csrf:'c1',body:sent});
 assert.deepEqual(page.left,[callback]);assert.match(page.view.textContent,/已登录，正在回到应用/);assert.equal(page.button('用这个账号继续'),null);
 // Registering, with a mailed code or without, is the same.
 for(const emailCodes of [false,true]){
  page=await run({...asks,answers:{...answers,'/api/account/session':out({emailCodes})}});
  await page.button('还没有账号，去注册').listeners.click();await submit(page,'注册并登录',{...typed,code:'123456'});assert.deepEqual(page.left,[callback]);
 }
 // A forgotten password set anew is not a sign-in; the sign-in after it is.
 page=await run(asks);await page.button('忘记密码').listeners.click();await submit(page,'设新密码',{code:'rssd_reset_x',password:typed.password});
 assert.equal(asked(page),false);assert.deepEqual(page.left,[]);assert.match(page.view.textContent,/新密码已设好，请用它登录/);await submit(page,'登录',typed);assert.deepEqual(page.left,[callback]);
 // A sign-in that is refused goes nowhere.
 page=await run({...asks,answers:{...answers,'/api/account/sign-in':[401,{error:{code:'account_sign_in_failed',message:'邮箱或密码不正确'}}]}});
 await submit(page,'登录',typed);assert.equal(asked(page),false);assert.deepEqual(page.left,[]);assert.match(page.view.textContent,/邮箱或密码不正确/);
 // Nor does one whose answer does not say that somebody is signed in now, whatever another tab has left behind.
 for(const answer of [{},{signedIn:false,account:null},{signedIn:0}]){
  page=await run({...asks,answers:{...answers,'/api/account/sign-in':[201,answer]}});await submit(page,'登录',typed);assert.equal(asked(page),false);assert.deepEqual(page.left,[]);assert.ok(page.button('登录'));
 }
 // A form that a script sends with the box unticked is not sent on.
 page=await run(asks);await submit(page,'登录',typed,{valid:false});assert.deepEqual(urls(page),['session','authorize/check']);assert.equal(page.button('登录').disabled,false);
 // A site whose page has no box to tick asks after the sign-in: a password manager could have sent the form by itself.
 page=await run({...asks,notice:undefined});await submit(page,'登录',typed);assert.equal(asked(page),false);assert.deepEqual(page.left,[]);
 await page.button('用这个账号继续').listeners.click();await page.settle();assert.deepEqual(page.left,[callback]);
 // Signed in, and then the Center does not let the client through just now: the reason, and the button instead of a second sign-in.
 let tries=0;
 page=await run({...asks,answers:{...answers,'/api/account/authorize':()=>++tries===1?[429,{error:{code:'account_rate_limited',message:'操作太频繁，请稍后再试'}}]:[201,{callback}]}});
 await submit(page,'登录',typed);assert.deepEqual(page.left,[]);assert.match(page.view.textContent,/reader@example\.test.*操作太频繁/);assert.equal(page.button('登录'),null);
 await page.button('用这个账号继续').listeners.click();await page.settle();assert.deepEqual(page.left,[callback]);assert.equal(urls(page).filter(url=>url==='sign-in').length,1);

 // The sign-in is gone by then, a browser that keeps no cookies for one: the page starts over and says why. It has no
 // button that cannot work, neither here nor where the visitor pressed the button of the question.
 const gone=[401,{error:{code:'account_sign_in_required',message:'请先登录'}}];
 page=await run({...asks,answers:{...answers,'/api/account/authorize':gone}});await submit(page,'登录',typed);
 assert.deepEqual(page.left,[]);assert.match(page.view.textContent,/请先登录/);assert.ok(page.button('登录'));assert.equal(page.button('用这个账号继续'),null);
 let opened=0;
 page=await run({...asks,answers:{...answers,'/api/account/session':()=>++opened===1?signedIn:out(),'/api/account/authorize':gone}});
 await page.button('用这个账号继续').listeners.click();await page.settle();assert.match(page.view.textContent,/请先登录/);assert.ok(page.button('登录'));assert.equal(page.button('用这个账号继续'),null);
 // And if the Center cannot be asked for a new session either, that is what the page says, and it can be tried again.
 opened=0;
 page=await run({...asks,answers:{...answers,'/api/account/session':()=>[2,3].includes(++opened)?[503,{error:{code:'upstream_unavailable',message:'x'}}]:out(),'/api/account/authorize':[403,{error:{code:'account_session_required',message:'请刷新页面后重试'}}]}});
 await submit(page,'登录',typed);assert.match(page.view.textContent,/暂时无法确认登录状态/);await page.button('再试一次').listeners.click();await page.settle();
 assert.match(page.view.textContent,/请刷新页面后重试/);assert.ok(page.button('登录'));

 // Signed in when the page opened, and nothing in the address changes that: neither what a platform's return leaves
 // there nor what a stranger puts there. The page asks, and until it is answered no code is made.
 const inside=[200,{csrf:'c1',signedIn:true,account:{email:'reader@example.test',identities:[{platform:'linuxdo',label:'neo'}]},registration:true,providers:['linuxdo']}];
 for(const more of ['','&account_error=account_identity_taken','&signedIn=true&fresh=1&agreed=yes&auto=1','#signed-in']){
  page=await run({...asks,search:request+more,answers:{...answers,'/api/account/session':inside}});
  assert.equal(asked(page),false,more);assert.deepEqual(page.left,[],more);assert.ok(page.button('用这个账号继续'),more);assert.ok(page.button('取消'),more);
 }
 // On the account page itself a sign-in leads to the account, whatever the address says.
 let sessions=0;
 page=await run({...asks,path:'/account/',answers:{...answers,'/api/account/session':()=>++sessions===1?out():inside}});
 await submit(page,'登录',typed);assert.equal(urls(page).some(url=>url.startsWith('authorize')),false);assert.deepEqual(page.left,[]);assert.ok(page.button('退出'));
});

test('who is signed in here can take another account to the application',async()=>{
 const gone=[201,{signedIn:false,account:null}],callback='xsime://sign-in?code=rssd_code_y&state=state-0123456789',typed={email:'other@example.test',password:'correct horse'},three=['用这个账号继续','取消','换一个账号'];
 const answers={'/api/account/session':signedIn,'/api/account/authorize/check':[201,{client:{id:'ime',name:'犀术输入法'},signedIn:true}],'/api/account/sign-out':gone,'/api/account/sign-in':[201,{signedIn:true,account:{email:typed.email}}],'/api/account/authorize':[201,{callback}]};
 const asks={path:'/account/authorize/',search:request,answers,notice:'/privacy/'},press=async(page,text)=>{await page.button(text).listeners.click();await page.settle();};
 const urls=page=>page.calls.map(call=>call.url.replace('/api/account/','')),disabled=page=>three.map(text=>page.button(text).disabled),error=page=>page.view.find(node=>node.className==='error');
 // This browser is signed out and the form comes, under the application's name. Signing in there leads straight back.
 let page=await run(asks);await press(page,'换一个账号');
 assert.deepEqual(page.calls[2],{url:'/api/account/sign-out',method:'POST',csrf:'c1',body:{}});assert.match(page.view.textContent,/^「犀术输入法」想用你的账号登录登录后会回到那个应用/);
 assert.ok(page.button('登录'));assert.doesNotMatch(page.view.textContent,/reader@example\.test/);for(const text of three)assert.equal(page.button(text),null,text);assert.deepEqual(page.left,[]);
 await submit(page,'登录',typed);assert.deepEqual(urls(page),['session','authorize/check','sign-out','authorize/check','sign-in','authorize']);assert.deepEqual(page.left,[callback]);
 // A site whose page has no box asks once more, now about the other account.
 page=await run({...asks,notice:undefined});await press(page,'换一个账号');await submit(page,'登录',typed);assert.deepEqual(page.left,[]);
 assert.match(page.view.textContent,/当前账号：other@example\.test/);await press(page,'用这个账号继续');assert.deepEqual(page.left,[callback]);
 // While one of them is at work no other can be pressed: nobody goes back with the account they are leaving.
 const held=[],watched=(route,answer)=>({...asks,answers:{...answers,['/api/account/'+route]:()=>{held.push(disabled(page));return answer;}}});
 page=await run(watched('sign-out',gone));await press(page,'换一个账号');page=await run(watched('authorize',[201,{callback}]));await press(page,'用这个账号继续');
 assert.deepEqual(held,Array(2).fill([true,true,true]));
 // Still signed in: the reason, and everything can be pressed again. The reason goes with the next try.
 const said=[],busy=[429,{error:{code:'account_rate_limited',message:'操作太频繁，请稍后再试'}}];
 page=await run({...asks,answers:{...answers,'/api/account/sign-out':()=>{said.push(error(page)?.textContent);if(said.length===2)throw Error('no connection');return said.length===1?busy:gone;}}});
 await press(page,'换一个账号');assert.match(page.view.textContent,/当前账号：reader@example\.test.*操作太频繁/);assert.deepEqual(disabled(page),[false,false,false]);
 await press(page,'换一个账号');assert.match(page.view.textContent,/当前账号：reader@example\.test.*网络不通/);assert.deepEqual(disabled(page),[false,false,false]);
 await press(page,'换一个账号');assert.deepEqual(said,[undefined,undefined,undefined]);assert.ok(page.button('登录'));assert.equal(error(page),null);
 // The sign-in was gone already. That is what was asked for, so there is the form and not a word about it.
 const cookie=[403,{error:{code:'account_session_required',message:'请刷新页面后重试'}}],again=second=>{let opened=0;return {...asks,answers:{...answers,'/api/account/session':()=>++opened===1?signedIn:second,'/api/account/sign-out':cookie}};};
 page=await run(again([200,{csrf:'c2',signedIn:false,registration:true}]));await press(page,'换一个账号');assert.ok(page.button('登录'));assert.equal(error(page),null);assert.equal(urls(page).filter(url=>url==='sign-out').length,1);
 await submit(page,'登录',typed);assert.deepEqual(page.left,[callback]);assert.equal(page.calls.at(-1).csrf,'c2');
 // If the Center cannot be asked, the page stays with what it knows.
 page=await run(again([503,{error:{code:'upstream_unavailable',message:'x'}}]));await press(page,'换一个账号');assert.match(page.view.textContent,/当前账号：reader@example\.test.*请刷新页面后重试/);assert.deepEqual(disabled(page),[false,false,false]);
});

test('no field has letters so small that an iPhone enlarges the page for it',async()=>{
 const style=(await readFile(new URL('../web/account/style.css',import.meta.url),'utf8')).replace(/\/\*.*?\*\//gs,''),fonts=[];
 for(const [,selector,rules] of style.matchAll(/([^{}]+)\{([^{}]*)\}/g))if(/\binput\b/.test(selector))for(const [,name,value] of rules.matchAll(/(?:^|;)(font(?:-size)?):([^;]*)/g))fonts.push(selector.trim()+' '+name+' '+value);
 assert.deepEqual(fonts,['input font inherit','input font-size 16px']);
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
 // Where no new session can be had, the page keeps what it knows of the account and goes on working.
 sessions=0;
 page=await run({path:'/account/',answers:{'/api/account/session':()=>++sessions===1?signedIn:[503,{error:{code:'upstream_unavailable',message:'x'}}],'/api/account/sign-out':[403,{error:{code:'account_session_required',message:'请刷新页面后重试'}}]}});
 await page.button('退出').listeners.click();await page.settle();assert.match(page.view.textContent,/请刷新页面后重试/);
 await page.button('注销账号').listeners.click();await page.button('取消').listeners.click();await page.settle();assert.match(page.view.textContent,/reader@example\.test/);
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
 // With what the site's configuration has for its English pages, those too.
 const own={improve:'Help improve Mock AI'},both=await buildAccountPages({improve:'帮助改进假 AI',english:own});t.after(()=>rm(both,{recursive:true,force:true}));
 assert.deepEqual(inEnglish(await readFile(join(both,'account/index.html'),'utf8')),{site:'Mock site',home:'/',...own});
 const bare=createMockServer();await new Promise(resolve=>bare.listen(0,'127.0.0.1',resolve));t.after(()=>bare.close());
 assert.equal((await fetch('http://127.0.0.1:'+bare.address().port+'/account/')).status,404);
});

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

test('the box says what the site adds, stands once and is not ticked beforehand',async()=>{
 const out=[200,{csrf:'c1',signedIn:false,registration:true}],boxes=page=>{const found=[];(function walk(node){for(const child of node.children)if(typeof child!=='string'){if(child.tag==='input'&&child.attributes.type==='checkbox')found.push(child);walk(child);}})(page.view);return found;};
 const agree=page=>page.view.find(node=>node.className==='agree')?.textContent;
 for(const path of ['/account/','/account/authorize/']){
  const asks={path,search:request,answers:{'/api/account/session':out,'/api/account/authorize/check':[201,{client:{id:'ime',name:'犀术输入法'},signedIn:false}]},notice:'/privacy/',noticeVersion:'2'};
  let page=await run({...asks,agreement:'发给犀术 AI 的内容会交给阿里云处理',improve:'帮助改进犀术 AI'});
  for(const next of [null,'还没有账号，去注册']){
   if(next)await page.button(next).listeners.click();
   assert.equal(agree(page),'我已阅读并同意《隐私说明》，发给犀术 AI 的内容会交给阿里云处理');assert.equal(page.link('《隐私说明》').attributes.href,'/privacy/');
   const [box,...others]=boxes(page);assert.deepEqual(others,[]);assert.equal(box.attributes.required,'');assert.equal('checked' in box.attributes,false);assert.notEqual(box.checked,true);
  }
  // The switch is an account's, not a sign-in's.
  assert.doesNotMatch(page.view.textContent,/帮助改进/);
  page=await run(asks);assert.equal(agree(page),'我已阅读并同意《隐私说明》');
  page=await run({...asks,notice:undefined,agreement:'发给犀术 AI 的内容会交给阿里云处理'});assert.deepEqual(boxes(page),[]);assert.doesNotMatch(page.view.textContent,/阿里云/);
  // With terms, the same one box covers both pages. Terms alone are nothing to agree to here.
  page=await run({...asks,terms:'/terms/',agreement:'发给犀术 AI 的内容会交给阿里云处理'});
  assert.equal(agree(page),'我已阅读并同意《用户协议》和《隐私说明》，发给犀术 AI 的内容会交给阿里云处理');assert.equal(boxes(page).length,1);
  assert.equal(page.link('《用户协议》').attributes.href,'/terms/');assert.equal(page.link('《用户协议》').attributes.target,'_blank');assert.equal(page.link('《隐私说明》').attributes.href,'/privacy/');
  page=await run({...asks,terms:'/terms/',notice:undefined});assert.deepEqual(boxes(page),[]);assert.doesNotMatch(page.view.textContent,/用户协议/);
  page=await run({...asks,terms:'//elsewhere.example/'});assert.equal(agree(page),'我已阅读并同意《隐私说明》');
 }
});

test('an account turns improving the AI off and on, where the site has a name for it and the Center says which it is',async()=>{
 const NAME='帮助改进犀术 AI',session=improve=>[200,{csrf:'c1',signedIn:true,account:{email:'reader@example.test',identities:[],membership:null,...(improve===undefined?{}:{improve})},registration:true}];
 const box=page=>page.view.find(node=>node.tag==='input'&&node.attributes.role==='switch'),turn=async(page,on)=>{const at=box(page);at.checked=on;await at.listeners.change();await page.settle();return at.checked;};
 const asks={path:'/account/',improve:NAME,notice:'/privacy/',noticeVersion:'2'},improve='/api/account/improve';
 let page=await run({...asks,answers:{'/api/account/session':session(true),[improve]:body=>[201,{improve:body.agree}]}});
 assert.match(page.view.textContent,/帮助改进犀术 AI关掉后，对话只为安全审核保留 30 天。/);assert.equal(box(page).checked,true);
 assert.equal(await turn(page,false),false);assert.deepEqual(page.calls.at(-1),{url:improve,method:'POST',csrf:'c1',body:{agree:false,notice:'2'}});assert.equal(box(page).disabled,false);
 assert.equal(await turn(page,true),true);assert.deepEqual(page.calls.at(-1).body,{agree:true,notice:'2'});
 // Turned off before: it stands off. A page whose notice has no version sends none.
 page=await run({...asks,noticeVersion:undefined,answers:{'/api/account/session':session(false),[improve]:[201,{improve:true}]}});
 assert.equal(box(page).checked,false);assert.equal(await turn(page,true),true);assert.deepEqual(page.calls.at(-1).body,{agree:true});
 // What the Center refuses did not happen: the switch goes back, with the reason. So it does when the sign-in ran out meanwhile.
 page=await run({...asks,answers:{'/api/account/session':session(true),[improve]:[429,{error:{code:'account_rate_limited',message:'操作过于频繁，请稍后再试'}}]}});
 assert.equal(await turn(page,false),true);assert.match(page.view.textContent,/操作过于频繁/);
 let sessions=0;
 page=await run({...asks,answers:{'/api/account/session':()=>++sessions===1?session(true):[200,{csrf:'c2',signedIn:false,registration:true}],[improve]:[403,{error:{code:'account_session_required',message:'请刷新页面后重试'}}]}});
 assert.equal(await turn(page,false),true);assert.match(page.view.textContent,/登录已过期，请重新登录/);
 // Turned off while the page had to take a new session: it stays off when the page is drawn again.
 let turned=0;
 page=await run({...asks,answers:{'/api/account/session':session(true),[improve]:()=>++turned===1?[403,{error:{code:'account_session_required',message:'请刷新页面后重试'}}]:[201,{improve:false}]}});
 assert.equal(await turn(page,false),false);await page.button('注销账号').listeners.click();await page.button('取消').listeners.click();await page.settle();assert.equal(box(page).checked,false);
 // A site without a name for it, and a Center that does not say, have no switch.
 page=await run({...asks,improve:undefined,answers:{'/api/account/session':session(true)}});assert.equal(box(page),null);assert.doesNotMatch(page.view.textContent,/安全审核/);
 page=await run({...asks,answers:{'/api/account/session':session(undefined)}});assert.equal(box(page),null);assert.ok(page.button('退出'));
 // Signing in on the page is answered with the address alone; the rest comes with the session, so the switch is there at once,
 // and a platform the account is linked to already is not offered again.
 const done=[201,{signedIn:true,account:{email:'reader@example.test'}}],typed={email:'reader@example.test',password:'correct horse'};
 const out=[200,{csrf:'c1',signedIn:false,registration:true,providers:['linuxdo']}],inside=[200,{csrf:'c2',signedIn:true,account:{email:'reader@example.test',identities:[{platform:'linuxdo',label:'neo'}],improve:false},registration:true,providers:['linuxdo']}];
 let opened=0;
 page=await run({...asks,answers:{'/api/account/session':()=>++opened===1?out:inside,'/api/account/sign-in':done}});assert.equal(box(page),null);
 await submit(page,'登录',{...typed,agreed:'yes'});assert.equal(box(page).checked,false);assert.match(page.view.textContent,/已绑定 LINUX DO：neo/);assert.equal(page.link('绑定 LINUX DO'),null);
 // Should the session not be had just then, the page shows the account it knows and still works.
 opened=0;
 page=await run({...asks,answers:{'/api/account/session':()=>++opened===1?out:[503,{error:{code:'upstream_unavailable',message:'x'}}],'/api/account/sign-in':done,'/api/account/sign-out':[201,{signedIn:false,account:null}]}});
 await submit(page,'登录',{...typed,agreed:'yes'});assert.match(page.view.textContent,/reader@example\.test/);
 await page.button('退出').listeners.click();await page.settle();assert.equal(page.calls.at(-1).csrf,'c1');assert.ok(page.button('登录'));
 // And if the session does not know the sign-in, in a browser that keeps no cookies, nobody is shown as signed in.
 page=await run({...asks,answers:{'/api/account/session':out,'/api/account/sign-in':done}});
 await submit(page,'登录',{...typed,agreed:'yes'});assert.match(page.view.textContent,/登录没有完成，请再试一次/);assert.ok(page.button('登录'));assert.equal(page.button('退出'),null);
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

const CHINESE=/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
test('every text of the page is written in both languages',()=>{
 const code=script.replace(/^ *\/\/.*$/gm,''),both=/\bt\((['`])((?:(?!\1).)*)\1,(['`])((?:(?!\3).)*)\3\)/g,texts=[...code.matchAll(both)];
 assert.ok(texts.length>80);
 for(const [text,,chinese,,english] of texts){assert.match(chinese,CHINESE,text);assert.doesNotMatch(english,CHINESE,text);assert.deepEqual(chinese.match(/\$\{[^}]*\}/g)?.sort(),english.match(/\$\{[^}]*\}/g)?.sort(),text);}
 // And none is written anywhere else.
 assert.doesNotMatch(code.replace(both,''),CHINESE);
});

const words={notice:'/privacy/',noticeVersion:'2',agreement:'发给演示 AI 的内容会交给示例云处理',improve:'帮助改进演示 AI'};
const english=JSON.stringify({site:'Demo in English',home:'/en/',agreement:'what I send to Demo AI will be passed to Example Cloud for processing',improve:'Help improve Demo AI',clients:{ime:'XSIME'}});
const out=more=>[200,{csrf:'c1',signedIn:false,account:null,registration:true,...more}],inside=(account,more)=>[200,{csrf:'c1',signedIn:true,account:{email:'reader@example.test',identities:[],...account},registration:true,...more}];
test('the page is in English for a browser whose language is not Chinese, on a site that has it in English',async()=>{
 const asks={path:'/account/',answers:{'/api/account/session':out()},...words};
 for(const language of ['en-US','en','ja-JP','fr','za','zu-ZA']){
  const page=await run({...asks,english,language});assert.ok(page.button('Sign in'),language);assert.doesNotMatch(onPage(page),CHINESE);
  assert.equal(page.document.documentElement.lang,'en');assert.equal(page.document.title,'Account · Demo in English');assert.equal(page.title.textContent,'Account');assert.equal(page.site.textContent,'Demo in English / Account');
  assert.equal(page.home.textContent,'← Home');assert.equal(page.home.attributes.href,'/en/');
  assert.equal(page.view.find(node=>node.className==='agree').textContent,'I have read and agree to the Privacy Notice, and what I send to Demo AI will be passed to Example Cloud for processing.');
  assert.equal(page.link('Privacy Notice').attributes.href,'/privacy/');
  const terms=await run({...asks,terms:'/terms/',english,language});assert.equal(terms.link('Terms of Service').attributes.href,'/terms/');
  assert.equal(terms.view.find(node=>node.className==='agree').textContent,'I have read and agree to the Terms of Service and the Privacy Notice, and what I send to Demo AI will be passed to Example Cloud for processing.');
 }
 // In Chinese, for a browser that does not say what its language is, and everywhere on a site without the English: nothing is touched.
 for(const [language,own] of [...['zh','zh-CN','zh-Hant-HK','ZH-TW','zh_CN','yue-Hant-HK','',undefined].map(language=>[language,english]),['en-US',undefined]]){
  const page=await run({...asks,english:own,language});assert.ok(page.button('登录'),language);assert.equal(page.view.find(node=>node.className==='agree').textContent,'我已阅读并同意《隐私说明》，发给演示 AI 的内容会交给示例云处理');
  assert.equal(page.document.documentElement.lang,'zh-CN');assert.equal(page.document.title,'账号 · Demo');assert.equal(page.site.textContent,'Demo / 账号');assert.equal(page.title.textContent,'');assert.equal(page.home.textContent,'');assert.deepEqual(page.home.attributes,{});
 }
 // A site with nothing to add to the sentence, and one without a notice.
 const bare=JSON.stringify({site:'Demo',home:'/'}),agree=page=>page.view.find(node=>node.className==='agree');
 assert.equal(agree(await run({...asks,agreement:undefined,improve:undefined,english:bare,language:'en'})).textContent,'I have read and agree to the Privacy Notice.');
 assert.equal(agree(await run({path:'/account/',answers:asks.answers,english:bare,language:'en'})),null);
 // Before the Center has answered, too.
 const waiting=fakePage({...asks,english,language:'en'});vm.runInNewContext(script,waiting.context);assert.equal(waiting.view.textContent,'Checking your sign-in…');await waiting.settle();
});

test('an application signs in through the English page, under the name the site has for it',async()=>{
 const callback='xsime://sign-in?code=rssd_code_x&state=state-0123456789',done=[201,{signedIn:true,account:{email:'reader@example.test'}}],typed={email:'reader@example.test',password:'correct horse',agreed:'yes'};
 const named=id=>[201,{client:{id,name:'犀术输入法'},signedIn:false}],answers={'/api/account/session':out({notice:true}),'/api/account/authorize/check':named('ime'),'/api/account/authorize':[201,{callback}],'/api/account/sign-in':done,'/api/account/register':done};
 const asks={path:'/account/authorize/',search:request,answers,...words,english,language:'en-US'};
 let page=await run(asks);assert.equal(page.document.title,'App sign-in · Demo in English');assert.equal(page.title.textContent,'App sign-in');
 assert.match(page.view.textContent,/^“XSIME” wants to sign in with your accountSigning in takes you back to that app\./);assert.doesNotMatch(onPage(page),CHINESE);
 await submit(page,'Sign in',typed);assert.deepEqual(page.left,[callback]);assert.match(page.view.textContent,/^Signed in\. Taking you back to the app\./);
 // The version of the notice goes with it as it does in Chinese.
 assert.deepEqual(page.calls.find(call=>call.url==='/api/account/sign-in').body,{email:typed.email,password:typed.password,notice:'2'});
 page=await run(asks);await page.button('No account yet? Register').listeners.click();await submit(page,'Register and sign in',typed);assert.deepEqual(page.left,[callback]);
 // Signed in already: asked, and the answer may be no.
 const asked={...asks,answers:{...answers,'/api/account/session':inside()}};
 page=await run(asked);assert.match(page.view.textContent,/Current account: reader@example\.test/);assert.doesNotMatch(onPage(page),CHINESE);
 await page.button('Continue with this account').listeners.click();await page.settle();await page.button('Nothing happening? Go back to the app').listeners.click();assert.deepEqual(page.left,[callback,callback]);
 page=await run(asked);await page.button('Cancel').listeners.click();assert.deepEqual(page.left,['xsime://sign-in?error=access_denied&state=state-0123456789']);assert.match(page.view.textContent,/^Canceled\./);
 page=await run({...asked,answers:{...asked.answers,'/api/account/sign-out':[201,{signedIn:false,account:null}]}});await page.button('Use another account').listeners.click();await page.settle();
 assert.doesNotMatch(onPage(page),CHINESE);await submit(page,'Sign in',typed);assert.deepEqual(page.left,[callback]);
 // An application the site has no English name for has the one the Center gives, whatever its id is.
 for(const id of ['other','constructor']){page=await run({...asks,answers:{...answers,'/api/account/authorize/check':named(id)}});assert.match(page.view.textContent,/^“犀术输入法” wants to sign in/);}
 page=await run({...asks,english:JSON.stringify({site:'Demo',home:'/'})});assert.match(page.view.textContent,/^“犀术输入法” wants to sign in/);
});

test('in English a refusal of the Center is said by its code, never in its own words',async()=>{
 const shown=async(code,message)=>{const page=await run({path:'/account/',answers:{'/api/account/session':out(),'/api/account/sign-in':[400,{error:{code,message}}]},english,language:'en'});await submit(page,'Sign in',{email:'a@b.test'});return page.view.find(node=>node.className==='error').textContent;};
 const unknown=await shown('something_new','一句新的话');assert.equal(unknown,'That did not work. Please try again later.');assert.equal(await shown('constructor','x'),unknown);
 // Every refusal the Center has for a page, but for those only an application gets with its token. What comes back from a
 // platform comes in the address.
 const codes=Object.keys(ERRORS).filter(code=>/^account_|^service_/.test(code)&&!['account_token_invalid','account_grant_invalid'].includes(code));assert.ok(codes.length>20);
 for(const code of codes){
  if(!code.startsWith('account_identity_')){const text=await shown(code,ERRORS[code][1]);assert.doesNotMatch(text,CHINESE,code);assert.notEqual(text,unknown,code);continue;}
  const page=await run({path:'/account/',search:'?account_error='+code,answers:{'/api/account/session':out()},english,language:'en'}),text=page.view.find(node=>node.className==='error').textContent;
  assert.doesNotMatch(text,CHINESE,code);assert.equal(text==='Sign-in did not finish. Please try again.',code==='account_identity_failed',code);
 }
 // In Chinese it is the Center's own word, as before.
 const page=await run({path:'/account/',answers:{'/api/account/session':out(),'/api/account/sign-in':[400,{error:{code:'account_sign_in_failed',message:'服务端说的话'}}]},english,language:'zh-CN'});
 await submit(page,'登录',{});assert.equal(page.view.find(node=>node.className==='error').textContent,'服务端说的话');
});

test('a signed-in visitor has the whole account page in English, and so has one who waits for a mailed code',async()=>{
 const session=inside({improve:true,identities:[{platform:'linuxdo',label:'neo'}]},{providers:['linuxdo']}),deleted=[201,{deleted:true,signedIn:false,account:null}];
 const asks={path:'/account/',...words,english,language:'en-US'};
 let page=await run({...asks,answers:{'/api/account/session':session,'/api/ai/session':[200,{signedIn:true,limit:300,remaining:298}],'/api/account/delete':deleted}});
 assert.match(page.view.textContent,/AI today: 298 of 300 requests left/);assert.match(page.view.textContent,/Linked to LINUX DO: neo/);assert.doesNotMatch(onPage(page),CHINESE);
 // The switch under the site's English name, with the line the applications have beside theirs.
 const box=page.view.find(node=>node.attributes.role==='switch');assert.equal(box.checked,true);
 assert.match(page.view.textContent,/Help improve Demo AIWhen off, conversations are kept for 30 days for safety review only\./);
 await page.button('Delete account').listeners.click();assert.match(page.view.textContent,/for good\. No site or app that shares it can sign in with it any more, .* You can register the same email again later/);
 await submit(page,'Delete for good',{password:'x'});assert.match(page.view.textContent,/Your account has been deleted\./);assert.doesNotMatch(onPage(page),CHINESE);
 // The button that mails a code counts its minute down in English.
 page=await run({...asks,answers:{'/api/account/session':out({emailCodes:true}),'/api/account/email-code':[201,{sent:true}]}});await page.button('No account yet? Register').listeners.click();
 const send=page.button('Send code');send.closest=()=>({elements:{email:{value:'reader@example.test',reportValidity:()=>true}}});await send.listeners.click();
 assert.match(page.view.textContent,/Code sent\. It is valid for 15 minutes\./);assert.equal(send.textContent,'Resend in 60 s');assert.equal(send.disabled,true);
 page.ticks[0]();assert.equal(send.textContent,'Resend in 59 s');for(let left=59;left>0;left-=1)page.ticks[0]();
 assert.equal(send.textContent,'Resend');assert.equal(send.disabled,false);assert.doesNotMatch(onPage(page),CHINESE);
});
