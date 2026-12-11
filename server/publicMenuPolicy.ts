import {qrThumbnailDataUrl} from '../src/utils/qrThumbnail.ts';
import {isMenuOfferActive,validateMenuOffer,type MenuOfferRecord} from '../src/utils/menuOffers.ts';
import { randomBytes, createHash } from 'node:crypto';
import type { MenuProduct, RestaurantConfig, TableNode } from '../src/types/models';

export function hasPublicMenuPro(billing: { proRevoked: boolean; proExpiresAtMs: number | null } | undefined, now = Date.now()): boolean {
  return !!billing && billing.proRevoked === false && typeof billing.proExpiresAtMs === 'number' && Number.isFinite(billing.proExpiresAtMs) && billing.proExpiresAtMs > now;
}
export const qrTokenPattern = /^[a-f0-9]{64}$/;
export function generateMenuToken(): string { return randomBytes(32).toString('hex'); }
export function hashMenuToken(token: string): string {
  if (!qrTokenPattern.test(token)) throw new Error('Invalid menu token');
  return createHash('sha256').update(token).digest('hex');
}
function safeImage(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
}
export function projectPublicMenu(restaurant: RestaurantConfig, table: TableNode, products: MenuProduct[], orderingEnabled: boolean) {
  if (table.restaurantId !== restaurant.id || table.deleted || table.kind !== 'table' || table.status === 'out_of_service') throw new Error('Menu unavailable');
  const options = (items: MenuProduct['variants']) => items.filter(o => Number.isSafeInteger(o.extraPrice) && o.extraPrice >= 0).map(o => ({id:o.id,name:o.name,extraPrice:o.extraPrice}));
  return {
    restaurantName: restaurant.name, tableName: table.name, currency: restaurant.currency,
    orderingEnabled: orderingEnabled === true,
    categories: restaurant.categories.map(c => ({id:c.id,name:c.name})),
    products: products.filter(p => p.restaurantId === restaurant.id && !p.deleted && p.available && Number.isSafeInteger(p.price) && p.price >= 0).map(p => ({
      id:p.id,name:p.name,description:p.description,categoryId:p.categoryId,price:p.price,
      variants:options(p.variants),addons:options(p.addons),imageUrl:qrThumbnailDataUrl(p.qrThumbnailJpeg)||safeImage(p.imageUrl)
    }))
  };
}

export interface QRRequestLine { productId:string; productName:string; quantity:number; variantId?:string; variantName?:string; unitPrice:number; variantPrice:number; addons:{id:string;name:string;extraPrice:number}[]; notes:string }
export function validateQRRequest(raw:unknown,products:MenuProduct[],restaurantId:string):QRRequestLine[]|null {
 if(!Array.isArray(raw)||raw.length<1||raw.length>20)return null;
 const result:QRRequestLine[]=[];let count=0,total=0;
 for(const line of raw){
  if(!line||typeof line!=='object'||typeof line.productId!=='string'||!Number.isSafeInteger(line.quantity)||line.quantity<1||line.quantity>10||typeof line.notes!=='string'||line.notes.length>200||!Array.isArray(line.addonIds)||line.addonIds.length>10||new Set(line.addonIds).size!==line.addonIds.length)return null;
  const p=products.find(p=>p.id===line.productId&&p.restaurantId===restaurantId&&p.available===true&&!p.deleted);
  if(!p||!Number.isSafeInteger(p.price)||p.price<0)return null;
  const variant=line.variantId? p.variants.find(v=>v.id===line.variantId):undefined;
  if((line.variantId&&!variant)||(p.variants.length&&!variant))return null;
  const addons=(line.addonIds as unknown[]).map((id:unknown)=>p.addons.find(a=>a.id===id));
  if(addons.some(a=>!a||!Number.isSafeInteger(a.extraPrice)||a.extraPrice<0)|| (variant&&(!Number.isSafeInteger(variant.extraPrice)||variant.extraPrice<0)))return null;
  const extra=addons.map(a=>({id:a!.id,name:a!.name,extraPrice:a!.extraPrice}));
  count+=line.quantity;total+=line.quantity*(p.price+(variant?.extraPrice??0)+extra.reduce((n,a)=>n+a.extraPrice,0));
  if(count>40||!Number.isSafeInteger(total)||total>10000000)return null;
  result.push({productId:p.id,productName:p.name,quantity:line.quantity,...(variant?{variantId:variant.id,variantName:variant.name}:{}),unitPrice:p.price,variantPrice:variant?.extraPrice??0,addons:extra,notes:line.notes.trim()});
 }
 return result;
}

/** Public projection deliberately omits internal offer revisions, IDs, tenant and license data.
 * Only current offers whose required products are actually displayed are included. */
export function projectPublicOffers(records:readonly MenuOfferRecord[],products:MenuProduct[],restaurantId:string,proExpiresAtMs:number|null,now=Date.now()){
 const available=new Map(products.filter(p=>p.restaurantId===restaurantId&&p.available===true&&!p.deleted&&Number.isSafeInteger(p.price)&&p.price>=0).map(p=>[p.id,p]));
 return records.flatMap(record=>{
  const offer=validateMenuOffer(record.offer);
  if(!offer||!isMenuOfferActive(offer,now,proExpiresAtMs,true)||!offer.requirements.every(req=>available.has(req.productId)))return [];
  const base=offer.requirements.reduce((sum,req)=>sum+available.get(req.productId)!.price*req.quantity,0);
  if(!Number.isSafeInteger(base)||base<=0)return [];
  const savings=offer.benefit.kind==='percent'?Math.floor(base*offer.benefit.basisPoints/10000):offer.benefit.kind==='fixed'?Math.min(base,offer.benefit.amountCop):Math.max(0,base-offer.benefit.priceCop);
  if(savings<=0)return [];
  return [{name:offer.name,requirements:offer.requirements.map(req=>({productId:req.productId,name:available.get(req.productId)!.name,quantity:req.quantity})),baseCop:base,savingsCop:savings,priceCop:base-savings}];
 }).slice(0,100);
}
