import { initializeApp } from 'firebase/app';
import { initializeAuth, browserSessionPersistence, browserLocalPersistence, browserPopupRedirectResolver } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const installedMode = typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: window-controls-overlay)').matches || (navigator as Navigator & {standalone?: boolean}).standalone === true);
const app = installedMode ? initializeApp(firebaseConfig, 'comandero-installed') : initializeApp(firebaseConfig);

function createFirestoreClient(): Firestore {
  const canUsePersistentCache =
    typeof window !== 'undefined' && typeof indexedDB !== 'undefined';

  if (canUsePersistentCache) {
    try {
      return initializeFirestore(
        app,
        {
          localCache: memoryLocalCache(),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      // Fallback if Firestore instance was already initialized (e.g. HMR) or IndexedDB is restricted
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }

  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = createFirestoreClient();
export const auth = initializeAuth(app, { persistence: installedMode ? browserLocalPersistence : browserSessionPersistence, popupRedirectResolver: browserPopupRedirectResolver });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userIdMasked?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    providerIds?: string[];
  };
}

function redactSensitiveText(raw: string): string {
  return raw
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email-redactado]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [token-redactado]');
}

function maskUid(uid?: string | null): string | null {
  if (!uid) return null;
  return uid.length > 6 ? `***${uid.slice(-4)}` : '***';
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: redactSensitiveText(rawMessage).slice(0, 300),
    authInfo: {
      userIdMasked: maskUid(auth.currentUser?.uid),
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      providerIds:
        auth.currentUser?.providerData?.map((provider) => provider.providerId).filter(Boolean) || [],
    },
    operationType,
    path: path ? redactSensitiveText(path) : null,
  };
  console.error('Firestore Error:', errInfo.operationType, errInfo.path, errInfo.error);
  throw new Error(JSON.stringify(errInfo));
}
