import test from 'node:test';
import assert from 'node:assert/strict';
import {EXTERNAL_POSTS_CAPABILITY,EXTERNAL_POST_DESTINATIONS,EXTERNAL_POST_LOCALES,EXTERNAL_POST_KINDS,externalPostProblems,externalPostRequest,externalPostRecord,latestExternalPosts,externalPostsOf,postedBehind} from '../contracts/external-posts.mjs';
import {OUTPUT_DESTINATIONS,OUTPUT_LOCALES} from '../contracts/output-package.mjs';

const hash='a'.repeat(64);
const base={workspaceId:'metho',workId:'work-1',locale:'zh-CN',revision:3,destination:'wechat-official-account'};
const copied={...base,kind:'copied',requestKey:'k-copied',manifestHash:hash,style:'site:plain',engineVersion:'1.4.0'};
const marked={...base,kind:'marked',requestKey:'k-marked',url:'https://mp.example.com/s/abc',account:'研究方法'};
const codes=value=>externalPostProblems(value).map(p=>p.code);
let n=0;
const row=(value,over={})=>({...value,requestKey:'k'+(++n),id:'post-'+n,actor:'worker-1',actorName:'小王-笔记本',createdAt:'2026-12-0'+Math.min(9,n)+'T08:00:00.000Z',...over});

test('the lists mirror the output package, so a new destination is added in one place and checked here',()=>{
 assert.deepEqual([...EXTERNAL_POST_DESTINATIONS],Object.keys(OUTPUT_DESTINATIONS));
 assert.deepEqual([...EXTERNAL_POST_LOCALES],[...OUTPUT_LOCALES]);
 assert.equal(EXTERNAL_POSTS_CAPABILITY,'external-posts-v1');
 assert.deepEqual([...EXTERNAL_POST_KINDS],['copied','exported','marked','withdrawn']);
});

test('a record from an output carries its manifest; a marked record carries an optional https link',()=>{
 assert.deepEqual(codes(copied),[]);
 assert.deepEqual(codes({...copied,kind:'exported',destination:'xiaohongshu'}),[]);
 assert.deepEqual(codes(marked),[]);
 assert.deepEqual(codes({...base,kind:'marked',requestKey:'k'}),[]);
 assert.deepEqual(codes({...copied,manifestHash:'A'.repeat(64)}),['invalid_manifestHash']);
 assert.deepEqual(codes({...copied,url:'https://x.example.com/'}),['unexpected_url']);
 assert.deepEqual(codes({...marked,manifestHash:hash}),['unexpected_manifestHash']);
 for(const url of ['http://mp.example.com/s/abc','javascript:alert(1)','https://user:pw@mp.example.com/','https://mp.example.com/a b','https://'+'a'.repeat(2000)+'.com'])
  assert.deepEqual(codes({...marked,url}),['invalid_url'],url);
 assert.deepEqual(codes({...marked,account:'长'.repeat(81)}),['invalid_account']);
 assert.deepEqual(codes({...marked,account:'   '}),['invalid_account']);
});

test('identity, language, version and destination are checked on every kind',()=>{
 assert.deepEqual(codes(null),['not_a_record']);assert.deepEqual(codes([]),['not_a_record']);
 assert.deepEqual(codes({...marked,workspaceId:'',workId:'a/b',requestKey:'k'.repeat(129)}),['invalid_workspaceId','invalid_workId','invalid_requestKey']);
 assert.deepEqual(codes({...marked,locale:'fr',revision:0,destination:'weibo'}),['invalid_locale','invalid_revision','invalid_destination']);
 assert.deepEqual(codes({...marked,revision:'3'}),['invalid_revision']);
 assert.deepEqual(codes({...marked,kind:'posted'}),['invalid_kind']);
});

test('a withdrawn record names the record it takes back and nothing else',()=>{
 const withdrawn={...base,kind:'withdrawn',requestKey:'k-w',withdraws:'post-1'};
 assert.deepEqual(codes(withdrawn),[]);
 assert.deepEqual(codes({...withdrawn,withdraws:''}),['invalid_withdraws']);
 assert.deepEqual(codes({...withdrawn,url:'https://mp.example.com/',account:'a'}),['unexpected_url','unexpected_account']);
 assert.deepEqual(codes({...marked,withdraws:'post-1'}),['unexpected_withdraws']);
});

