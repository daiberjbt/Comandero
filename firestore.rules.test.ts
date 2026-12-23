import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'comandero-security-test';
const HAS_EMULATOR = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
const SKIP_MSG = HAS_EMULATOR
  ? false
  : 'Requiere Firebase Firestore Emulator Suite (FIRESTORE_EMULATOR_HOST)';

let testEnv: RulesTestEnvironment | null = null;

function verifiedCtx(uid: string) {
  if (!testEnv) throw new Error('Test environment not initialized');
  return testEnv.authenticatedContext(uid, { email_verified: true });
}

function unverifiedCtx(uid: string) {
  if (!testEnv) throw new Error('Test environment not initialized');
  return testEnv.authenticatedContext(uid, { email_verified: false });
}

function buildRestaurantDoc(id: string, ownerId: string, plan: 'free' | 'premium' = 'free') {
  return {
    id,
    ownerId,
    name: `Restaurante ${id}`,
    currency: 'COP',
    taxRate: 0,
    incRate: 8,
    suggestedTipRate: 10,
    printFormat: '80mm',
    plan,
    zones: [{ id: 'z1', name: 'Salón' }],
    paymentMethods: [{ id: 'pm_cash', name: 'Efectivo', enabled: true, isCash: true }],
    categories: [{ id: 'cat_1', name: 'Platos' }],
    version: 1,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

function buildOrderDoc(
  restaurantId: string,
  orderId: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    id: orderId,
    restaurantId,
    orderNumber: 101,
    orderType: 'dine_in',
    status: 'pending',
    items: [
      {
        itemId: 'itm_1',
        productId: 'prod_1',
        productName: 'Bandeja',
        unitPrice: 30000,
        quantity: 1,
        addons: [],
        batchNumber: 1,
        kitchenStatus: 'pending',
      },
    ],
    subtotal: 30000,
    discount: 0,
    tax: 2400,
    tip: 0,
    total: 32400,
    paidAmount: 0,
    payments: [],
    waiterId: 'u_waiter',
    waiterName: 'Mesero Uno',
    openedAtMs: Date.now() - 60000,
    version: 1,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
    ...overrides,
  };
}

async function seedFixtures() {
  if (!testEnv) return;
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Timestamp.now();
    const future = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
    const past = Timestamp.fromMillis(Date.now() - 60 * 60 * 1000);

    // Platform Admin registry
    await setDoc(doc(db, 'admins', 'u_platform'), {
      role: 'platform_admin',
      status: 'active',
    });

    // Two isolated tenants
    await setDoc(doc(db, 'restaurants', 'rest_1'), buildRestaurantDoc('rest_1', 'u_admin', 'free'));
    await setDoc(doc(db, 'restaurants', 'rest_2'), buildRestaurantDoc('rest_2', 'u_r2_admin', 'free'));

    // Trusted commercial projection; client restaurant plan is not authoritative.
    await setDoc(doc(db, '_platformCommercialV2', 'config', 'restaurants', 'rest_1'), { proExpiresAtMs: Date.now() + 86400000, proRevoked: false });

    await setDoc(doc(db, '_platformCommercialV2', 'config', 'restaurants', 'rest_2'), { proExpiresAtMs: Date.now() + 86400000, proRevoked: false });
    await setDoc(doc(db,'restaurants','rest_1','teamPolicy','quota'),{count:4,changedUid:''});
    await setDoc(doc(db,'restaurants','rest_2','teamPolicy','quota'),{count:1,changedUid:''});
    // Members of rest_1
    await setDoc(doc(db, 'restaurants', 'rest_1', 'members', 'u_admin'), {
      uid: 'u_admin',
      restaurantId: 'rest_1',
      displayName: 'Admin R1',
      role: 'admin',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'restaurants', 'rest_1', 'members', 'u_waiter'), {
      uid: 'u_waiter',
      restaurantId: 'rest_1',
      displayName: 'Mesero R1',
      role: 'mesero',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'restaurants', 'rest_1', 'members', 'u_kitchen'), {
      uid: 'u_kitchen',
      restaurantId: 'rest_1',
      displayName: 'Cocina R1',
      role: 'cocina',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'restaurants', 'rest_1', 'members', 'u_cashier'), {
      uid: 'u_cashier',
      restaurantId: 'rest_1',
      displayName: 'Caja R1',
      role: 'cajero',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'restaurants', 'rest_1', 'members', 'u_revoked'), {
      uid: 'u_revoked',
      restaurantId: 'rest_1',
      displayName: 'Ex Empleado',
      role: 'mesero',
      status: 'revoked',
      createdAt: now,
      updatedAt: now,
    });

    // Member of rest_2
    await setDoc(doc(db, 'restaurants', 'rest_2', 'members', 'u_r2_admin'), {
      uid: 'u_r2_admin',
      restaurantId: 'rest_2',
      displayName: 'Admin R2',
      role: 'admin',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });

    // Private PII doc for victim
    await setDoc(doc(db, 'users', 'u_victim', 'private', 'info'), {
      uid: 'u_victim',
      email: 'victim@example.com',
      updatedAt: now,
    });

    // Catalog & Floor Plan in rest_1 & rest_2
    await setDoc(doc(db, 'restaurants', 'rest_1', 'products', 'prod_1'), {
      id: 'prod_1',
      restaurantId: 'rest_1',
      name: 'Arepa con Queso',
      categoryId: 'cat_1',
      price: 48000,
      available: true,
      favorite: true,
      variants: [],
      addons: [],
      deleted: false,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, 'restaurants', 'rest_1', 'tables', 'tbl_1'), {
      id: 'tbl_1',
      restaurantId: 'rest_1',
      zoneId: 'z1',
      name: 'Mesa 1',
      kind: 'table',
      shape: 'square',
      x: 40,
      y: 40,
      width: 96,
      height: 96,
      rotation: 0,
      capacity: 4,
      status: 'occupied',
      currentOrderId: 'ord_pending',
      deleted: false,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });

    // Orders in rest_1 & rest_2
    await setDoc(
      doc(db, 'restaurants', 'rest_1', 'orders', 'ord_pending'),
      buildOrderDoc('rest_1', 'ord_pending', { status: 'pending' })
    );
    await setDoc(
      doc(db, 'restaurants', 'rest_1', 'orders', 'ord_preparing'),
      buildOrderDoc('rest_1', 'ord_preparing', { status: 'preparing' })
    );
    await setDoc(
      doc(db, 'restaurants', 'rest_1', 'orders', 'ord_paid'),
      buildOrderDoc('rest_1', 'ord_paid', {
        status: 'paid',
        paidAmount: 32400,
        payments: [{ paymentId: 'pay_1', methodId: 'pm_cash', amount: 32400 }],
        closedAtMs: Date.now() - 10000,
      })
    );
    await setDoc(
      doc(db, 'restaurants', 'rest_2', 'orders', 'ord_r2'),
      buildOrderDoc('rest_2', 'ord_r2', { waiterId: 'u_r2_admin', status: 'pending' })
    );

    // Cash sessions
    await setDoc(doc(db, 'restaurants', 'rest_1', 'cashSessions', 'cs_open'), {
      id: 'cs_open',
      restaurantId: 'rest_1',
      status: 'open',
      openedBy: 'u_cashier',
      openedByName: 'Caja R1',
      openedAtMs: Date.now() - 3600000,
      initialBase: 100000,
      movements: [],
      expectedCash: 100000,
      totalSales: 0,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(db, 'restaurants', 'rest_1', 'cashSessions', 'cs_closed'), {
      id: 'cs_closed',
      restaurantId: 'rest_1',
      status: 'closed',
      openedBy: 'u_cashier',
      openedByName: 'Caja R1',
      openedAtMs: Date.now() - 7200000,
      initialBase: 100000,
      movements: [],
      expectedCash: 150000,
      countedCash: 150000,
      difference: 0,
      totalSales: 50000,
      closedBy: 'u_cashier',
      closedByName: 'Caja R1',
      closedAtMs: Date.now() - 60000,
      version: 2,
      createdAt: now,
      updatedAt: now,
    });

    // Invitations (valid pending, revoked, expired, accepted)
    await setDoc(doc(db, 'restaurants', 'rest_1', 'invitations', 'INV_VALID123456'), {
      code: 'INV_VALID123456',
      restaurantId: 'rest_1',
      restaurantName: 'Restaurante rest_1',
      role: 'mesero',
      createdBy: 'u_admin',
      status: 'pending',
      expiresAt: future,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'restaurants', 'rest_1', 'invitations', 'INV_REVOKED1234'), {
      code: 'INV_REVOKED1234',
      restaurantId: 'rest_1',
      restaurantName: 'Restaurante rest_1',
      role: 'admin',
      createdBy: 'u_admin',
      status: 'revoked',
      expiresAt: future,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'restaurants', 'rest_1', 'invitations', 'INV_EXPIRED1234'), {
      code: 'INV_EXPIRED1234',
      restaurantId: 'rest_1',
      restaurantName: 'Restaurante rest_1',
      role: 'mesero',
      createdBy: 'u_admin',
      status: 'pending',
      expiresAt: past,
      createdAt: now,
      updatedAt: now,
    });
  });
}

