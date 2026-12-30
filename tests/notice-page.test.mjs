import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,symlink,cp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {attachNotice,attachFooterLinks,footerLinks,agreedVersion,loadNotice,siteNotice} from '../web/engine/notice-page.mjs';
import {buildSiteRelease} from '../web/engine/render-site.mjs';
import {profiles,validateSite} from '../scripts/site-config.mjs';

const site=(notice='/privacy/')=>({id:'demo',name:'A & <site>',origin:'https://demo.example',services:{account:{enabled:true,pool:'demo',...(notice?{notice}:{})}}});
async function folders(text){
 const source=await mkdtemp(join(tmpdir(),'notice-source-')),target=await mkdtemp(join(tmpdir(),'notice-target-'));
 await mkdir(join(source,'sites/notice'),{recursive:true});
 if(text!==undefined)await writeFile(join(source,'sites/notice/demo.md'),text);
 return {source,target};
}
const TEXT='# 隐私说明\n\n生效日期：2026-12-23　版本：1\n\n## 存什么\n\n| 什么时候 | 存什么 |\n| --- | --- |\n| 登录 | 邮箱 |\n\n- 代码在 <https://code.example/repo>\n- [账号页](/account/)\n\n<script>alert(1)</script>\n';

test('a site that names a notice page gets it at that path, as written',async()=>{
 const {source,target}=await folders(TEXT),manifest={hashes:{}};
 await attachNotice({target,site:site(),source,manifest});
 const html=await readFile(join(target,'privacy/index.html'),'utf8');
 assert.match(html,/<title>隐私说明 · A &amp; &lt;site&gt;<\/title><link rel="canonical" href="https:\/\/demo\.example\/privacy\/">/);
 assert.match(html,/<h1>隐私说明<\/h1>/);assert.match(html,/<h2>存什么<\/h2>/);assert.match(html,/<table>[\s\S]*<td>邮箱<\/td>/);
 // A link elsewhere opens beside the page; a link on the site does not.
 assert.match(html,/<a href="https:\/\/code\.example\/repo" target="_blank" rel="noopener">/);assert.match(html,/<a href="\/account\/">账号页<\/a>/);
 // HTML in the source is text. The page has one stylesheet of its own, no script and nothing inline.
 assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
 assert.doesNotMatch(html,/<script|<style|style="|\son[a-z]+=/);assert.match(html,/<link rel="stylesheet" href="\/privacy\/style\.css">/);
 assert.deepEqual(Object.keys(manifest.hashes).sort(),['privacy/index.html','privacy/style.css']);assert.deepEqual(manifest.notice,{version:1,route:'/privacy/'});
 assert.match(await readFile(join(target,'privacy/style.css'),'utf8'),/overflow-x:auto/);
});

test('no path, no page; a path without a notice, or one that is already a page, is refused',async()=>{
 const {source,target}=await folders(TEXT),manifest={hashes:{}};
 assert.equal(await attachNotice({target,site:site(null),source,manifest}),manifest);assert.deepEqual(manifest.hashes,{});
 assert.equal(await attachNotice({target,site:{...site(),services:{account:{enabled:false,pool:'demo',notice:'/privacy/'}}},source,manifest}),manifest);
 const empty=await folders();
 await assert.rejects(attachNotice({target:empty.target,site:site(),source:empty.source,manifest:{hashes:{}}}),/sites\/notice\/demo\.md is missing/);
 await mkdir(join(target,'news'),{recursive:true});await writeFile(join(target,'news/index.html'),'x');
 await assert.rejects(attachNotice({target,site:site('/news/'),source,manifest:{hashes:{}}}),/would replace news\/index\.html/);
 assert.equal(await readFile(join(target,'news/index.html'),'utf8'),'x');
});

test('a notice states its version, which the sign-in page sends with an agreement',async()=>{
 const {source}=await folders(TEXT),{route,version,title}=await siteNotice({site:site(),source});
 assert.deepEqual({route,version,title},{route:'/privacy/',version:'1',title:'隐私说明'});
 for(const [line,expected] of [['生效日期：2027-01-05　版本：2027-01-05','2027-01-05'],['生效日期：2027-01-05 版本：1.2-b_3 ','1.2-b_3']]){
  const other=await folders(TEXT.replace('生效日期：2026-12-23　版本：1',line)+'\n浏览器版本：99\n');
  assert.equal((await loadNotice(other.source,'demo')).version,expected);
 }
 // Without one, or with one the Center would refuse, the site is not built: its agreements could not be told apart.
 for(const line of ['生效日期：2026-12-23','生效日期：2026-12-23　版本：','生效日期：2026-12-23　版本：第二版','生效日期：2026-12-23　版本：'+'1'.repeat(65),'版本：1']){
  const other=await folders(TEXT.replace('生效日期：2026-12-23　版本：1',line));
  await assert.rejects(loadNotice(other.source,'demo'),/The notice of demo states no version/,line);
 }
 // A site that asks for no agreement has nothing to read.
 assert.equal(await siteNotice({site:site(null),source}),null);
 assert.equal(await siteNotice({site:{...site(),services:{account:{enabled:false,pool:'demo',notice:'/privacy/'}}},source}),null);
});

test('a notice needs a title, and is never read through a link',async()=>{
 const untitled=await folders('没有标题的说明\n');
 await assert.rejects(loadNotice(untitled.source,'demo'),/Invalid notice page/);
 const linked=await folders();await writeFile(join(linked.source,'elsewhere.md'),TEXT);
 await symlink(join(linked.source,'elsewhere.md'),join(linked.source,'sites/notice/demo.md'));
 await assert.rejects(loadNotice(linked.source,'demo'),/symlink/);
 await assert.rejects(loadNotice(linked.source,'../demo'),/Invalid notice site ID/);
 assert.equal(await loadNotice(untitled.source,'other'),null);
});

const TERMS='# 用户协议\n\n生效日期：2027-01-05　版本：1\n\n我们存什么，看[《隐私说明》](/privacy/)。\n';
const withTerms=(terms='/terms/',notice='/privacy/')=>({...site(notice),services:{account:{enabled:true,pool:'demo',...(notice?{notice}:{}),terms}}});
async function both(notice=TEXT,terms=TERMS){
 const made=await folders(notice);await mkdir(join(made.source,'sites/terms'),{recursive:true});
 if(terms)await writeFile(join(made.source,'sites/terms/demo.md'),terms);
 return made;
}
test('a site with terms has them as a page of the same kind, and one version names both',async()=>{
 const {source,target}=await both(),manifest={hashes:{}};
 await attachNotice({target,site:withTerms(),source,manifest});
 const terms=await readFile(join(target,'terms/index.html'),'utf8');
 assert.match(terms,/<title>用户协议 · A &amp; &lt;site&gt;<\/title><link rel="canonical" href="https:\/\/demo\.example\/terms\/">/);assert.match(terms,/<a href="\/privacy\/">《隐私说明》<\/a>/);
 assert.match(terms,/<link rel="stylesheet" href="\/terms\/style\.css">/);assert.match(await readFile(join(target,'privacy/index.html'),'utf8'),/<h1>隐私说明<\/h1>/);
 assert.deepEqual(Object.keys(manifest.hashes).sort(),['privacy/index.html','privacy/style.css','terms/index.html','terms/style.css']);
 assert.deepEqual([manifest.notice,manifest.terms],[{version:1,route:'/privacy/'},{version:1,route:'/terms/'}]);
 // The Center takes one version with an agreement: a new edition of either page makes a new one.
 assert.equal(await agreedVersion({site:withTerms(),source}),'1_1');assert.equal(await agreedVersion({site:site(),source}),'1');assert.equal(await agreedVersion({site:site(null),source}),'');
 const newer=await both(TEXT.replace('版本：1','版本：3'),TERMS.replace('版本：1','版本：2'));assert.equal(await agreedVersion({site:withTerms(),source:newer.source}),'3_2');
 const long=await both(TEXT.replace('版本：1','版本：'+'1'.repeat(40)),TERMS.replace('版本：1','版本：'+'2'.repeat(40)));await assert.rejects(agreedVersion({site:withTerms(),source:long.source}),/too long together/);
});

test('terms that are not written, or say no version, are refused like a notice',async()=>{
 const {source,target}=await both(TEXT,null);
 await assert.rejects(attachNotice({target,site:withTerms(),source,manifest:{hashes:{}}}),/sites\/terms\/demo\.md is missing/);
 const silent=await both(TEXT,'# 用户协议\n');await assert.rejects(agreedVersion({site:withTerms(),source:silent.source}),/The terms of demo states no version/);
 // A site that has the file and names no path has no such page.
 const unnamed=await both(),manifest={hashes:{}};await attachNotice({target:unnamed.target,site:site(),source:unnamed.source,manifest});
 assert.deepEqual(Object.keys(manifest.hashes).sort(),['privacy/index.html','privacy/style.css']);assert.equal('terms' in manifest,false);
});

// A site's other pages: its prices, what its service may not be used for. Written like a notice, agreed to by nobody.
const PRICES='# 价格\n\n月卡 12 元。详见[《用户协议》](/terms/)。\n\n<b>不是标签</b>\n';
const PAGES=[{path:'/pricing/',source:'pricing',label:'价格',english:'Pricing'},{path:'/acceptable-use/',source:'acceptable-use',label:'使用规范'}];
async function withPages(pages={pricing:PRICES,'acceptable-use':'# 使用规范\n\n不得用于违法用途。\n'}){
 const made=await both();await mkdir(join(made.source,'sites/pages/demo'),{recursive:true});
 for(const [name,text] of Object.entries(pages))await writeFile(join(made.source,'sites/pages/demo',name+'.md'),text);
 return made;
}
test('a site lists more pages of the same kind, which state no version and change no agreement',async()=>{
 const {source,target}=await withPages(),manifest={hashes:{}},listed={...withTerms(),pages:PAGES};
 await attachNotice({target,site:listed,source,manifest});
 const html=await readFile(join(target,'pricing/index.html'),'utf8');
 assert.match(html,/<title>价格 · A &amp; &lt;site&gt;<\/title><link rel="canonical" href="https:\/\/demo\.example\/pricing\/">/);
 assert.match(html,/<h1>价格<\/h1>/);assert.match(html,/<a href="\/terms\/">《用户协议》<\/a>/);assert.match(html,/&lt;b&gt;不是标签&lt;\/b&gt;/);
 assert.doesNotMatch(html,/<script|<style|style="|\son[a-z]+=/);assert.match(html,/<link rel="stylesheet" href="\/pricing\/style\.css">/);
 assert.equal(await readFile(join(target,'pricing/style.css'),'utf8'),await readFile(join(target,'privacy/style.css'),'utf8'));
 assert.match(await readFile(join(target,'acceptable-use/index.html'),'utf8'),/<h1>使用规范<\/h1>/);
 assert.deepEqual(Object.keys(manifest.hashes).sort(),['acceptable-use/index.html','acceptable-use/style.css','pricing/index.html','pricing/style.css','privacy/index.html','privacy/style.css','terms/index.html','terms/style.css']);
 assert.deepEqual(manifest.pages,{version:1,routes:['/pricing/','/acceptable-use/']});assert.deepEqual(manifest.notice,{version:1,route:'/privacy/'});
 // The notice and the terms are what they are without the list, and so is the version a visitor agrees to.
 const plain=await both(),alone={hashes:{}};await attachNotice({target:plain.target,site:withTerms(),source:plain.source,manifest:alone});
 for(const file of Object.keys(alone.hashes))assert.equal(manifest.hashes[file],alone.hashes[file],file);
 assert.equal('pages' in alone,false);assert.equal(await agreedVersion({site:listed,source}),'1_1');
 // Such a page needs no account service.
 const open=await withPages(),free={hashes:{}};await attachNotice({target:open.target,site:{...site(null),services:{},pages:PAGES},source:open.source,manifest:free});
 assert.deepEqual(Object.keys(free.hashes).sort(),['acceptable-use/index.html','acceptable-use/style.css','pricing/index.html','pricing/style.css']);
});

test('a listed page that is not written, has no title, is a link or would replace a page is refused',async()=>{
 const missing=await withPages({pricing:PRICES});
 await assert.rejects(attachNotice({target:missing.target,site:{...site(),pages:PAGES},source:missing.source,manifest:{hashes:{}}}),/sites\/pages\/demo\/acceptable-use\.md is missing/);
 const untitled=await withPages({pricing:'没有标题\n'});
 await assert.rejects(attachNotice({target:untitled.target,site:{...site(),pages:PAGES.slice(0,1)},source:untitled.source,manifest:{hashes:{}}}),/Invalid pages\/demo\/pricing page/);
 const linked=await withPages({});await writeFile(join(linked.source,'elsewhere.md'),PRICES);await symlink(join(linked.source,'elsewhere.md'),join(linked.source,'sites/pages/demo/pricing.md'));
 await assert.rejects(attachNotice({target:linked.target,site:{...site(),pages:PAGES.slice(0,1)},source:linked.source,manifest:{hashes:{}}}),/symlink/);
 const taken=await withPages();await mkdir(join(taken.target,'pricing'),{recursive:true});await writeFile(join(taken.target,'pricing/index.html'),'x');
 await assert.rejects(attachNotice({target:taken.target,site:{...site(),pages:PAGES},source:taken.source,manifest:{hashes:{}}}),/would replace pricing\/index\.html/);
 for(const source of ['../demo','Pricing',''])await assert.rejects(attachNotice({target:taken.target,site:{...site(null),pages:[{path:'/p/',source,label:'页'}]},source:taken.source,manifest:{hashes:{}}}),/Invalid site page/);
 // A file that no list names is no page.
 const unlisted=await withPages(),manifest={hashes:{}};await attachNotice({target:unlisted.target,site:withTerms(),source:unlisted.source,manifest});
 assert.equal(Object.keys(manifest.hashes).some(file=>file.startsWith('pricing/')),false);
});

test('a site that switches footer links on gets them on every page with a footer, and no other site changes',async()=>{
 const on={...withTerms(),pages:PAGES,footerLinks:true};
 assert.equal(footerLinks(on),'<span class="footer-links site-pages"><a href="/pricing/">价格</a><a href="/acceptable-use/">使用规范</a><a href="/terms/">用户协议</a><a href="/privacy/">隐私说明</a></span>');
 // An English page says it in English; a page with no English label keeps the one it has.
 assert.equal(footerLinks(on,true),'<span class="footer-links site-pages"><a href="/pricing/">Pricing</a><a href="/acceptable-use/">使用规范</a><a href="/terms/">Terms of Service</a><a href="/privacy/">Privacy Notice</a></span>');
 assert.equal(footerLinks({...site(),footerLinks:true}),'<span class="footer-links site-pages"><a href="/privacy/">隐私说明</a></span>');
 // Off unless switched on, and nothing where there is nothing to link to. A switched-off account has no such pages.
 for(const off of [{...on,footerLinks:false},{...on,footerLinks:undefined},{...on,footerLinks:'yes'},{...site(null),footerLinks:true},{...site(),services:{account:{enabled:false,pool:'demo',notice:'/privacy/'}},footerLinks:true}])assert.equal(footerLinks(off),'');
 const pages={'index.html':'<html><body data-blog><main>首页</main><footer><span>站</span><span class="footer-links"><a href="/content-feed.xml">RSS</a></span><nav class="site-family" aria-label="其他站点"></nav></footer></body></html>',
  'en/index.html':'<html><body><main>Home</main><footer class="x"><span>Site</span></footer></body></html>','plain/index.html':'<html><body><main>没有页脚</main></body></html>','homepage/index.html':'<html><body><footer>自带</footer></body></html>'};
 const write=async()=>{const target=await mkdtemp(join(tmpdir(),'footer-target-'));for(const [file,html] of Object.entries(pages)){await mkdir(join(target,file,'..'),{recursive:true});await writeFile(join(target,file),html);}return target;};
 const target=await write(),manifest={hashes:{},byteHashes:{'homepage/index.html':'kept'},homepage:{version:1}};
 assert.equal(await attachFooterLinks({target,site:on,manifest}),manifest);
 // Beside the theme's own links and before the other sites; at the end of a footer that has neither.
 assert.equal(await readFile(join(target,'index.html'),'utf8'),pages['index.html'].replace('<nav class="site-family"',footerLinks(on)+'<nav class="site-family"'));
 assert.equal(await readFile(join(target,'en/index.html'),'utf8'),pages['en/index.html'].replace('</footer>',footerLinks(on,true)+'</footer>'));
 // A page with no footer and a homepage built elsewhere keep their bytes.
 for(const file of ['plain/index.html','homepage/index.html'])assert.equal(await readFile(join(target,file),'utf8'),pages[file]);
 assert.deepEqual(Object.keys(manifest.hashes).sort(),['en/index.html','index.html']);assert.deepEqual(manifest.byteHashes,{'homepage/index.html':'kept'});
 const untouched=await write(),same={hashes:{}};await attachFooterLinks({target:untouched,site:{...on,footerLinks:false},manifest:same});
 for(const [file,html] of Object.entries(pages))assert.equal(await readFile(join(untouched,file),'utf8'),html);assert.deepEqual(same,{hashes:{}});
});

// Every file of a built site, by name.
async function built(folder,prefix=''){
 const files={};
 for(const entry of await readdir(join(folder,prefix),{withFileTypes:true})){
  if(entry.isDirectory())Object.assign(files,await built(folder,prefix+entry.name+'/'));
  else files[prefix+entry.name]=await readFile(join(folder,prefix+entry.name));
 }
 return files;
}
test('a built site differs from the same site without the list and the switch only by those pages and those links',async t=>{
 const root=await mkdtemp(join(tmpdir(),'pages-built-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const source=join(root,'source');await mkdir(join(source,'web/themes'),{recursive:true});
 await cp(resolve('sites'),join(source,'sites'),{recursive:true,filter:name=>!/[\\/]\.git$/.test(name)});await cp(resolve('web/themes/content.css'),join(source,'web/themes/content.css'));
 await mkdir(join(source,'sites/pages/xsime'),{recursive:true});await writeFile(join(source,'sites/pages/xsime/pricing.md'),PRICES);
 const profile=profiles.find(item=>item.id==='xsime'),snapshot={news:[],data:{year:[],history:[]},openSource:{items:[]},permalinks:{}},now=new Date('2026-12-30T00:00:00Z');
 const build=async(name,more)=>{const target=join(root,name),manifest=await buildSiteRelease({job:{id:'pages-built',snapshot,snapshot_hash:'fixture'},target,source,now,site:validateSite({...profile,...more})});return {manifest,files:await built(target)};};
 const listed={pages:PAGES.slice(0,1),footerLinks:true};
 const [before,after,off]=[await build('before',{}),await build('after',listed),await build('off',{...listed,footerLinks:false})];
 const links=footerLinks(validateSite({...profile,...listed})),english=footerLinks(validateSite({...profile,...listed}),true);
 assert.deepEqual(Object.keys(after.files).filter(file=>!Object.hasOwn(before.files,file)).sort(),['pricing/index.html','pricing/style.css']);
 let changed=0;
 for(const [file,bytes] of Object.entries(before.files)){
  if(file==='release.json')continue;
  // With the list and without the switch, not a byte of another page moves.
  assert.ok(bytes.equals(off.files[file]),file);
  if(bytes.equals(after.files[file]))continue;
  changed++;assert.match(file,/\.html$/);
  assert.equal(after.files[file].toString().replace(file.startsWith('en/')?english:links,''),bytes.toString(),file);
 }
 assert.ok(changed>5);assert.ok(after.files['index.html'].includes(links)&&after.files['en/index.html'].includes(english)&&after.files['guestbook/index.html'].includes(links));
 // The pages of the same kind and the account pages carry no footer, and no links.
 for(const file of ['pricing/index.html','account/index.html'])assert.equal(after.files[file].includes('site-pages'),false,file);
 for(const file of Object.keys(after.manifest.hashes))assert.ok(Object.hasOwn(after.files,file),file);
});