test('a request is trimmed to its kind\'s fields, and who sent it is never part of it',()=>{
 assert.deepEqual(externalPostRequest({...marked,workId:' work-1 ',account:' 研究方法 ',actor:'someone-else',actorName:'假名'}),
  {workspaceId:'metho',workId:'work-1',locale:'zh-CN',revision:3,destination:'wechat-official-account',kind:'marked',requestKey:'k-marked',url:'https://mp.example.com/s/abc',account:'研究方法'});
 assert.deepEqual(externalPostRequest({...copied,style:''}),{...base,kind:'copied',requestKey:'k-copied',manifestHash:hash,engineVersion:'1.4.0'});
 assert.throws(()=>externalPostRequest({...marked,url:'http://x.example.com/'}),error=>error.code==='invalid_url'&&error.problems.length===1);
});

test('a stored record adds the Center\'s fields, and a row a reader does not understand is skipped',()=>{
 const record=externalPostRecord({...marked,id:'post-9',actor:'worker-1',actorName:'小王-笔记本',createdAt:'2026-12-07T08:00:00.000Z'});
 assert.equal(record.actorName,'小王-笔记本');assert.equal(record.id,'post-9');
 assert.equal(externalPostRecord({...marked,actor:'worker-1',createdAt:'2026-12-07T08:00:00.000Z'}),null);
 assert.equal(externalPostRecord({...marked,id:'post-9',createdAt:'yesterday'}),null);
 assert.equal(externalPostRecord({...marked,id:'post-9',createdAt:'2026-12-07T08:00:00.000Z',destination:'weibo'}),null);
});

test('the newest standing record of each kind is kept per work, language and destination',()=>{
 n=0;
 const oldMark=row(marked),newMark=row(marked,{revision:4,actorName:'小李-台式机'}),copy=row(copied),export_=row({...copied,kind:'exported',destination:'xiaohongshu'});
 const english=row({...marked,locale:'en'}),other=row({...marked,workId:'work-2'});
 const state=latestExternalPosts([copy,oldMark,export_,newMark,english,other,{junk:true},null]);
 const wechat=externalPostsOf(state,{workId:'work-1'})['wechat-official-account'];
 assert.deepEqual(wechat.posted,{id:newMark.id,kind:'marked',revision:4,at:newMark.createdAt,actor:'worker-1',actorName:'小李-台式机',url:marked.url,account:'研究方法'});
 assert.equal(wechat.used.id,copy.id);
 assert.deepEqual(externalPostsOf(state,{workId:'work-1'}).xiaohongshu,{posted:null,used:{id:export_.id,kind:'exported',revision:3,at:export_.createdAt,actor:'worker-1',actorName:'小王-笔记本'}});
 assert.equal(externalPostsOf(state,{workId:'work-1',locale:'en'})['wechat-official-account'].posted.id,english.id);
 assert.deepEqual(externalPostsOf(state,{workId:'missing'}),{});assert.deepEqual(externalPostsOf(null,{workId:'work-1'}),{});
 assert.deepEqual(latestExternalPosts('nope'),{});
});

test('withdrawing a mark brings back the one before it; a withdrawal of another work\'s record does nothing',()=>{
 n=0;
 const first=row(marked),second=row(marked,{revision:4});
 const take=row({...base,kind:'withdrawn',withdraws:second.id});
 assert.equal(externalPostsOf(latestExternalPosts([first,second,take]),{workId:'work-1'})['wechat-official-account'].posted.id,first.id);
 const both=row({...base,kind:'withdrawn',withdraws:first.id});
 assert.deepEqual(externalPostsOf(latestExternalPosts([first,second,take,both]),{workId:'work-1'}),{});
 const elsewhere=row({...base,workId:'work-2',kind:'withdrawn',withdraws:second.id});
 assert.equal(externalPostsOf(latestExternalPosts([first,second,elsewhere]),{workId:'work-1'})['wechat-official-account'].posted.id,second.id);
});

test('records made at the same moment are ordered by id, so every reader agrees',()=>{
 const at='2026-12-07T08:00:00.000Z',a=row(marked,{id:'post-a',createdAt:at}),b=row(marked,{id:'post-b',createdAt:at});
 for(const rows of [[a,b],[b,a]])assert.equal(externalPostsOf(latestExternalPosts(rows),{workId:'work-1'})['wechat-official-account'].posted.id,'post-b');
});

test('a post is behind when the work has a newer version',()=>{
 assert.equal(postedBehind({revision:3},4),true);assert.equal(postedBehind({revision:4},4),false);
 assert.equal(postedBehind(null,4),false);assert.equal(postedBehind({revision:3},undefined),false);
});
