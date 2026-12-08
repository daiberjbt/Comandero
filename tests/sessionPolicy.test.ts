import test from 'node:test';
import assert from 'node:assert/strict';
import { decideSession, offlineSessionMode } from '../server/sessionPolicy.ts';
const H=3600000, now=1700000000000;
const base={uid:'alice',deviceId:'a',nowMs:now,tier:'free' as const};
function issued(input:Parameters<typeof decideSession>[0]){const r=decideSession(input);if(!r.ok)throw new Error(r.code);return r.session;}
test('free and paid expiry',()=>{assert.equal(issued(base).expiresAtMs,now+24*H);for(const tier of ['local_ad_free','pro'] as const)assert.equal(issued({...base,tier}).expiresAtMs,now+72*H);});
test('transfer needs confirmation and rejects stale confirmation',()=>{const previous=issued(base);const next={...base,deviceId:'b',previous};assert.deepEqual(decideSession(next),{ok:false,code:'session_conflict'});assert.deepEqual(decideSession({...next,confirmGeneration:0}),{ok:false,code:'session_changed'});assert.equal(issued({...next,confirmGeneration:1}).generation,2);});
test('two transfers in rolling day, renewals not counted',()=>{const a=issued(base);const b=issued({...base,previous:a,deviceId:'b',confirmGeneration:1});const c=issued({...base,previous:b,deviceId:'c',confirmGeneration:2});assert.equal(issued({...base,previous:c,deviceId:'c'}).transfers.length,2);assert.deepEqual(decideSession({...base,previous:c,confirmGeneration:3}),{ok:false,code:'transfer_limit'});assert.equal(issued({...base,previous:c,confirmGeneration:3,nowMs:now+24*H}).transfers.length,1);});
test('offline identity, expiry and rollback',()=>{const a=issued(base);assert.equal(offlineSessionMode(a,'alice','a',now,now),'active');assert.equal(offlineSessionMode(a,'alice','a',now+24*H,now),'finish_only');assert.equal(offlineSessionMode(a,'alice','b',now,now),'blocked');assert.equal(offlineSessionMode(a,'bob','a',now,now),'blocked');assert.equal(offlineSessionMode(a,'alice','a',now,now+1),'blocked');});
test('distinct employees have independent sessions',()=>{assert.equal(issued(base).generation,1);assert.equal(issued({...base,uid:'bob',deviceId:'b'}).generation,1);});
