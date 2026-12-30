// What a site switches on besides its works: the services the Center provides
// through the site's own domain, and the applications the site carries.
// The design is docs/app-sites.md. This file is public: limits, models and
// credentials are the Center's, never a site profile's.
export const SITE_SERVICES=['guestbook','ai','account','storage'];
const id=/^[a-z][a-z0-9-]{1,48}$/;
// A site's own words on its account page, and how long each may be. English takes about twice the letters.
const WORDS={agreement:100,improve:40};
const oneLine=(text,most)=>typeof text==='string'&&text!==''&&text.trim()===text&&text.length<=most&&!/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text);

// First path segments an application must leave alone. Articles and sections
// own theirs through indexed addresses, so an application gives way.
export const RESERVED_APP_ROUTES=new Set([
 'journal','calendar','gallery','graph','showcase','roadmap','display','works','project-notes','organization',
 'archive','news','history','open-source','article-media','manage','guestbook','admin','api','export','downloads',
 'apps','services','community','about','account','feed','en','zh'
]);

export function validateSiteServices(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('站点服务配置无效');
 for(const [name,service] of Object.entries(value)){
  if(!SITE_SERVICES.includes(name)||!service||typeof service!=='object'||Array.isArray(service)||typeof service.enabled!=='boolean')throw Error('站点服务配置无效');
  // notice: the site's own page that says what it keeps of a signed-in user. With it set, the account page
  // lets nobody sign in or register without ticking that they agree to it.
  // terms: the site's own page with the terms of its accounts, where it has them; the same box then names both pages.
  // agreement: what else that box says, after the notice's name, in the site's own words; who processes what is sent
  // to its AI, for one. improve: what the account page calls its switch for improving the site's AI; without it the page
  // has no switch. Set it only where the Center keeps signed-in users' conversations for that and keeps compliance
  // records: the page says beside the switch that a copy stays 30 days for a review of safety.
  // english: the page speaks English to a browser whose language is not Chinese, with these for the site's own words
  // (agreement: how the sentence goes on after "I have read and agree to the Privacy Notice, and"). clients: what an
  // application is called in English, by its id at the Center, which has one name for each. {} where there is nothing to say.
  const allowed=name==='account'?['enabled','pool','notice','terms','agreement','improve','english']:['enabled'];
  if(Object.keys(service).some(key=>!allowed.includes(key)))throw Error('站点服务配置无效');
  for(const [key,called] of [['notice','隐私说明'],['terms','用户协议']])
   if(service[key]!==undefined&&(typeof service[key]!=='string'||service[key].length>200||!/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(service[key])||service[key].startsWith('/account/')))throw Error(called+'须是本站的一个页面路径，以 / 开头和结尾');
  if(service.terms!==undefined&&(!service.notice||service.terms===service.notice))throw Error('用户协议须和隐私说明一起设，各有各的路径');
  for(const [key,most] of Object.entries(WORDS))if(service[key]!==undefined&&!oneLine(service[key],most))throw Error('账号页的文字须是一行，不超过 '+most+' 字');
  if(service.agreement!==undefined&&!service.notice)throw Error('账号页的勾选文字须和隐私说明一起设');
  if(service.english!==undefined){
   const {english}=service,plain=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
   if(!plain(english)||Object.keys(english).some(key=>key!=='clients'&&!Object.hasOwn(WORDS,key)))throw Error('账号页的英文配置无效');
   // Both languages say the same: neither has a word the other lacks.
   for(const [key,most] of Object.entries(WORDS)){
    if((english[key]===undefined)!==(service[key]===undefined))throw Error('账号页的中文和英文须一起设');
    if(english[key]!==undefined&&!oneLine(english[key],most*2))throw Error('账号页的英文须是一行，不超过 '+most*2+' 个字符');
   }
   if(english.clients!==undefined&&(!plain(english.clients)||Object.keys(english.clients).length>10||Object.entries(english.clients).some(([client,called])=>!id.test(client)||!oneLine(called,60))))throw Error('应用的英文名无效');
  }
  if(name==='account'&&(service.enabled?!id.test(service.pool||''):service.pool!==undefined&&!id.test(service.pool)))throw Error('通行证服务须指明用户池');
 }
 if(value.storage?.enabled&&!value.account?.enabled)throw Error('存储服务须同时开启通行证服务');
 return value;
}

// Pages a site writes itself besides its notice and its terms: its prices, what its service may not be used for.
// Each is sites/pages/<site>/<source>.md, shown at `path` as a notice is (web/engine/notice-page.mjs). Nobody is
// asked to agree to one, so it states no version. `label` is what a link to it says, `english` the same on an
// English page. `services` are the site's: a page keeps off the paths of its notice and its terms.
export function validateSitePages(value,{services}={}){
 if(!Array.isArray(value)||!value.length||value.length>10)throw Error('站点页面配置无效');
 const account=services?.account,paths=new Set([account?.notice,account?.terms].filter(Boolean)),sources=new Set();
 for(const page of value){
  if(!page||typeof page!=='object'||Array.isArray(page)||Object.keys(page).some(key=>!['path','source','label','english'].includes(key)))throw Error('站点页面配置无效');
  if(typeof page.path!=='string'||page.path.length>200||!/^\/(?:[A-Za-z0-9._~-]+\/)+$/.test(page.path)||page.path.startsWith('/account/'))throw Error('站点页面须是本站的一个页面路径，以 / 开头和结尾');
  if(paths.has(page.path)||!id.test(page.source||'')||sources.has(page.source))throw Error('站点页面各有各的路径和文件');
  paths.add(page.path);sources.add(page.source);
  if(!oneLine(page.label,20)||page.english!==undefined&&!oneLine(page.english,40))throw Error('站点页面的链接文字须是一行，中文不超过 20 字，英文不超过 40 个字符');
 }
 return value;
}

export function validateSiteApps(value,{homeMode,sectionIds}={}){
 if(!Array.isArray(value)||!value.length||value.length>20)throw Error('站点应用配置无效');
 const ids=new Set(),paths=new Set();let home=0;
 for(const app of value){
  if(!app||typeof app!=='object'||Array.isArray(app)||Object.keys(app).some(key=>!['id','name','home','routes','path','section'].includes(key))||!id.test(app.id||'')||ids.has(app.id)||typeof app.name!=='string'||!app.name.trim()||app.name.length>80)throw Error('站点应用配置无效');
  ids.add(app.id);
  if(app.home!==undefined&&app.home!==true)throw Error('站点应用配置无效');
  if(app.home){
   // The application is the site's front page; the engine must not build one.
   if(++home>1)throw Error('一个站点只能有一个应用做首页');
   if(homeMode!=='existing')throw Error('应用做首页时站点首页须由外部提供');
   if(app.path!==undefined||app.section!==undefined)throw Error('做首页的应用不设路径和栏目');
   const routes=app.routes??[];
   if(!Array.isArray(routes)||routes.length>40||new Set(routes).size!==routes.length||routes.some(route=>typeof route!=='string'||!/^[a-z][a-z0-9-]{0,48}$/.test(route)))throw Error('应用路径配置无效');
   const taken=routes.find(route=>RESERVED_APP_ROUTES.has(route));
   if(taken)throw Error('应用路径与站点路径重名：'+taken);
  }else{
   if(app.routes!==undefined||app.path!=='/apps/'+app.id+'/'||paths.has(app.path))throw Error('应用须挂在 /apps/<编号>/ 下');
   paths.add(app.path);
   if(app.section!==undefined&&(typeof app.section!=='string'||sectionIds&&!sectionIds.includes(app.section)))throw Error('应用所属栏目不存在');
  }
 }
 return value;
}
