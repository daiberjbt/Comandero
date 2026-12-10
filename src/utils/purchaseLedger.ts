// Purchase ledger domain. No mutation of cash, orders or existing catalog.
export type PurchaseCategory='food'|'drinks'|'supplies'|'other';
export type Supplier={id:string;name:string;contact:string;archived:boolean};
export type Purchase={id:string;supplierId:string;supplierName:string;description:string;category:PurchaseCategory;date:string;amountCop:number;paidCop:number;reference:string;notes:string};
export const purchaseCategories:Record<PurchaseCategory,string>={food:'Alimentos',drinks:'Bebidas',supplies:'Insumos',other:'Otros'};
const idPattern=/^[a-zA-Z0-9_-]{1,128}$/;
const text=(v:unknown,max:number)=>typeof v==='string'&&v.trim().length<=max?v.trim():null;
const money=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=500000000;
export function validPurchaseDate(v:unknown):v is string{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const d=new Date(v+'T12:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;
}
export function validateSupplier(raw:unknown):Supplier|null{
 if(!raw||typeof raw!=='object')return null;
 const x=raw as Record<string,unknown>,name=text(x.name,100),contact=text(x.contact,120);
 if(typeof x.id!=='string'||!idPattern.test(x.id)||!name||contact===null||typeof x.archived!=='boolean')return null;
 return {id:x.id,name,contact,archived:x.archived};
}
export function validatePurchase(raw:unknown,supplier:Supplier):Purchase|null{
 if(!raw||typeof raw!=='object'||supplier.archived)return null;
 const x=raw as Record<string,unknown>,description=text(x.description,160),reference=text(x.reference,80),notes=text(x.notes,200);
 if(typeof x.id!=='string'||!idPattern.test(x.id)||x.supplierId!==supplier.id||!description||reference===null||notes===null||typeof x.category!=='string'||!Object.hasOwn(purchaseCategories,x.category)||!validPurchaseDate(x.date)||!money(x.amountCop)||x.amountCop===0||!money(x.paidCop)||x.paidCop>x.amountCop)return null;
 return {id:x.id,supplierId:supplier.id,supplierName:supplier.name,description,category:x.category as PurchaseCategory,date:x.date,amountCop:x.amountCop,paidCop:x.paidCop,reference,notes};
}
export function summarizePurchases(records:readonly Purchase[],start:string,end:string){
 if(!validPurchaseDate(start)||!validPurchaseDate(end)||start>end)throw new Error('Selecciona un rango de fechas válido.');
 const unique=new Map<string,Purchase>();for(const p of records){if(unique.has(p.id))throw new Error('El registro contiene compras duplicadas.');unique.set(p.id,p);}
 const inRange=[...unique.values()].filter(p=>p.date>=start&&p.date<=end);
 const totalCop=inRange.reduce((n,p)=>n+p.amountCop,0),paidCop=inRange.reduce((n,p)=>n+p.paidCop,0);
 return {count:inRange.length,totalCop,paidCop,pendingCop:totalCop-paidCop,allPendingCop:[...unique.values()].reduce((n,p)=>n+p.amountCop-p.paidCop,0)};
}
// Purchases are procurement cash obligations, not cost of goods sold or profit.
