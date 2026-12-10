import { createHash } from 'node:crypto';
import { CommercialUnavailable } from './commercialRepository.ts';
import { generateMenuToken, hashMenuToken, qrTokenPattern } from './publicMenuPolicy.ts';
import type { MenuProduct, RestaurantConfig, TableNode } from '../src/types/models';

type Field = {stringValue?:string;booleanValue?:boolean;integerValue?:string;doubleValue?:number;arrayValue?:{values?:Field[]};mapValue?:{fields?:Record<string,Field>};nullValue?:null};
type Doc = {name:string;updateTime?:string;fields?:Record<string,Field>};
const idPattern=/^[a-zA-Z0-9_-]{1,128}$/;
const checked=(id:string)=>{if(!idPattern.test(id))throw new Error('Invalid ID');return id;};
const decode=(f:Field):unknown=>{
 if(typeof f.stringValue==='string')return f.stringValue;
 if(typeof f.booleanValue==='boolean')return f.booleanValue;
 if(f.integerValue!==undefined)return Number(f.integerValue);
 if(f.doubleValue!==undefined)return f.doubleValue;
 if(f.arrayValue)return (f.arrayValue.values??[]).map(decode);
 if(f.mapValue)return fields(f.mapValue.fields);
 return null;
};
const fields=(f:Record<string,Field>={})=>Object.fromEntries(Object.entries(f).map(([k,v])=>[k,decode(v)]));
const tableKey=(r:string,t:string)=>createHash('sha256').update(checked(r)+'/'+checked(t)).digest('hex');
type QRRecord={restaurantId:string;tableId:string;token:string;enabled:boolean};
export interface PublicMenuRepository {
 getLink(restaurantId:string,tableId:string):Promise<QRRecord|null>;
 changeLink(restaurantId:string,tableId:string,action:'enable'|'disable'|'rotate'):Promise<QRRecord|null>;
 resolve(token:string):Promise<QRRecord|null>;
 restaurant(id:string):Promise<RestaurantConfig|null>;
 table(r:string,t:string):Promise<TableNode|null>;
 products(r:string):Promise<MenuProduct[]>;
}
export function createPublicMenuRepository(project:string,database:string,token:()=>Promise<string>,request:typeof fetch=fetch):PublicMenuRepository{
 if(!/^[a-z][a-z0-9-]+$/.test(project)||! /^(\(default\)|[a-zA-Z0-9_-]+)$/.test(database))throw new Error('Invalid Firestore destination');
 const root='projects/'+project+'/databases/'+database+'/documents';
 const url='https://firestore.googleapis.com/v1/'+root;
 const call=async(suffix:string,init:RequestInit={})=>{
  try{return await request(url+suffix,{...init,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+await token(),'Content-Type':'application/json'}});}catch{throw new CommercialUnavailable();}
 };
 const read=async(p:string):Promise<Doc|null>=>{
  const res=await call('/'+p);
  if(res.status===404)return null;
  if(!res.ok)throw new CommercialUnavailable();
  const d=await res.json() as Doc;
  if(d.name!==root+'/'+p||!d.updateTime||!d.fields)throw new CommercialUnavailable();
  return d;
 };
 const linkPath=(r:string,t:string)=>'_publicMenuTables/'+tableKey(r,t);
 const tokenPath=(hash:string)=>'_publicMenuTokens/'+hash;
 const parseLink=(d:Doc|null,r:string,t:string):QRRecord|null=>{
  if(!d)return null;
  const f=fields(d.fields);
  if(f.restaurantId!==r||f.tableId!==t||typeof f.token!=='string'||!qrTokenPattern.test(f.token)||typeof f.enabled!=='boolean')throw new CommercialUnavailable();
  return {restaurantId:r,tableId:t,token:f.token,enabled:f.enabled};
 };
 const update=(p:string,f:Record<string,Field>,old:Doc|null)=>({update:{name:root+'/'+p,fields:f},currentDocument:old?{updateTime:old.updateTime}:{exists:false}});
 const str=(s:string)=>({stringValue:s});
 const catalogCache=new Map<string,{expires:number;products:MenuProduct[]}>();
 const pending=new Map<string,Promise<MenuProduct[]>>();
 async function loadProducts(r:string):Promise<MenuProduct[]>{
  const res=await call('/restaurants/'+checked(r)+':runQuery',{method:'POST',body:JSON.stringify({structuredQuery:{from:[{collectionId:'products'}],where:{fieldFilter:{field:{fieldPath:'available'},op:'EQUAL',value:{booleanValue:true}}},limit:501}})});
  if(!res.ok)throw new CommercialUnavailable();
  const rows=await res.json() as Array<{document?:Doc}>;
  if(!Array.isArray(rows))throw new CommercialUnavailable();
  const docs=rows.flatMap(row=>row.document?[row.document]:[]);
  if(docs.length>500)throw new CommercialUnavailable();
  return docs.map(d=>{if(!d.name.startsWith(root+'/restaurants/'+r+'/products/'))throw new CommercialUnavailable();return fields(d.fields) as unknown as MenuProduct;});
 }
 return {
  async getLink(r,t){return parseLink(await read(linkPath(r,t)),r,t);},
  async changeLink(r,t,action){
   const p=linkPath(r,t);
   for(let retry=0;retry<3;retry++){
    const old=await read(p),previous=parseLink(old,r,t);
    if(action==='disable'&&!previous)return null;
    if(action==='enable'&&previous?.enabled)return previous;
    const next:QRRecord={restaurantId:r,tableId:t,token:action==='rotate'||!previous?generateMenuToken():previous.token,enabled:action!=='disable'};
    const hash=hashMenuToken(next.token);
    const writes:unknown[]=[update(p,{restaurantId:str(r),tableId:str(t),token:str(next.token),enabled:{booleanValue:next.enabled}},old)];
    if(!previous||next.token!==previous.token){
     writes.push(update(tokenPath(hash),{restaurantId:str(r),tableId:str(t)},null));
     if(previous)writes.push({delete:root+'/'+tokenPath(hashMenuToken(previous.token)),currentDocument:{exists:true}});
    }
    const res=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
    if(res.ok)return next;
    const error=await res.json().catch(()=>({}));
    if(!['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(error?.error?.status))throw new CommercialUnavailable();
   }
   throw new CommercialUnavailable();
  },
  async resolve(raw){
   if(!qrTokenPattern.test(raw))return null;
   const lookup=await read(tokenPath(hashMenuToken(raw)));
   if(!lookup)return null;
   const f=fields(lookup.fields);
   if(typeof f.restaurantId!=='string'||typeof f.tableId!=='string'||!idPattern.test(f.restaurantId)||!idPattern.test(f.tableId))return null;
   const link=parseLink(await read(linkPath(f.restaurantId,f.tableId)),f.restaurantId,f.tableId);
   return link?.enabled&&link.token===raw?link:null;
  },
  async restaurant(id){const d=await read('restaurants/'+checked(id));return d?fields(d.fields) as unknown as RestaurantConfig:null;},
  async table(r,t){const d=await read('restaurants/'+checked(r)+'/tables/'+checked(t));return d?fields(d.fields) as unknown as TableNode:null;},
  async products(r){
   const now=Date.now(),cached=catalogCache.get(r);
   if(cached&&cached.expires>now)return cached.products;
   const existing=pending.get(r);if(existing)return existing;
   const work=loadProducts(r).then(products=>{
    for(const [key,value] of catalogCache)if(value.expires<=Date.now())catalogCache.delete(key);
    if(catalogCache.size<100)catalogCache.set(r,{expires:Date.now()+20000,products});
    return products;
   }).finally(()=>pending.delete(r));
   pending.set(r,work);return work;
  }
 };
}
