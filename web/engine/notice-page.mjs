// A site's notice page: what it keeps of a signed-in user, written by the site in sites/notice/<siteId>.md
// and shown as it is written at the path the site names in services.account.notice (contracts/site-services.mjs).
// A site may also have terms for its accounts, in sites/terms/<siteId>.md at services.account.terms: the same kind of page.
// The account page asks for agreement to these pages before a sign-in. They are not works: they are in no section,
// list or feed, and have no other language. A page loads one stylesheet of its own and nothing else, and
// carries no inline script or style.
// A site may write more pages of this kind, its prices for one, in sites/pages/<siteId>/<source>.md, and list them
// in `pages` (contracts/site-services.mjs). They are shown the same way; nobody is asked to agree to them.
import {readFile,writeFile,mkdir,lstat,access} from 'node:fs/promises';
import {join} from 'node:path';
import MarkdownIt from 'markdown-it';
import {digest} from '../../admin/model.mjs';
import {escapeHtml as esc} from '../modules/shared.mjs';
import {byteHash} from './theme-homepage.mjs';
import {htmlFiles} from './language-navigation.mjs';

// HTML in the source is shown as text, never passed through.
const markdown=new MarkdownIt({html:false,linkify:true});
const open=markdown.renderer.rules.link_open||((tokens,index,options,env,self)=>self.renderToken(tokens,index,options));
// A link to another site opens beside the notice, so a reader in the middle of signing in keeps the page.
markdown.renderer.rules.link_open=(tokens,index,options,env,self)=>{
 if(/^https?:/i.test(tokens[index].attrGet('href')||'')){tokens[index].attrSet('target','_blank');tokens[index].attrSet('rel','noopener');}
 return open(tokens,index,options,env,self);
};

// `version` is the page's own name for this edition, read from the line under its title:
// 生效日期：2026-12-23　版本：1 (docs/privacy-notice-template.md). The Center keeps it with a visitor's agreement.
// `kind` is the page: notice or terms, which is also its folder in sites/.
export async function loadNotice(source,siteId,kind='notice'){
 if(!/^[a-z][a-z0-9-]{1,48}$/.test(siteId||''))throw Error('Invalid notice site ID');
 const page=await readPage(join(source,'sites',kind,siteId+'.md'),kind);
 if(!page)return null;
 const {title,markdown:text}=page;
 const version=/^生效日期：\S+\s+版本：([A-Za-z0-9._-]{1,64})\s*$/m.exec(text)?.[1];
 if(!version)throw Error('The '+kind+' of '+siteId+' states no version: it needs a line like 生效日期：2026-12-23　版本：1');
 return {title,version,markdown:text};
}

// A page as its site wrote it, and the title it gives itself. Null where there is no such file.
async function readPage(file,kind){
 let text;
 try{
  if((await lstat(file)).isSymbolicLink())throw Error('A '+kind+' page is never read through a symlink');
  text=await readFile(file,'utf8');
 }catch(error){if(error.code==='ENOENT')return null;throw error;}
 const title=/^# +(.+)$/m.exec(text)?.[1].trim();
 if(!title||title.length>80||text.length>100000)throw Error('Invalid '+kind+' page');
 return {title,markdown:text};
}

// The path of the site's notice, or of its terms, where it has one, and its version.
export async function siteNotice({site,source,kind='notice'}){
 const account=site.services?.account,route=account?.enabled?account[kind]:undefined;
 if(!route)return null;
 const notice=await loadNotice(source,site.id,kind);
 if(!notice)throw Error('The site names a '+kind+' page and sites/'+kind+'/'+site.id+'.md is missing');
 return {...notice,route,kind};
}

// Every page the account page asks a visitor to agree to, the notice first.
const sitePages=async({site,source})=>(await Promise.all(['notice','terms'].map(kind=>siteNotice({site,source,kind})))).filter(Boolean);

// What the Center keeps with an agreement. One box covers both pages, so one word names both editions: 2_1 is version 2 of
// the notice and version 1 of the terms. A new edition of either is a new agreement.
export async function agreedVersion({site,source}){
 const version=(await sitePages({site,source})).map(page=>page.version).join('_');
 if(version.length>64)throw Error('The versions of the notice and the terms of '+site.id+' are too long together');
 return version;
}

