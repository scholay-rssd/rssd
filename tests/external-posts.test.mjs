import test from 'node:test';
import assert from 'node:assert/strict';
import {EXTERNAL_POSTS_CAPABILITY,EXTERNAL_POST_LOCALES,OUTPUT_DESTINATIONS,EXTERNAL_POST_KINDS,POST_PLATFORMS,DEFAULT_POST_TAGS,
 postTagProblems,postTagRequest,postTag,postTagKey,postTagGroups,externalPostProblems,externalPostRequest,externalPostRecord,currentPostTags,postTagsOf,taggedBehind} from '../contracts/external-posts.mjs';
import * as output from '../contracts/output-package.mjs';

const hash='a'.repeat(64);
const base={workspaceId:'metho',workId:'work-1',locale:'zh-CN',revision:3};
const copied={...base,kind:'copied',destination:'wechat-official-account',requestKey:'k-copied',manifestHash:hash,style:'site:plain',engineVersion:'1.4.0'};
const tagged={...base,kind:'tagged',tagId:'seed-wechat-1',requestKey:'k-tagged',url:'https://mp.example.com/s/abc'};
const codes=value=>externalPostProblems(value).map(p=>p.code);
const tagCodes=value=>postTagProblems(value).map(p=>p.code);

test('the lists mirror the output package, and the platforms each have a label and an icon',()=>{
 assert.equal(EXTERNAL_POSTS_CAPABILITY,'external-posts-v2');
 assert.deepEqual([...OUTPUT_DESTINATIONS],Object.keys(output.OUTPUT_DESTINATIONS));
 assert.deepEqual([...EXTERNAL_POST_LOCALES],[...output.OUTPUT_LOCALES]);
 assert.deepEqual([...EXTERNAL_POST_KINDS],['copied','exported','tagged','untagged']);
 for(const [id,platform] of Object.entries(POST_PLATFORMS)){assert.match(id,/^[a-z][a-z-]*$/);assert.ok(platform.label&&platform.icon,id);}
 for(const id of OUTPUT_DESTINATIONS)assert.ok(POST_PLATFORMS[id],'an output destination is also a platform: '+id);
});

test('the pre-made tags are valid, unique within their group, and keep fixed IDs',()=>{
 assert.ok(DEFAULT_POST_TAGS.length>=12);
 assert.equal(new Set(DEFAULT_POST_TAGS.map(t=>t.id)).size,DEFAULT_POST_TAGS.length);
 assert.equal(new Set(DEFAULT_POST_TAGS.map(postTagKey)).size,DEFAULT_POST_TAGS.length);
 for(const tag of DEFAULT_POST_TAGS){assert.deepEqual(tagCodes({...tag,requestKey:'k'}),[],tag.id);assert.match(tag.id,/^seed-/);}
 assert.deepEqual(DEFAULT_POST_TAGS.filter(t=>t.group==='公众号').map(t=>t.text),['文章已发','文章待发','贴图已发','贴图待发']);
 assert.equal(DEFAULT_POST_TAGS[0].id,'seed-wechat-1');
});

test('a new tag is written freely within its limits, and spaces are folded',()=>{
 assert.deepEqual(postTagRequest({text:'  视频  待剪 ',group:' 小红书 ',platform:'xiaohongshu',requestKey:'k1'}),{text:'视频 待剪',group:'小红书',platform:'xiaohongshu',requestKey:'k1'});
 assert.deepEqual(postTagRequest({text:'第二轮推广',requestKey:'k2'}),{text:'第二轮推广',group:'',platform:'',requestKey:'k2'});
 assert.deepEqual(tagCodes({text:'',requestKey:'k'}),['invalid_text']);
 assert.deepEqual(tagCodes({text:'长'.repeat(21),requestKey:'k'}),['invalid_text']);
 assert.deepEqual(tagCodes({text:'😀'.repeat(20),requestKey:'k'}),[],'characters, not bytes');
 assert.deepEqual(tagCodes({text:'x',group:'组'.repeat(21),platform:'myspace',requestKey:''}),['invalid_group','invalid_platform','invalid_requestKey']);
 assert.deepEqual(tagCodes(null),['not_a_tag']);
 assert.throws(()=>postTagRequest({text:'',requestKey:'k'}),{code:'invalid_text'});
 assert.equal(postTagKey({group:'公众号',text:'文章  已发'}),postTagKey({group:' 公众号',text:'文章 已发'}));
});

test('the list reads back tags, groups them for showing, and keeps retired ones apart',()=>{
 assert.deepEqual(postTag({id:'t1',text:'a',group:'',platform:'nowhere',retiredAt:null}),{id:'t1',text:'a',group:'',platform:'',retiredAt:''});
 assert.equal(postTag({id:'bad id',text:'a'}),null);assert.equal(postTag({id:'t1',text:' '}),null);
 const rows=[{id:'t1',text:'自由',group:''},{id:'t2',text:'文章已发',group:'公众号',platform:'wechat-official-account'},{id:'t3',text:'笔记已发',group:'小红书'},
  {id:'t4',text:'旧说法',group:'公众号',retiredAt:'2026-12-08T00:00:00.000Z'},{id:'t5',text:'贴图待发',group:'公众号'}];
 assert.deepEqual(postTagGroups(rows).map(g=>[g.group,g.tags.map(t=>t.id)]),[['公众号',['t2','t5']],['小红书',['t3']],['',['t1']]]);
 assert.deepEqual(postTagGroups(rows,{all:true}).map(g=>[g.group,g.retired,g.tags.map(t=>t.id)]),[['公众号',false,['t2','t5']],['小红书',false,['t3']],['',false,['t1']],['',true,['t4']]]);
});

