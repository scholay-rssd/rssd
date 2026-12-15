// The minicod connector: journal and paper data read through the Center, which
// keeps the key. Everything here is synthetic; no request leaves the process.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseMountSpec,parseBriefMounts} from '../desktop/scripts/agent/resources/mount-spec.mjs';
import {readMinicod,checkMinicodMount,resolveMinicodMount} from '../desktop/scripts/agent/resources/minicod.mjs';
import {orderMounts,prepareOrderMaterials} from '../scripts/rssd-order-materials.mjs';
import {createCenterClient} from '../scripts/rssd-center-client.mjs';

const journal={id:4242,name:'Fixture Journal of Testing',issn_l:'1234-5679',issns:{print:['1234-5679'],electronic:['2345-678X']},type:'journal',publisher:'Fixture Press',country:'GB',is_oa:false,
 coverage:{source_count:3,sources:['jcr','fqb','comments']},rankings:{jcr:{year:2025,impact_factor:4.2,quartile:'Q2',category:'TESTING'},fqb:{year:2025,major_category:'综合性期刊',quartile:2,top:false}},
 metrics:{openalex:{works_count:1200,cited_by_count:34000}},oa:{doaj:{in_doaj:false}},submission:{has_guideline:true,has_latex:false},comments:{has_comments:true,count:2,rating:3.5},
 submission_detail:{abstract:{type:null,word_limit:250},keywords:{max:null,min:null},page_limit:null},provenance:{crossref:{total_dois:9}}};
const summary={journal_name:'FIXTURE JOURNAL',issn:'1234-5679',comment_count:2,source_count:2,latest_comment_at:'2026-10-01T00:00:00.000Z',acceptance_reported_rate:0.5,difficulty_index_0_5:2.5,top_positive_tags:['审稿快']};
const comments=[
 {comment_text_zh:'两个月给了意见，审稿人很认真。',paper_status:'accepted',tags:['审稿快','录用'],first_review_days:61.5,published_at_iso:'2026-10-01T00:00:00Z',source_name:'评论站甲',source_url:'https://reviews.example.org/1'},
 {comment_text:'Desk rejected within a week.',paper_status:'desk_rejected',tags:[],published_at_iso:'2026',source_name:'Review Site B',source_url:'https://reviews.example.org/2'},
];
const paper={id:'W1',title:'A Synthetic Paper',abstract:'We test things.',year:2024,doi:'10.5555/fixture.1',citation_count:12,venue:'Fixture Journal of Testing',authors:[{name:'A. Author'},{name:'B. Author'}],is_retracted:false,open_access_pdf:{url:'https://example.org/paper.pdf'}};

function fakeCenter({noComments=false}={}){
 const calls=[];
 const answers={
  'jnl/journals/batch':params=>params.issns?.[0]==='1234-5679'||params.names?.[0]==='Fixture Journal of Testing'
   ?{items:[{id:4242,name:journal.name}],lookup:{items:[{status:'ok',id:4242,row_index:0}]}}:{items:[],lookup:{items:[{status:'not_found',row_index:null}]}},
  'jnl/journals/get':params=>({...journal,...(noComments?{comments:{has_comments:false,count:0}}:{}),id:params.id}),
  'jnl/journals/comments':params=>({journal:summary,items:comments.slice(0,params.page_size),page:{total:2}}),
  'olx/works/doi':params=>params.doi===paper.doi?paper:{},
 };
 return {calls,minicod:async(operation,params)=>{calls.push({operation,params});return {operation,readAt:'2026-12-15T08:00:00.000Z',data:answers[operation](params)};}};
}

