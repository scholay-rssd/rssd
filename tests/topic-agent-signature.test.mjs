import test from 'node:test';
import assert from 'node:assert/strict';
import {topicSignature} from '../desktop/scripts/agent/center-producer.mjs';

const claim=origin=>({id:'pool-1',createdAt:'2026-12-05T08:00:00.000Z',payload:{origin}});
test('the agent that chose a topic becomes a topic signature on the work',()=>{
 assert.deepEqual(topicSignature(claim({by:'agent',agentId:'claude',agentName:'Claude Code',modelId:'claude-opus-5-5',modelName:'Opus 5.5',runId:'run-7',workerId:'device-1',at:'2026-12-05T09:00:00.000Z'})),
  {runId:'run-7',agentId:'claude',agentName:'Claude Code',modelId:'claude-opus-5-5',modelName:'Opus 5.5',startedAt:'2026-12-05T09:00:00.000Z',action:'topic',status:'completed',device:'device-1'});
 assert.deepEqual(topicSignature(claim({by:'agent',agentId:'agy'})),
  {runId:'topic:pool-1',agentId:'agy',agentName:'agy',modelId:null,modelName:null,startedAt:'2026-12-05T08:00:00.000Z',action:'topic',status:'completed'});
 assert.equal(topicSignature(claim({by:'person'})),null);
 assert.equal(topicSignature(claim(undefined)),null);
});
