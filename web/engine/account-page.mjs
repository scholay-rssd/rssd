import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {digest} from '../../admin/model.mjs';

const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export const ACCOUNT_ROUTE='/account/';
// Where a client application (an input method, a phone application) sends its user to agree to a sign-in.
export const ACCOUNT_AUTHORIZE_ROUTE='/account/authorize/';
export const ACCOUNT_FILES=['account/index.html','account/authorize/index.html','account/style.css','account/app.js'];

// The account pages of a site that has the account service and no application as its homepage (such an
// application brings its own pages and owns /account). The pages are the same for every site but for its
// name and accent, load nothing from elsewhere and carry no inline script or style, so they can be served
// under a policy that allows only the site's own files. They talk to /api/account/*, which the site's
// server forwards to the Center; the server must also serve the four files listed above.
// `englishName` is the site's name in English (sites/language/<siteId>.json), for a site that has the pages in English too.
export async function attachAccount({target,site,manifest,noticeVersion='',englishName=site.name}){
 if(!site.services?.account?.enabled||site.apps?.some(app=>app.home))return manifest;
 const read=name=>readFile(new URL('../account/'+name,import.meta.url),'utf8');
 const accent=/^#[0-9a-fA-F]{3,8}$/.test(site.accent||'')?site.accent:'';
 // The site's notice page (contracts/site-services.mjs). With one, nobody signs in or registers without agreeing to it,
 // and to the site's terms where it has them, and the page tells the Center which version they agreed to. `agreement` and
 // `improve` are the site's own words for that box and for the switch of a signed-in visitor.
 const {notice='',terms='',agreement='',improve='',english}=site.services.account;
 // With `english`, the page's script speaks English to a browser whose language is not Chinese, and this is what it then says
 // of the site. What the script cannot say, that the page needs it, stands there in both languages.
 const inEnglish=english&&JSON.stringify({site:englishName,home:Object.hasOwn(manifest.hashes,'en/index.html')?'/en/':'/',...english});
 const data=[['site-name',site.name],['accent',accent],['terms',notice&&terms],['notice',notice],['notice-version',notice&&noticeVersion],['agreement',notice&&agreement],['improve',improve],['english',inEnglish]]
  .filter(([,value])=>value).map(([name,value])=>` data-${name}="${esc(value)}"`).join('');
 const page=(title,route)=>template
  .replace(/<title>[^<]*<\/title>/,()=>`<title>${esc(title+' · '+site.name)}</title><link rel="canonical" href="${esc(site.origin+route)}">`)
  .replace('<body>',()=>'<body'+data+'>').replace('</noscript>',end=>(english?'<p class="error" lang="en">Signing in on this page needs JavaScript.</p>':'')+end);
 const template=await read('index.html');
 if(!template.includes('<body>')||!template.includes('</noscript>')||!/<title>[^<]*<\/title>/.test(template))throw Error('Account template changed');
 await mkdir(join(target,'account/authorize'),{recursive:true});
 const files=[page('账号',ACCOUNT_ROUTE),page('应用登录',ACCOUNT_AUTHORIZE_ROUTE),await read('style.css'),await read('app.js')];
 for(const [index,file] of ACCOUNT_FILES.entries()){await writeFile(join(target,file),files[index]);manifest.hashes[file]=digest(files[index]);}
 manifest.account={version:1,static:true};return manifest;
}
