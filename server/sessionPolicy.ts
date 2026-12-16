// Pure policy: call inside a trusted, atomic transaction keyed by Firebase UID.
// Never accept timestamps, tier, or previous state from the client.
export type SessionTier = 'free' | 'basic' | 'local_ad_free' | 'pro';
export interface SessionPolicy { freeOfflineHours: number; paidOfflineHours: number; transfersPerDay: number }
export const DEFAULT_SESSION_POLICY: SessionPolicy = {freeOfflineHours:24, paidOfflineHours:72, transfersPerDay:2};
export interface UserSession { uid:string; deviceId:string; generation:number; issuedAtMs:number; expiresAtMs:number; transfers:number[]; restaurantId?:string; authTimeSec?:number; staffProExpiresAtMs?:number; revokedByMember?:boolean }
const HOUR=3600000;
export type SessionDecision = {ok:true; session:UserSession} | {ok:false; code:'session_conflict'|'transfer_limit'|'session_changed'|'session_reauthenticate'};
export function decideSession(input:{uid:string;deviceId:string;nowMs:number;tier:SessionTier;previous?:UserSession;confirmGeneration?:number;policy?:SessionPolicy;authTimeSec?:number}):SessionDecision {
 const {uid,deviceId,nowMs,tier,previous,confirmGeneration,authTimeSec}=input;
 const p=input.policy??DEFAULT_SESSION_POLICY;
 if (!Number.isSafeInteger(nowMs)||nowMs<0||!uid||!deviceId|| (previous&&previous.uid!==uid)) throw new Error('Invalid session identity');
 if (![p.freeOfflineHours,p.paidOfflineHours,p.transfersPerDay].every(n=>Number.isSafeInteger(n)&&n>0) || p.freeOfflineHours>24 || p.paidOfflineHours>72 || p.transfersPerDay>2) throw new Error('Invalid session policy');
 const transfers=(previous?.transfers??[]).filter(t=>t>nowMs-24*HOUR);
 const restored=previous?.revokedByMember===true;
 const changing=Boolean(previous&&previous.deviceId!==deviceId&&!restored);
 const changingAuth=Boolean(previous?.authTimeSec!==undefined&&authTimeSec!==undefined&&previous.authTimeSec!==authTimeSec);
 if(authTimeSec!==undefined&&(!Number.isSafeInteger(authTimeSec)||authTimeSec<=0||authTimeSec*1000>nowMs+300000))throw new Error('Invalid authentication timestamp');
 if (confirmGeneration!==undefined && (!previous||previous.generation!==confirmGeneration)) return {ok:false,code:'session_changed'};
 if(!restored&&(changing||changingAuth)){
   if(confirmGeneration===undefined)return {ok:false,code:'session_conflict'};
   if(changing&&authTimeSec!==undefined&&previous?.authTimeSec===authTimeSec)return {ok:false,code:'session_reauthenticate'};
 }
 if (changing) {
   if (transfers.length>=p.transfersPerDay) return {ok:false,code:'transfer_limit'};
   transfers.push(nowMs);
 }
 return {ok:true,session:{uid,deviceId,generation:previous?previous.generation+(changing||changingAuth||restored?1:0):1,issuedAtMs:nowMs,expiresAtMs:nowMs+(tier==='free'?p.freeOfflineHours:p.paidOfflineHours)*HOUR,transfers,...(authTimeSec!==undefined?{authTimeSec}:{})}};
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

export function hasLivePro(billing:{proRevoked:boolean;proExpiresAtMs:number|null}|undefined,now:number):boolean{return !!billing&&!billing.proRevoked&&typeof billing.proExpiresAtMs==='number'&&billing.proExpiresAtMs>now;}
export function hasLivePaidPlan(billing:{proRevoked:boolean;proExpiresAtMs:number|null;basicExpiresAtMs?:number|null;adFreePermanent?:boolean}|undefined,now:number,basicGraceMs=0):boolean{return hasLivePro(billing,now)||Boolean(billing?.adFreePermanent)||(typeof billing?.basicExpiresAtMs==='number'&&billing.basicExpiresAtMs+Math.max(0,basicGraceMs)>now);}
export function staffLeaseEnd(leaseEnd:number,proEnd:number):number{return Math.min(leaseEnd,proEnd);}
export function ownerOnlyDevices<T extends {uid:string;status:string}>(devices:Record<string,T>,owner:string):Record<string,T>{return Object.fromEntries(Object.entries(devices).filter(([,d])=>d.uid===owner||d.status!=='active'));}
