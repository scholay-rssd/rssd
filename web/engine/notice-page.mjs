// A site's notice page: what it keeps of a signed-in user, written by the site in sites/notice/<siteId>.md
// and shown as it is written at the path the site names in services.account.notice (contracts/site-services.mjs).
// A site may also have terms for its accounts, in sites/terms/<siteId>.md at services.account.terms: the same kind of page.
// The account page asks for agreement to these pages before a sign-in. They are not works: they are in no section,
// list or feed, and have no other language. A page loads one stylesheet of its own and nothing else, and
// carries no inline script or style.
import {readFile,writeFile,mkdir,lstat,access} from 'node:fs/promises';
import {join} from 'node:path';
import MarkdownIt from 'markdown-it';
import {digest} from '../../admin/model.mjs';
import {escapeHtml as esc} from '../modules/shared.mjs';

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
 const file=join(source,'sites',kind,siteId+'.md');
 let text;
 try{
  if((await lstat(file)).isSymbolicLink())throw Error('A '+kind+' page is never read through a symlink');
  text=await readFile(file,'utf8');
 }catch(error){if(error.code==='ENOENT')return null;throw error;}
 const title=/^# +(.+)$/m.exec(text)?.[1].trim();
 if(!title||title.length>80||text.length>100000)throw Error('Invalid '+kind+' page');
 const version=/^生效日期：\S+\s+版本：([A-Za-z0-9._-]{1,64})\s*$/m.exec(text)?.[1];
 if(!version)throw Error('The '+kind+' of '+siteId+' states no version: it needs a line like 生效日期：2026-12-23　版本：1');
 return {title,version,markdown:text};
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
 manifest[kind]={version:1,route};
}
