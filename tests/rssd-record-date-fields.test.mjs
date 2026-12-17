import test from 'node:test';
import assert from 'node:assert/strict';
import recordContract from '../contracts/rssd-record.cjs';

test('a calendar record keeps its date type, time and time zone through the record boundary',()=>{
 const fields={id:'year:center:pool-1',category:'国际科研机会',tags:[],start:'2027-01-15',end:null,dateType:'deadline',time:'17:00',timezone:'Europe/Berlin',dateBasis:'申请截止',sourceName:'DAAD',sourceUrl:'https://www.daad.de/',provenance:'原文资料'};
 const {kind,fields:kept}=recordContract.record({kind:'year',fields});
 assert.equal(kind,'year');
 assert.deepEqual(kept,fields);
});

test('the record boundary still drops keys that belong to no record kind',()=>{
 const {fields}=recordContract.record({kind:'history',fields:{year:1831,dateKey:'12-27',preciseToDay:true,dateType:'event',timezone:'Europe/London'}});
 assert.deepEqual(fields,{year:1831,dateKey:'12-27',preciseToDay:true});
});
