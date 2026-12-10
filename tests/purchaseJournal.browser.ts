import {bindAccountScope} from '../src/db/accountScope';
import {getDb,commitLocalMutation,reserveOrderPromotion,completePromotionRecovery,promotionJournalKey} from '../src/db/indexedDb';
import type {OrderRecord} from '../src/types/models';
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
 db.close();second.close();
 // Exercise the actual production transaction helpers on an isolated account.
 const uid='promotion-qa-'+crypto.randomUUID(),restaurantId='r1',orderId='o1';
 bindAccountScope(uid);
 const local=await getDb();
 const order:OrderRecord={id:orderId,restaurantId,orderNumber:1,orderType:'direct',status:'open',items:[],subtotal:10000,discount:0,tax:0,tip:0,total:10000,paidAmount:0,payments:[],waiterId:uid,waiterName:'QA',openedAtMs:1,updatedAtMs:1,version:1};
 await local.put('orders',order);
 const pending={operation:'qa',version:1};
 const input={uid,restaurantId,orderId,expectedVersion:1,pending};
 const results=await Promise.all([reserveOrderPromotion(input),reserveOrderPromotion(input)]);
 assert(results.filter(Boolean).length===1,'concurrent journal reservation failed');
 let blockedMutation=false;
 try{await commitLocalMutation({orders:[{...order,version:2,total:1}]});}catch{blockedMutation=true;}
 assert(blockedMutation,'local mutation bypassed journal');
 const remote={...order,version:2,updatedAtMs:2};
 await commitLocalMutation({orders:[remote],remoteAcknowledgement:true});
 await commitLocalMutation({orders:[order],remoteAcknowledgement:true});
 assert((await local.get('orders',orderId))?.version===2,'stale remote acknowledgement regressed order');
 assert(!!(await local.get('meta',promotionJournalKey(restaurantId,orderId))), 'remote acknowledgement erased journal');
 assert(await completePromotionRecovery({uid,restaurantId,order,minimumVersion:2,pending})===null,'stale recovery accepted');
 assert(await completePromotionRecovery({uid,restaurantId,order:remote,minimumVersion:2,pending:{wrong:true}})===null,'wrong journal accepted');
 assert(!!await completePromotionRecovery({uid,restaurantId,order:remote,minimumVersion:2,pending}),'recovery failed');
 assert(!(await local.get('meta',promotionJournalKey(restaurantId,orderId))),'confirmed journal not cleared');
 await commitLocalMutation({orders:[{...remote,version:3}]});
 assert((await local.get('orders',orderId))?.version===3,'normal editing did not resume');
 local.close();document.body.textContent='PASS';
}
run().catch(e=>{document.body.textContent='FAIL: '+String(e);});
