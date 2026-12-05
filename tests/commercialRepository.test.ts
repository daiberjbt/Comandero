import test from 'node:test';
import assert from 'node:assert/strict';
import { CommercialRepository, CommercialUnavailable, encodeState, decodeState, firestoreTransport, type CommercialState, type CommercialTransport } from '../server/commercialRepository.ts';
import { DEFAULT_COMMERCIAL_CONFIG } from '../src/config/pricingConfig.ts';
const initial = (): CommercialState => ({ store: { version: 1, commercialConfig: DEFAULT_COMMERCIAL_CONFIG, restaurants: {}, licenseCodes: {}, deviceLinkCodes: {}, payments: [], auditLog: [] }, legacy: {} });
function fake(): CommercialTransport {
  let state: string | null = null, version = 0;
  return { async read() { return state === null ? null : { state: decodeState(state), updateTime: String(version) }; },
    async commit(next, expected) { if (expected !== (state === null ? null : String(version))) return false; state = encodeState(next); version++; return true; } };
}
test('commercial cloud: missing store fails closed and initialization cannot overwrite', async () => {
  const repo = new CommercialRepository(fake());
  await assert.rejects(repo.read(), CommercialUnavailable);
  await repo.initialize(initial());
  await assert.rejects(repo.initialize(initial()));
});
test('commercial cloud: concurrent instances retry compare-and-swap without losing mutations', async () => {
  const transport = fake(), a = new CommercialRepository(transport), b = new CommercialRepository(transport);
  await a.initialize(initial());
  const add = (repository: CommercialRepository, id: string) => repository.mutate(({ store }, save) => {
    store.auditLog.push({ id, actorUid: 'admin', action: 'test', targetId: 'r', summary: 'test', createdAtMs: 1 }); save();
  });
  await Promise.all([add(a, 'a'), add(b, 'b')]);
  assert.deepEqual((await a.read()).store.auditLog.map(x => x.id).sort(), ['a','b']);
});
test('commercial cloud: concurrent one-use operation succeeds only once', async () => {
  const transport = fake(), a = new CommercialRepository(transport), b = new CommercialRepository(transport);
  await a.initialize(initial());
  const use = (repo: CommercialRepository) => repo.mutate(({ store }, save) => {
    if (store.auditLog.length) return false;
    store.auditLog.push({ id: 'used', actorUid: 'admin', action: 'redeem', targetId: 'r', summary: 'used', createdAtMs: 1 }); save(); return true;
  });
  assert.deepEqual((await Promise.all([use(a), use(b)])).sort(), [false,true]);
});
test('commercial cloud: no-write callback and failed mutation preserve original state', async () => {
  const repo = new CommercialRepository(fake()); await repo.initialize(initial());
  await repo.mutate(({ store }) => { store.auditLog.length = 0; store.commercialConfig = { ...store.commercialConfig, updatedAtMs: 12 }; });
  await assert.rejects(repo.mutate((_state, save) => { save(); throw new Error('cancel'); }));
  assert.deepEqual((await repo.read()).store.commercialConfig, initial().store.commercialConfig);
});
test('commercial cloud: bounded payload and named database precondition', async () => {
  const state = initial(); let called = false;
  const request: typeof fetch = async (url, init) => {
    assert.match(String(url), /databases\/named-db\/documents:commit$/);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.writes[0].update.name, 'projects/test-project/databases/named-db/documents/_platformCommercial/state');
    assert.deepEqual(body.writes[0].currentDocument, { updateTime: '2026-01-01T00:00:00Z' });
    called = true; return new Response(JSON.stringify({ error: { status: 'FAILED_PRECONDITION' } }), { status: 400 });
  };
  assert.equal(await firestoreTransport('test-project','named-db',async () => 'test-token',request).commit(state,'2026-01-01T00:00:00Z'), false);
  assert.equal(called, true);
  assert.throws(() => decodeState('x'.repeat(600001)), CommercialUnavailable);
});
