import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nextOutboxDelayMs,selectReadyOutboxOps,shouldApplyRemoteRecord,sameSessionState,createScopedRequestGate} from '../src/utils/realtimeSync';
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

test('payment_atomic waits for its pending cash opening, including retry and permanent failure',()=>{
 const opening=op('cash-open',{entityType:'cashSession',entityId:'cs_1',baseVersion:0,payload:{status:'open'},priority:'high',nextRetryAt:500});
 const payment=op('pay',{entityType:'order',entityId:'ord_1',meta:{kind:'payment_atomic',cashSessionId:'cs_1',paymentIds:['pay_1']},priority:'high',createdAtMs:2});
 assert.deepEqual(selectReadyOutboxOps([payment,opening],100).map(x=>x.id),[]);
 assert.equal(nextOutboxDelayMs([payment,opening],100),400);
 assert.deepEqual(selectReadyOutboxOps([{...opening,nextRetryAt:0},payment],100).map(x=>x.id),['cash-open']);
 assert.deepEqual(selectReadyOutboxOps([payment,{...opening,failedPermanent:true}],100),[]);
 assert.equal(nextOutboxDelayMs([payment,{...opening,failedPermanent:true}],100),null);
 assert.deepEqual(selectReadyOutboxOps([payment],100).map(x=>x.id),['pay']);
});

test('failed opening blocks later edits for the same order until retried',()=> {
 const failed=op('a',{failedPermanent:true});
 const newer=op('b',{createdAtMs:2});
 assert.deepEqual(selectReadyOutboxOps([failed,newer],100),[]);
 assert.equal(nextOutboxDelayMs([failed,newer],100),null);
 assert.equal(selectReadyOutboxOps([{...failed,failedPermanent:false},newer],100)[0].id,'a');
});

test('queue heads handle unsorted records without overtaking older operations',()=>{
 const newer=op('new',{createdAtMs:9,priority:'high'});
 const older=op('old',{createdAtMs:2,nextRetryAt:500});
 assert.deepEqual(selectReadyOutboxOps([newer,older],100),[]);
 assert.equal(nextOutboxDelayMs([newer,older],100),400);
});
test('equivalent session checks do not require rendering and expiry still changes state',()=>{
 assert.equal(sameSessionState({mode:'active',generation:1,expiresAtMs:10},{mode:'active',generation:1,expiresAtMs:10}),true);
 assert.equal(sameSessionState({mode:'active',generation:1,expiresAtMs:10},{mode:'finish_only',generation:1,expiresAtMs:10}),false);
});
test('permission error refreshes are coalesced and scoped',()=>{
 const gate=createScopedRequestGate(60000);
 const release=gate.enter('a',100);assert.ok(release);
 assert.equal(gate.enter('a',101),null);
 const other=gate.enter('b',102);assert.ok(other);other();
 release();assert.equal(gate.enter('a',200),null);assert.ok(gate.enter('a',60100));
});
