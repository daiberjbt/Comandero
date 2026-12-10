import {applyLedgerAction,mergePurchaseBackup,type LedgerState} from '../src/utils/purchaseLedger.ts';
import {CommercialUnavailable} from './commercialRepository.ts';
type Doc={name:string;updateTime:string;fields?:Record<string,{stringValue?:string;integerValue?:string;booleanValue?:boolean}>};
export function createPurchaseRepository(project:string,database:string,token:()=>Promise<string>,request:typeof fetch=fetch){
 if(!/^[a-z][a-z0-9-]+$/.test(project)||! /^(\(default\)|[a-zA-Z0-9_-]+)$/.test(database))throw new Error('Invalid Firestore destination');
 const root='projects/'+project+'/databases/'+database+'/documents',url='https://firestore.googleapis.com/v1/'+root;
 const call=async(path:string,init:RequestInit={})=>{try{return await request(url+path,{...init,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'}});}catch{throw new CommercialUnavailable();}};
 const read=async(path:string):Promise<Doc|null>=>{const res=await call('/'+path);if(res.status===404)return null;if(!res.ok)throw new CommercialUnavailable();const d=await res.json() as Doc;if(d.name!==root+'/'+path||!d.updateTime)throw new CommercialUnavailable();return d;};
 const path=(r:string)=>{if(!/^[a-zA-Z0-9_-]{1,128}$/.test(r))throw new Error('Invalid restaurant');return '_proPurchaseLedger/'+r;};
 const decode=(d:Doc|null):LedgerState=>{
  if(!d)return {suppliers:[],purchases:[],payments:[]};
  const raw=d.fields?.payload?.stringValue;if(typeof raw!=='string')throw new CommercialUnavailable();
  const state=JSON.parse(raw) as LedgerState;
  if(!Array.isArray(state.suppliers)||!Array.isArray(state.purchases)||!Array.isArray(state.payments))throw new CommercialUnavailable();
  return state;
 };
 return {
  async list(r:string){return decode(await read(path(r)));},
  async mutate(r:string,raw:unknown){
   const p=path(r);
   for(let i=0;i<3;i++){
    const [old,billing]=await Promise.all([read(p),read('_platformCommercialV2/config/restaurants/'+r)]);
    const expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
    if(!billing||billing.fields?.proRevoked?.booleanValue!==false||!Number.isFinite(expiry)||expiry<=Date.now())return {status:'expired' as const};
    const current=decode(old);
    const restore=raw&&typeof raw==='object'&&(raw as {kind?:unknown}).kind==='restore';
    const merged=restore?mergePurchaseBackup(current,(raw as {backup?:unknown}).backup,r):null;
    const result=restore?(merged?{state:merged,duplicate:JSON.stringify(merged)===JSON.stringify(current)}:null):applyLedgerAction(current,raw);if(!result)return {status:'invalid' as const};
    if(result.duplicate)return {status:'ok' as const,state:result.state};
    const payload=JSON.stringify(result.state);
    // Bounded below the Firestore document limit. Never silently truncate.
    if(Buffer.byteLength(payload,'utf8')>750000)return {status:'capacity' as const};
    const writes=[{verify:billing.name,currentDocument:{updateTime:billing.updateTime}},{update:{name:root+'/'+p,fields:{payload:{stringValue:payload}}},currentDocument:old?{updateTime:old.updateTime}:{exists:false}}];
    if(expiry<=Date.now())return {status:'expired' as const};
    const res=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
    if(res.ok)return {status:'ok' as const,state:result.state};
    const err=await res.json().catch(()=>({}));if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
   }
   return {status:'conflict' as const};
  }
 };
}
