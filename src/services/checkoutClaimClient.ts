import {reserveCheckoutAttempt,readCheckoutAttempt,type CheckoutAttempt} from '../db/indexedDb';
export type CheckoutClaim = CheckoutAttempt & {authTimeSec:number;createdAtMs:number};
export function matchesCheckoutClaim(attempt:CheckoutAttempt,raw:unknown):raw is CheckoutClaim{
 if(!raw||typeof raw!=='object')return false;
 const c=raw as CheckoutClaim;
 return c.uid===attempt.uid&&c.restaurantId===attempt.restaurantId&&c.orderId===attempt.orderId&&c.orderVersion===attempt.orderVersion&&c.cashSessionId===attempt.cashSessionId&&c.deviceId===attempt.deviceId&&c.generation===attempt.generation&&c.attemptId===attempt.attemptId&&Number.isSafeInteger(c.authTimeSec)&&c.authTimeSec>0&&Number.isSafeInteger(c.createdAtMs)&&c.createdAtMs>=0;
}
// The UI must not treat this authorization alone as proof that money was
// received. Settlement and audited recovery must enforce the same claim.
export async function authorizeCheckoutAttempt(input:Omit<CheckoutAttempt,'attemptId'>,token:string,isCurrent:()=>boolean,request:typeof fetch=fetch,expectedAuthTimeSec?:number):Promise<CheckoutClaim>{
 const fail=()=>new Error('No se confirmó la autorización. Conserva el intento pendiente y no recibas ni repitas el cobro.');
 if(!token||!isCurrent()||(expectedAuthTimeSec!==undefined&&(!Number.isSafeInteger(expectedAuthTimeSec)||expectedAuthTimeSec<1)))throw fail();
 const existing=await readCheckoutAttempt(input.uid,input.restaurantId,input.orderId);
 if(!isCurrent())throw fail();
 const attempt:CheckoutAttempt={...input,attemptId:existing?.attemptId??crypto.randomUUID()};
 if(!await reserveCheckoutAttempt(attempt)||!isCurrent())throw fail();
 let response:Response,data:unknown;
 try{
  response=await request('/api/pro/menu-offers/checkout-claim',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({restaurantId:attempt.restaurantId,orderId:attempt.orderId,orderVersion:attempt.orderVersion,cashSessionId:attempt.cashSessionId,deviceId:attempt.deviceId,generation:attempt.generation,attemptId:attempt.attemptId}),signal:AbortSignal.timeout(20000)});
  data=await response.json();
 }catch{throw fail();}
 if(!isCurrent()||!response.ok||!data||typeof data!=='object')throw fail();
 const result=data as {ok?:unknown;claim?:unknown};
 if(result.ok!==true||!matchesCheckoutClaim(attempt,result.claim)||(expectedAuthTimeSec!==undefined&&result.claim.authTimeSec!==expectedAuthTimeSec))throw fail();
 const saved=await readCheckoutAttempt(input.uid,input.restaurantId,input.orderId);
 if(!isCurrent()||!saved||!matchesCheckoutClaim(saved,result.claim))throw fail();
 return result.claim;
}
