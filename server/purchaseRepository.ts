import {applyLedgerAction,mergePurchaseBackup,partitionPurchaseLedger,ledgerIdMonth,hasConsistentLedgerIds,type LedgerState} from '../src/utils/purchaseLedger.ts';
import {CommercialUnavailable} from './commercialRepository.ts';
type Doc={name:string;updateTime:string;fields?:Record<string,{stringValue?:string;integerValue?:string;booleanValue?:boolean}>};
type MonthData=Pick<LedgerState,'purchases'|'payments'>;
export function createPurchaseRepository(project:string,database:string,token:()=>Promise<string>,request:typeof fetch=fetch){
 if(!/^[a-z][a-z0-9-]+$/.test(project)||! /^(\(default\)|[a-zA-Z0-9_-]+)$/.test(database))throw new Error('Invalid Firestore destination');
 const root='projects/'+project+'/databases/'+database+'/documents',url='https://firestore.googleapis.com/v1/'+root;
 const call=async(path:string,init:RequestInit={})=>{try{return await request(url+path,{...init,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'}});}catch{throw new CommercialUnavailable();}};
 const read=async(path:string):Promise<Doc|null>=>{const res=await call('/'+path);if(res.status===404)return null;if(!res.ok)throw new CommercialUnavailable();const d=await res.json() as Doc;if(d.name!==root+'/'+path||!d.updateTime)throw new CommercialUnavailable();return d;};
 const path=(r:string)=>{if(!/^[a-zA-Z0-9_-]{1,128}$/.test(r))throw new Error('Invalid restaurant');return '_proPurchaseLedger/'+r;};
 const parse=(d:Doc)=>{try{const raw=d.fields?.payload?.stringValue;if(typeof raw!=='string')throw new Error();return JSON.parse(raw);}catch{throw new CommercialUnavailable();}};
 const empty=():LedgerState=>({suppliers:[],purchases:[],payments:[]});
 const monthPath=(p:string,m:string)=>p+'/months/'+m;
 const load=async(p:string,old:Doc|null)=>{
  const docs=new Map<string,Doc>();
  if(!old)return {state:empty(),docs,legacy:false};
  const data=parse(old);
  if(!Array.isArray(data?.suppliers))throw new CommercialUnavailable();
  if(data.schemaVersion!==2){
   if(!Array.isArray(data.purchases)||!Array.isArray(data.payments))throw new CommercialUnavailable();
   return {state:data as LedgerState,docs,legacy:true};
  }
  if(!Array.isArray(data.months)||data.months.length>240||new Set(data.months).size!==data.months.length||data.months.some((m:unknown)=>typeof m!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)))throw new CommercialUnavailable();
  const state:LedgerState={suppliers:data.suppliers,purchases:[],payments:[]};
  // Bound concurrent requests; no persistent listeners or polling.
  for(let i=0;i<data.months.length;i+=8){
   const batch=data.months.slice(i,i+8) as string[];
   const result=await Promise.all(batch.map(m=>read(monthPath(p,m))));
   for(let j=0;j<batch.length;j++){
    const doc=result[j];if(!doc)throw new CommercialUnavailable();
    const value=parse(doc) as MonthData;
    if(!Array.isArray(value?.purchases)||!Array.isArray(value?.payments)||value.purchases.some(e=>e.date.slice(0,7)!==batch[j]))throw new CommercialUnavailable();
    docs.set(batch[j],doc);state.purchases.push(...value.purchases);state.payments.push(...value.payments);
   }
  }
  return {state,docs,legacy:false};
 };
 const debt=(state:LedgerState)=>state.purchases.reduce((sum,p)=>sum+p.amountCop-p.paidCop,0);
 const validMonth=(month:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(month);
 const monthly=(state:LedgerState,month:string)=>{const data=partitionPurchaseLedger(state).get(month);return {state:{suppliers:state.suppliers,purchases:data?.purchases??[],payments:data?.payments??[]},allPendingCop:debt(state)};};
 const write=(p:string,value:unknown,old:Doc|null)=>({update:{name:root+'/'+p,fields:{payload:{stringValue:JSON.stringify(value)}}},currentDocument:old?{updateTime:old.updateTime}:{exists:false}});
 return {
  async list(r:string){
   const p=path(r);
   for(let i=0;i<3;i++){const old=await read(p),loaded=await load(p,old),after=await read(p);if(old?.updateTime===after?.updateTime)return loaded.state;}
   throw new CommercialUnavailable();
  },
  async listMonth(r:string,month:string){
   if(!validMonth(month))throw new Error('Invalid month');
   const p=path(r);
   for(let i=0;i<3;i++){
    const old=await read(p);
    if(!old)return monthly(empty(),month);
    const manifest=parse(old);
    if(manifest.schemaVersion!==2||!Number.isSafeInteger(manifest.allPendingCop)||manifest.allPendingCop<0){
     const loaded=await load(p,old),after=await read(p);
     if(after?.updateTime===old.updateTime)return monthly(loaded.state,month);
     continue;
    }
    if(!Array.isArray(manifest.suppliers)||!Array.isArray(manifest.months))throw new CommercialUnavailable();
    const doc=manifest.months.includes(month)?await read(monthPath(p,month)):null;
    const after=await read(p);if(after?.updateTime!==old.updateTime)continue;
    if(manifest.months.includes(month)&&!doc)throw new CommercialUnavailable();
    const value=doc?parse(doc):{purchases:[],payments:[]};
    if(!Array.isArray(value.purchases)||!Array.isArray(value.payments)||value.purchases.some((e:{date:string})=>e.date.slice(0,7)!==month))throw new CommercialUnavailable();
    return {state:{suppliers:manifest.suppliers,purchases:value.purchases,payments:value.payments} as LedgerState,allPendingCop:manifest.allPendingCop as number};
   }
   throw new CommercialUnavailable();
  },
  async mutate(r:string,raw:unknown,requestedMonth?:string){
   if(requestedMonth!==undefined&&!validMonth(requestedMonth))throw new Error('Invalid month');
   const p=path(r);
   for(let i=0;i<3;i++){
    const [old,billing]=await Promise.all([read(p),read('_platformCommercialV2/config/restaurants/'+r)]);
    const expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
    if(!billing||billing.fields?.proRevoked?.booleanValue!==false||!Number.isFinite(expiry)||expiry<=Date.now())return {status:'expired' as const};
    // Supplier creation only depends on the manifest. Avoid reading historical months.
    // Full-history callers retain the original behavior; monthly callers receive a bounded snapshot.
    const manifest=old?parse(old):null;
    const action=raw&&typeof raw==='object'?raw as {kind?:unknown;supplier?:unknown}:null;
    if(requestedMonth&&action?.kind==='supplier'&&manifest?.schemaVersion===2&&Array.isArray(manifest.suppliers)&&Array.isArray(manifest.months)&&Number.isSafeInteger(manifest.allPendingCop)&&manifest.allPendingCop>=0){
     const result=applyLedgerAction({suppliers:manifest.suppliers,purchases:[],payments:[]},action);
     if(!result)return {status:'invalid' as const};
     const target=manifest.months.includes(requestedMonth)?await read(monthPath(p,requestedMonth)):null;
     const after=await read(p);if(after?.updateTime!==old!.updateTime)continue;
     if(manifest.months.includes(requestedMonth)&&!target)throw new CommercialUnavailable();
     const monthData=target?parse(target):{purchases:[],payments:[]};
     if(!Array.isArray(monthData.purchases)||!Array.isArray(monthData.payments))throw new CommercialUnavailable();
     const state:LedgerState={suppliers:result.state.suppliers,purchases:monthData.purchases,payments:monthData.payments};
     if(result.duplicate)return {status:'ok' as const,state,allPendingCop:manifest.allPendingCop as number};
     const writes=[{verify:billing.name,currentDocument:{updateTime:billing.updateTime}},write(p,{...manifest,suppliers:result.state.suppliers},old)];
     if(expiry<=Date.now())return {status:'expired' as const};
     const res=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
     if(res.ok)return {status:'ok' as const,state,allPendingCop:manifest.allPendingCop as number};
     const err=await res.json().catch(()=>({}));if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
     continue;
    }
    // Scoped IDs guarantee global uniqueness without a growing global index or extra index writes.
    // Only manifests verified by the full-history path may use this shortcut.
    const op=raw&&typeof raw==='object'?raw as {kind?:unknown;purchase?:{id?:unknown;date?:unknown};payment?:{id?:unknown;purchaseId?:unknown}}:null;
    const scoped=op?.kind==='purchase'?ledgerIdMonth(op.purchase?.id):op?.kind==='payment'?ledgerIdMonth(op.payment?.purchaseId):null;
    const correct=op?.kind==='purchase'?typeof op.purchase?.date==='string'&&op.purchase.date.slice(0,7)===scoped:op?.kind==='payment'&&ledgerIdMonth(op.payment?.id)===scoped;
    if(requestedMonth&&scoped&&correct&&manifest?.schemaVersion===2&&manifest.scopedIdsVerified===true&&Array.isArray(manifest.suppliers)&&Array.isArray(manifest.months)&&Number.isSafeInteger(manifest.allPendingCop)&&manifest.allPendingCop>=0){
     const target=manifest.months.includes(scoped)?await read(monthPath(p,scoped)):null;
     const visible=requestedMonth===scoped?target:manifest.months.includes(requestedMonth)?await read(monthPath(p,requestedMonth)):null;
     const after=await read(p);if(after?.updateTime!==old!.updateTime)continue;
     if((manifest.months.includes(scoped)&&!target)||(manifest.months.includes(requestedMonth)&&!visible))throw new CommercialUnavailable();
     const readData=(d:Doc|null):MonthData=>{const v=d?parse(d):{purchases:[],payments:[]};if(!Array.isArray(v.purchases)||!Array.isArray(v.payments))throw new CommercialUnavailable();return v;};
     const prior:LedgerState={suppliers:manifest.suppliers,...readData(target)};
     const result=applyLedgerAction(prior,raw);if(!result)return {status:'invalid' as const};
     const value={purchases:result.state.purchases,payments:result.state.payments};
     const total=manifest.allPendingCop+debt(result.state)-debt(prior);
     const state:LedgerState={suppliers:manifest.suppliers,...(requestedMonth===scoped?value:readData(visible))};
     if(result.duplicate)return {status:'ok' as const,state,allPendingCop:total as number};
     const months=[...new Set<string>([...manifest.months,scoped])].sort();
     if(months.length>240||Buffer.byteLength(JSON.stringify(value),'utf8')>750000||!Number.isSafeInteger(total)||total<0)return {status:'capacity' as const};
     const writes=[{verify:billing.name,currentDocument:{updateTime:billing.updateTime}},write(p,{...manifest,months,allPendingCop:total},old),write(monthPath(p,scoped),value,target)];
     if(expiry<=Date.now())return {status:'expired' as const};
     const res=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
     if(res.ok)return {status:'ok' as const,state,allPendingCop:total as number};
     const err=await res.json().catch(()=>({}));if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
     continue;
    }
    const loaded=await load(p,old),current=loaded.state;
    const restore=raw&&typeof raw==='object'&&(raw as {kind?:unknown}).kind==='restore';
    const merged=restore?mergePurchaseBackup(current,(raw as {backup?:unknown}).backup,r):null;
    const result=restore?(merged?{state:merged,duplicate:JSON.stringify(merged)===JSON.stringify(current)}:null):applyLedgerAction(current,raw);
    // Manifest version guards a coherent snapshot, including invalid/duplicate outcomes.
    const after=await read(p);if(after?.updateTime!==old?.updateTime)continue;
    if(!result||!hasConsistentLedgerIds(result.state))return {status:'invalid' as const};
    if(result.duplicate&&!loaded.legacy&&old&&Number.isSafeInteger(parse(old).allPendingCop)&&parse(old).scopedIdsVerified===true)return {status:'ok' as const,state:result.state};
    const groups=partitionPurchaseLedger(result.state),months=[...groups.keys()].sort();
    if(months.length>240)return {status:'capacity' as const};
    const writes:unknown[]=[{verify:billing.name,currentDocument:{updateTime:billing.updateTime}},write(p,{schemaVersion:2,suppliers:result.state.suppliers,months,allPendingCop:debt(result.state),scopedIdsVerified:true},old)];
    for(const month of months){
     const value=groups.get(month)!;
     if(Buffer.byteLength(JSON.stringify(value),'utf8')>750000)return {status:'capacity' as const};
     const previous=loaded.docs.get(month);
     if(!previous||JSON.stringify(parse(previous))!==JSON.stringify(value))writes.push(write(monthPath(p,month),value,previous??null));
    }
    if(Buffer.byteLength(JSON.stringify({writes}),'utf8')>8000000)return {status:'capacity' as const};
    if(expiry<=Date.now())return {status:'expired' as const};
    const res=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
    if(res.ok)return {status:'ok' as const,state:result.state};
    const err=await res.json().catch(()=>({}));if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
   }
   return {status:'conflict' as const};
  }
 };
}
