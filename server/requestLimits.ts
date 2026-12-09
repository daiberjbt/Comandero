/** Bounded, process-local sliding window. An exhausted bucket table rejects new keys rather than evicting live limits. */
export function createSlidingWindowRateLimiter(maxRequests:number,windowMs:number,maxKeys=5000,clock=Date.now){
 const buckets=new Map<string,number[]>();
 let nextSweep=0;
 return (key:string):{allowed:boolean;retryAfterSec:number}=>{
  const now=clock(),cutoff=now-windowMs;
  if(now>=nextSweep){
   for(const [k,times] of buckets)if(times[times.length-1]<=cutoff)buckets.delete(k);
   nextSweep=now+Math.min(windowMs,30000);
  }
  const previous=buckets.get(key);
  if(!previous&&buckets.size>=maxKeys)return {allowed:false,retryAfterSec:Math.max(1,Math.ceil(windowMs/1000))};
  const active=(previous||[]).filter(t=>t>cutoff);
  if(active.length>=maxRequests)return {allowed:false,retryAfterSec:Math.max(1,Math.ceil((active[0]+windowMs-now)/1000))};
  active.push(now);buckets.set(key,active);
  return {allowed:true,retryAfterSec:0};
 };
}
