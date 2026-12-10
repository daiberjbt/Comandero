import {openDB} from 'idb';
import {reservePurchaseOperation,clearPurchaseOperation,recoverPurchaseOperation} from '../src/db/purchaseJournal';
const assert=(condition:unknown,message:string)=>{if(!condition)throw new Error(message);};
async function run(){
 const name='purchase-journal-qa-'+crypto.randomUUID(),key='purchasePending::alice::restaurant1',other='purchasePending::alice::restaurant2';
 const open=()=>openDB<{meta:{key:string;value:{key:string;value:unknown}}}>(name,1,{upgrade(db){db.createObjectStore('meta',{keyPath:'key'});}});
 const a={kind:'payment',payment:{id:'first',amountCop:1000}},b={kind:'payment',payment:{id:'second',amountCop:2000}};
 let db=await open();assert((await reservePurchaseOperation(db,key,a)).ok,'initial reserve failed');db.close();
 db=await open();assert(JSON.stringify(await recoverPurchaseOperation(db,key))===JSON.stringify(a),'recovery after reopening failed');
 assert(await recoverPurchaseOperation(db,other)===null,'tenant isolation failed');
 const second=await open();const blocked=await reservePurchaseOperation(second,key,b);assert(!blocked.ok,'second tab overwrote pending operation');
 assert((await reservePurchaseOperation(second,key,a)).ok,'same operation retry failed');
 await clearPurchaseOperation(db,key,a);
 assert((await reservePurchaseOperation(second,key,b)).ok,'second reservation failed');
 await clearPurchaseOperation(db,key,a);
 assert(JSON.stringify(await recoverPurchaseOperation(second,key))===JSON.stringify(b),'late confirmation erased new operation');
 await clearPurchaseOperation(second,key,b);assert(await recoverPurchaseOperation(db,key)===null,'confirmed operation was not cleared');
 db.close();second.close();document.body.textContent='PASS';
}
run().catch(e=>{document.body.textContent='FAIL: '+String(e);});
