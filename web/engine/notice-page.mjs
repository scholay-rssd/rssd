// A site's notice page: what it keeps of a signed-in user, written by the site in sites/notice/<siteId>.md
// and shown as it is written at the path the site names in services.account.notice (contracts/site-services.mjs).
// The account page asks for agreement to this page before a sign-in. It is not a work: it is in no section,
// list or feed, and has no other language. The page loads one stylesheet of its own and nothing else, and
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

export async function loadNotice(source,siteId){
 if(!/^[a-z][a-z0-9-]{1,48}$/.test(siteId||''))throw Error('Invalid notice site ID');
 const file=join(source,'sites/notice',siteId+'.md');
 let text;
 try{
  if((await lstat(file)).isSymbolicLink())throw Error('Notice page symlink rejected');
  text=await readFile(file,'utf8');
 }catch(error){if(error.code==='ENOENT')return null;throw error;}
 const title=/^# +(.+)$/m.exec(text)?.[1].trim();
 if(!title||title.length>80||text.length>100000)throw Error('Invalid notice page');
 return {title,markdown:text};
}

export function renderNotice(notice,site,route){
 return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(notice.title+' · '+site.name)}</title><link rel="canonical" href="${esc(site.origin+route)}"><meta name="referrer" content="same-origin"><link rel="stylesheet" href="${esc(route)}style.css"></head><body><main><a class="back" href="/">← 返回首页</a><p class="eyebrow">${esc(site.name)}</p>${markdown.render(notice.markdown)}</main></body></html>`;
}

// Writes the page where the site has both named a path and written a notice. A site that names a path and
// has no notice file is refused: its sign-in page would ask for agreement to a page that is not there.
export async function attachNotice({target,site,source,manifest}){
 const account=site.services?.account,route=account?.enabled?account.notice:undefined;
 if(!route)return manifest;
 const notice=await loadNotice(source,site.id);
 if(!notice)throw Error('The site names a notice page and sites/notice/'+site.id+'.md is missing');
 const folder=route.slice(1),files={[folder+'index.html']:renderNotice(notice,site,route),[folder+'style.css']:await readFile(new URL('../notice/style.css',import.meta.url),'utf8')};
 await mkdir(join(target,folder),{recursive:true});
 for(const [file,text] of Object.entries(files)){
  let taken=true;try{await access(join(target,file));}catch{taken=false;}
  if(taken)throw Error('The notice page would replace '+file);
  await writeFile(join(target,file),text);manifest.hashes[file]=digest(text);
 }
 manifest.notice={version:1,route};return manifest;
}
