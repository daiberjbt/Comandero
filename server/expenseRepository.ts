import {applyExpenseAction,mergeExpenseBackup,validateExpense,type ExpenseEntry} from '../src/utils/expenseLedger.ts';
import {CommercialUnavailable} from './commercialRepository.ts';
type Doc={name:string;updateTime:string;fields?:Record<string,{stringValue?:string;integerValue?:string;booleanValue?:boolean}>};
export function createExpenseRepository(project:string,database:string,token:()=>Promise<string>,request:typeof fetch=fetch){
 if(!/^[a-z][a-z0-9-]+$/.test(project)||! /^(\(default\)|[a-zA-Z0-9_-]+)$/.test(database))throw new Error('Invalid Firestore destination');
 const root='projects/'+project+'/databases/'+database+'/documents',url='https://firestore.googleapis.com/v1/'+root;
 const call=async(path:string,init:RequestInit={})=>{try{return await request(url+path,{...init,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'}});}catch{throw new CommercialUnavailable();}};
 const read=async(path:string):Promise<Doc|null>=>{const res=await call('/'+path);if(res.status===404)return null;if(!res.ok)throw new CommercialUnavailable();const d=await res.json() as Doc;if(d.name!==root+'/'+path||!d.updateTime)throw new CommercialUnavailable();return d;};
 const path=(r:string,m:string)=>{if(!/^[a-zA-Z0-9_-]{1,128}$/.test(r)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(m))throw new Error('Invalid expense scope');return '_proExpenseLedger/'+r+'/months/'+m;};
 const decode=(doc:Doc|null,month:string):ExpenseEntry[]=>{
  if(!doc)return [];
  try{
   const raw=JSON.parse(doc.fields?.payload?.stringValue??'null');
   if(raw?.schemaVersion!==1||!Array.isArray(raw.entries)||raw.entries.length>1000)throw new Error();
   const seen=new Set<string>();
   return raw.entries.map((e:ExpenseEntry)=>{const entry=validateExpense(e);if(!entry||entry.date.slice(0,7)!==month||seen.has(entry.id)||(e.voided!==undefined&&e.voided!==true))throw new Error();seen.add(entry.id);return {...entry,...(e.voided?{voided:true as const}:{})};});
  }catch{throw new CommercialUnavailable();}
 };
 return {
  async list(r:string,month:string){return decode(await read(path(r,month)),month);},
  async mutate(r:string,month:string,raw:unknown){
   const p=path(r,month);
   for(let i=0;i<3;i++){
    const [old,billing]=await Promise.all([read(p),read('_platformCommercialV2/config/restaurants/'+r)]);
    const expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
    if(!billing||billing.fields?.proRevoked?.booleanValue!==false||!Number.isSafeInteger(expiry)||expiry<=Date.now())return {status:'expired' as const};
    const entries=decode(old,month);
    const restore=raw&&typeof raw==='object'&&(raw as {kind?:unknown}).kind==='restore';
    const result=restore?mergeExpenseBackup(entries,(raw as {backup?:unknown}).backup,r,month):applyExpenseAction(entries,raw,month);
    if(!result)return {status:'invalid' as const};
    if(expiry<=Date.now())return {status:'expired' as const};
    if(result.duplicate)return {status:'ok' as const,entries:result.entries};
    const payload=JSON.stringify({schemaVersion:1,entries:result.entries});
    if(Buffer.byteLength(payload,'utf8')>750000)return {status:'capacity' as const};
    const writes=[{verify:billing.name,currentDocument:{updateTime:billing.updateTime}},{update:{name:root+'/'+p,fields:{payload:{stringValue:payload}}},currentDocument:old?{updateTime:old.updateTime}:{exists:false}}];
    const response=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
    if(response.ok)return {status:'ok' as const,entries:result.entries};
    const err=await response.json().catch(()=>({}));
    if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
   }
   return {status:'conflict' as const};
  }
 };
}
