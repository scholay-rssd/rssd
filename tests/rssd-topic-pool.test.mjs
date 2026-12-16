import test from 'node:test';
import assert from 'node:assert/strict';
import protocol from '../contracts/rssd-v1.cjs';
import {fillTopicPool,poolDemand,poolSectionPolicy,poolSummary,MAX_POOL_BATCH} from '../scripts/rssd-topic-pool.mjs';
import {signalLeads,fetchSignalLeads} from '../scripts/rssd-topic-leads.mjs';
import {profiles} from '../scripts/site-config.mjs';

const scope={workspaceId:'pets',sectionId:'daily-cat'};
const topic=(title,extra={})=>({title,brief:'写清识别特征、行为与照护需求。',...extra});
// A stand-in Center: one section, the same refusals the real one gives.
function center({repeats=[]}={}){
 const rows=new Map(),calls={create:0,list:0};
 return {rows,calls,
  createDemand:async demand=>{
   calls.create++;
   if(rows.has(demand.id))throw Object.assign(Error('Demand identity already exists'),{status:409,code:'identity_conflict'});
   if(repeats.some(word=>demand.title.includes(word)))throw Object.assign(Error('This topic repeats the work w1 (旧文): same-subject'),{status:409,code:'topic_repeat'});
   const row={id:demand.id,title:demand.title,state:'queued',payload:demand};rows.set(demand.id,row);return row;
  },
  demands:async({sectionId,search})=>{calls.list++;return [...rows.values()].filter(row=>row.payload.sectionId===sectionId&&row.title.includes(search));}};
}

test('a batch is queued once: a second run of the same list creates nothing',async()=>{
 const client=center(),topics=[topic('缅因猫：温柔的巨人'),topic('布偶猫：性格与照护',{workType:'note',topicKey:'ragdoll',priority:3})];
 const first=await fillTopicPool({client,...scope,topics});
 assert.deepEqual(first.map(r=>r.state),['created','created']);assert.equal(client.rows.size,2);
 const stored=[...client.rows.values()][1].payload;
 assert.equal(stored.kind,'write');assert.equal(stored.workType,'note');assert.equal(stored.topicKey,'ragdoll');assert.equal(stored.priority,3);assert.deepEqual(stored.requiredLocales,['zh-CN','en']);
 const again=await fillTopicPool({client,...scope,topics});
 assert.deepEqual(again.map(r=>[r.state,r.demandState]),[['existing','queued'],['existing','queued']]);assert.equal(client.rows.size,2);
 assert.deepEqual(poolSummary([...first,...again]),{created:2,existing:2});
});
test('each topic gets its own answer: repeat, invalid, twice in the batch, and another title on the same identity',async()=>{
 const client=center({repeats:['暹罗猫']});
 const results=await fillTopicPool({client,...scope,topics:[topic('暹罗猫：起源与性格'),{title:'没有简述'},topic('英国短毛猫：圆脸与好脾气'),topic('英国短毛猫:圆脸与好脾气'),topic('孟加拉猫：野性外表',{unknown:1})]});
 assert.deepEqual(results.map(r=>r.state),['repeat','invalid','created','existing','invalid']);
 assert.match(results[0].reason,/same-subject/);assert.match(results[1].reason,/brief/);assert.match(results[3].reason,/twice/);assert.match(results[4].reason,/unknown/);
 // The invalid topics were never sent.
 assert.equal(client.calls.create,2);
 // The same identity with other content is a conflict, not silently taken as queued.
 const changed=await fillTopicPool({client,...scope,topics:[topic('英国短毛猫：圆脸与好脾气',{priority:9})]});
 assert.deepEqual(changed.map(r=>r.state),['conflict']);
});
test('a dry run plans the demands and sends nothing; an unexpected failure stops the batch',async()=>{
 const planned=await fillTopicPool({...scope,topics:[topic('缅因猫：温柔的巨人')],dryRun:true});
 assert.equal(planned[0].state,'planned');assert.equal(planned[0].demand.id,planned[0].id);assert.match(planned[0].id,/^pool-[a-f0-9]{40}$/);
 const client=center();client.createDemand=async()=>{throw Object.assign(Error('Center is unreachable'),{status:0,code:'network_error'});};
 await assert.rejects(fillTopicPool({client,...scope,topics:[topic('缅因猫：温柔的巨人')]}),/unreachable/);
 await assert.rejects(fillTopicPool({client,...scope,topics:[]}),/1 to/);
 await assert.rejects(fillTopicPool({client,...scope,topics:Array.from({length:MAX_POOL_BATCH+1},(_,i)=>topic('题目'+i))}),/1 to/);
});
test('a pool topic may only ask for a work type its section takes, and records its lead',()=>{
 const policy=poolSectionPolicy(profiles,'pets','daily-cat');
 assert.ok(policy.workTypes.includes('article'));
 const lead={provider:'tikhub',platformId:'douyin',term:'猫咪换毛季',observedAt:'2026-11-19T01:00:00Z'};
 const demand=poolDemand(topic('猫咪换毛季怎么护理',{lead,workType:policy.workTypes[0]}),{...scope,policy});
 assert.deepEqual(demand.lead,{...lead,observedAt:'2026-11-19T01:00:00.000Z'});
 assert.throws(()=>poolDemand(topic('只收长文的栏目',{workType:'note'}),{...scope,policy:{workTypes:['article']}}),/does not take note/);
 assert.throws(()=>poolSectionPolicy(profiles,'pets','no-such-section'),/Unknown section/);
 assert.throws(()=>poolSectionPolicy(profiles,'no-such-space','daily-cat'),/Unknown workspace/);
 // The identity ignores punctuation and width, like the repeat check's title comparison.
 assert.equal(poolDemand(topic('缅因猫：温柔的巨人'),scope).id,poolDemand(topic(' 缅因猫:温柔的巨人 '),scope).id);
 assert.notEqual(poolDemand(topic('缅因猫：温柔的巨人'),scope).id,poolDemand(topic('缅因猫：温柔的巨人'),{...scope,sectionId:'daily-dog'}).id);
});