before(async () => {
  if (!HAS_EMULATOR) return;
  const rulesPath = path.resolve(import.meta.dirname, 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules },
  });
});

beforeEach(async () => {
  if (!testEnv) return;
  await testEnv.clearFirestore();
  await seedFixtures();
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test('DD-01: Deniega lectura anónima de pedidos', { skip: SKIP_MSG }, async () => {
  const db = testEnv!.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, 'restaurants', 'rest_1', 'orders', 'ord_pending')));
});

test('DD-02: Deniega escritura con correo sin verificar', { skip: SKIP_MSG }, async () => {
  const db = unverifiedCtx('u_spoof').firestore();
  await assertFails(
    setDoc(doc(db, 'restaurants', 'rest_spoof'), {
      ...buildRestaurantDoc('rest_spoof', 'u_spoof', 'free'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('DD-03: Deniega inyección de campos sombra en productos', { skip: SKIP_MSG }, async () => {
  const db = verifiedCtx('u_admin').firestore();
  await assertFails(
    setDoc(doc(db, 'restaurants', 'rest_1', 'products', 'prod_shadow'), {
      id: 'prod_shadow',
      restaurantId: 'rest_1',
      name: 'Arepa',
      categoryId: 'cat_1',
      price: 10000,
      available: true,
      favorite: false,
      variants: [],
      addons: [],
      deleted: false,
      isVerified: true,
      version: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('DD-04: Refuerza aislamiento estricto entre restaurantes (rest_1 vs rest_2)', { skip: SKIP_MSG }, async () => {
  const waiterDb = verifiedCtx('u_waiter').firestore();
  const r2AdminDb = verifiedCtx('u_r2_admin').firestore();

  await assertFails(
    getDocs(query(collection(waiterDb, 'restaurants', 'rest_2', 'orders'), where('restaurantId', '==', 'rest_2')))
  );
  await assertFails(getDoc(doc(waiterDb, 'restaurants', 'rest_2', 'orders', 'ord_r2')));
  await assertFails(getDoc(doc(r2AdminDb, 'restaurants', 'rest_1', 'orders', 'ord_pending')));
  await assertFails(
    updateDoc(doc(r2AdminDb, 'restaurants', 'rest_1', 'products', 'prod_1'), {
      price: 1,
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );
});

test('REQ-01/02: Admin de restaurante NO puede autoasignarse plan premium; solo Platform Admin puede', { skip: SKIP_MSG }, async () => {
  const adminDb = verifiedCtx('u_admin').firestore();
  const platformDb = verifiedCtx('u_platform').firestore();

  // Admin creating a restaurant with plan: 'premium' directly must fail
  const batch = writeBatch(adminDb);
  batch.set(doc(adminDb, 'restaurants', 'rest_new'), {
    ...buildRestaurantDoc('rest_new', 'u_admin', 'premium'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(adminDb, 'restaurants', 'rest_new', 'members', 'u_admin'), {
    uid: 'u_admin',
    restaurantId: 'rest_new',
    displayName: 'Admin R1',
    role: 'admin',
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await assertFails(batch.commit());

  // Restaurant admin updating existing restaurant plan to 'premium' must fail
  await assertFails(
    updateDoc(doc(adminDb, 'restaurants', 'rest_1'), {
      plan: 'premium',
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );

  // Regular admin cannot create or promote /admins/{uid}
  await assertFails(
    setDoc(doc(adminDb, 'admins', 'u_admin'), { role: 'platform_admin', status: 'active' })
  );

  // Verified platform admin CAN update plan on restaurant
  await assertSucceeds(
    updateDoc(doc(platformDb, 'restaurants', 'rest_1'), {
      plan: 'premium',
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );
});

test('DD-05/06: Mesero NO puede alterar precios ni escalar su rol a admin', { skip: SKIP_MSG }, async () => {
  const waiterDb = verifiedCtx('u_waiter').firestore();

  await assertFails(
    updateDoc(doc(waiterDb, 'restaurants', 'rest_1', 'products', 'prod_1'), {
      price: 100,
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );

  await assertFails(
    updateDoc(doc(waiterDb, 'restaurants', 'rest_1', 'members', 'u_waiter'), {
      role: 'admin',
      updatedAt: serverTimestamp(),
    })
  );

  await assertFails(
    updateDoc(doc(waiterDb, 'restaurants', 'rest_1', 'orders', 'ord_pending'), {
      discount: 10000,
      total: 22400,
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );
});

test('REQ-04: Cocina solo avanza estado autorizado y no altera precios, items ni pagos', { skip: SKIP_MSG }, async () => {
  const kitchenDb = verifiedCtx('u_kitchen').firestore();

  // Authorized preparation transition + table status update
  await assertSucceeds(
    updateDoc(doc(kitchenDb, 'restaurants', 'rest_1', 'orders', 'ord_pending'), {
      status: 'preparing',
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(kitchenDb, 'restaurants', 'rest_1', 'tables', 'tbl_1'), {
      status: 'preparing',
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );

  // Forbidden: kitchen altering item quantities/prices or discount or marking paid
  await assertFails(
    updateDoc(doc(kitchenDb, 'restaurants', 'rest_1', 'orders', 'ord_preparing'), {
      status: 'ready',
      subtotal: 0,
      total: 0,
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(kitchenDb, 'restaurants', 'rest_1', 'orders', 'ord_preparing'), {
      status: 'paid',
      paidAmount: 32400,
      closedAtMs: Date.now(),
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );
});

test('REQ-06: Cajero puede liquidar pedido, actualizar caja y liberar mesa en una transacción atómica', { skip: SKIP_MSG }, async () => {
  const cashierDb = verifiedCtx('u_cashier').firestore();
  const orderRef = doc(cashierDb, 'restaurants', 'rest_1', 'orders', 'ord_pending');
  const cashRef = doc(cashierDb, 'restaurants', 'rest_1', 'cashSessions', 'cs_open');
  const tableRef = doc(cashierDb, 'restaurants', 'rest_1', 'tables', 'tbl_1');

  await assertSucceeds(runTransaction(cashierDb, async (tx) => {
    const [orderSnap, cashSnap, tableSnap] = await Promise.all([
      tx.get(orderRef),
      tx.get(cashRef),
      tx.get(tableRef),
    ]);
    assert.equal(orderSnap.exists(), true);
    assert.equal(cashSnap.exists(), true);
    assert.equal(tableSnap.exists(), true);

    tx.update(orderRef, {
      status: 'paid',
      paidAmount: 32400,
      payments: [{
        paymentId: 'pay_cash_atomic_1',
        methodId: 'pm_cash',
        methodName: 'Efectivo',
        amount: 32400,
        receivedAmount: 32400,
        changeAmount: 0,
        tipAmount: 0,
        paidAtMs: Date.now(),
        cashierId: 'u_cashier',
        cashierName: 'Caja R1',
      }],
      closedAtMs: Date.now(),
      version: 2,
      updatedAt: serverTimestamp(),
    });

    tx.update(cashRef, {
      expectedCash: 132400,
      totalSales: 32400,
      salesByMethod: { pm_cash: 32400 },
      appliedPaymentIds: ['pay_cash_atomic_1'],
      version: 2,
      updatedAt: serverTimestamp(),
    });

    tx.update(tableRef, {
      status: 'available',
      currentOrderId: deleteField(),
      guestCount: deleteField(),
      occupiedAt: deleteField(),
      version: 2,
      updatedAt: serverTimestamp(),
    });
  }));
});

test('DD-07/08 & REQ-05: Pedidos pagados y cajas cerradas son inmutables; ajustes solo append-only por admin', { skip: SKIP_MSG }, async () => {
  const adminDb = verifiedCtx('u_admin').firestore();
  const waiterDb = verifiedCtx('u_waiter').firestore();
  const cashierDb = verifiedCtx('u_cashier').firestore();

  // Direct edits on closed cash session or paid order must fail even for admin
  await assertFails(
    updateDoc(doc(adminDb, 'restaurants', 'rest_1', 'cashSessions', 'cs_closed'), {
      countedCash: 999999,
      version: 3,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(waiterDb, 'restaurants', 'rest_1', 'orders', 'ord_paid'), {
      total: 0,
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(adminDb, 'restaurants', 'rest_1', 'orders', 'ord_paid'), {
      discount: 5000,
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );

  // Admin CAN append an auditable adjustment on paid order & closed cash session
  await assertSucceeds(
    setDoc(doc(adminDb, 'restaurants', 'rest_1', 'orders', 'ord_paid', 'adjustments', 'adj_1'), {
      id: 'adj_1',
      restaurantId: 'rest_1',
      orderId: 'ord_paid',
      type: 'refund',
      amountDelta: -5000,
      reason: 'Devolución parcial por demora',
      createdBy: 'u_admin',
      createdByName: 'Admin R1',
      createdAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(adminDb, 'restaurants', 'rest_1', 'cashSessions', 'cs_closed', 'adjustments', 'cadj_1'), {
      id: 'cadj_1',
      restaurantId: 'rest_1',
      cashSessionId: 'cs_closed',
      type: 'cash_correction',
      amountDelta: -2000,
      reason: 'Billete falso detectado en arqueo',
      createdBy: 'u_admin',
      createdByName: 'Admin R1',
      createdAt: serverTimestamp(),
    })
  );

  // Cashier cannot create adjustment; nobody can update or delete an adjustment
  await assertFails(
    setDoc(doc(cashierDb, 'restaurants', 'rest_1', 'orders', 'ord_paid', 'adjustments', 'adj_2'), {
      id: 'adj_2',
      restaurantId: 'rest_1',
      orderId: 'ord_paid',
      type: 'refund',
      amountDelta: -5000,
      reason: 'Intento sin permiso',
      createdBy: 'u_cashier',
      createdByName: 'Caja R1',
      createdAt: serverTimestamp(),
    })
  );
  await assertFails(
    deleteDoc(doc(adminDb, 'restaurants', 'rest_1', 'orders', 'ord_paid', 'adjustments', 'adj_1'))
  );
});

test('DD-09/10/11: Bloquea ID inválido, lectura de PII ajena y falsificación de timestamp', { skip: SKIP_MSG }, async () => {
  const adminDb = verifiedCtx('u_admin').firestore();
  const attackerDb = verifiedCtx('u_attacker').firestore();
  const waiterDb = verifiedCtx('u_waiter').firestore();

  await assertFails(
    setDoc(doc(adminDb, 'restaurants', 'rest_1', 'tables', 'bad$id'), {
      id: 'bad$id',
      restaurantId: 'rest_1',
      zoneId: 'z1',
      name: 'Mesa Mala',
      kind: 'table',
      shape: 'square',
      x: 10,
      y: 10,
      width: 96,
      height: 96,
      rotation: 0,
      capacity: 4,
      status: 'available',
      deleted: false,
      version: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  await assertFails(getDoc(doc(attackerDb, 'users', 'u_victim', 'private', 'info')));

  await assertFails(
    setDoc(doc(waiterDb, 'restaurants', 'rest_1', 'orders', 'ord_fake_time'), {
      ...buildOrderDoc('rest_1', 'ord_fake_time', { status: 'open' }),
      createdAt: Timestamp.fromMillis(1577836800000),
      updatedAt: Timestamp.fromMillis(1577836800000),
    })
  );
});

test('DD-12 & REQ-07/08: Invitaciones de un solo uso con vencimiento y revocación inmediata', { skip: SKIP_MSG }, async () => {
  const attackerDb = verifiedCtx('u_attacker').firestore();
  const revokedDb = verifiedCtx('u_revoked').firestore();
  const joinerDb = verifiedCtx('u_new_waiter').firestore();

  // Revoked member cannot read restaurant data
  await assertFails(getDoc(doc(revokedDb, 'restaurants', 'rest_1', 'orders', 'ord_pending')));

  // Consuming revoked or expired invitation must fail
  for (const [badCode, role] of [
    ['INV_REVOKED1234', 'admin'],
    ['INV_EXPIRED1234', 'mesero'],
  ] as const) {
    const badBatch = writeBatch(attackerDb);
    badBatch.set(doc(attackerDb, 'restaurants', 'rest_1', 'members', 'u_attacker'), {
      uid: 'u_attacker',
      restaurantId: 'rest_1',
      displayName: 'Atacante',
      role,
      status: 'active',
      inviteCode: badCode,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    badBatch.update(doc(attackerDb, 'restaurants', 'rest_1', 'invitations', badCode), {
      status: 'accepted',
      acceptedBy: 'u_attacker',
      updatedAt: serverTimestamp(),
    });
    await assertFails(badBatch.commit());
  }

  // Valid pending invitation atomic accept with matching role succeeds ONCE
  const okBatch = writeBatch(joinerDb);
  okBatch.update(doc(joinerDb,'restaurants','rest_1','teamPolicy','quota'),{count:5,changedUid:'u_new_waiter'});
  okBatch.set(doc(joinerDb, 'restaurants', 'rest_1', 'members', 'u_new_waiter'), {
    uid: 'u_new_waiter',
    restaurantId: 'rest_1',
    displayName: 'Mesero Nuevo',
    role: 'mesero',
    status: 'active',
    inviteCode: 'INV_VALID123456',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  okBatch.update(doc(joinerDb, 'restaurants', 'rest_1', 'invitations', 'INV_VALID123456'), {
    status: 'accepted',
    acceptedBy: 'u_new_waiter',
    updatedAt: serverTimestamp(),
  });
  await assertSucceeds(okBatch.commit());

  // Reusing the same invitation must fail
  const reuseBatch = writeBatch(attackerDb);
  reuseBatch.set(doc(attackerDb, 'restaurants', 'rest_1', 'members', 'u_attacker'), {
    uid: 'u_attacker',
    restaurantId: 'rest_1',
    displayName: 'Reutilizador',
    role: 'mesero',
    status: 'active',
    inviteCode: 'INV_VALID123456',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  reuseBatch.update(doc(attackerDb, 'restaurants', 'rest_1', 'invitations', 'INV_VALID123456'), {
    status: 'accepted',
    acceptedBy: 'u_attacker',
    updatedAt: serverTimestamp(),
  });
  await assertFails(reuseBatch.commit());
});

test('FASE-2: Permite salesByMethod/appliedPaymentIds en caja y ivaTax/incTax en pedidos válidos; rechaza montos negativos', { skip: SKIP_MSG }, async () => {
  const cashierDb = verifiedCtx('u_cashier').firestore();

  await assertSucceeds(
    updateDoc(doc(cashierDb, 'restaurants', 'rest_1', 'orders', 'ord_pending'), {
      discount: 0,
      ivaTax: 2400,
      incTax: 0,
      tax: 2400,
      tip: 0,
      total: 32400,
      paidAmount: 32400,
      payments: [
        {
          paymentId: 'pay_1',
          methodId: 'efectivo',
          methodName: 'Efectivo',
          amount: 32400,
          receivedAmount: 35000,
          changeAmount: 2600,
          tipAmount: 0,
          paidAtMs: Date.now(),
          cashierId: 'u_cashier',
          cashierName: 'Caja R1',
        },
      ],
      status: 'paid',
      closedAtMs: Date.now(),
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );

  await assertSucceeds(
    updateDoc(doc(cashierDb, 'restaurants', 'rest_1', 'cashSessions', 'cs_open'), {
      expectedCash: 82400,
      totalSales: 32400,
      salesByMethod: { Efectivo: 32400 },
      appliedPaymentIds: ['pay_1'],
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );

  await assertFails(
    updateDoc(doc(cashierDb, 'restaurants', 'rest_1', 'cashSessions', 'cs_open'), {
      totalSales: 1000,
      version: 3,
      updatedAt: serverTimestamp(),
    })
  );
});

test('FASE-5: Protege campos comerciales en restaurante y aísla a platform_admin de pedidos/caja del restaurante', { skip: SKIP_MSG }, async () => {
  const adminDb = verifiedCtx('u_admin').firestore();
  const platformDb = verifiedCtx('u_platform').firestore();

  await assertFails(
    updateDoc(doc(adminDb, 'restaurants', 'rest_1'), {
      adFreePermanent: true,
      maxDevices: 5,
      version: 2,
      updatedAt: serverTimestamp(),
    })
  );

  // Platform admin cannot read restaurant operational orders or cashSessions
  await assertFails(getDoc(doc(platformDb, 'restaurants', 'rest_1', 'orders', 'ord_pending')));
  await assertFails(getDoc(doc(platformDb, 'restaurants', 'rest_1', 'cashSessions', 'cs_open')));

  // Platform admin CAN update commercial metadata
  await assertSucceeds(
    updateDoc(doc(platformDb, 'restaurants', 'rest_1'), {
      adFreePermanent: true,
      maxDevices: 5,
      proExpiresAtMs: Date.now() + 30 * 86400000,
      version: 3,
      updatedAt: serverTimestamp(),
    })
  );
});




test('Sin Pro vigente no se pueden crear invitaciones ni modificar la autorización comercial', { skip: SKIP_MSG }, async () => {
  const freeDb = verifiedCtx('u_r2_admin').firestore();
  await testEnv!.withSecurityRulesDisabled(async ctx => {await setDoc(doc(ctx.firestore(), '_platformCommercialV2', 'config', 'restaurants', 'rest_2'), {proExpiresAtMs:0,proRevoked:false});});
  const billing = doc(freeDb, '_platformCommercialV2', 'config', 'restaurants', 'rest_2');
  await assertFails(setDoc(billing, {proExpiresAtMs:Date.now()+86400000,proRevoked:false}));
  await assertFails(getDoc(billing));
  const invite = doc(freeDb, 'restaurants', 'rest_2', 'invitations', 'INV_FREE_BLOCK');
  await assertFails(setDoc(invite, {code:'INV_FREE_BLOCK',restaurantId:'rest_2',restaurantName:'Restaurante',role:'mesero',createdBy:'u_r2_admin',status:'pending',expiresAt:Timestamp.fromMillis(Date.now()+3600000),createdAt:serverTimestamp(),updatedAt:serverTimestamp()}));
});


test('Un dispositivo no reservado por el servidor no puede registrarse en Firebase', {skip: SKIP_MSG}, async () => {
  const db = verifiedCtx('u_admin').firestore();
  await assertFails(setDoc(doc(db,'restaurants','rest_1','devices','dev_unreserved'), {id:'dev_unreserved',restaurantId:'rest_1',uid:'u_admin',userName:'Admin',role:'admin',deviceLabel:'Tablet',status:'active',lastSeenAt:serverTimestamp(),createdAt:serverTimestamp(),updatedAt:serverTimestamp()}));
});


test('Migración inicial Pro permite crear negocio, miembro y pedido en lote; sin Pro deniega pedido', {skip:SKIP_MSG}, async () => {
  for (const paid of [false,true]) {
    const uid=paid?'u_bootstrap_paid':'u_bootstrap_free';
    const rid='acct_'+uid;
    if(paid) await testEnv!.withSecurityRulesDisabled(async ctx => {await setDoc(doc(ctx.firestore(),'_platformCommercialV2','config','restaurants',rid),{proExpiresAtMs:Date.now()+86400000,proRevoked:false});});
    const db=verifiedCtx(uid).firestore();
    const batch=writeBatch(db);
    batch.set(doc(db,'restaurants',rid),{...buildRestaurantDoc(rid,uid),createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
    batch.set(doc(db,'restaurants',rid,'members',uid),{uid,restaurantId:rid,displayName:'Propietario',role:'admin',status:'active',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
    batch.set(doc(db,'restaurants',rid,'orders','ord_bootstrap'),{...buildOrderDoc(rid,'ord_bootstrap',{waiterId:uid}),createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
    if(paid) await assertSucceeds(batch.commit()); else await assertFails(batch.commit());
  }
});


test('Mesero Pro: apertura atómica de mesa, envío y edición durante preparación, sin permisos financieros', {skip:SKIP_MSG}, async()=> {
 const waiter=verifiedCtx('u_waiter').firestore();
 const admin=verifiedCtx('u_admin').firestore();
 const table=doc(admin,'restaurants','rest_1','tables','tbl_waiter_flow');
 await assertSucceeds(setDoc(table,{id:'tbl_waiter_flow',restaurantId:'rest_1',zoneId:'z1',name:'Mesa prueba',kind:'table',shape:'square',x:10,y:10,width:96,height:96,rotation:0,capacity:4,status:'available',deleted:false,version:1,createdAt:serverTimestamp(),updatedAt:serverTimestamp()}));
 const waiterTable=doc(waiter,'restaurants','rest_1','tables','tbl_waiter_flow');
 const order=doc(waiter,'restaurants','rest_1','orders','ord_waiter_flow');
 const batch=writeBatch(waiter);
 batch.set(order,buildOrderDoc('rest_1','ord_waiter_flow',{tableId:'tbl_waiter_flow',tableName:'Mesa prueba',status:'open',items:[],subtotal:0,tax:0,total:0,guestCount:2,createdAt:serverTimestamp(),updatedAt:serverTimestamp()}));
 batch.update(waiterTable,{status:'occupied',currentOrderId:'ord_waiter_flow',guestCount:2,occupiedAt:Date.now(),version:2,updatedAt:serverTimestamp()});
 await assertSucceeds(batch.commit());
 await assertSucceeds(updateDoc(order,{status:'pending',items:[{itemId:'itm_1',productId:'prod_1',productName:'Bandeja',unitPrice:30000,quantity:1,addons:[],batchNumber:1,kitchenStatus:'pending'}],subtotal:30000,tax:2400,total:32400,version:2,updatedAt:serverTimestamp()}));
 await assertSucceeds(updateDoc(doc(admin,'restaurants','rest_1','orders','ord_waiter_flow'),{status:'preparing',version:3,updatedAt:serverTimestamp()}));
 await assertSucceeds(updateDoc(order,{status:'preparing',version:4,updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(order,{discount:1000,total:31400,version:5,updatedAt:serverTimestamp()}));
 await assertSucceeds(updateDoc(order,{status:'ready',version:5,updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(order,{status:'paid',paidAmount:32400,closedAtMs:Date.now(),version:6,updatedAt:serverTimestamp()}));
 await assertSucceeds(getDoc(doc(admin,'restaurants','rest_1','orders','ord_waiter_flow')));
 await assertSucceeds(updateDoc(waiterTable,{status:'pending_payment',version:3,updatedAt:serverTimestamp()}));
});


test('Mesero: transacción real de apertura offline coalescida con estado de cocina', {skip:SKIP_MSG}, async()=> {
 const admin=verifiedCtx('u_admin').firestore();
 const waiter=verifiedCtx('u_waiter').firestore();
 for(const status of ['open','pending','preparing','ready','delivered']){
 const tid='tbl_coalesced_'+status,oid='ord_coalesced_'+status;
 await assertSucceeds(setDoc(doc(admin,'restaurants','rest_1','tables',tid),{id:tid,restaurantId:'rest_1',zoneId:'z1',name:'Mesa offline',kind:'table',shape:'square',x:10,y:10,width:96,height:96,rotation:0,capacity:4,status:'available',deleted:false,version:1,createdAt:serverTimestamp(),updatedAt:serverTimestamp()}));
 const table=doc(waiter,'restaurants','rest_1','tables',tid),order=doc(waiter,'restaurants','rest_1','orders',oid);
 await assertSucceeds(runTransaction(waiter,async tx=>{
 const ts=await tx.get(table),os=await tx.get(order);
 assert.equal(ts.exists(),true);assert.equal(os.exists(),false);
 tx.set(order,buildOrderDoc('rest_1',oid,{tableId:tid,tableName:'Mesa offline',status,guestCount:2,ivaTax:0,incTax:2400,version:4,createdAt:serverTimestamp(),updatedAt:serverTimestamp()}));
 tx.update(table,{status:status==='ready'?'ready':status==='preparing'?'preparing':'occupied',currentOrderId:oid,guestCount:2,occupiedAt:Date.now(),version:2,updatedAt:serverTimestamp()});
 }));
 const visible=await assertSucceeds(getDoc(doc(admin,'restaurants','rest_1','orders',oid)));
 assert.equal(visible.data()?.status,status);
 await assertFails(updateDoc(order,{paidAmount:1000,version:5,updatedAt:serverTimestamp()}));
 }
});

test('Una transferencia invalida la autenticación anterior sin afectar a otro colaborador', {skip:SKIP_MSG}, async()=>{
 const epoch=Math.floor(Date.now()/1000)-5;
 const old=testEnv!.authenticatedContext('u_waiter',{email_verified:true,auth_time:epoch-10}).firestore();
 const current=testEnv!.authenticatedContext('u_waiter',{email_verified:true,auth_time:epoch}).firestore();
 const coworker=verifiedCtx('u_admin').firestore();
 await testEnv!.withSecurityRulesDisabled(async ctx=>{
   await setDoc(doc(ctx.firestore(),'_platformCommercialV2','config','restaurants','acct_u_waiter'),{sessionAuthTimeSec:epoch,sessionExpiresAtMs:Date.now()+3600000});
 });
 const order=(db:typeof current,id:string)=>doc(db,'restaurants','rest_1','orders',id);
 const payload=(id:string)=>buildOrderDoc('rest_1',id,{createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
 await assertFails(setDoc(order(old,'ord_stale'),payload('ord_stale')));
 await assertSucceeds(setDoc(order(current,'ord_current'),payload('ord_current')));
 await assertFails(getDoc(order(old,'ord_current')));
 await assertFails(updateDoc(order(old,'ord_current'),{status:'preparing',version:2,updatedAt:serverTimestamp()}));
 await assertSucceeds(getDoc(order(coworker,'ord_current')));
 await assertFails(setDoc(doc(old,'_platformCommercialV2','config','restaurants','acct_u_waiter'),{sessionAuthTimeSec:epoch-10,sessionExpiresAtMs:Date.now()+3600000}));
 await testEnv!.withSecurityRulesDisabled(async ctx=>{
   await updateDoc(doc(ctx.firestore(),'_platformCommercialV2','config','restaurants','acct_u_waiter'),{sessionExpiresAtMs:Date.now()-1});
 });
 await assertFails(getDoc(order(current,'ord_current')));
 await assertFails(setDoc(order(current,'ord_expired'),payload('ord_expired')));
 await assertSucceeds(getDoc(order(coworker,'ord_current')));
});

test('Delegated admin cannot edit owner or team, delete members or create invitations', {skip:SKIP_MSG}, async()=>{
 await testEnv!.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),'restaurants','rest_1','members','u_delegate'),{uid:'u_delegate',restaurantId:'rest_1',displayName:'Delegado',role:'admin',status:'active',createdAt:Timestamp.now(),updatedAt:Timestamp.now()});});
 const db=verifiedCtx('u_delegate').firestore();
 await assertFails(updateDoc(doc(db,'restaurants','rest_1','members','u_admin'),{role:'mesero',updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(doc(db,'restaurants','rest_1','members','u_admin'),{status:'revoked',updatedAt:serverTimestamp()}));
 await assertFails(deleteDoc(doc(db,'restaurants','rest_1','members','u_admin')));
 await assertFails(updateDoc(doc(db,'restaurants','rest_1','members','u_waiter'),{role:'admin',updatedAt:serverTimestamp()}));
 await assertFails(setDoc(doc(db,'restaurants','rest_1','invitations','INV_DELEGATE123'),{code:'INV_DELEGATE123',restaurantId:'rest_1',restaurantName:'Restaurante',role:'admin',createdBy:'u_delegate',status:'pending',expiresAt:Timestamp.fromMillis(Date.now()+3600000),createdAt:serverTimestamp(),updatedAt:serverTimestamp()}));
 await assertSucceeds(getDoc(doc(db,'restaurants','rest_1')));
});

test('Owner assigns one delegate atomically; delegate manages ordinary employees only',{skip:SKIP_MSG},async()=>{
 const owner=verifiedCtx('u_admin').firestore();
 const slot=doc(owner,'restaurants','rest_1','teamPolicy','delegate');
 const batch=writeBatch(owner);batch.set(slot,{uid:'u_waiter'});batch.update(doc(owner,'restaurants','rest_1','members','u_waiter'),{role:'admin',updatedAt:serverTimestamp()});await assertSucceeds(batch.commit());
 const second=writeBatch(owner);second.set(slot,{uid:'u_cashier'});second.update(doc(owner,'restaurants','rest_1','members','u_cashier'),{role:'admin',updatedAt:serverTimestamp()});await assertFails(second.commit());
 const delegate=verifiedCtx('u_waiter').firestore();await assertSucceeds(updateDoc(doc(delegate,'restaurants','rest_1','members','u_cashier'),{role:'mesero',updatedAt:serverTimestamp()}));await assertFails(updateDoc(doc(delegate,'restaurants','rest_1','members','u_cashier'),{role:'admin',updatedAt:serverTimestamp()}));await assertFails(updateDoc(doc(delegate,'restaurants','rest_1','members','u_admin'),{status:'revoked',updatedAt:serverTimestamp()}));
});

test('Legacy delegated admin may be demoted or confirmed by the owner without a prior slot',{skip:SKIP_MSG},async()=>{
 await testEnv!.withSecurityRulesDisabled(async ctx=>{await updateDoc(doc(ctx.firestore(),'restaurants','rest_1','members','u_waiter'),{role:'admin'});});
 const owner=verifiedCtx('u_admin').firestore();
 await assertSucceeds(updateDoc(doc(owner,'restaurants','rest_1','members','u_waiter'),{role:'mesero',updatedAt:serverTimestamp()}));
 const batch=writeBatch(owner);batch.set(doc(owner,'restaurants','rest_1','teamPolicy','delegate'),{uid:'u_waiter'});batch.update(doc(owner,'restaurants','rest_1','members','u_waiter'),{role:'admin',updatedAt:serverTimestamp()});await assertSucceeds(batch.commit());
});

test('Shared membership cap: fifth allowed, sixth and count tampering rejected, revocation frees one slot',{skip:SKIP_MSG},async()=>{
 const db=verifiedCtx('u_admin').firestore();
 const quota=doc(db,'restaurants','rest_1','teamPolicy','quota');
 const revoked=doc(db,'restaurants','rest_1','members','u_revoked');
 const first=writeBatch(db);first.update(quota,{count:5,changedUid:'u_revoked'});first.update(revoked,{status:'active',updatedAt:serverTimestamp()});await assertSucceeds(first.commit());
 const extra=doc(db,'restaurants','rest_1','members','u_extra');
 const data={uid:'u_extra',restaurantId:'rest_1',displayName:'Extra',role:'mesero',status:'active',createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
 await assertFails(setDoc(extra,data));
 const sixth=writeBatch(db);sixth.update(quota,{count:6,changedUid:'u_extra'});sixth.set(extra,data);await assertFails(sixth.commit());
 await assertFails(updateDoc(quota,{count:4,changedUid:'u_waiter'}));
 const release=writeBatch(db);release.update(quota,{count:4,changedUid:'u_revoked'});release.update(revoked,{status:'revoked',updatedAt:serverTimestamp()});await assertSucceeds(release.commit());
 const next=writeBatch(db);next.update(quota,{count:5,changedUid:'u_extra'});next.set(extra,data);await assertSucceeds(next.commit());
 await assertFails(deleteDoc(extra));
});

test('QR notification is readable only by eligible staff; private QR documents remain server-only',{skip:SKIP_MSG},async()=>{
 await testEnv!.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  await setDoc(doc(db,'restaurants','rest_1','qrSignals','inbox'),{eventId:'a'.repeat(64),updatedAt:Timestamp.now()});
  await setDoc(doc(db,'restaurants','rest_1','qrRequests','req1'),{restaurantId:'rest_1',payload:'private'});
  await setDoc(doc(db,'_publicMenuConfig','rest_1'),{enabled:true});
 });
 for(const uid of ['u_admin','u_waiter','u_cashier']){
  const db=verifiedCtx(uid).firestore();
  await assertSucceeds(getDoc(doc(db,'restaurants','rest_1','qrSignals','inbox')));
  await assertFails(setDoc(doc(db,'restaurants','rest_1','qrSignals','inbox'),{eventId:'fake'}));
  await assertFails(getDoc(doc(db,'restaurants','rest_1','qrRequests','req1')));
  await assertFails(getDoc(doc(db,'_publicMenuConfig','rest_1')));
 }
 for(const uid of ['u_kitchen','u_revoked','u_r2_admin']){
  await assertFails(getDoc(doc(verifiedCtx(uid).firestore(),'restaurants','rest_1','qrSignals','inbox')));
 }
 await assertFails(getDoc(doc(testEnv!.unauthenticatedContext().firestore(),'restaurants','rest_1','qrSignals','inbox')));
 await testEnv!.withSecurityRulesDisabled(async ctx=>{await updateDoc(doc(ctx.firestore(),'_platformCommercialV2','config','restaurants','rest_1'),{proExpiresAtMs:Date.now()-1000});});
 await assertFails(getDoc(doc(verifiedCtx('u_admin').firestore(),'restaurants','rest_1','qrSignals','inbox')));
});

test('purchase ledger is inaccessible to all direct client roles',{skip:SKIP_MSG},async()=>{
 if(!testEnv)throw new Error('Missing emulator');
 await testEnv.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  await setDoc(doc(db,'_proPurchaseLedger','rest_1'),{payload:'private'});
  await setDoc(doc(db,'_proPurchaseLedger','rest_1','months','2026-12'),{payload:'private'});
 });
 for(const uid of ['u_admin','u_waiter','u_platform','u_r2_admin']){
  const db=verifiedCtx(uid).firestore();
  for(const ref of [doc(db,'_proPurchaseLedger','rest_1'),doc(db,'_proPurchaseLedger','rest_1','months','2026-12')]){
   await assertFails(getDoc(ref));await assertFails(setDoc(ref,{payload:'tampered'}));await assertFails(deleteDoc(ref));
  }
  await assertFails(getDocs(collection(db,'_proPurchaseLedger','rest_1','months')));
 }
 const anon=testEnv.unauthenticatedContext().firestore();
 await assertFails(getDoc(doc(anon,'_proPurchaseLedger','rest_1')));
});

test('expense ledger is inaccessible to direct client roles',{skip:SKIP_MSG},async()=>{
 if(!testEnv)throw new Error('Missing emulator');
 await testEnv.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),'_proExpenseLedger','rest_1','months','2026-12'),{payload:'private'});});
 for(const uid of ['u_admin','u_waiter','u_platform','u_r2_admin']){
  const db=verifiedCtx(uid).firestore(),ref=doc(db,'_proExpenseLedger','rest_1','months','2026-12');
  await assertFails(getDoc(ref));await assertFails(setDoc(ref,{payload:'tampered'}));await assertFails(deleteDoc(ref));
  await assertFails(getDocs(collection(db,'_proExpenseLedger','rest_1','months')));
 }
 await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(),'_proExpenseLedger','rest_1','months','2026-12')));
});

test('menu offer storage denies direct client access',{skip:SKIP_MSG},async()=>{
 if(!testEnv)throw new Error('Missing emulator');
 await testEnv.withSecurityRulesDisabled(async ctx=>{await setDoc(doc(ctx.firestore(),'_proMenuOffers','rest_1'),{payload:'private'});});
 for(const uid of ['u_admin','u_waiter','u_platform','u_r2_admin']){
  const db=verifiedCtx(uid).firestore(),ref=doc(db,'_proMenuOffers','rest_1');
  await assertFails(getDoc(ref));await assertFails(setDoc(ref,{payload:'tampered'}));await assertFails(deleteDoc(ref));
 }
 await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(),'_proMenuOffers','rest_1')));
});

test('promotional checkout: direct clients cannot settle before or after server claim',{skip:SKIP_MSG},async()=>{
 if(!testEnv)throw new Error('Missing emulator');
 const {promotionalCheckoutConflict}=await import('./src/utils/menuOffers');
 const seed=async(closed=false,reassigned=false)=>{
  await testEnv!.withSecurityRulesDisabled(async ctx=>{
   const db=ctx.firestore();
   await setDoc(doc(db,'restaurants','rest_1','orders','ord_promo'),buildOrderDoc('rest_1','ord_promo',{status:'delivered',tableId:'tbl_1',discount:3000,tax:2160,ivaTax:0,incTax:2160,total:29160,appliedMenuOffer:{offerId:'promo1',offerRevision:1,name:'Combo',discountCop:3000,appliedAtMs:Date.now(),basketKey:'qa'}}));
   await updateDoc(doc(db,'restaurants','rest_1','tables','tbl_1'),{status:'occupied',currentOrderId:reassigned?'ord_pending':'ord_promo'});
   await updateDoc(doc(db,'restaurants','rest_1','cashSessions','cs_open'),{status:closed?'closed':'open',expectedCash:100000,totalSales:0,appliedPaymentIds:[],salesByMethod:{}});
  });
 };
 const pay=async(uid:string,id:string)=>{
  const db=verifiedCtx(uid).firestore();
  const order=doc(db,'restaurants','rest_1','orders','ord_promo'),cash=doc(db,'restaurants','rest_1','cashSessions','cs_open'),table=doc(db,'restaurants','rest_1','tables','tbl_1');
  return runTransaction(db,async tx=>{
   const [o,c,t]=await Promise.all([tx.get(order),tx.get(cash),tx.get(table)]);
   const data=o.data()!,shift=c.data()!;
   if(data.status==='paid'||data.version!==1)return false;
   if(promotionalCheckoutConflict({orderId:'ord_promo',localTableId:'tbl_1',remoteTableId:data.tableId,cashSessionId:'cs_open',cashExists:c.exists(),cashOpen:shift.status==='open',releaseTableId:'tbl_1',tableExists:t.exists(),tableOrderId:t.data()?.currentOrderId}))return false;
   tx.update(order,{status:'paid',paidAmount:29160,payments:[{paymentId:id,methodId:'pm_cash',methodName:'Efectivo',amount:29160,receivedAmount:29160,changeAmount:0,tipAmount:0,paidAtMs:Date.now(),cashierId:uid,cashierName:uid}],closedAtMs:Date.now(),version:2,updatedAt:serverTimestamp()});
   tx.update(cash,{expectedCash:129160,totalSales:29160,appliedPaymentIds:[id],salesByMethod:{Efectivo:29160},version:2,updatedAt:serverTimestamp()});
   tx.update(table,{status:'available',currentOrderId:deleteField(),version:2,updatedAt:serverTimestamp()});
   return true;
  });
 };
 const verify=async(paid:boolean,reassigned=false)=>{
  const db=verifiedCtx('u_admin').firestore();
  const [o,c,t]=await Promise.all([getDoc(doc(db,'restaurants','rest_1','orders','ord_promo')),getDoc(doc(db,'restaurants','rest_1','cashSessions','cs_open')),getDoc(doc(db,'restaurants','rest_1','tables','tbl_1'))]);
  assert.equal(o.data()?.paidAmount,paid?29160:0);assert.equal(o.data()?.payments.length,paid?1:0);assert.equal(c.data()?.totalSales,paid?29160:0);assert.equal(c.data()?.appliedPaymentIds.length,paid?1:0);assert.equal(t.data()?.currentOrderId,paid?undefined:reassigned?'ord_pending':'ord_promo');
 };
 await seed(true);assert.equal(await pay('u_admin','closed'),false);await verify(false);
 await seed(false,true);assert.equal(await pay('u_admin','moved'),false);await verify(false,true);
 await seed();
 const db=verifiedCtx('u_admin').firestore();
 await assertFails(updateDoc(doc(db,'restaurants','rest_1','orders','ord_promo'),{discount:1,updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(doc(db,'restaurants','rest_1','orders','ord_promo'),{paidAmount:1,total:1,version:2,updatedAt:serverTimestamp()}));
 await assertFails(pay('u_waiter','unauthorized'));
 await verify(false);
 // No direct settlement is allowed, including before a server claim.
 const od=doc(db,'restaurants','rest_1','orders','ord_promo'),cd=doc(db,'restaurants','rest_1','cashSessions','cs_open'),td=doc(db,'restaurants','rest_1','tables','tbl_1');
 for(const uid of ['u_admin','u_cashier']){
  const ref=doc(verifiedCtx(uid).firestore(),'restaurants','rest_1','orders','ord_promo');
  await assertFails(updateDoc(ref,{status:'paid',paidAmount:29160,payments:[{paymentId:'diag',amount:29160}],closedAtMs:Date.now(),version:2,updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref,{tip:1000,total:30160,version:2,updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref,{status:'cancelled',version:2,updatedAt:serverTimestamp()}));
  await assertFails(pay(uid,'direct-'+uid));
 }
 const results=await Promise.allSettled([pay('u_admin','p1'),pay('u_cashier','p2')]);
 assert.equal(results.filter(r=>r.status==='rejected'&&r.reason?.code==='permission-denied').length,2);
 await verify(false);

 // A server-owned claim freezes every direct order mutation, even by its holder.
 await seed();
 await testEnv!.withSecurityRulesDisabled(async ctx=>{
  await setDoc(doc(ctx.firestore(),'_proCheckoutClaims','rest_1','orders','ord_promo'),{uid:'u_admin',attemptId:'a1'});
 });
 for(const uid of ['u_admin','u_cashier','u_waiter','u_r2_admin','u_platform']){
  const client=verifiedCtx(uid).firestore();
  const claim=doc(client,'_proCheckoutClaims','rest_1','orders','ord_promo');
  await assertFails(getDoc(claim));await assertFails(setDoc(claim,{uid}));await assertFails(deleteDoc(claim));
  await assertFails(updateDoc(doc(client,'restaurants','rest_1','orders','ord_promo'),{tip:0,version:2,updatedAt:serverTimestamp()}));
 }
 await testEnv!.withSecurityRulesDisabled(async ctx=>{
  await setDoc(doc(ctx.firestore(),'_proCheckoutClaims','rest_1','cashLocks','cs_open'),{orderIds:['ord_promo']});
 });
 const cashLock=doc(db,'_proCheckoutClaims','rest_1','cashLocks','cs_open');
 await assertFails(getDoc(cashLock));await assertFails(deleteDoc(cashLock));
 await assertFails(updateDoc(td,{status:'available',currentOrderId:deleteField(),version:2,updatedAt:serverTimestamp()}));
 await assertFails(deleteDoc(td));
 const closure={status:'closed',countedCash:100000,difference:0,closedBy:'u_admin',closedByName:'Admin',closedAtMs:Date.now(),version:2,updatedAt:serverTimestamp()};
 await assertFails(updateDoc(cd,closure));
 await assertFails(pay('u_admin','claimed-admin'));
 await assertFails(pay('u_cashier','claimed-cashier'));
 await verify(false);
 await testEnv!.withSecurityRulesDisabled(async ctx=>{await deleteDoc(doc(ctx.firestore(),'_proCheckoutClaims','rest_1','orders','ord_promo'));await deleteDoc(doc(ctx.firestore(),'_proCheckoutClaims','rest_1','cashLocks','cs_open'));});
 await assertFails(pay('u_admin','after-server-release'));await verify(false);

});

test('QR thumbnails: bounded product field, admin Pro only; originals and arbitrary data denied', {skip:SKIP_MSG}, async()=>{
 const admin=verifiedCtx('u_admin').firestore(),waiter=verifiedCtx('u_waiter').firestore(),foreign=verifiedCtx('u_r2_admin').firestore();
 const path=['restaurants','rest_1','products','prod_1'] as const;
 const jpeg='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAEAAQDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCrAQjn/9k=';
 await assertSucceeds(updateDoc(doc(admin,...path),{qrThumbnailJpeg:jpeg,version:2,updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(doc(waiter,...path),{qrThumbnailJpeg:null,version:3,updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(doc(foreign,...path),{qrThumbnailJpeg:jpeg,version:3,updatedAt:serverTimestamp()}));
 await assertFails(getDoc(doc(testEnv!.unauthenticatedContext().firestore(),...path)));
 await assertFails(updateDoc(doc(admin,...path),{qrThumbnailJpeg:'data:image/svg+xml;base64,AAAA',version:3,updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(doc(admin,...path),{qrThumbnailJpeg:'/9j/'+'A'.repeat(48000),version:3,updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(doc(admin,...path),{localImageDataUrl:'data:image/jpeg;base64,'+jpeg,version:3,updatedAt:serverTimestamp()}));
 await assertSucceeds(updateDoc(doc(admin,...path),{qrThumbnailJpeg:null,version:3,updatedAt:serverTimestamp()}));
});
