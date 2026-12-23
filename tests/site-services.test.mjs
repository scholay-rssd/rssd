import test from 'node:test';
import assert from 'node:assert/strict';
import {profiles,validateSite} from '../scripts/site-config.mjs';
import {validateSiteServices,validateSiteApps,RESERVED_APP_ROUTES} from '../contracts/site-services.mjs';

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