export function renderNotice(notice,site,route){
 return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(notice.title+' · '+site.name)}</title><link rel="canonical" href="${esc(site.origin+route)}"><meta name="referrer" content="same-origin"><link rel="stylesheet" href="${esc(route)}style.css"></head><body><main><a class="back" href="/">← 返回首页</a><p class="eyebrow">${esc(site.name)}</p>${markdown.render(notice.markdown)}</main></body></html>`;
}

// Writes the pages where the site has both named a path and written a file. A site that names a path and
// has no file for it is refused: its sign-in page would ask for agreement to a page that is not there.
export async function attachNotice({target,site,source,manifest}){
 for(const page of await sitePages({site,source}))await attachPage({target,site,page,manifest});
 // The site's other pages. One that is listed and not written is refused, as a notice is.
 for(const {path,source:name} of site.pages||[]){
  if(!/^[a-z][a-z0-9-]{1,48}$/.test(site.id||'')||!/^[a-z][a-z0-9-]{1,48}$/.test(name||''))throw Error('Invalid site page');
  const kind='pages/'+site.id+'/'+name,page=await readPage(join(source,'sites',kind+'.md'),kind);
  if(!page)throw Error('The site lists a page and sites/'+kind+'.md is missing');
  await attachPage({target,site,page:{...page,route:path,kind},manifest});
 }
 if(site.pages?.length)manifest.pages={version:1,routes:site.pages.map(page=>page.path)};
 return manifest;
}

// What the footer links to where the site has switched `footerLinks` on: its own pages in the order it lists them,
// then its terms and its notice. English pages say it in English.
export function footerLinks(site,english=false){
 if(site.footerLinks!==true)return '';
 const account=site.services?.account?.enabled?site.services.account:{};
 const links=[...(site.pages||[]).map(page=>[page.path,english?page.english||page.label:page.label]),
  ...(account.notice&&account.terms?[[account.terms,english?'Terms of Service':'用户协议']]:[]),...(account.notice?[[account.notice,english?'Privacy Notice':'隐私说明']]:[])];
 return links.length?`<span class="footer-links site-pages">${links.map(([href,label])=>`<a href="${esc(href)}">${esc(label)}</a>`).join('')}</span>`:'';
}

// Puts those links in the footer of every page that has one, beside the links the theme wrote, which they are styled as.
// A site that has not switched them on keeps every byte of every page.
export async function attachFooterLinks({target,site,manifest}){
 if(!footerLinks(site))return manifest;
 for(const file of await htmlFiles(target)){
  // A homepage built elsewhere keeps the bytes its own manifest vouches for (language-navigation.mjs).
  if(manifest.homepage&&Object.hasOwn(manifest.byteHashes||{},file))continue;
  const before=await readFile(join(target,file),'utf8'),links=footerLinks(site,file.startsWith('en/'));
  const after=before.replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/,footer=>{
   const family=footer.indexOf('<nav class="site-family"'),at=family<0?footer.lastIndexOf('</footer>'):family;
   return footer.slice(0,at)+links+footer.slice(at);
  });
  if(after===before)continue;
  await writeFile(join(target,file),after);manifest.hashes[file]=digest(after);
  if(Object.hasOwn(manifest.byteHashes||{},file))manifest.byteHashes[file]=byteHash(after);
 }
 return manifest;
}

async function attachPage({target,site,page:notice,manifest}){
 const {route,kind}=notice,folder=route.slice(1),files={[folder+'index.html']:renderNotice(notice,site,route),[folder+'style.css']:await readFile(new URL('../notice/style.css',import.meta.url),'utf8')};
 await mkdir(join(target,folder),{recursive:true});
 for(const [file,text] of Object.entries(files)){
  let taken=true;try{await access(join(target,file));}catch{taken=false;}
  if(taken)throw Error('The '+kind+' page would replace '+file);
  await writeFile(join(target,file),text);manifest.hashes[file]=digest(text);
 }
 if(!kind.includes('/'))manifest[kind]={version:1,route};
}
