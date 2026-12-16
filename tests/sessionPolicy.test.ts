import test from 'node:test';
import assert from 'node:assert/strict';
import { decideSession, offlineSessionMode, transferDeviceSlot } from '../server/sessionPolicy.ts';
const H=3600000, now=1700000000000;
const base={uid:'alice',deviceId:'a',nowMs:now,tier:'free' as const};
function issued(input:Parameters<typeof decideSession>[0]){const r=decideSession(input);if(!r.ok)throw new Error(r.code);return r.session;}
test('free and paid expiry',()=>{assert.equal(issued(base).expiresAtMs,now+24*H);for(const tier of ['basic','local_ad_free','pro'] as const)assert.equal(issued({...base,tier}).expiresAtMs,now+72*H);});
test('transfer needs confirmation and rejects stale confirmation',()=>{const previous=issued(base);const next={...base,deviceId:'b',previous};assert.deepEqual(decideSession(next),{ok:false,code:'session_conflict'});assert.deepEqual(decideSession({...next,confirmGeneration:0}),{ok:false,code:'session_changed'});assert.equal(issued({...next,confirmGeneration:1}).generation,2);});
test('two transfers in rolling day, renewals not counted',()=>{const a=issued(base);const b=issued({...base,previous:a,deviceId:'b',confirmGeneration:1});const c=issued({...base,previous:b,deviceId:'c',confirmGeneration:2});assert.equal(issued({...base,previous:c,deviceId:'c'}).transfers.length,2);assert.deepEqual(decideSession({...base,previous:c,confirmGeneration:3}),{ok:false,code:'transfer_limit'});assert.equal(issued({...base,previous:c,confirmGeneration:3,nowMs:now+24*H}).transfers.length,1);});
test('offline identity, expiry and rollback',()=>{const a=issued(base);assert.equal(offlineSessionMode(a,'alice','a',now,now),'active');assert.equal(offlineSessionMode(a,'alice','a',now+24*H,now),'finish_only');assert.equal(offlineSessionMode(a,'alice','b',now,now),'blocked');assert.equal(offlineSessionMode(a,'bob','a',now,now),'blocked');assert.equal(offlineSessionMode(a,'alice','a',now,now+1),'blocked');});
test('distinct employees have independent sessions',()=>{assert.equal(issued(base).generation,1);assert.equal(issued({...base,uid:'bob',deviceId:'b'}).generation,1);});

test('free device slot moves without increasing quota',()=>{
 const old={uid:'alice',status:'active'};
 const next=transferDeviceSlot({a:old},'alice','b',old,1);
 assert.ok(next);assert.deepEqual(Object.keys(next),['b']);
});
test('pro transfer preserves colleagues and administrative revocations',()=>{
 const a={uid:'alice',status:'active'},b={uid:'bob',status:'active'},rev={uid:'alice',status:'revoked'};
 const next=transferDeviceSlot({a,b,rev},'alice','c',a,2);
 assert.ok(next);assert.equal(next.b,b);assert.equal(next.rev,rev);assert.equal(Object.hasOwn(next,'a'),false);
 assert.equal(transferDeviceSlot({a,b,rev},'alice','rev',a,2),null);
 assert.equal(transferDeviceSlot({a,b},'alice','b',a,2),null);
});
test('failed transfer leaves original quota intact',()=>{
 const a={uid:'alice',status:'active'},b={uid:'bob',status:'active'};
 const original={b};assert.equal(transferDeviceSlot(original,'alice','a',a,1),null);assert.deepEqual(original,{b});
});

test('Firebase authentication epoch is replaced only after confirmation',()=>{
 const epoch=Math.floor(now/1000)-20;
 const previous=issued({...base,authTimeSec:epoch});
 assert.deepEqual(decideSession({...base,previous,deviceId:'b',authTimeSec:epoch+1}),{ok:false,code:'session_conflict'});
 assert.deepEqual(decideSession({...base,previous,deviceId:'b',authTimeSec:epoch,confirmGeneration:1}),{ok:false,code:'session_reauthenticate'});
 const next=issued({...base,previous,deviceId:'b',authTimeSec:epoch+1,confirmGeneration:1});
 assert.equal(next.authTimeSec,epoch+1);assert.equal(next.generation,2);
 assert.equal(next.transfers.length,1);
});

import {hasLivePro,hasLivePaidPlan,staffLeaseEnd,ownerOnlyDevices} from '../server/sessionPolicy';
test('employee entitlement expires at the paid boundary, renewal restores eligibility',()=>{
 assert.equal(hasLivePro({proRevoked:false,proExpiresAtMs:100},99),true);
 assert.equal(hasLivePro({proRevoked:false,proExpiresAtMs:100},100),false);
 assert.equal(hasLivePro({proRevoked:true,proExpiresAtMs:200},100),false);
 assert.equal(hasLivePro({proRevoked:false,proExpiresAtMs:200},100),true);
 assert.equal(staffLeaseEnd(300,200),200);
 assert.deepEqual(ownerOnlyDevices({a:{uid:'owner',status:'active'},b:{uid:'employee',status:'active'},c:{uid:'employee',status:'revoked'}},'owner'),{a:{uid:'owner',status:'active'},c:{uid:'employee',status:'revoked'}});
});

test('membership reinstatement on same device is not a transfer conflict',()=>{
 const previous={...issued({...base,authTimeSec:Math.floor(now/1000)-20}),revokedByMember:true,expiresAtMs:now};
 const next=issued({...base,previous,authTimeSec:Math.floor(now/1000)});
 assert.equal(next.generation,previous.generation+1);assert.equal(next.transfers.length,0);assert.equal(next.revokedByMember,undefined);
});

test('all roles share one restaurant quota',()=>{
 const devices=Object.fromEntries(Array.from({length:5},(_,i)=>['d'+i,{uid:'u'+i,status:'active',role:'admin'}]));
 assert.equal(transferDeviceSlot(devices,'new','d5',{uid:'new',status:'active',role:'admin'},5),null);
 assert.ok(transferDeviceSlot(devices,'u1','replacement',{uid:'u1',status:'active',role:'admin'},5));
});

test('owner session requires a current paid plan; Basic expires monthly',()=>{
 assert.equal(hasLivePaidPlan({proRevoked:false,proExpiresAtMs:null,basicExpiresAtMs:200},199),true);
 assert.equal(hasLivePaidPlan({proRevoked:false,proExpiresAtMs:null,basicExpiresAtMs:200},200),false);
 assert.equal(hasLivePaidPlan({proRevoked:false,proExpiresAtMs:null,basicExpiresAtMs:200},220,20),false);
 assert.equal(hasLivePaidPlan({proRevoked:false,proExpiresAtMs:null,basicExpiresAtMs:200},219,20),true);
 assert.equal(hasLivePaidPlan({proRevoked:false,proExpiresAtMs:null,adFreePermanent:true},999),true);
 assert.equal(hasLivePaidPlan({proRevoked:false,proExpiresAtMs:500},499),true);
 assert.equal(hasLivePaidPlan({proRevoked:true,proExpiresAtMs:500,basicExpiresAtMs:100},100),false);
});
