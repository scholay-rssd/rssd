// What a site switches on besides its works: the services the Center provides
// through the site's own domain, and the applications the site carries.
// The design is docs/app-sites.md. This file is public: limits, models and
// credentials are the Center's, never a site profile's.
export const SITE_SERVICES=['guestbook','ai','account','storage'];
const id=/^[a-z][a-z0-9-]{1,48}$/;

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
  // agreement: what else that box says, after the notice's name, in the site's own words; who processes what is sent
  // to its AI, for one. improve: what the account page calls its switch for improving the site's AI; without it the page
  // has no switch. Set it only where the Center keeps signed-in users' conversations for that and keeps compliance
  // records: the page says beside the switch that a copy stays 30 days for a review of safety.
  const allowed=name==='account'?['enabled','pool','notice','agreement','improve']:['enabled'];
  if(Object.keys(service).some(key=>!allowed.includes(key)))throw Error('站点服务配置无效');
  if(service.notice!==undefined&&(typeof service.notice!=='string'||service.notice.length>200||!/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(service.notice)||service.notice.startsWith('/account/')))throw Error('隐私说明须是本站的一个页面路径，以 / 开头和结尾');
  for(const [key,most] of [['agreement',100],['improve',40]])if(service[key]!==undefined&&(typeof service[key]!=='string'||service[key].trim()!==service[key]||!service[key]||service[key].length>most||/[\p{Cc}\p{Zl}\p{Zp}]/u.test(service[key])))throw Error('账号页的文字须是一行，不超过 '+most+' 字');
  if(service.agreement!==undefined&&!service.notice)throw Error('账号页的勾选文字须和隐私说明一起设');
  if(name==='account'&&(service.enabled?!id.test(service.pool||''):service.pool!==undefined&&!id.test(service.pool)))throw Error('通行证服务须指明用户池');
 }
 if(value.storage?.enabled&&!value.account?.enabled)throw Error('存储服务须同时开启通行证服务');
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