const loaded={configured:true,source:'center',observedAt:'2026-11-19T02:00:00Z',items:[
 {platformId:'douyin',provider:'tikhub',observedAt:'2026-11-19T01:00:00Z',term:'榜首',rows:[{term:'猫咪换毛季',rank:2,url:'https://www.douyin.com/hot/1'},{term:'秋冬养猫',rank:1,url:'javascript:alert(1)'},{term:'  ',rank:3}]},
 {platformId:'bilibili',provider:'tikhub',observedAt:'2026-11-19T01:30:00Z',term:'猫咪换毛季',rows:[]},
 {platformId:'douyin',provider:'tikhub',observedAt:'2026-11-18T01:00:00Z',term:'旧榜',rows:[{term:'猫咪换毛季',rank:1},{term:'流浪猫过冬',rank:2}]},
 {platformId:'bad platform',observedAt:'2026-11-19T01:00:00Z',rows:[{term:'不合规的平台编号',rank:1}]},
 {platformId:'kuaishou',observedAt:'not a date',rows:[{term:'没有时间',rank:1}]}]};
test('hot-board signals become leads: newest first, by rank, once per platform, only safe links',()=>{
 const leads=signalLeads(loaded);
 assert.deepEqual(leads.map(l=>[l.platformId,l.term,l.rank]),[['bilibili','猫咪换毛季',1],['douyin','秋冬养猫',1],['douyin','猫咪换毛季',2],['douyin','流浪猫过冬',2]]);
 assert.equal(leads[2].url,'https://www.douyin.com/hot/1');assert.equal('url' in leads[1],false);
 assert.ok(leads.every(l=>l.provider==='tikhub'&&l.observedAt.endsWith('Z')));
 assert.deepEqual(signalLeads(loaded,{platformId:'douyin',query:'猫咪',limit:1}).map(l=>l.term),['猫咪换毛季']);
 // Every listed lead can be recorded on a demand as it is.
 for(const {rank,...lead} of leads)assert.deepEqual(protocol.demand({workspaceId:'pets',sectionId:'daily-cat',title:'题目',lead}).lead,lead);
});
test('unconfigured signals are an error, not an empty list',async()=>{
 assert.throws(()=>signalLeads({configured:false,reason:'当前空间未配置云端标签读取凭证',items:[]}),{code:'signals_unavailable'});
 await assert.rejects(fetchSignalLeads({},{load:async()=>({configured:false,reason:'无法读取热榜',items:[]})}),/无法读取热榜/);
 assert.equal((await fetchSignalLeads({limit:2},{load:async()=>loaded})).length,2);
 assert.throws(()=>signalLeads(loaded,{limit:0}),/between 1 and 500/);
});
test('a batch records who placed it, and sending it again from another agent is still the same topic',async()=>{
 const client=center(),origin={by:'agent',agentId:'claude',agentName:'Claude Code',modelId:'claude-opus-5-5',at:'2026-12-05T09:00:00.000Z'};
 const first=await fillTopicPool({client,...scope,topics:[topic('暹罗猫：叫声与陪伴'),topic('孟加拉猫：活动量',{origin:{by:'person'}})],origin});
 assert.deepEqual(first.map(r=>r.state),['created','created']);
 const rows=[...client.rows.values()];
 assert.deepEqual(rows[0].payload.origin,origin);
 assert.deepEqual(rows[1].payload.origin,{by:'person'});
 // The Center adds the device; another agent sends the same list later.
 rows[0].payload.origin={...origin,workerId:'device-1'};
 const again=await fillTopicPool({client,...scope,topics:[topic('暹罗猫：叫声与陪伴')],origin:{by:'agent',agentId:'cursor'}});
 assert.deepEqual(again.map(r=>r.state),['existing']);
 assert.equal('origin' in poolDemand(topic('缅因猫'),scope),false);
});

