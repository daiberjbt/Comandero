import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { getOrCreateRestaurantBilling, readLicensingStore, toRestaurantBillingSummary, writeLicensingStore } from '../server/licensingStore.ts';

test('restaurant lifecycle status defaults to active and survives commercial-store persistence', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comandero-account-lifecycle-'));
  const file = path.join(dir, 'licensing-store.json');
  try {
    const store = readLicensingStore(file);
    const billing = getOrCreateRestaurantBilling(store, 'rest_lifecycle_1', { name: 'Restaurante prueba', ownerUid: 'owner_1', ownerEmail: 'cliente@ejemplo.com' });
    assert.equal(billing.ownerEmail, 'cliente@ejemplo.com');
    assert.equal(billing.accountStatus, 'active');

    billing.accountStatus = 'deleted';
    billing.accountStatusChangedAtMs = 123456;
    billing.accountStatusChangedByUid = 'platform_admin';
    billing.accountStatusReason = 'Solicitud administrativa';
    writeLicensingStore(file, store);

    const restored = readLicensingStore(file);
    const persisted = restored.restaurants.rest_lifecycle_1;
    assert.equal(persisted.accountStatus, 'deleted');
    assert.equal(persisted.accountStatusChangedAtMs, 123456);
    assert.equal(persisted.accountStatusChangedByUid, 'platform_admin');
    assert.equal(persisted.accountStatusReason, 'Solicitud administrativa');
    assert.equal(persisted.name, 'Restaurante prueba');
    assert.equal(toRestaurantBillingSummary(persisted, restored.commercialConfig).accountStatus, 'deleted');
    assert.equal(toRestaurantBillingSummary(persisted, restored.commercialConfig).ownerEmail, 'cliente@ejemplo.com');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy commercial records without lifecycle metadata remain active', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comandero-account-legacy-'));
  const file = path.join(dir, 'licensing-store.json');
  try {
    const store = readLicensingStore(file);
    const billing = getOrCreateRestaurantBilling(store, 'rest_legacy_lifecycle', { ownerUid: 'owner_legacy' });
    delete (billing as Partial<typeof billing>).accountStatus;
    writeLicensingStore(file, store);
    assert.equal(readLicensingStore(file).restaurants.rest_legacy_lifecycle.accountStatus, 'active');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
