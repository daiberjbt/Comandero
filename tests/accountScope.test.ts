import test from 'node:test';
import assert from 'node:assert/strict';
import { accountDatabaseName, bindAccountScope, boundAccountScope, localRestaurantIdForUser, verifiedAccountScope } from '../src/db/accountScope';
import { createDefaultTables, createDefaultProducts, createStarterTables } from '../src/db/seedData';
test('independent verified accounts and guest never share database names or seed IDs', () => {
  const scopes = [null, 'uid_A', 'uid_B'];
  assert.equal(new Set(scopes.map(s => accountDatabaseName('comandero_local_db', s))).size, 3);
  assert.ok(scopes.every(s => accountDatabaseName('comandero_local_db', s) !== 'comandero_local_db'));
  assert.equal(verifiedAccountScope({uid:'uid_A', emailVerified:false}), null);
  assert.equal(verifiedAccountScope({uid:'uid_A', emailVerified:true}), 'uid_A');
  for (const seed of [createDefaultTables, createDefaultProducts, (id:string)=>createStarterTables(4,id)]) {
    const ids = scopes.flatMap(s => seed(localRestaurantIdForUser(s)).map(x=>x.id));
    assert.equal(new Set(ids).size, ids.length);
  }
});
test('account scope is immutable for the lifetime of a document', () => {
  bindAccountScope('uid_A'); assert.equal(boundAccountScope(),'uid_A');
  bindAccountScope('uid_A'); assert.throws(()=>bindAccountScope('uid_B'));
  assert.throws(()=>bindAccountScope(null)); assert.equal(boundAccountScope(),'uid_A');
});