// Pictures named by a topic are checked when it is queued.
const PNG=Buffer.from('89504e470d0a1a0a','hex');
const checker=(answers={})=>{
 const calls=[];
 return {calls,
  fetchImage:async url=>{calls.push(url);const answer=answers[url];if(answer instanceof Error)throw answer;return answer||{bytes:PNG,convertedFrom:null};},
  measure:async()=>({mime:'image/png',width:1200,height:630})};
};
const picture=(n,extra={})=>({url:'https://img.example.org/'+n+'.png',page:'https://example.org/page-'+n,...extra});
const brief='## 读者问题\n缅因猫为什么这么大。\n\n## 配图\n用品种协会页面的图。\n\n## 边界\n- 不写未核实的体重记录';

test('a checked picture is written into the brief\'s 配图 section, and the same list sent again creates nothing',async()=>{
 const {topicPictures,briefWithPictures}=await import('../scripts/rssd-topic-picture.mjs');
 const client=center(),checkPicture=checker(),topics=[{title:'缅因猫为什么这么大',brief,picture:picture(1,{creator:'品种协会',title:'成年缅因猫'})}];
 const first=await fillTopicPool({client,...scope,topics,checkPicture});
 assert.deepEqual(first.map(r=>r.state),['created']);
 assert.deepEqual(first[0].pictures,[{url:'https://img.example.org/1.png',format:'PNG',width:1200,height:630,bytes:8}]);
 const stored=[...client.rows.values()][0].payload;
 assert.equal(stored.picture,undefined);
 assert.equal(stored.brief,'## 读者问题\n缅因猫为什么这么大。\n\n## 配图\n用下面这张图，入池时已验证能下载和导入。图片地址照抄，图注的来源链接指向出处页，不指向图片文件。\n- 图片文件：https://img.example.org/1.png（PNG，1200×630）\n  出处页：https://example.org/page-1\n  作者或机构：品种协会\n  图题参考：成年缅因猫\n\n补充说明：用品种协会页面的图。\n\n## 边界\n- 不写未核实的体重记录');
 assert.deepEqual((await fillTopicPool({client,...scope,topics,checkPicture})).map(r=>r.state),['existing']);assert.equal(client.rows.size,1);
 // A brief without the section gets one; several pictures are numbered; a converted format is named.
 const two=briefWithPictures('## 读者问题\n问题。',[{...picture(1),format:'PNG',width:512,height:512,convertedFrom:'svg'},{...picture(2),format:'JPEG',width:800,height:600}]);
 assert.match(two,/\n\n## 配图\n用下面这 2 张图，/);assert.match(two,/\n1\. 图片文件：https:\/\/img\.example\.org\/1\.png（PNG，512×512，原格式 SVG，设备导入时转换）\n  出处页：/);assert.match(two,/\n2\. 图片文件：/);
 assert.deepEqual(topicPictures({}),[]);
});

test('a topic whose picture fails is not queued, and says whether to replace the picture or try again',async()=>{
 const refused=Object.assign(Error('图片服务响应 403'),{refused:true}),dropped=Object.assign(Error('socket hang up'),{refused:false});
 const client=center(),checkPicture=checker({'https://img.example.org/2.png':refused,'https://img.example.org/3.png':dropped});
 const topics=[{title:'布偶猫的性格',brief,picture:[picture(1),picture(2)]},{title:'暹罗猫的叫声',brief,picture:picture(3)},{title:'英国短毛猫的体型',brief,picture:picture(4)}];
 const results=await fillTopicPool({client,...scope,topics,checkPicture});
 assert.deepEqual(results.map(r=>[r.state,r.reason]),[['picture_refused','图片服务响应 403：https://img.example.org/2.png'],['picture_unchecked','socket hang up：https://img.example.org/3.png'],['created',undefined]]);
 assert.equal(client.rows.size,1);assert.deepEqual(poolSummary(results),{picture_refused:1,picture_unchecked:1,created:1});
 // A dry run checks pictures too and shows the demand it would send.
 const planned=await fillTopicPool({...scope,topics:[topics[2]],checkPicture,dryRun:true});
 assert.equal(planned[0].state,'planned');assert.match(planned[0].demand.brief,/图片文件：https:\/\/img\.example\.org\/4\.png/);
});

test('picture form is checked before any download; a run may require a picture, and never writes one unchecked',async()=>{
 const client=center(),checkPicture=checker();
 const bad=[
  [{url:'https://img.example.org/1.png'},/picture\.page is not an address/],
  [{url:'https://img.example.org/1.png',page:'https://img.example.org/1.png'},/not the picture file/],
  [{url:'ftp://img.example.org/1.png',page:'https://example.org/'},/public http\(s\) address/],
  [{...picture(1),license:'CC BY'},/Unknown picture field: license/],
  [{...picture(1),creator:'甲\n乙'},/picture\.creator is one line/],
  [[picture(1),picture(1)],/listed twice/],
  [[],/1 to 6 pictures/]];
 for(const [value,reason] of bad){
  const [result]=await fillTopicPool({client,...scope,topics:[{title:'缅因猫的毛',brief,picture:value}],checkPicture});
  assert.equal(result.state,'invalid');assert.match(result.reason,reason);
 }
 assert.deepEqual(checkPicture.calls,[]);assert.equal(client.calls.create,0);
 const [none]=await fillTopicPool({client,...scope,topics:[topic('缅因猫的毛')],checkPicture,requirePicture:true});
 assert.deepEqual([none.state,none.reason],['invalid','This topic names no picture']);
 const [unchecked]=await fillTopicPool({client,...scope,topics:[{title:'缅因猫的毛',brief,picture:picture(1)}]});
 assert.equal(unchecked.state,'invalid');assert.match(unchecked.reason,/pictures are not checked in this run/);
 assert.equal(client.rows.size,0);
});
test('a topic with no picture it may use says so in the order, not only in the brief',async()=>{
 const client=center(),checkPicture=checker(),unpictured=brief.replace('用品种协会页面的图。','不带图。品种协会页面的图没有写明使用条件。');
 const [refused]=await fillTopicPool({client,...scope,topics:[{title:'缅因猫的毛',brief:unpictured}]});
 assert.equal(refused.state,'invalid');assert.match(refused.reason,/set images to \{"minimum": 0\}/);
 const [made]=await fillTopicPool({client,...scope,topics:[{title:'缅因猫的毛',brief:unpictured,images:{minimum:0}}],checkPicture,requirePicture:true});
 assert.equal(made.state,'created');assert.deepEqual(client.rows.get(made.id).payload.images,{minimum:0});assert.deepEqual(checkPicture.calls,[]);
 // Only a brief that opens its 配图 section that way is held to it; a topic may also ask for more pictures.
 assert.equal(poolDemand({title:'缅因猫的体型',brief:brief+'\n这一篇不带图的段落只是说明。',images:{minimum:3}},scope).images.minimum,3);
 assert.equal('images' in poolDemand(topic('缅因猫的爪子'),scope),false);
 const [bad]=await fillTopicPool({client,...scope,topics:[{title:'缅因猫的眼睛',brief,images:{minimum:-1}}]});
 assert.equal(bad.state,'invalid');assert.match(bad.reason,/images\.minimum/);
});
