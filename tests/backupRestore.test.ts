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