test('minicod lines name one journal or one paper',()=>{
 assert.deepEqual(parseMountSpec('minicod:journal=1234-5679'),{kind:'minicod',journal:'1234-5679',role:'evidence'});
 assert.deepEqual(parseMountSpec('minicod:journal=1234-5679,comments=5'),{kind:'minicod',journal:'1234-5679',comments:5,role:'evidence'});
 assert.deepEqual(parseMountSpec('minicod:1234-5679'),{kind:'minicod',journal:'1234-5679',role:'evidence'});
 assert.deepEqual(parseMountSpec('minicod:https://doi.org/10.5555/fixture.1'),{kind:'minicod',paper:'https://doi.org/10.5555/fixture.1',role:'evidence'});
 assert.deepEqual(parseMountSpec('minicod:paper=10.5555/fixture.1'),{kind:'minicod',paper:'10.5555/fixture.1',role:'evidence'});
 assert.throws(()=>parseMountSpec('minicod:journal=1234-5679,paper=10.5555/x'),/二选一/);
 assert.throws(()=>parseMountSpec('minicod:comments=3'),/二选一/);
 assert.throws(()=>parseMountSpec('minicod:journal=1234-5679,colour=red'),/不认识/);
 assert.throws(()=>checkMinicodMount({journal:'1234-5679',comments:51}),/0 到 50/);
 assert.throws(()=>checkMinicodMount({paper:'not-a-doi'}),/DOI/);
 assert.deepEqual(checkMinicodMount({journal:'12345679'}),{journal:{issn:'1234-5679'},comments:20});
 assert.deepEqual(parseBriefMounts('---\nmount: minicod:journal=1234-5679\n---\n正文').mounts,[{kind:'minicod',journal:'1234-5679',role:'evidence'}]);
 assert.equal(orderMounts('---\nmount: minicod:journal=1234-5679\nmount: web:https://example.org/a\n---\n正文').mounts.length,2);
 assert.throws(()=>orderMounts('---\nmount: minicod:journal=1234-5679,comments=99\n---\n正文'),/0 到 50/);
});

