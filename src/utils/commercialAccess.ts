import type { UserRole } from '../types/models';

/** A new owner's billing record is keyed by acct_<uid>; local accounts use local_<uid>. */
export function isBillingOwnerAccount(input: {
  role: UserRole;
  restaurantId: string;
  ownerId?: string | null;
  uid: string;
}): boolean {
  return input.role === 'admin' && (
    input.restaurantId === `acct_${input.uid}` ||
    input.restaurantId.startsWith('local_') ||
    input.ownerId === input.uid
  );
}
