type PwaUpdaterListener = () => void;

export interface PwaUpdateState {
  needRefresh: boolean;
  offlineReady: boolean;
  updating: boolean;
}

let state: PwaUpdateState = {
  needRefresh: false,
  offlineReady: false,
  updating: false,
};

let triggerUpdateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
const listeners = new Set<PwaUpdaterListener>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribePwaUpdate(listener: PwaUpdaterListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPwaUpdateSnapshot(): PwaUpdateState {
  return state;
}

export function setPwaUpdateAvailable(updateFn: (reloadPage?: boolean) => Promise<void>) {
  triggerUpdateFn = updateFn;
  state = {
    ...state,
    needRefresh: true,
    updating: false,
  };
  emit();
}

export function setPwaOfflineReady() {
  state = {
    ...state,
    offlineReady: true,
  };
  emit();
}

export function dismissPwaUpdateBanner() {
  state = {
    ...state,
    needRefresh: false,
    offlineReady: false,
  };
  emit();
}

export async function applyPwaUpdate(): Promise<void> {
  if (!triggerUpdateFn || state.updating) return;
  state = { ...state, updating: true };
  emit();
  try {
    await triggerUpdateFn(true);
  } catch {
    state = { ...state, updating: false };
    emit();
  }
}
