import test from 'node:test';
import assert from 'node:assert/strict';
import {profiles,validateSite} from '../scripts/site-config.mjs';
import {validateSiteServices,validateSiteApps,validateSitePages,RESERVED_APP_ROUTES} from '../contracts/site-services.mjs';

const base=profiles.find(site=>site.id==='xsiching');
const site=extra=>validateSite({...base,...extra});

test('every published profile still validates',()=>{
 for(const profile of profiles)assert.equal(validateSite(profile).id,profile.id);
});

test('a site switches each service on by itself',()=>{
 assert.deepEqual(site({services:{ai:{enabled:true}}}).services,{ai:{enabled:true}});
 assert.deepEqual(site({services:{guestbook:{enabled:false},account:{enabled:true,pool:'xishu'},storage:{enabled:true}}}).services.account,{enabled:true,pool:'xishu'});
 assert.deepEqual(validateSiteServices({}),{});
 // A switched-off account may keep its pool, so it can be switched back on.
 validateSiteServices({account:{enabled:false,pool:'xishu'}});validateSiteServices({account:{enabled:false}});
 // The page a user agrees to at sign-in is a path on the site itself.
 validateSiteServices({account:{enabled:true,pool:'xishu',notice:'/privacy/'}});validateSiteServices({account:{enabled:true,pool:'xishu',notice:'/about/privacy-notice/'}});
 for(const notice of ['privacy','/privacy','https://elsewhere.example/privacy/','//elsewhere.example/','/a b/','/account/privacy/','',1])
  assert.throws(()=>validateSiteServices({account:{enabled:true,pool:'xishu',notice}}),/隐私说明/);
 // Its terms are another such page, beside the notice.
 const terms=(terms,notice='/privacy/')=>()=>validateSiteServices({account:{enabled:true,pool:'xishu',...(notice?{notice}:{}),terms}});
 terms('/terms/')();for(const path of ['terms','/terms','https://elsewhere.example/terms/','//elsewhere.example/','/account/terms/','',1])assert.throws(terms(path),/用户协议须是本站的一个页面路径/,String(path));
 assert.throws(terms('/terms/',null),/一起设/);assert.throws(terms('/privacy/'),/各有各的路径/);assert.throws(()=>validateSiteServices({ai:{enabled:true,terms:'/terms/'}}),/站点服务配置无效/);
});

test('a site puts its own words on the account page, one line each',()=>{
 const account=more=>({account:{enabled:true,pool:'xishu',notice:'/privacy/',...more}});
 const words={agreement:'发给示例 AI 的内容会交给某某云处理',improve:'帮助改进示例 AI'};
 assert.deepEqual(site({services:account(words)}).services,account(words));
 // The switch needs no notice. The rest of a sentence about the notice does.
 validateSiteServices({account:{enabled:true,pool:'xishu',improve:words.improve}});
 assert.throws(()=>validateSiteServices({account:{enabled:true,pool:'xishu',agreement:words.agreement}}),/隐私说明/);
 for(const key of ['agreement','improve'])for(const text of ['',' ',' 前面有空格','两\n行','两\u2028行','字'.repeat(key==='improve'?41:101),true,null,['字']])
  assert.throws(()=>validateSiteServices(account({[key]:text})),/账号页的文字/,JSON.stringify([key,text]));
 validateSiteServices(account({agreement:'字'.repeat(100),improve:'字'.repeat(40)}));
 // They belong to the account service alone.
 assert.throws(()=>validateSiteServices({ai:{enabled:true,improve:words.improve}}),/站点服务配置无效/);
});

