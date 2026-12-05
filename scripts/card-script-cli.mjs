// `npm run headless -- cards <check|draw|hash> …`: check a card script against its work, draw it, or print
// a work's source hash. The rules are contracts/card-script.mjs; the layouts are
// web/engine/browser-export/card-script-layout.mjs. Local only: nothing is uploaded or published.
import {readFile,readdir,writeFile,mkdir,stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {basename,dirname,extname,join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseCardScript,checkCardScript,cardScriptReady} from '../contracts/card-script.mjs';
import {sectionsForSite} from '../contracts/site-sections.mjs';

const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const USAGE=`Usage: npm run headless -- cards check <card-scripts/…md> [--work <note.md>] [--site <id>]
       npm run headless -- cards draw  <card-scripts/…md> --out <dir> [--work <note.md>] [--site <id>] [--draft]
       npm run headless -- cards hash  <note.md>`;

function option(args,name){const i=args.indexOf(name);return i>=0?args[i+1]:undefined;}
const sha256=text=>createHash('sha256').update(text).digest('hex');
function frontMatter(text){const m=text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);const meta={};if(m)for(const line of m[1].split(/\r?\n/)){const i=line.indexOf(':');if(i>0)meta[line.slice(0,i).trim()]=line.slice(i+1).trim().replace(/^["']|["']$/g,'');}return {meta,body:m?text.slice(m[0].length):text};}

/** The vault that holds a path: the nearest folder above it with a Works folder. */
async function vaultOf(path){let dir=dirname(resolve(path));for(;;){try{if((await stat(join(dir,'Works'))).isDirectory())return dir;}catch{}const up=dirname(dir);if(up===dir)throw Error('No vault (a folder with Works/) above '+path);dir=up;}}
async function* notes(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())yield* notes(p);else if(e.name.endsWith('.md'))yield p;}}
async function findWork(vault,id){for await(const p of notes(join(vault,'Works'))){const {meta}=frontMatter(await readFile(p,'utf8'));if(meta['rssd-id']===id)return p;}throw Error('No work with rssd-id '+id+' in '+join(vault,'Works'));}

/** A work note as the checker sees it. */
export async function readWork(path){
 const text=await readFile(path,'utf8'),{meta,body}=frontMatter(text);
 const media=[...new Set([...body.matchAll(/article-media\/([^)\s/]+)/g)].map(m=>decodeURIComponent(m[1])))];
 return {path,id:meta['rssd-id'],locale:meta['rssd-locale']||'zh-CN',section:meta['rssd-section'],title:meta.title,markdown:body,media,hash:sha256(text)};
}
async function siteFor(vault,id){
 const profiles=JSON.parse(await readFile(join(ROOT,'sites/profiles.json'),'utf8'));
 const site=id?profiles.find(s=>s.id===id):profiles.find(s=>String(s.origin).replace(/^https?:\/\//,'').replace(/\/$/,'')===basename(vault));
 if(!site)throw Error(id?'Unknown site '+id:'Cannot tell the site from the vault folder '+basename(vault)+'; pass --site');
 return site;
}

async function load(args){
 const scriptPath=resolve(args[1]||'');if(!args[1])throw Error(USAGE);
 const text=await readFile(scriptPath,'utf8'),script=parseCardScript(text),vault=await vaultOf(scriptPath);
 const workPath=option(args,'--work')?resolve(option(args,'--work')):await findWork(vault,script.meta?.['rssd-id']);
 const work=await readWork(workPath),site=await siteFor(vault,option(args,'--site'));
 const problems=checkCardScript(script,{work,site:{name:site.name,origin:site.origin}});
 return {scriptPath,script,vault,work,site,problems};
}
function report({scriptPath,work,problems}){
 const errors=problems.filter(p=>p.severity==='error'),warnings=problems.filter(p=>p.severity!=='error');
 console.log(`${basename(scriptPath)}: ${errors.length} error(s), ${warnings.length} warning(s)`);
 for(const p of problems)console.log(`  ${p.severity==='error'?'✖':'⚠'} ${p.message}`);
 if(problems.some(p=>p.code==='out_of_date'))console.log('  source-hash for the current work: '+work.hash);
 return cardScriptReady(problems);
}

const MIME={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.svg':'image/svg+xml'};
function browserExecutable(){
 if(process.env.RSSD_BROWSER_EXECUTABLE)return process.env.RSSD_BROWSER_EXECUTABLE;
 return process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':'/usr/bin/google-chrome';
}

/** Draws the cards to PNG files in `out`. Returns {files, overflow}. */
export async function drawCards({script,vault,work,site},out){
 const {exportTemplate}=await import('../web/themes/export/registry.mjs');
 const section=sectionsForSite(site).find(s=>s.id===work.section);
 const template=exportTemplate({siteId:site.id,sectionId:work.section,format:'pages'});
 const images={};
 // Only the vault's own article-media, also in a --draft drawing whose checks failed.
 for(const card of script.cards)if(card.image){const name=card.image.src.match(/^(?:\.\.\/)?article-media\/([^/\\]+)$/)?.[1];if(!name||name==='..')continue;const bytes=await readFile(join(vault,'article-media',name));images[card.image.src]='data:'+(MIME[extname(name).toLowerCase()]||'application/octet-stream')+';base64,'+bytes.toString('base64');}
 const dir=join(ROOT,'web/engine/browser-export');
 const server=createServer(async(req,res)=>{try{const name=new URL(req.url,'http://localhost').pathname;if(name==='/'){res.writeHead(200,{'content-type':'text/html;charset=utf-8'});res.end('<!doctype html><meta charset="utf-8"><title>cards</title>');return;}const path=resolve(dir,'.'+name);if(!path.startsWith(dir+sep)||extname(path)!=='.mjs')throw Error('path');res.writeHead(200,{'content-type':'text/javascript'});res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const {chromium}=createRequire(join(ROOT,'desktop/runtime/package.json'))('playwright-core');
 const browser=await chromium.launch({executablePath:browserExecutable(),headless:true});
 try{
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/');
  const result=await page.evaluate(async({script,template,images,site,sectionName,theme})=>{
   const {cardScriptPages,cardScriptStyles,overflowingCards}=await import('./card-script-layout.mjs');
   const {rasterPage}=await import('./raster.mjs');
   const css=cardScriptStyles(template,{theme});const style=document.createElement('style');style.textContent=css;document.head.append(style);
   const pages=cardScriptPages(document,script,{site,sectionName,images:new Map(Object.entries(images))});
   for(const p of pages)document.body.append(p);
   await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})));await document.fonts.ready;
   const overflow=overflowingCards(pages),pngs=[];
   for(const p of pages){const blob=await rasterPage(p,css,{scale:1.5});const buf=new Uint8Array(await blob.arrayBuffer());let s='';for(let i=0;i<buf.length;i+=0x8000)s+=String.fromCharCode(...buf.subarray(i,i+0x8000));pngs.push(btoa(s));}
   return {pngs,overflow};
  },{script:{meta:script.meta,cards:script.cards},template,images,site:{name:site.name,origin:site.origin},sectionName:section?.name||'',theme:'lab'});
  await mkdir(out,{recursive:true});const files=[];
  for(let i=0;i<result.pngs.length;i++){const f=join(out,String(i+1).padStart(2,'0')+'.png');await writeFile(f,Buffer.from(result.pngs[i],'base64'));files.push(f);}
  return {files,overflow:result.overflow};
 }finally{await browser.close();await new Promise(r=>server.close(r));}
}

export async function cardsCommand(args){
 const cmd=args[0];
 if(cmd==='hash'){if(!args[1])throw Error(USAGE);console.log((await readWork(resolve(args[1]))).hash);return {ok:true};}
 if(cmd==='check'){const loaded=await load(args);return {ok:report(loaded)};}
 if(cmd==='draw'){
  const out=option(args,'--out');if(!out)throw Error(USAGE);
  const loaded=await load(args),ready=report(loaded);
  if(!ready&&!args.includes('--draft')){console.log('Not drawn: fix the errors, or pass --draft to draw anyway for review.');return {ok:false};}
  const {files,overflow}=await drawCards(loaded,resolve(out));
  console.log(`Drew ${files.length} card(s) to ${resolve(out)}${ready?'':' (draft: the script still has errors)'}`);
  if(overflow.length)console.log('  ✖ content does not fit on card(s): '+overflow.join(', '));
  return {ok:ready&&!overflow.length};
 }
 throw Error(USAGE);
}
