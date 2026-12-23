import type { OrderRecord, UserRole } from '../types/models';

/**
 * Produces a compact, value-free diagnostic for a failed order transaction.
 * It records field names and write targets only; never customer or payment data.
 */
export function describeOrderWriteDiagnostic(
  activeRole: UserRole,
  remote: Record<string, unknown> | undefined,
  next: OrderRecord,
  payload: Record<string, unknown>,
  writeTargets: string[],
  writeDetails: string[]
): string {
  const remoteData = remote || {};
  const changed = Object.keys(payload)
    .filter((key) =>
      key !== 'updatedAt' &&
      JSON.stringify(payload[key]) !== JSON.stringify(remoteData[key])
    )
    .slice(0, 5);

  return [
    `role=${activeRole}`,
    `remote=${remote ? 'exists' : 'missing'}`,
    `status=${String(remoteData.status ?? '?')}>${next.status}`,
    `version=${String(remoteData.version ?? '?')}>${next.version}`,
    `promo=${'appliedMenuOffer' in remoteData ? 1 : 0}/${next.appliedMenuOffer ? 1 : 0}`,
    `orderFields=${changed.join(',') || '-'}`,
    `targets=${writeTargets.join('+') || 'order'}`,
    `writes=${writeDetails.map((detail) => detail.slice(0, 40)).join(';')}`,
  ].join('|').slice(0, 260);
}