test('an account page in English says what the Chinese one says',()=>{
 const account=more=>({account:{enabled:true,pool:'xishu',notice:'/privacy/',...more}});
 const words={agreement:'发给示例 AI 的内容会交给某某云处理',improve:'帮助改进示例 AI'};
 const english={agreement:'what I send to Example AI will be passed to Some Cloud for processing',improve:'Help improve Example AI',clients:{ime:'Example Input'}};
 assert.deepEqual(site({services:account({...words,english})}).services,account({...words,english}));
 // A site with no words of its own has none to give in English. An application need not have a name there.
 validateSiteServices(account({english:{}}));validateSiteServices({account:{enabled:true,pool:'xishu',english:{clients:{}}}});
 validateSiteServices(account({...words,english:{agreement:english.agreement,improve:english.improve}}));
 // One language without the other, on either side.
 for(const more of [{...words,english:{}},{...words,english:{agreement:english.agreement}},{...words,english:{improve:english.improve}},{improve:words.improve,english:{agreement:english.agreement,improve:english.improve}},{english:{improve:english.improve}}])
  assert.throws(()=>validateSiteServices(account(more)),/须一起设/,JSON.stringify(more));
 for(const key of ['agreement','improve'])for(const text of ['',' ','before ','two\nlines','two\u2028lines','x'.repeat(key==='improve'?81:201),true,null,['x']])
  assert.throws(()=>validateSiteServices(account({...words,english:{...english,[key]:text}})),/账号页的英文/,JSON.stringify([key,text]));
 validateSiteServices(account({...words,english:{agreement:'x'.repeat(200),improve:'x'.repeat(80)}}));
 for(const wrong of [true,null,'en',[],{enabled:true},{notice:'/en/privacy/'}])assert.throws(()=>validateSiteServices(account({english:wrong})),/英文配置无效/,JSON.stringify(wrong));
 const named=clients=>()=>validateSiteServices(account({english:{clients}})),many=count=>Object.fromEntries(Array.from({length:count},(_,index)=>['app-'+index,'App']));
 for(const clients of [true,null,[],['Example'],{Ime:'Example'},{'':'Example'},{ime:''},{ime:' x'},{ime:'two\nlines'},{ime:'x'.repeat(61)},{ime:null},many(11)])assert.throws(named(clients),/应用的英文名/,JSON.stringify(clients));
 named({ime:'x'.repeat(60)})();named(many(10))();
 // It belongs to the account service alone.
 assert.throws(()=>validateSiteServices({ai:{enabled:true,english:{}}}),/站点服务配置无效/);
});

test('a site lists its own pages, each with a path, a file and what a link to it says',()=>{
 const pages=[{path:'/pricing/',source:'pricing',label:'价格',english:'Pricing'},{path:'/about/acceptable-use/',source:'acceptable-use',label:'使用规范'}];
 const listed=site({pages,footerLinks:true});assert.deepEqual(listed.pages,pages);assert.equal(listed.footerLinks,true);
 // Neither is there unless the site says so.
 assert.equal('pages' in site({}),false);assert.equal('footerLinks' in site({}),false);assert.equal(site({footerLinks:false}).footerLinks,false);
 for(const wrong of ['yes',1,null,{}])assert.throws(()=>site({footerLinks:wrong}),/页脚链接/,JSON.stringify(wrong));
 const page=pages[0];
 for(const wrong of [null,{},[],'pricing',[null],[page.path],[{...page,title:'价格'}],Array.from({length:11},(_,index)=>({...page,path:'/p'+index+'/',source:'p'+index}))])assert.throws(()=>validateSitePages(wrong),/站点页面配置无效/,JSON.stringify(wrong));
 for(const path of ['pricing','/pricing','/','https://elsewhere.example/pricing/','//elsewhere.example/','/a b/','/account/pricing/','',1,undefined])assert.throws(()=>validateSitePages([{...page,path}]),/页面路径/,String(path));
 for(const source of ['Pricing','../pricing','pricing.md','a/b','p','',1,undefined])assert.throws(()=>validateSitePages([{...page,source}]),/各有各的路径和文件/,String(source));
 // Two pages never share a path or a file, and none takes the path of the notice or of the terms.
 assert.throws(()=>validateSitePages([page,{...page,source:'other'}]),/各有各的/);assert.throws(()=>validateSitePages([page,{...page,path:'/other/'}]),/各有各的/);
 const services={account:{enabled:true,pool:'xishu',notice:'/privacy/',terms:'/terms/'}};
 for(const path of ['/privacy/','/terms/'])assert.throws(()=>site({services,pages:[{...page,path}]}),/各有各的/,path);
 site({services,pages});
 for(const [key,most] of [['label',20],['english',40]]){
  for(const text of ['',' ',' 前面有空格','两\n行','字'.repeat(most+1),true,null,['字']])assert.throws(()=>validateSitePages([{...page,[key]:text}]),/链接文字/,JSON.stringify([key,text]));
  validateSitePages([{...page,[key]:'字'.repeat(most)}]);
 }
 assert.throws(()=>validateSitePages([{path:page.path,source:page.source}]),/链接文字/);
});