test('copy and export records carry their output; tag records name a tag',()=>{
 assert.deepEqual(codes(copied),[]);assert.deepEqual(codes({...copied,kind:'exported',destination:'xiaohongshu'}),[]);
 assert.deepEqual(codes(tagged),[]);assert.deepEqual(codes({...base,kind:'untagged',tagId:'t1',requestKey:'k'}),[]);
 assert.deepEqual(codes({...copied,destination:'douyin'}),['invalid_destination'],'only outputs the plug-in makes');
 assert.deepEqual(codes({...copied,manifestHash:'A'.repeat(64),tagId:'t1'}),['invalid_manifestHash','unexpected_tagId']);
 assert.deepEqual(codes({...tagged,tagId:'',destination:'xiaohongshu'}),['invalid_tagId','unexpected_destination']);
 assert.deepEqual(codes({...base,kind:'untagged',tagId:'t1',requestKey:'k',url:'https://x.example.com/'}),['unexpected_url']);
 for(const url of ['http://mp.example.com/','javascript:alert(1)','https://u:p@mp.example.com/','https://mp.example.com/a b'])assert.deepEqual(codes({...tagged,url}),['invalid_url'],url);
 assert.deepEqual(codes({...tagged,workspaceId:'',locale:'fr',revision:0}),['invalid_workspaceId','invalid_locale','invalid_revision']);
 assert.deepEqual(codes({...tagged,kind:'marked'}),['invalid_kind']);assert.deepEqual(codes(null),['not_a_record']);
});

test('a request keeps only its kind\'s fields, and who sent it is never part of it',()=>{
 assert.deepEqual(externalPostRequest({...tagged,tagId:' seed-wechat-1 ',actor:'device:else',actorName:'假名'}),{...base,kind:'tagged',requestKey:'k-tagged',tagId:'seed-wechat-1',url:'https://mp.example.com/s/abc'});
 assert.deepEqual(externalPostRequest({...copied,style:''}),{...base,kind:'copied',requestKey:'k-copied',destination:'wechat-official-account',manifestHash:hash,engineVersion:'1.4.0'});
 assert.throws(()=>externalPostRequest({...tagged,url:'http://x.example.com/'}),e=>e.code==='invalid_url'&&e.problems.length===1);
 const record=externalPostRecord({...tagged,id:'post-9',actor:'device:w1',actorName:'小王-笔记本',createdAt:'2026-12-08T08:00:00.000Z'});
 assert.equal(record.actorName,'小王-笔记本');
 assert.equal(externalPostRecord({...tagged,createdAt:'2026-12-08T08:00:00.000Z'}),null);
 assert.equal(externalPostRecord({...tagged,id:'post-9',createdAt:'later'}),null);
});

let n=0;
const row=(value,over={})=>({...value,requestKey:'k'+(++n),id:'post-'+String(n).padStart(2,'0'),actor:'device:w1',actorName:'小王-笔记本',createdAt:'2026-12-0'+Math.min(9,n)+'T08:00:00.000Z',...over});

test('a work carries a tag while its newest tag record says so, per language edition',()=>{
 n=0;
 const put=row(tagged),off=row({...base,kind:'untagged',tagId:'seed-wechat-1'}),again=row({...tagged,url:undefined,revision:4},{actorName:'小李-台式机'});
 const other=row({...tagged,tagId:'seed-wechat-3'}),english=row({...tagged,locale:'en'}),copy=row(copied);
 let state=currentPostTags([put,other,english,copy,{junk:true}]);
 assert.deepEqual(Object.keys(postTagsOf(state,{workId:'work-1'})).sort(),['seed-wechat-1','seed-wechat-3']);
 assert.deepEqual(postTagsOf(state,{workId:'work-1'})['seed-wechat-1'],{id:put.id,revision:3,at:put.createdAt,actor:'device:w1',actorName:'小王-笔记本',url:'https://mp.example.com/s/abc'});
 assert.deepEqual(Object.keys(postTagsOf(state,{workId:'work-1',locale:'en'})),['seed-wechat-1']);
 state=currentPostTags([put,off,other]);
 assert.deepEqual(Object.keys(postTagsOf(state,{workId:'work-1'})),['seed-wechat-3'],'taken off');
 state=currentPostTags([again,put,off]);
 assert.equal(postTagsOf(state,{workId:'work-1'})['seed-wechat-1'].actorName,'小李-台式机','put back on');
 assert.deepEqual(postTagsOf(state,{workId:'missing'}),{});assert.deepEqual(postTagsOf(null,{workId:'work-1'}),{});
 assert.deepEqual(currentPostTags('nope'),{});
});

test('records of the same moment are ordered by ID, so every reader agrees',()=>{
 const at='2026-12-08T08:00:00.000Z',on=row(tagged,{id:'post-a',createdAt:at}),off=row({...base,kind:'untagged',tagId:'seed-wechat-1'},{id:'post-b',createdAt:at});
 for(const rows of [[on,off],[off,on]])assert.deepEqual(postTagsOf(currentPostTags(rows),{workId:'work-1'}),{});
});

test('a tag is behind when the work has a newer version',()=>{
 assert.equal(taggedBehind({revision:3},4),true);assert.equal(taggedBehind({revision:4},4),false);
 assert.equal(taggedBehind(null,4),false);assert.equal(taggedBehind({revision:3},undefined),false);
});
