import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paginateReceipts } from '../src/utils/receiptPagination';
const records = (n: number) => Array.from({length:n}, (_,i)=>({id:'receipt-'+i}));
test('receipts render at most ten, with no loss or duplicates across pages', () => {
  const all=records(27);
  const pages=[1,2,3].map(p=>paginateReceipts(all,p));
  assert.deepEqual(pages.map(p=>p.items.length),[10,10,7]);
  assert.deepEqual(pages.flatMap(p=>p.items),all);
  assert.deepEqual(pages.map(p=>[p.first,p.last]),[[1,10],[11,20],[21,27]]);
  assert.equal(pages[0].hasPrevious,false);
  assert.equal(pages[0].hasNext,true);
  assert.equal(pages[2].hasPrevious,true);
  assert.equal(pages[2].hasNext,false);
  assert.equal(all.length,27);
});
test('empty, exact boundary and one extra receipt',()=>{
  const empty=paginateReceipts([],7);
  assert.deepEqual([empty.first,empty.last,empty.page,empty.pageCount],[0,0,1,1]);
  assert.equal(empty.hasNext,false);
  assert.equal(empty.hasPrevious,false);
  assert.equal(paginateReceipts(records(10),2).page,1);
  assert.equal(paginateReceipts(records(10),1).items.length,10);
  assert.equal(paginateReceipts(records(11),2).items.length,1);
});
test('clamps invalid pages and a shrinking history',()=>{
  const all=records(23);
  assert.equal(paginateReceipts(all,100).page,3);
  assert.equal(paginateReceipts(all,-2).page,1);
  assert.equal(paginateReceipts(all,NaN).page,1);
  assert.equal(paginateReceipts(all,Infinity).page,1);
  assert.equal(paginateReceipts(all,2.9).page,2);
  assert.equal(paginateReceipts(all.slice(0,12),3).page,2);
  assert.equal(paginateReceipts(all.slice(0,12),3).items.length,2);
});
