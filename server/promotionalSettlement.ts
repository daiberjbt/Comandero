import type {CashSession,OrderRecord,OrderPayment,PaymentMethodConfig,TableNode} from '../src/types/models';
import type {PromotionalCheckoutClaim} from './menuOfferRepository';
import {promotionalPaymentTotals} from '../src/utils/menuOffers';
import {applyPaymentsToCashSessionIdempotent} from '../src/utils/syncMerge';
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const money=(v:unknown,max=600000000):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=max;
export type SettlementInput={tip:number;payments:{paymentId:string;methodId:string;amount:number;receivedAmount:number}[]};
export function planPromotionalSettlement(claim:PromotionalCheckoutClaim,order:OrderRecord,cash:CashSession,table:TableNode|null,methods:PaymentMethodConfig[],input:SettlementInput,now:number){
 if(!money(now,Number.MAX_SAFE_INTEGER)||!id(claim.uid)||!id(claim.attemptId)||order.id!==claim.orderId||order.restaurantId!==claim.restaurantId||order.version!==claim.orderVersion||!['open','delivered'].includes(order.status)||cash.id!==claim.cashSessionId||cash.restaurantId!==claim.restaurantId||cash.status!=='open'||!money(cash.version,Number.MAX_SAFE_INTEGER-1)||!money(order.version,Number.MAX_SAFE_INTEGER-1)||!money(cash.expectedCash,Number.MAX_SAFE_INTEGER)||!money(cash.totalSales,Number.MAX_SAFE_INTEGER))return null;
 if(order.tableId?(!table||table.id!==order.tableId||table.restaurantId!==claim.restaurantId||table.currentOrderId!==order.id||table.deleted||!money(table.version,Number.MAX_SAFE_INTEGER-1)):table!==null)return null;
 if(!Array.isArray(order.payments)||!money(order.paidAmount)||order.payments.some(p=>!id(p.paymentId)||!money(p.amount))||order.payments.reduce((s,p)=>s+p.amount,0)!==order.paidAmount)return null;
 if(!input||!money(input.tip,100000000)||!Array.isArray(input.payments)||input.payments.length<1||input.payments.length+order.payments.length>20||!Array.isArray(methods))return null;
 let totals:ReturnType<typeof promotionalPaymentTotals>;
 try{totals=promotionalPaymentTotals(order,input.tip);}catch{return null;}
 const ids=new Set([...order.payments.map(p=>p.paymentId),...(cash.appliedPaymentIds??[])]);
 const fresh:OrderPayment[]=[];
 for(const p of input.payments){
  if(!p||!id(p.paymentId)||ids.has(p.paymentId)||!id(p.methodId)||!money(p.amount)||p.amount===0||!money(p.receivedAmount))return null;
  const matches=methods.filter(m=>m.id===p.methodId&&m.enabled===true);
  if(matches.length!==1)return null;
  const m=matches[0];if(typeof m.name!=='string'||!m.name.trim()||m.name.length>100||['__proto__','constructor','prototype'].includes(m.name)||typeof m.isCash!=='boolean'||(m.isCash?p.receivedAmount<p.amount:p.receivedAmount!==p.amount))return null;
  ids.add(p.paymentId);
  fresh.push({paymentId:p.paymentId,methodId:m.id,methodName:m.name,amount:p.amount,receivedAmount:p.receivedAmount,changeAmount:m.isCash?p.receivedAmount-p.amount:0,tipAmount:0,paidAtMs:now,cashierId:claim.uid,cashierName:claim.uid});
 }
 // Full settlement only: a reservation is not a reusable authorization for installments.
 if(order.paidAmount+fresh.reduce((s,p)=>s+p.amount,0)!==totals.total||totals.total<=0||totals.total>600000000)return null;
 const applied=applyPaymentsToCashSessionIdempotent(cash,fresh,new Set(methods.filter(m=>m.enabled&&m.isCash).map(m=>m.id)),now);
 if(applied.appliedCount!==fresh.length||!money(applied.session.expectedCash,Number.MAX_SAFE_INTEGER)||!money(applied.session.totalSales,Number.MAX_SAFE_INTEGER))return null;
 const nextOrder:OrderRecord={...order,...totals,paidAmount:totals.total,payments:[...order.payments,...fresh],status:'paid',closedAtMs:now,updatedAtMs:now,version:order.version+1};
 const nextTable:TableNode|null=table?{...table,status:'available',currentOrderId:undefined,guestCount:undefined,occupiedAt:undefined,version:table.version+1,updatedAtMs:now}:null;
 return {order:nextOrder,cash:applied.session,table:nextTable};
}
