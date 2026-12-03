import type { CloudSyncTelemetry, UserRole } from '../types/models';

const createInitialTelemetry = (): CloudSyncTelemetry => ({
  sessionStartedAtMs: Date.now(),
  queriesExecuted: 0,
  docsReceived: 0,
  docsSkippedUnchanged: 0,
  writesExecuted: 0,
  skippedPreReads: 0,
  retriesCount: 0,
  permanentErrorsCount: 0,
  coalescedOpsCount: 0,
  historyQueriesCount: 0,
  lastSyncDurationMs: 0,
  totalSyncDurationMs: 0,
  syncRunsCount: 0,
  activeListeners: [],
  activeRole: null,
  cloudEnabled: false,
});

let telemetry: CloudSyncTelemetry = createInitialTelemetry();
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeFirebaseMetrics(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getFirebaseMetricsSnapshot(): CloudSyncTelemetry {
  return telemetry;
}

export function resetFirebaseMetrics() {
  telemetry = {
    ...createInitialTelemetry(),
    activeListeners: telemetry.activeListeners,
    activeRole: telemetry.activeRole,
    cloudEnabled: telemetry.cloudEnabled,
  };
  notifyListeners();
}

export function recordQueryExecuted(docsCount: number, skippedUnchanged = 0) {
  telemetry = {
    ...telemetry,
    queriesExecuted: telemetry.queriesExecuted + 1,
    docsReceived: telemetry.docsReceived + Math.max(0, docsCount),
    docsSkippedUnchanged: telemetry.docsSkippedUnchanged + Math.max(0, skippedUnchanged),
  };
  notifyListeners();
}

export function recordDocsSkipped(count: number) {
  if (count <= 0) return;
  telemetry = {
    ...telemetry,
    docsSkippedUnchanged: telemetry.docsSkippedUnchanged + count,
  };
  notifyListeners();
}

export function recordWriteExecuted(count = 1) {
  if (count <= 0) return;
  telemetry = {
    ...telemetry,
    writesExecuted: telemetry.writesExecuted + count,
  };
  notifyListeners();
}

export function recordSkippedPreRead(count = 1) {
  if (count <= 0) return;
  telemetry = {
    ...telemetry,
    skippedPreReads: telemetry.skippedPreReads + count,
  };
  notifyListeners();
}

export function recordOutboxRetry() {
  telemetry = {
    ...telemetry,
    retriesCount: telemetry.retriesCount + 1,
  };
  notifyListeners();
}

export function recordPermanentError() {
  telemetry = {
    ...telemetry,
    permanentErrorsCount: telemetry.permanentErrorsCount + 1,
  };
  notifyListeners();
}

export function recordOutboxCoalesced(count = 1) {
  if (count <= 0) return;
  telemetry = {
    ...telemetry,
    coalescedOpsCount: telemetry.coalescedOpsCount + count,
  };
  notifyListeners();
}

export function recordHistoryQuery(docsCount: number) {
  telemetry = {
    ...telemetry,
    historyQueriesCount: telemetry.historyQueriesCount + 1,
    queriesExecuted: telemetry.queriesExecuted + 1,
    docsReceived: telemetry.docsReceived + Math.max(0, docsCount),
  };
  notifyListeners();
}

export function recordSyncRunDuration(durationMs: number) {
  const safeDuration = Math.max(0, Math.round(durationMs));
  telemetry = {
    ...telemetry,
    lastSyncDurationMs: safeDuration,
    totalSyncDurationMs: telemetry.totalSyncDurationMs + safeDuration,
    syncRunsCount: telemetry.syncRunsCount + 1,
  };
  notifyListeners();
}

export function setActiveListenerSummary(
  cloudEnabled: boolean,
  role: UserRole | null,
  activeListeners: string[]
) {
  telemetry = {
    ...telemetry,
    cloudEnabled,
    activeRole: role,
    activeListeners: [...activeListeners],
  };
  notifyListeners();
}
