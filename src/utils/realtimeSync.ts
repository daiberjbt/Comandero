import type { OutboxOp } from '../types/models';
// Preserve queue order for each entity, but send urgent independent operations first.
export function selectReadyOutboxOps(ops: OutboxOp[], now: number): OutboxOp[] {
  const first = new Map<string,OutboxOp>();
  for(const op of [...ops].sort((a,b)=>a.createdAtMs-b.createdAtMs)) {
    const key=op.entityType+':'+op.entityId;
    if(!first.has(key))first.set(key,op);
  }
  return [...first.values()].filter(op=>!op.failedPermanent&&op.nextRetryAt<=now&&(op.claimedUntilMs||0)<=now).sort((a,b)=>(a.priority==='high'?0:1)-(b.priority==='high'?0:1)||a.createdAtMs-b.createdAtMs);
}
export function nextOutboxDelayMs(ops:OutboxOp[],now:number):number|null {
  const pending=ops.filter(op=>!op.failedPermanent);
  if(!pending.length)return null;
  const ready=selectReadyOutboxOps(ops,now);
  if(ready.length)return ready.some(op=>op.priority==='high')?25:250;
  const heads = new Map<string,OutboxOp>();
  for(const op of [...ops].sort((a,b)=>a.createdAtMs-b.createdAtMs)){const key=op.entityType+':'+op.entityId;if(!heads.has(key))heads.set(key,op);}
  const future=[...heads.values()].filter(op=>!op.failedPermanent).map(op=>Math.max(op.nextRetryAt,op.claimedUntilMs||0)).filter(at=>at>now);
  return future.length?Math.max(25,Math.min(...future)-now):null;
}
export function shouldApplyRemoteRecord(local:{version:number;updatedAtMs:number;status?:string}|undefined,remote:{version:number;updatedAtMs:number;status?:string}):boolean {
  if(!local)return true;
  if(['paid','cancelled','closed'].includes(remote.status||'')&&!['paid','cancelled','closed'].includes(local.status||''))return true;
  if(remote.version!==local.version)return remote.version>local.version;
  return remote.updatedAtMs>local.updatedAtMs||remote.status!==local.status;
}
