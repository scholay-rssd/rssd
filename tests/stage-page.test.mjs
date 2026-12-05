import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {readScene,sceneApi,recordedAnswer} from '../desktop/scripts/agent/resources/stage.mjs';

const plans={method:'GET',path:'/billing/plans',status:200,json:{code:0,data:{plans:['free']}}};
const search={method:'POST',path:'/public/journals/search',body:'{"name":"sleep"}',status:200,json:{code:0,data:{rows:[]}}};

test('a page scene stages another Scholay page without a conversation',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'stage-page-'));
 await writeFile(join(dir,'scenario.json'),JSON.stringify({page:{path:'/pricing',title:'会员与定价',shots:[{anchor:'三档套餐'}]},api:[plans]}));
 const {session,page}=await readScene(dir);
 assert.equal(session,null);assert.equal(page.path,'/pricing');
 const answer=sceneApi({session,name:'p',dir,api:[plans]});
 const hit=await answer({method:'GET',url:new URL('https://www.scholay.com/api/v1/billing/plans')});
 assert.deepEqual(JSON.parse(hit.body),plans.json);
 assert.equal(await answer({method:'GET',url:new URL('https://www.scholay.com/api/v1/user/profile')}),null);
});

test('a recorded answer matches its method, path and recorded body',()=>{
 const url=new URL('https://www.scholay.com/api/v1/public/journals/search');
 assert.ok(recordedAnswer([search],{method:'POST',url,body:'{"name":"sleep"}'}));
 assert.equal(recordedAnswer([search],{method:'POST',url,body:'{"name":"other"}'}),null);
 assert.equal(recordedAnswer([search],{method:'GET',url}),null);
});

test('a page scene needs a path, a title and at least one shot',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'stage-page-'));
 await mkdir(dir,{recursive:true});
 await writeFile(join(dir,'scenario.json'),JSON.stringify({page:{path:'/pricing',title:'x',shots:[]}}));
 await assert.rejects(readScene(dir),/截图位置/);
 await writeFile(join(dir,'scenario.json'),JSON.stringify({page:{path:'https://evil.example/',title:'x',shots:[{anchor:'a'}]}}));
 await assert.rejects(readScene(dir),/路径/);
});
