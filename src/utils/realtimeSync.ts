import type { OutboxOp } from '../types/models';
import type { SessionResult } from '../services/sessionClient';

// Select the oldest operation per entity in one pass; preserve input order for equal timestamps.
function queueHeads(ops:readonly OutboxOp[]):OutboxOp[]{
 const heads=new Map<string,OutboxOp>();
 for(const op of ops){
   const key=op.entityType+':'+op.entityId;
   const previous=heads.get(key);
   if(!previous||op.createdAtMs<previous.createdAtMs)heads.set(key,op);
 }
 return [...heads.values()];
}
const isReady=(op:OutboxOp,now:number)=>!op.failedPermanent&&op.nextRetryAt<=now&&(op.claimedUntilMs||0)<=now;
export function selectReadyOutboxOps(ops: OutboxOp[], now: number): OutboxOp[] {
 return queueHeads(ops).filter(op=>isReady(op,now)).sort((a,b)=>(a.priority==='high'?0:1)-(b.priority==='high'?0:1)||a.createdAtMs-b.createdAtMs);
}
export function nextOutboxDelayMs(ops:OutboxOp[],now:number):number|null {
 let earliest=Infinity;
 let ready=false;
 for(const op of queueHeads(ops)){
   if(op.failedPermanent)continue;
   if(isReady(op,now)){if(op.priority==='high')return 25;ready=true;continue;}
   earliest=Math.min(earliest,Math.max(op.nextRetryAt,op.claimedUntilMs||0));
 }
 if(ready)return 250;
 return Number.isFinite(earliest)?Math.max(25,earliest-now):null;
}
export function sameSessionState(a:SessionResult,b:SessionResult):boolean{
 return a.mode===b.mode&&a.restaurantId===b.restaurantId&&a.generation===b.generation&&a.expiresAtMs===b.expiresAtMs;
}
// Coalesce bursts of access-denied signals, without sharing authorization across accounts.
export function createScopedRequestGate(cooldownMs:number){
 const active=new Set<string>();const recent=new Map<string,number>();
 return {enter(key:string,now:number):(()=>void)|null{
   if(active.has(key)||(recent.has(key)&&now-recent.get(key)!<cooldownMs))return null;
   for(const [k,t] of recent)if(!active.has(k)&&now-t>=cooldownMs)recent.delete(k);
   active.add(key);recent.set(key,now);
   return ()=>{active.delete(key);};
 }};
}
export function shouldApplyRemoteRecord(local:{version:number;updatedAtMs:number;status?:string}|undefined,remote:{version:number;updatedAtMs:number;status?:string}):boolean {
 if(!local)return true;
 if(['paid','cancelled','closed'].includes(remote.status||'')&&!['paid','cancelled','closed'].includes(local.status||''))return true;
 if(remote.version!==local.version)return remote.version>local.version;
 return remote.updatedAtMs>local.updatedAtMs||remote.status!==local.status;
}
