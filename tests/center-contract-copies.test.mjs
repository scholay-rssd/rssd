import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compareCopies,reportCopies,sha256} from '../scripts/center-contract-copies.mjs';

async function fixture(t,{source,copy,recorded}){
 const dir=await mkdtemp(join(tmpdir(),'rssd-copies-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 await mkdir(join(dir,'contracts'));await mkdir(join(dir,'center'));
 await writeFile(join(dir,'contracts/a.cjs'),source);
 if(copy!==undefined)await writeFile(join(dir,'center/a.cjs'),copy);
 return compareCopies([['contracts/a.cjs','a.cjs']],{'contracts/a.cjs':sha256(Buffer.from(recorded))},{source:pathToFileURL(dir+'/'),target:pathToFileURL(join(dir,'center')+'/')});
}
const quiet={log(){},error(){}};

test('a copy equal to its source and recorded in the manifest passes',async t=>{
 const result=await fixture(t,{source:'one',copy:'one',recorded:'one'});
 assert.deepEqual(result,{edited:[],stale:[],pending:[]});assert.equal(reportCopies(result,'sync',quiet),true);
});
test('a source that moved on after the last sync only warns',async t=>{
 const result=await fixture(t,{source:'two',copy:'one',recorded:'one'});
 assert.deepEqual(result.pending,['a.cjs']);assert.equal(reportCopies(result,'sync',quiet),true);
});
test('a copy changed in Center fails, whatever the source says',async t=>{
 const result=await fixture(t,{source:'one',copy:'one, edited',recorded:'one'});
 assert.deepEqual(result.edited,['a.cjs']);assert.equal(reportCopies(result,'sync',quiet),false);
});
test('a copy the manifest does not record fails even when it equals the source',async t=>{
 const result=await fixture(t,{source:'two',copy:'two',recorded:'one'});
 assert.deepEqual(result.stale,['a.cjs']);assert.equal(reportCopies(result,'sync',quiet),false);
});
test('a missing copy says to check out the submodule',async t=>{
 await assert.rejects(fixture(t,{source:'one',recorded:'one'}),/check out the center submodule/);
});
test('a file new to the list that Center has never had only warns, until Center syncs it',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'rssd-copies-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 await mkdir(join(dir,'contracts'));await mkdir(join(dir,'center'));await writeFile(join(dir,'contracts/new.mjs'),'new');
 const where={source:pathToFileURL(dir+'/'),target:pathToFileURL(join(dir,'center')+'/')};
 const result=await compareCopies([['contracts/new.mjs','new.mjs']],{},where);
 assert.deepEqual(result,{edited:[],stale:[],pending:['new.mjs']});assert.equal(reportCopies(result,'sync',quiet),true);
 await assert.rejects(compareCopies([['contracts/new.mjs','new.mjs']],{'contracts/new.mjs':sha256(Buffer.from('new'))},where),/missing/,'a recorded copy that is gone still fails');
});
