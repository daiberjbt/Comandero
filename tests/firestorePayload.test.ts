import { test } from 'node:test';
import assert from 'node:assert/strict';
import { omitUndefinedFields } from '../src/utils/firestorePayload';
import { serverTimestamp, deleteField } from 'firebase/firestore';
test('optional order fields are omitted recursively without losing quantities, payments or notes', () => {
 const record = {items:[{itemId:'i1',quantity:2,variantName:undefined,variantPrice:0,notes:undefined,addons:[{name:'Extra',extraPrice:100,description:undefined}]}],payments:[{amount:1000,splitLabel:undefined}],paidAmount:1000,flag:false,empty:'',nullable:null};
 const actual=omitUndefinedFields(record);
 assert.deepEqual(actual,{items:[{itemId:'i1',quantity:2,variantPrice:0,addons:[{name:'Extra',extraPrice:100}]}],payments:[{amount:1000}],paidAmount:1000,flag:false,empty:'',nullable:null});
 assert.ok(Object.hasOwn(record.items[0],'variantName'));
});
test('preserves SDK sentinels and rejects invalid array elements',()=>{
 const timestamp=serverTimestamp(),deleted=deleteField();
 const actual=omitUndefinedFields({timestamp,deleted,optional:undefined});
 assert.equal(actual.timestamp,timestamp);assert.equal(actual.deleted,deleted);
 assert.throws(()=>omitUndefinedFields([undefined]));
});
