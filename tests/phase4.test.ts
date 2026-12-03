import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  canDeleteFloorNode,
  clampPanToViewport,
} from '../src/components/floorplan/floorPlanConstants.ts';
import { SETTINGS_SECTIONS } from '../src/components/settings/settingsSections.ts';
import { createStarterRestaurantConfig, createStarterTables } from '../src/db/seedData.ts';
import type { TableNode } from '../src/types/models.ts';
import {
  NAV_TAB_CONFIG,
  getAllowedTabsForRole,
  getDefaultTabForRole,
} from '../src/utils/rbac.ts';

function makeTableNode(overrides: Partial<TableNode> = {}): TableNode {
  return {
    id: 'tbl_1',
    restaurantId: 'rest_1',
    zoneId: 'zone_salon',
    name: 'Mesa 01',
    number: '01',
    kind: 'table',
    shape: 'square',
    x: 80,
    y: 80,
    width: 120,
    height: 110,
    rotation: 0,
    capacity: 4,
    status: 'available',
    deleted: false,
    version: 1,
    updatedAtMs: 1000,
    ...overrides,
  };
}

test('Phase 4 - 1. Unified role navigation config enforces strict RBAC across desktop and mobile', () => {
  assert.equal(NAV_TAB_CONFIG.length, 8);

  const adminTabs = getAllowedTabsForRole('admin');
  assert.deepEqual(adminTabs, [
    'tables',
    'products',
    'orders',
    'invoices',
    'kitchen',
    'cash',
    'reports',
    'settings',
  ]);
  assert.equal(getDefaultTabForRole('admin'), 'tables');

  const waiterTabs = getAllowedTabsForRole('mesero');
  assert.deepEqual(waiterTabs, ['tables', 'products', 'orders', 'kitchen', 'settings']);
  assert.equal(waiterTabs.includes('cash'), false);
  assert.equal(waiterTabs.includes('reports'), false);
  assert.equal(getDefaultTabForRole('mesero'), 'tables');

  const kitchenTabs = getAllowedTabsForRole('cocina');
  assert.deepEqual(kitchenTabs, ['kitchen', 'settings']);
  assert.equal(getDefaultTabForRole('cocina'), 'kitchen');

  const cashierTabs = getAllowedTabsForRole('cajero');
  assert.deepEqual(cashierTabs, ['tables', 'orders', 'invoices', 'cash', 'reports', 'settings']);
  assert.equal(getDefaultTabForRole('cajero'), 'cash');
});

test('Phase 4 - 2. Floor plan node deletion blocks occupied/active-order tables and allows safe elements', () => {
  assert.equal(canDeleteFloorNode(makeTableNode({ status: 'available' })), '');
  assert.equal(canDeleteFloorNode(makeTableNode({ status: 'reserved' })), '');
  assert.equal(canDeleteFloorNode(makeTableNode({ status: 'out_of_service' })), '');
  assert.equal(canDeleteFloorNode(makeTableNode({ kind: 'wall', status: 'occupied' })), '');

  assert.notEqual(canDeleteFloorNode(makeTableNode({ status: 'occupied' })), '');
  assert.notEqual(canDeleteFloorNode(makeTableNode({ status: 'preparing' })), '');
  assert.notEqual(canDeleteFloorNode(makeTableNode({ status: 'ready' })), '');
  assert.notEqual(canDeleteFloorNode(makeTableNode({ status: 'pending_payment' })), '');
  assert.notEqual(
    canDeleteFloorNode(makeTableNode({ status: 'available', currentOrderId: 'ord_99' })),
    ''
  );
});

test('Phase 4 - 3. clampPanToViewport prevents canvas from panning outside accessible bounds', () => {
  const clampedNegative = clampPanToViewport({ x: -5000, y: -5000 }, 1, 800, 600);
  assert.equal(clampedNegative.x, 140 - LOGICAL_WIDTH);
  assert.equal(clampedNegative.y, 140 - LOGICAL_HEIGHT);

  const clampedPositive = clampPanToViewport({ x: 5000, y: 5000 }, 1, 800, 600);
  assert.equal(clampedPositive.x, 800 - 140);
  assert.equal(clampedPositive.y, 600 - 140);

  const untouched = clampPanToViewport({ x: 20, y: -30 }, 0.85, 1000, 650);
  assert.deepEqual(untouched, { x: 20, y: -30 });
});

test('Phase 4 - 4. Starter onboarding factories create clean initial configuration without demo dishes', () => {
  const cfg = createStarterRestaurantConfig({
    name: '  Café El Mirador  ',
    taxRate: 19,
    incRate: 0,
  });
  assert.equal(cfg.name, 'Café El Mirador');
  assert.equal(cfg.taxRate, 19);
  assert.equal(cfg.incRate, 0);
  assert.equal(cfg.nit, '');
  assert.equal(cfg.zones.length, 1);
  assert.equal(cfg.zones[0].name, 'Salón');

  const tables = createStarterTables(6, 'rest_custom');
  assert.equal(tables.length, 6);
  assert.equal(tables[0].restaurantId, 'rest_custom');
  assert.equal(tables[0].name, 'Mesa 01');
  assert.equal(tables[5].name, 'Mesa 06');
  assert.equal(tables.every((t) => t.status === 'available' && t.kind === 'table'), true);

  // Clamps out-of-range table counts safely (1..12)
  assert.equal(createStarterTables(0).length, 1);
  assert.equal(createStarterTables(40).length, 12);
});

test('Phase 4 - 5. Settings sections define 8 clear user-facing categories', () => {
  assert.equal(SETTINGS_SECTIONS.length, 8);
  assert.deepEqual(
    SETTINGS_SECTIONS.map((s) => s.id),
    [
      'mi_restaurante',
      'preferencias',
      'dispositivos_equipo',
      'sincronizacion',
      'pagos_comprobantes',
      'copias_seguridad',
      'plan_publicidad',
      'ayuda',
    ]
  );
  assert.equal(
    SETTINGS_SECTIONS.some((s) => /json|firestore|outbox/i.test(s.label)),
    false
  );
});
