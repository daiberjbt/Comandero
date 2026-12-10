import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDefaultFreeEntitlementState } from '../src/utils/licenseCrypto';
import { canUseProModule, hasActiveProTerm, normalizeProModules, PRO_MODULES } from '../src/utils/proModules';
import type { EffectiveEntitlementState } from '../src/types/models';

const now = 1700000000000;
const pro: EffectiveEntitlementState = {
  ...buildDefaultFreeEntitlementState(), verified: true, planTier: 'pro',
  proConfigured: true, proSyncActive: true, proExpiresAtMs: now + 1000,
};
test('new Pro features require a verified unexpired term, not grace', () => {
  assert.equal(hasActiveProTerm(pro, now), true);
  for (const patch of [
    { verified: false }, { planTier: 'free' as const }, { planTier: 'local_ad_free' as const },
    { proSyncActive: false }, { inGracePeriod: true }, { proExpired: true },
    { clockTampered: true }, { offlineExpired: true }, { proExpiresAtMs: now },
    { proExpiresAtMs: null }, { proExpiresAtMs: Infinity },
  ]) assert.equal(hasActiveProTerm({...pro, ...patch}, now), false);
});
test('modules default off and excluded features cannot be activated', () => {
  assert.deepEqual(normalizeProModules(JSON.parse('{"inventory":true,"loyalty":true,"reservations":true,"delivery":true,"__proto__":true}')), {inventory:true,qr_orders:false});
  assert.equal(PRO_MODULES.some(v=>['loyalty','reservations','delivery'].includes(v)),false);
  assert.equal(normalizeProModules({public_menu:false,qr_orders:true}).qr_orders,false);
});
test('new modules enforce role, session, and opt-in separately', () => {
  const base = {module:'inventory' as const,settings:{inventory:true},entitlement:pro,role:'admin' as const,sessionMode:'active' as const,nowMs:now};
  assert.equal(canUseProModule(base),true);
  assert.equal(canUseProModule({...base,role:'mesero'}),false);
  assert.equal(canUseProModule({...base,sessionMode:'finish_only'}),false);
  assert.equal(canUseProModule({...base,settings:{}}),false);
  const qr={...base,module:'qr_orders' as const,role:'mesero' as const};
  assert.equal(canUseProModule({...qr,settings:{qr_orders:true}}),false);
  assert.equal(canUseProModule({...qr,settings:{public_menu:true,qr_orders:true}}),true);
});
