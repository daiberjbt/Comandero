import {parseAndSanitizeBackup} from '../src/utils/backupSanitizer';
import {createDefaultRestaurant} from '../src/db/seedData';
import {offerBasketKey} from '../src/utils/menuOffers';
import type {OrderRecord,OrderItem} from '../src/types/models';
import test from 'node:test';
import assert from 'node:assert/strict';
import {restoreCatalog,restoreTableLayout} from '../src/utils/backupRestore';
import type {MenuProduct,TableNode} from '../src/types/models';
const product=(id:string,version:number,deleted=false)=>({id,restaurantId:'rest_1',name:id,price:1000,categoryId:'cat',available:true,favorite:false,variants:[],addons:[],deleted,version,updatedAtMs:1}) as MenuProduct;
test('backup restores a deleted product with newer version and does not replay old deletions',()=>{
 const backup=[product('a',1),product('b',2,true),product('c',1)];
 const current=[product('a',5,true),product('b',3),product('new',1)];
 const result=restoreCatalog(backup,current,'rest_1',100);
 assert.deepEqual(result.map(p=>p.id),['a','c']);assert.equal(result[0].deleted,false);assert.equal(result[0].version,6);assert.equal(result[0].updatedAtMs,100);
});
test('restore excludes records belonging to another restaurant',()=>{
 assert.equal(restoreCatalog([{...product('x',1),restaurantId:'other'}],[],'rest_1',100).length,0);
});
test('restoring layout preserves an active table and does not reopen stale orders',()=>{
 const table={id:'t',restaurantId:'rest_1',name:'Mesa',zoneId:'z',kind:'table',shape:'square',x:0,y:0,width:100,height:100,rotation:0,capacity:4,status:'occupied',currentOrderId:'old',version:1,updatedAtMs:1} as TableNode;
 const restored=restoreTableLayout([table],[{...table,version:8,currentOrderId:'live',status:'pending_payment'}],'rest_1',100)[0];
 assert.equal(restored.currentOrderId,'live');assert.equal(restored.status,'pending_payment');assert.equal(restored.version,9);
 const recovered=restoreTableLayout([table],[{...table,deleted:true,version:3}],'rest_1',100)[0];
 assert.equal(recovered.currentOrderId,undefined);assert.equal(recovered.status,'available');assert.equal(recovered.deleted,false);
});

test('historical promotional order preserves attribution and original totals; rejects corrupt basket',()=>{
 const restaurant=createDefaultRestaurant('rest_1','owner','QA');
 const items:OrderItem[]=[{itemId:'i1',productId:'p1',productName:'Plato',quantity:2,unitPrice:10000,variantPrice:0,addons:[],batchNumber:1,kitchenStatus:'delivered'}];
 const appliedMenuOffer={offerId:'promo1',offerRevision:2,name:'Combo',discountCop:2000,appliedAtMs:1000,basketKey:offerBasketKey(items)!};
 const order:OrderRecord={id:'o1',restaurantId:restaurant.id,orderNumber:1,orderType:'direct',status:'paid',items,subtotal:20000,discount:2000,tax:1440,incTax:1440,ivaTax:0,tip:0,total:19440,paidAmount:19440,payments:[],waiterId:'owner',waiterName:'QA',openedAtMs:1,closedAtMs:2000,version:3,updatedAtMs:2000,appliedMenuOffer};
 const backup=(o:OrderRecord)=>JSON.stringify({schemaVersion:1,restaurant:{...restaurant,taxRate:19,incRate:0},orders:[o]});
 const restored=parseAndSanitizeBackup(backup(order),restaurant).orders[0];
 assert.deepEqual(restored.appliedMenuOffer,appliedMenuOffer);assert.equal(restored.total,19440);assert.equal(restored.tax,1440);
 assert.throws(()=>parseAndSanitizeBackup(backup({...order,appliedMenuOffer:{...appliedMenuOffer,discountCop:3000}}),restaurant));
 assert.throws(()=>parseAndSanitizeBackup(backup({...order,items:[{...items[0],quantity:3}]}),restaurant));
 const ordinary=parseAndSanitizeBackup(backup({...order,appliedMenuOffer:undefined}),restaurant).orders[0];assert.equal(ordinary.appliedMenuOffer,undefined);assert.equal(ordinary.total,19440);
});