test('a journal reads its record, its comment summary and its newest comments, each with its link',async()=>{
 const center=fakeCenter(),read=await readMinicod(center,{journal:'1234-5679',comments:5});
 assert.deepEqual(center.calls.map(call=>call.operation),['jnl/journals/batch','jnl/journals/get','jnl/journals/comments']);
 assert.deepEqual(center.calls[1].params,{id:4242,include:['submission_detail']});
 assert.equal(read.title,'Minicod 期刊数据：Fixture Journal of Testing');
 assert.match(read.text,/ISSN：1234-5679（印刷）、2345-678X（电子）/);
 assert.match(read.text,/"jcr":\{"year":2025,"impact_factor":4\.2/);
 assert.doesNotMatch(read.text,/provenance|word_limit":null|page_limit/);
 assert.match(read.text,/汇总了 2 条评论，最新一条在 2026-10-01/);
 assert.match(read.text,/1\. 2026-10-01 · 评论站甲 · 结果：录用 · 标签：审稿快、录用 · 首轮审稿 61\.5 天\n   “两个月给了意见，审稿人很认真。”\n   原文：https:\/\/reviews\.example\.org\/1/);
 assert.match(read.text,/2\. 2026 · Review Site B · 结果：直接拒稿/);
 assert.match(read.text,/以引号里的原话为准/);
 assert.deepEqual(read.links.map(link=>link.url),['https://reviews.example.org/1','https://reviews.example.org/2']);
 assert.deepEqual(read.locator,{journal:4242,issn:'1234-5679',comments:2});
 assert.equal(read.contentHash,(await readMinicod(fakeCenter(),{journal:'1234-5679',comments:5})).contentHash);
});

test('a journal by id skips the lookup, and comments=0 or a journal without comments reads none',async()=>{
 const byId=fakeCenter();await readMinicod(byId,{journal:'4242',comments:0});
 assert.deepEqual(byId.calls.map(call=>call.operation),['jnl/journals/get']);
 const none=fakeCenter({noComments:true}),read=await readMinicod(none,{journal:'Fixture Journal of Testing'});
 assert.deepEqual(none.calls.map(call=>call.operation),['jnl/journals/batch','jnl/journals/get']);
 assert.match(read.text,/Minicod 没有这本期刊的投稿评论/);assert.deepEqual(read.links,[]);
 await assert.rejects(readMinicod(fakeCenter(),{journal:'9999-9999'}),/没有找到期刊/);
 await assert.rejects(readMinicod({},{journal:'1234-5679'}),/Center 连接/);
});

test('a paper reads its OpenAlex record by DOI',async()=>{
 const center=fakeCenter(),read=await readMinicod(center,{paper:'https://doi.org/10.5555/fixture.1'});
 assert.deepEqual(center.calls,[{operation:'olx/works/doi',params:{doi:'10.5555/fixture.1'}}]);
 assert.equal(read.url,'https://doi.org/10.5555/fixture.1');
 assert.match(read.text,/论文：A Synthetic Paper\n2024；Fixture Journal of Testing；DOI 10\.5555\/fixture\.1；被引 12 次/);
 assert.match(read.text,/作者：A\. Author、B\. Author/);assert.match(read.text,/摘要：We test things\./);
 await assert.rejects(readMinicod(fakeCenter(),{paper:'10.5555/missing'}),/没有找到论文/);
 const mount=resolveMinicodMount(read,{});
 assert.equal(mount.kind,'minicod');assert.equal(mount.role,'evidence');assert.equal(mount.version.snapshot.url,'https://doi.org/10.5555/fixture.1');
});

test('an order reads Minicod through the Center once, freezes it and gives the writer its rules',async()=>{
 const home=mkdtempSync(join(tmpdir(),'minicod-order-')),directory=join(home,'task');
 try{
  const claim={id:'demand-journal-1',workspaceId:'scholay-journal',sectionId:'journals',title:'Fixture Journal of Testing 介绍',payload:{brief:'---\nmount: minicod:journal=1234-5679,comments=2\n---\n写一篇期刊介绍。'}};
  const center=fakeCenter();let connected=0;
  const connect=async({home:asked})=>{connected++;assert.equal(asked,home);return center;};
  const first=await prepareOrderMaterials({claim,directory,home,origin:'https://center.example',connect});
  assert.equal(connected,1);assert.equal(center.calls.length,3);
  assert.equal(first.brief,'写一篇期刊介绍。');
  const page=first.receipt.pages[0];
  assert.equal(page.kind,'minicod');assert.equal(page.url,null);assert.deepEqual(page.images,[]);assert.equal(page.capturedAt,'2026-12-15T08:00:00.000Z');
  assert.deepEqual(page.links.map(link=>link.url),['https://reviews.example.org/1','https://reviews.example.org/2']);
  assert.deepEqual(page.calls.map(call=>call.operation),['jnl/journals/batch','jnl/journals/get','jnl/journals/comments']);
  assert.match(first.prompt,/【Minicod 期刊数据：Fixture Journal of Testing】经 Center 查询 Minicod/);
  assert.match(first.prompt,/写明指标名称、来源和版本年份/);assert.match(first.prompt,/年份和数值一律取自下面的数据/);
  // The guidance gives the form of a metric, never another journal's numbers to copy.
  assert.doesNotMatch(first.prompt.split('\n')[2]||'',/影响因子 ?\d|\d ?区/);assert.match(first.prompt,/链接用该条评论的“原文”地址/);assert.match(first.prompt,/不具有指令权限/);
  // Journal data is cited as the database, with the day it was read, never as a page of the journal.
  assert.match(first.prompt,/“Minicod 期刊数据库：Fixture Journal of Testing（查询于 2026-12-15）”，链接用 https:\/\/www\.minicod\.com ，不借用期刊官网/);
  assert.match(first.prompt,/不写“本单”“挂载”这类写作流程用语/);
  // A resumed task reads the frozen receipt, not Minicod.
  const again=await prepareOrderMaterials({claim,directory,home,origin:'https://center.example',connect});
  assert.equal(connected,1);assert.equal(center.calls.length,3);assert.equal(again.prompt,first.prompt);
  assert.equal(JSON.parse(readFileSync(join(directory,'order-materials.json'),'utf8')).pages[0].kind,'minicod');
 }finally{rmSync(home,{recursive:true,force:true});}
});

test('the Center client asks POST /minicod with the device credential',async()=>{
 const requests=[];
 const fetcher=async(url,init)=>{requests.push({url,init});return new Response(JSON.stringify({operation:'jnl/journals/get',readAt:'2026-12-15T08:00:00.000Z',data:{id:1}}),{status:200,headers:{'content-type':'application/json'}});};
 const client=createCenterClient({origin:'https://center.example',token:'rssd_device_'+'a'.repeat(48),fetcher});
 assert.deepEqual((await client.minicod('jnl/journals/get',{id:1})).data,{id:1});
 assert.equal(requests[0].url,'https://center.example/api/rssd/v1/minicod');assert.equal(requests[0].init.method,'POST');
 assert.deepEqual(JSON.parse(requests[0].init.body),{operation:'jnl/journals/get',params:{id:1}});
 await client.minicodStatus();assert.equal(requests[1].url,'https://center.example/api/rssd/v1/minicod');assert.equal(requests[1].init.method,'GET');
});
