import { calculateOrderTotals } from '../src/utils/currency.ts';
import type { OrderItem, OrderRecord } from '../src/types/models';
import { createHash } from 'node:crypto';
import { CommercialUnavailable } from './commercialRepository.ts';
import { generateMenuToken, hashMenuToken, qrTokenPattern, validateQRRequest, type QRRequestLine } from './publicMenuPolicy.ts';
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
const encode=(v:unknown):Field=>{
 if(v===null)return {nullValue:null};
 if(typeof v==='string')return {stringValue:v};
 if(typeof v==='boolean')return {booleanValue:v};
 if(typeof v==='number'&&Number.isFinite(v))return Number.isSafeInteger(v)?{integerValue:String(v)}:{doubleValue:v};
 if(Array.isArray(v))return {arrayValue:{values:v.map(encode)}};
 if(v&&typeof v==='object')return {mapValue:{fields:Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined).map(([k,x])=>[k,encode(x)]))}};
 throw new CommercialUnavailable();
};
const fields=(f:Record<string,Field>={})=>Object.fromEntries(Object.entries(f).map(([k,v])=>[k,decode(v)]));
const tableKey=(r:string,t:string)=>createHash('sha256').update(checked(r)+'/'+checked(t)).digest('hex');
export type QRRequest={id:string;restaurantId:string;tableId:string;tableName:string;lines:QRRequestLine[];createdAtMs:number;status:'pending'|'handled'|'rejected';orderId?:string;kind?:'order'|'call'};
type QRRecord={restaurantId:string;tableId:string;token:string;enabled:boolean};
export interface PublicMenuRepository {
 getLink(restaurantId:string,tableId:string):Promise<QRRecord|null>;
 changeLink(restaurantId:string,tableId:string,action:'enable'|'disable'|'rotate'):Promise<QRRecord|null>;
 resolve(token:string):Promise<QRRecord|null>;
 restaurant(id:string):Promise<RestaurantConfig|null>;
 table(r:string,t:string):Promise<TableNode|null>;
 products(r:string):Promise<MenuProduct[]>;
 ordering?(r:string):Promise<boolean>;
 setOrdering?(r:string,enabled:boolean):Promise<void>;
 submit?(link:QRRecord,requestId:string,raw:unknown):Promise<'created'|'duplicate'|'unavailable'|'invalid'>;
 inbox?(r:string):Promise<QRRequest[]>;
 resolveRequest?(r:string,id:string,status:'handled'|'rejected'):Promise<boolean>;
 acceptRequest?(r:string,id:string,expectedOrderId?:string):Promise<string|null>;
 callWaiter?(link:QRRecord):Promise<'created'|'duplicate'|'unavailable'>;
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
 const configPath=(r:string)=>'_publicMenuConfig/'+checked(r);
 const requestPath=(r:string,id:string)=>'restaurants/'+checked(r)+'/qrRequests/'+checked(id);
 const parseRequest=(d:Doc,r:string):QRRequest=>{
  const f=fields(d.fields);
  if(f.restaurantId!==r||typeof f.payload!=='string')throw new CommercialUnavailable();
  const value=JSON.parse(f.payload) as QRRequest;
  if(value.restaurantId!==r||d.name!==root+'/'+requestPath(r,value.id)||!['pending','handled','rejected'].includes(String(f.status)))throw new CommercialUnavailable();
  return {...value,status:f.status as QRRequest['status']};
 };
 const resolutionSignal=(r:string)=>({update:{name:root+'/restaurants/'+checked(r)+'/qrSignals/inbox',fields:{eventId:str(generateMenuToken()),kind:str('resolved')}},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}]});
 const commit=async(writes:unknown[])=>{
  const res=await call(':commit',{method:'POST',body:JSON.stringify({writes})});
  if(res.ok)return true;
  const error=await res.json().catch(()=>({}));
  if(['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(error?.error?.status))return false;
  throw new CommercialUnavailable();
 };
 return {
  async ordering(r){return fields((await read(configPath(r)))?.fields).enabled===true;},
  async setOrdering(r,enabled){
   const p=configPath(r);
   for(let i=0;i<3;i++){const old=await read(p);if(await commit([update(p,{enabled:{booleanValue:enabled}},old)]))return;}
   throw new CommercialUnavailable();
  },
  async submit(link,requestId,raw){
   const r=link.restaurantId,t=link.tableId;
   const id=createHash('sha256').update(r+'/'+t+'/'+requestId).digest('hex');
   const p=requestPath(r,id);
   const previous=await read(p);if(previous)return 'duplicate';
   const config=await read(configPath(r)),qr=await read(linkPath(r,t)),table=await read('restaurants/'+checked(r)+'/tables/'+checked(t));
   // A verified billing document, QR, table and switch must stay unchanged until commit.
   const billing=await read('_platformCommercialV2/config/restaurants/'+checked(r));
   const b=fields(billing?.fields),tf=fields(table?.fields),current=parseLink(qr,r,t);
   if(!config||fields(config.fields).enabled!==true||!current?.enabled||current.token!==link.token||!table||tf.restaurantId!==r||tf.id!==t||tf.kind!=='table'||tf.deleted!==false||!((tf.status==='available'&&!tf.currentOrderId)||(typeof tf.currentOrderId==='string'&&idPattern.test(tf.currentOrderId)&&['occupied','preparing','ready'].includes(String(tf.status))))||!billing||b.proRevoked!==false||typeof b.proExpiresAtMs!=='number'||b.proExpiresAtMs<=Date.now())return 'unavailable';
   if(!Array.isArray(raw)||raw.length<1||raw.length>20)return 'invalid';
   const ids=[...new Set(raw.map(v=>v?.productId))];if(ids.some(id=>typeof id!=='string'||!idPattern.test(id)))return 'invalid';
   const docs=await Promise.all(ids.map(id=>read('restaurants/'+r+'/products/'+id)));
   if(docs.some(d=>!d))return 'invalid';
   const products=docs.map(d=>fields(d!.fields) as unknown as MenuProduct);
   const lines=validateQRRequest(raw,products,r);if(!lines)return 'invalid';
   const record:QRRequest={id,restaurantId:r,tableId:t,tableName:String(tf.name),...(typeof tf.currentOrderId==='string'&&tf.currentOrderId?{orderId:tf.currentOrderId}:{}),lines,createdAtMs:Date.now(),status:'pending'};
   const liveOrder=record.orderId?await read('restaurants/'+r+'/orders/'+checked(record.orderId)):null;
   const orderFields=fields(liveOrder?.fields);
   if(record.orderId&&(!liveOrder||orderFields.restaurantId!==r||orderFields.tableId!==t||orderFields.id!==tf.currentOrderId||!['open','pending','preparing','ready','delivered'].includes(String(orderFields.status))||orderFields.paidAmount!==0||!Array.isArray(orderFields.payments)||orderFields.payments.length))return 'unavailable';
   const checks=[config,qr!,table,billing,...(liveOrder?[liveOrder]:[]),...docs.map(d=>d!)].map(d=>({verify:d.name,currentDocument:{updateTime:d.updateTime}}));
   // A short per-table lease limits abuse across server instances; no client can alter it.
   const leasePath='_publicMenuRequestLimits/'+tableKey(r,t),lease=await read(leasePath);
   const last=fields(lease?.fields).lastAtMs;
   if(typeof last==='number'&&Date.now()-last<10000)return 'unavailable';
   const signalPath='restaurants/'+r+'/qrSignals/inbox';
   const signalWrite={update:{name:root+'/'+signalPath,fields:{eventId:str(id),kind:str('new')}},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}]};
   const writes=[...checks,signalWrite,update(leasePath,{lastAtMs:{integerValue:String(Date.now())}},lease),update(p,{restaurantId:str(r),status:str('pending'),payload:str(JSON.stringify(record)),createdAtMs:{integerValue:String(record.createdAtMs)}},null)];
   if(b.proExpiresAtMs<=Date.now())return 'unavailable';
   if(await commit(writes))return 'created';
   return await read(p)?'duplicate':'unavailable';
  },
  async callWaiter(link){
   const r=link.restaurantId,t=link.tableId;
   const qr=await read(linkPath(r,t)),table=await read('restaurants/'+checked(r)+'/tables/'+checked(t)),billing=await read('_platformCommercialV2/config/restaurants/'+r);
   const current=parseLink(qr,r,t),tf=fields(table?.fields),b=fields(billing?.fields);
   if(!qr||!table||!billing||!current?.enabled||current.token!==link.token||tf.restaurantId!==r||tf.id!==t||tf.kind!=='table'||tf.deleted!==false||tf.status==='out_of_service'||b.proRevoked!==false||typeof b.proExpiresAtMs!=='number'||b.proExpiresAtMs<=Date.now())return 'unavailable';
   const p=requestPath(r,'call_'+tableKey(r,t)),old=await read(p),prior=old?parseRequest(old,r):null;
   if(prior&&(prior.status==='pending'||Date.now()-prior.createdAtMs<60000))return 'duplicate';
   const id='call_'+tableKey(r,t);
   const record:QRRequest={id,restaurantId:r,tableId:t,tableName:String(tf.name),kind:'call',lines:[],createdAtMs:Date.now(),status:'pending'};
   const checks=[qr,table,billing].map(d=>({verify:d.name,currentDocument:{updateTime:d.updateTime}}));
   const signal={update:{name:root+'/restaurants/'+r+'/qrSignals/inbox',fields:{eventId:str(generateMenuToken()),kind:str('new')}},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}]};
   if(b.proExpiresAtMs<=Date.now())return 'unavailable';
   if(await commit([...checks,signal,update(p,{restaurantId:str(r),status:str('pending'),payload:str(JSON.stringify(record)),createdAtMs:{integerValue:String(record.createdAtMs)}},old)]))return 'created';
   const latest=await read(p);return latest&&parseRequest(latest,r).status==='pending'?'duplicate':'unavailable';
  },
  async inbox(r){
   const res=await call('/restaurants/'+checked(r)+':runQuery',{method:'POST',body:JSON.stringify({structuredQuery:{from:[{collectionId:'qrRequests'}],where:{fieldFilter:{field:{fieldPath:'status'},op:'EQUAL',value:{stringValue:'pending'}}},limit:100}})});
   if(!res.ok)throw new CommercialUnavailable();
   const rows=await res.json() as {document?:Doc}[];
   return rows.flatMap(row=>row.document?[parseRequest(row.document,r)]:[]).sort((a,b)=>a.createdAtMs-b.createdAtMs);
  },
  async acceptRequest(r,id,expectedOrderId){
   const p=requestPath(r,id);
   for(let retry=0;retry<3;retry++){
    const old=await read(p);if(!old)return null;
    const record=parseRequest(old,r);
    if(record.kind==='call')return null;
    if(record.status==='handled')return record.orderId??null;
    if(record.status!=='pending'||Date.now()-record.createdAtMs>(record.orderId?2*3600000:15*60000))return null;
    const orderId=record.orderId??expectedOrderId;
    if(!orderId||!idPattern.test(orderId)||(expectedOrderId&&expectedOrderId!==orderId))return null;
    const table=await read('restaurants/'+checked(r)+'/tables/'+checked(record.tableId));
    const order=await read('restaurants/'+r+'/orders/'+checked(orderId));
    const restaurant=await read('restaurants/'+r);
    const billing=await read('_platformCommercialV2/config/restaurants/'+r);
    const t=fields(table?.fields),o=fields(order?.fields) as unknown as OrderRecord,config=fields(restaurant?.fields),b=fields(billing?.fields);
    if(!table||!order||!restaurant||!billing||t.restaurantId!==r||t.deleted!==false||t.kind!=='table'||t.currentOrderId!==orderId||!['occupied','preparing','ready'].includes(String(t.status))||o.restaurantId!==r||o.id!==orderId||o.tableId!==record.tableId||!['open','pending','preparing','ready','delivered'].includes(o.status)||o.paidAmount!==0||!Array.isArray(o.payments)||o.payments.length||!Array.isArray(o.items)||!Number.isSafeInteger(o.version)||b.proRevoked!==false||typeof b.proExpiresAtMs!=='number'||b.proExpiresAtMs<=Date.now())return null;
    // Never append lines to a frozen promotional basket through the QR bypass.
    if(o.appliedMenuOffer)return null;
    if(!record.orderId&&(!Number.isFinite(o.openedAtMs)||o.openedAtMs<record.createdAtMs-120000))return null;
    const additions:OrderItem[]=record.lines.map((l,i)=>({itemId:'qr_'+record.id+'_'+i,productId:l.productId,productName:l.productName,quantity:l.quantity,unitPrice:l.unitPrice,variantPrice:l.variantPrice,...(l.variantName?{variantName:l.variantName}:{}),addons:l.addons,notes:l.notes,batchNumber:0,kitchenStatus:'draft'}));
    const existing=new Set(o.items.map(i=>i.itemId));
    if(additions.some(i=>existing.has(i.itemId))||o.items.length+additions.length>100)return null;
    const items=[...o.items,...additions];
    const totals=calculateOrderTotals({items,discount:o.discount,taxRate:Number(config.taxRate),incRate:Number(config.incRate),tipAmount:o.tip});
    if(totals.subtotal>500000000||totals.tax>totals.subtotal||totals.total>600000000)return null;
    const patch={items,...totals,version:o.version+1};
    const updatedFields=Object.fromEntries(Object.entries(patch).map(([k,v])=>[k,encode(v)]));
    const checks=[table,restaurant,billing].map(d=>({verify:d.name,currentDocument:{updateTime:d.updateTime}}));
    const writes=[...checks,resolutionSignal(r),{update:{name:order.name,fields:updatedFields},updateMask:{fieldPaths:Object.keys(updatedFields)},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}],currentDocument:{updateTime:order.updateTime}},update(p,{restaurantId:str(r),status:str('handled'),payload:str(JSON.stringify({...record,orderId,status:'handled'})),createdAtMs:{integerValue:String(record.createdAtMs)}},old)];
    if(b.proExpiresAtMs<=Date.now())return null;
    if(await commit(writes))return orderId;
   }
   return null;
  },
  async resolveRequest(r,id,status){
   const p=requestPath(r,id),old=await read(p);if(!old)return false;
   const record=parseRequest(old,r);if(record.status===status)return true;if(record.status!=='pending')return false;
   return commit([resolutionSignal(r),update(p,{restaurantId:str(r),status:str(status),payload:str(JSON.stringify({...record,status})),createdAtMs:{integerValue:String(record.createdAtMs)}},old)]);
  },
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
