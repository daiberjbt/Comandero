// Pure policy: call inside a trusted, atomic transaction keyed by Firebase UID.
// Never accept timestamps, tier, or previous state from the client.
export type SessionTier = 'free' | 'local_ad_free' | 'pro';
export interface SessionPolicy { freeOfflineHours: number; paidOfflineHours: number; transfersPerDay: number }
export const DEFAULT_SESSION_POLICY: SessionPolicy = {freeOfflineHours:24, paidOfflineHours:72, transfersPerDay:2};
export interface UserSession { uid:string; deviceId:string; generation:number; issuedAtMs:number; expiresAtMs:number; transfers:number[]; restaurantId?:string }
const HOUR=3600000;
export type SessionDecision = {ok:true; session:UserSession} | {ok:false; code:'session_conflict'|'transfer_limit'|'session_changed'};
export function decideSession(input:{uid:string;deviceId:string;nowMs:number;tier:SessionTier;previous?:UserSession;confirmGeneration?:number;policy?:SessionPolicy}):SessionDecision {
 const {uid,deviceId,nowMs,tier,previous,confirmGeneration}=input;
 const p=input.policy??DEFAULT_SESSION_POLICY;
 if (!Number.isSafeInteger(nowMs)||nowMs<0||!uid||!deviceId|| (previous&&previous.uid!==uid)) throw new Error('Invalid session identity');
 if (![p.freeOfflineHours,p.paidOfflineHours,p.transfersPerDay].every(n=>Number.isSafeInteger(n)&&n>0) || p.freeOfflineHours>24 || p.paidOfflineHours>72 || p.transfersPerDay>2) throw new Error('Invalid session policy');
 const transfers=(previous?.transfers??[]).filter(t=>t>nowMs-24*HOUR);
 const changing=Boolean(previous&&previous.deviceId!==deviceId);
 if (confirmGeneration!==undefined && (!previous||previous.generation!==confirmGeneration)) return {ok:false,code:'session_changed'};
 if (changing) {
   if (confirmGeneration===undefined) return {ok:false,code:'session_conflict'};
   if (transfers.length>=p.transfersPerDay) return {ok:false,code:'transfer_limit'};
   transfers.push(nowMs);
 }
 return {ok:true,session:{uid,deviceId,generation:previous?previous.generation+(changing?1:0):1,issuedAtMs:nowMs,expiresAtMs:nowMs+(tier==='free'?p.freeOfflineHours:p.paidOfflineHours)*HOUR,transfers}};
}
// Call only after verifying the server signature and binding the lease to the account/device.
// A local monotonic clock check is best effort, not a substitute for online verification.
export function offlineSessionMode(lease:Pick<UserSession,'uid'|'deviceId'|'issuedAtMs'|'expiresAtMs'>,uid:string,deviceId:string,nowMs:number,lastObservedMs:number):'active'|'finish_only'|'blocked' {
 if(lease.uid!==uid||lease.deviceId!==deviceId||![nowMs,lastObservedMs,lease.issuedAtMs,lease.expiresAtMs].every(Number.isSafeInteger)||nowMs<Math.max(lastObservedMs,lease.issuedAtMs)||lease.expiresAtMs<=lease.issuedAtMs) return 'blocked';
 return nowMs>=lease.expiresAtMs?'finish_only':'active';
}

// Pure quota transition; administrative revocations remain intact.
export function transferDeviceSlot<T extends {uid:string;status:string}>(devices:Record<string,T>,uid:string,newId:string,record:T,maxDevices:number):Record<string,T>|null {
 const existing=Object.hasOwn(devices,newId)?devices[newId]:undefined;
 if(existing&&(existing.uid!==uid||existing.status==='revoked'))return null;
 const next=Object.assign(Object.create(null),devices) as Record<string,T>;
 for(const [id,d] of Object.entries(next))if(id!==newId&&d.uid===uid&&d.status==='active')delete next[id];
 if(Object.entries(next).filter(([id,d])=>id!==newId&&d.status==='active').length>=maxDevices)return null;
 next[newId]=record;
 return next;
}
