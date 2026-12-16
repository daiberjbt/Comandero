// Run only on a trusted Google Cloud runtime with the dedicated identity.
import fs from 'node:fs';
import path from 'node:path';
import { readLicensingStore } from '../server/licensingStore.ts';
import { CommercialRepository, firestoreTransport, encodeState, decodeState } from '../server/commercialRepository.ts';
import { SplitCommercialRepository, splitFirestoreTransport } from '../server/splitCommercialRepository.ts';
import type { LegacyEntitlementRecord } from '../server/licensingStore.ts';

async function main() {
  const dir = process.env.LICENSING_DATA_DIR;
  const project = process.env.FIREBASE_PROJECT_ID;
  const database = process.env.FIREBASE_DATABASE_ID;
  if (!dir || !project || !database) throw new Error('Indica LICENSING_DATA_DIR, FIREBASE_PROJECT_ID y FIREBASE_DATABASE_ID explícitamente.');
  const licensingPath = path.join(dir, 'licensing-store.json');
  const legacyPath = path.join(dir, 'entitlements.json');
  // Require both files; for a genuinely new installation supply explicitly reviewed empty JSON.
  const raw = JSON.parse(fs.readFileSync(licensingPath, 'utf8'));
  if (raw.version !== 1 || !raw.commercialConfig || !raw.restaurants || !raw.licenseCodes || !raw.deviceLinkCodes || !Array.isArray(raw.payments) || !Array.isArray(raw.auditLog)) throw new Error('Formato de archivo comercial inválido.');
  const store = readLicensingStore(licensingPath);
  for (const key of ['restaurants', 'licenseCodes', 'deviceLinkCodes'] as const) {
    if (Object.keys(raw[key]).length !== Object.keys(store[key]).length) throw new Error('Registros descartados durante la validación: ' + key);
  }
  const legacy = JSON.parse(fs.readFileSync(legacyPath, 'utf8')) as Record<string, LegacyEntitlementRecord>;
  if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) throw new Error('Formato legado inválido.');
  for (const [id, rec] of Object.entries(legacy)) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || rec?.restaurantId !== id || rec.amountCop !== 30000 || rec.currency !== 'COP') throw new Error('Registro legado inválido.');
    if (!Object.hasOwn(store.restaurants, id)) {
      store.restaurants[id] = {
        restaurantId: id, name: id, ownerUid: '', adFreePermanent: true,
        adFreePaymentRef: rec.nequiReference, proExpiresAtMs: null, proRevoked: false,
        revocationEpoch: 0, maxDevicesOverride: null, devices: {}, trialAssigned: false,
        legacyMigrated: true, accountStatus: 'active', updatedAtMs: rec.issuedAtMs,
      };
    } else if (!store.restaurants[id].legacyMigrated && store.restaurants[id].revocationEpoch === 0) {
      store.restaurants[id].adFreePermanent = true;
      store.restaurants[id].adFreePaymentRef ||= rec.nequiReference;
      store.restaurants[id].legacyMigrated = true;
    }
  }
  const v2 = process.argv.includes('--v2');
  const state = v2 ? { store, legacy } : decodeState(encodeState({ store, legacy }));
  console.log(JSON.stringify({ project, database, restaurants: Object.keys(store.restaurants).length, codes: Object.keys(store.licenseCodes).length, links: Object.keys(store.deviceLinkCodes).length, payments: store.payments.length, audit: store.auditLog.length, legacy: Object.keys(legacy).length, bytes: Buffer.byteLength(JSON.stringify(state)) }));
  if (!process.argv.includes('--apply')) return;
  if (v2) {
    const repository = new SplitCommercialRepository(splitFirestoreTransport(project, database));
    await repository.initialize(state);
    const restored = await repository.read({ overview: true });
    if (JSON.stringify(restored.store.commercialConfig) !== JSON.stringify(state.store.commercialConfig) || Object.keys(restored.store.restaurants).length !== Object.keys(store.restaurants).length || Object.keys(restored.store.licenseCodes).length !== Object.keys(store.licenseCodes).length || restored.store.payments.length !== store.payments.length || restored.store.auditLog.length !== store.auditLog.length) throw new Error('Verificación incompleta; no activar.');
    for (const id of Object.keys(legacy)) { const check = await repository.read({ restaurantId: id }); if (JSON.stringify(check.legacy[id]) !== JSON.stringify(legacy[id])) throw new Error('Registro legado no coincide.'); }
    for (const raw of Object.keys(store.deviceLinkCodes)) { const check = await repository.read({ link: raw }); if (JSON.stringify(check.store.deviceLinkCodes[raw]) !== JSON.stringify(store.deviceLinkCodes[raw])) throw new Error('Vinculación no coincide.'); }
    console.log('Importación V2 verificada por conteos y registros legados; conservar respaldos.'); return;
  }
  const repository = new CommercialRepository(firestoreTransport(project, database));
  await repository.initialize(state);
  if (encodeState(await repository.read()) !== encodeState(state)) throw new Error('Verificación posterior no coincide; no activar el backend.');
  console.log('Importación verificada; conservar archivos y claves originales.');
}
main().catch(() => { console.error('Migración detenida. Verifique archivos, permisos, capacidad y si el destino ya existe. No active el backend.'); process.exitCode = 1; });
