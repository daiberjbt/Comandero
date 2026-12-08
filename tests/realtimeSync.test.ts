import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nextOutboxDelayMs,selectReadyOutboxOps,shouldApplyRemoteRecord} from '../src/utils/realtimeSync';
import {canCoalesceOutboxOp} from '../src/db/indexedDb';
import type {OutboxOp} from '../src/types/models';
const op=(id:string,override:Partial<OutboxOp>={}):OutboxOp=>({id,restaurantId:'r',uid:'u',tenantKey:'r:u',entityType:'order',entityId:'o',action:'upsert',baseVersion:1,payload:{status:'open'},priority:'normal',retryCount:0,nextRetryAt:0,createdAtMs:1,...override});
test('urgent operations send immediately and future retry does not busy loop',()=>{
 assert.equal(nextOutboxDelayMs([op('a',{priority:'high'})],100),25);
 assert.equal(nextOutboxDelayMs([op('a',{nextRetryAt:5100})],100),5000);
 assert.equal(nextOutboxDelayMs([],100),null);
});
test('new edits cannot coalesce into claimed operation and cannot overtake it',()=>{
 const old=op('a',{claimId:'c',claimedUntilMs:1000});
 const newer=op('b',{createdAtMs:2,priority:'high'});
 assert.equal(canCoalesceOutboxOp(old,newer),false);
 assert.deepEqual(selectReadyOutboxOps([old,newer],100),[]);
 assert.equal(nextOutboxDelayMs([old,newer],100),900);
 assert.deepEqual(selectReadyOutboxOps([old,newer],1001).map(x=>x.id),['a']);
});
test('normal edits do not fold terminal cancellation into table opening',()=>{
 assert.equal(canCoalesceOutboxOp(op('a',{meta:{kind:'open_table_order'}}),op('b',{payload:{status:'cancelled'}})),false);
});
test('stale remote snapshots cannot replace a newer local revision',()=>{
 assert.equal(shouldApplyRemoteRecord({version:5,updatedAtMs:100,status:'ready'},{version:3,updatedAtMs:200,status:'preparing'}),false);
 assert.equal(shouldApplyRemoteRecord({version:5,updatedAtMs:100,status:'ready'},{version:6,updatedAtMs:200,status:'paid'}),true);
});

test('failed opening blocks later edits for the same order until retried',()=> {
 const failed=op('a',{failedPermanent:true});
 const newer=op('b',{createdAtMs:2});
 assert.deepEqual(selectReadyOutboxOps([failed,newer],100),[]);
 assert.equal(nextOutboxDelayMs([failed,newer],100),null);
 assert.equal(selectReadyOutboxOps([{...failed,failedPermanent:false},newer],100)[0].id,'a');
});
