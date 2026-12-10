import {applyMenuOfferAction,validateMenuOffer,quoteOrderMenuOffer,type MenuOfferRecord} from '../src/utils/menuOffers.ts';
import {CommercialUnavailable} from './commercialRepository.ts';
import type {OrderRecord} from '../src/types/models';
type Field={stringValue?:string;integerValue?:string;booleanValue?:boolean;doubleValue?:number;arrayValue?:{values?:Field[]};mapValue?:{fields?:Record<string,Field>};nullValue?:null};
type Doc={name:string;updateTime:string;fields?:Record<string,Field>};
function fieldValue(f:Field):unknown{
 if(typeof f.stringValue==='string')return f.stringValue;
 if(typeof f.booleanValue==='boolean')return f.booleanValue;
 if(f.integerValue!==undefined)return Number(f.integerValue);
 if(f.doubleValue!==undefined)return f.doubleValue;
 if(f.arrayValue)return (f.arrayValue.values??[]).map(fieldValue);
 if(f.mapValue)return unpack(f.mapValue.fields);
 return null;
}
const unpack=(fields:Record<string,Field>={})=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,fieldValue(v)]));
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);

export function createMenuOfferRepository(project:string,database:string,token:()=>Promise<string>,request:typeof fetch=fetch){
 if(!/^[a-z][a-z0-9-]+$/.test(project)||! /^(\(default\)|[a-zA-Z0-9_-]+)$/.test(database))throw new Error('Invalid Firestore destination');
 const root='projects/'+project+'/databases/'+database+'/documents',url='https://firestore.googleapis.com/v1/'+root;
 const call=async(path:string,init:RequestInit={})=>{try{return await request(url+path,{...init,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'}});}catch{throw new CommercialUnavailable();}};
 const read=async(path:string):Promise<Doc|null>=>{const response=await call('/'+path);if(response.status===404)return null;if(!response.ok)throw new CommercialUnavailable();const doc=await response.json() as Doc;if(doc.name!==root+'/'+path||!doc.updateTime)throw new CommercialUnavailable();return doc;};
 const path=(r:string)=>{if(!/^[a-zA-Z0-9_-]{1,128}$/.test(r))throw new Error('Invalid restaurant');return '_proMenuOffers/'+r;};
 const decode=(doc:Doc|null):MenuOfferRecord[]=>{
  if(!doc)return [];
  try{
   const value=JSON.parse(doc.fields?.payload?.stringValue??'null');
   if(value?.schemaVersion!==1||!Array.isArray(value.records)||value.records.length>100)throw new Error();
   const seen=new Set<string>();
   return value.records.map((r:MenuOfferRecord)=>{const offer=validateMenuOffer(r?.offer);if(!offer||seen.has(offer.id)||!Number.isSafeInteger(r.revision)||r.revision<1||r.revision>1000000)throw new Error();seen.add(offer.id);return {offer,revision:r.revision};});
  }catch{throw new CommercialUnavailable();}
 };
 return {
  async list(r:string){return decode(await read(path(r)));},
  // Advisory quote only. Reads canonical Firestore data, never client-supplied prices.
  async quote(r:string,orderId:string,offerId:string){
   if(!validId(orderId)||!validId(offerId))return {status:'invalid' as const};
   const [offerDoc,orderDoc,billing]=await Promise.all([read(path(r)),read('restaurants/'+r+'/orders/'+orderId),read('_platformCommercialV2/config/restaurants/'+r)]);
   const expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
   if(!billing||billing.fields?.proRevoked?.booleanValue!==false||!Number.isSafeInteger(expiry)||expiry<=Date.now())return {status:'expired' as const};
   const record=decode(offerDoc).find(x=>x.offer.id===offerId);
   if(!record||!orderDoc)return {status:'invalid' as const};
   const order=unpack(orderDoc.fields) as unknown as OrderRecord;
   if(order.id!==orderId||order.restaurantId!==r||!Array.isArray(order.items))return {status:'invalid' as const};
   const products=await Promise.all(record.offer.requirements.map(req=>read('restaurants/'+r+'/products/'+req.productId)));
   const available=new Set<string>();
   products.forEach((doc,i)=>{if(!doc)return;const product=unpack(doc.fields),expected=record.offer.requirements[i].productId;if(product.id===expected&&product.restaurantId===r&&product.deleted===false&&product.available===true)available.add(expected);});
   const quote=quoteOrderMenuOffer({record,order,restaurantId:r,nowMs:Date.now(),proExpiresAtMs:expiry,proVerified:true,availableProductIds:available});
   return quote?{status:'ok' as const,quote}:{status:'invalid' as const};
  },
  async mutate(r:string,raw:unknown){
   const p=path(r);
   for(let i=0;i<3;i++){
    const [old,billing]=await Promise.all([read(p),read('_platformCommercialV2/config/restaurants/'+r)]);
    const expiry=Number(billing?.fields?.proExpiresAtMs?.integerValue);
    if(!billing||billing.fields?.proRevoked?.booleanValue!==false||!Number.isSafeInteger(expiry)||expiry<=Date.now())return {status:'expired' as const};
    const result=applyMenuOfferAction(decode(old),raw);
    if(!result)return {status:'invalid' as const};
    if(expiry<=Date.now())return {status:'expired' as const};
    if(result.duplicate)return {status:'ok' as const,records:result.records};
    const payload=JSON.stringify({schemaVersion:1,records:result.records});
    if(Buffer.byteLength(payload,'utf8')>750000)return {status:'capacity' as const};
    const writes=[{verify:billing.name,currentDocument:{updateTime:billing.updateTime}},{update:{name:root+'/'+p,fields:{payload:{stringValue:payload}}},currentDocument:old?{updateTime:old.updateTime}:{exists:false}}];
    const response=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
    if(response.ok)return {status:'ok' as const,records:result.records};
    const err=await response.json().catch(()=>({}));if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(err?.error?.status))throw new CommercialUnavailable();
   }
   return {status:'conflict' as const};
  }
 };
}
