import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {attachNotice,agreedVersion,loadNotice,siteNotice} from '../web/engine/notice-page.mjs';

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