test('service settings hold switches only',()=>{
 for(const services of [
  null,[],{mail:{enabled:true}},{ai:true},{ai:{}},{ai:{enabled:'yes'}},
  // Limits, models and credentials belong to the Center, not to a public profile.
  {ai:{enabled:true,model:'any'}},{ai:{enabled:true,dailyLimit:3}},{guestbook:{enabled:true,token:'x'}},
  {account:{enabled:true}},{account:{enabled:true,pool:'Xishu'}},{account:{enabled:false,pool:''}},
  {storage:{enabled:true}},{storage:{enabled:true},account:{enabled:false,pool:'xishu'}}
 ])assert.throws(()=>validateSiteServices(services),/服务|用户池/,JSON.stringify(services));
});

test('an application is the front page or sits under /apps/',()=>{
 const home=[{id:'divination',name:'问卦',home:true,routes:['codex','almanac']}];
 assert.deepEqual(site({homeMode:'existing',apps:home}).apps,home);
 const mounted=[{id:'tool',name:'工具',path:'/apps/tool/'},{id:'other',name:'另一个',path:'/apps/other/',section:'applications'}];
 assert.deepEqual(validateSiteApps(mounted,{homeMode:'engine',sectionIds:['applications']}),mounted);
 assert.deepEqual(validateSiteApps([{id:'solo',name:'只有首页',home:true}],{homeMode:'existing'})[0].id,'solo');
});

test('a front-page application needs an external home and leaves site paths alone',()=>{
 const app={id:'divination',name:'问卦',home:true};
 assert.throws(()=>site({homeMode:'engine',apps:[app]}),/首页须由外部提供/);
 assert.throws(()=>validateSiteApps([app,{...app,id:'second'}],{homeMode:'existing'}),/只能有一个/);
 for(const route of ['archive','news','api','apps','admin','guestbook','en'])assert.throws(()=>validateSiteApps([{...app,routes:[route]}],{homeMode:'existing'}),/重名/,route);
 for(const routes of [['Codex'],['a/b'],['codex','codex'],'codex',[''],['.well-known']])assert.throws(()=>validateSiteApps([{...app,routes}],{homeMode:'existing'}),/应用路径配置无效/,JSON.stringify(routes));
 assert.throws(()=>validateSiteApps([{...app,path:'/apps/divination/'}],{homeMode:'existing'}),/不设路径/);
 assert(RESERVED_APP_ROUTES.has('archive')&&RESERVED_APP_ROUTES.has('services'));
});

test('a mounted application keeps to its own folder',()=>{
 const app={id:'tool',name:'工具',path:'/apps/tool/'};
 for(const changed of [{path:'/tool/'},{path:'/apps/other/'},{path:'/apps/tool'},{path:undefined},{routes:['x']},{id:'Tool'},{name:''},{extra:1},{home:false}])
  assert.throws(()=>validateSiteApps([{...app,...changed}],{homeMode:'engine'}),/应用/,JSON.stringify(changed));
 assert.throws(()=>validateSiteApps([app,{...app}],{homeMode:'engine'}),/应用/);
 assert.throws(()=>validateSiteApps([{...app,section:'missing'}],{homeMode:'engine',sectionIds:['applications']}),/栏目不存在/);
 assert.throws(()=>validateSiteApps([],{homeMode:'engine'}),/应用/);
});
