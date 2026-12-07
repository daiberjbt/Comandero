// A document is permanently bound to one verified account. Old async work cannot switch databases.
export function verifiedAccountScope(user: { uid: string; emailVerified: boolean } | null): string | null {
  return user?.emailVerified ? user.uid : null;
}
export function accountDatabaseName(base: string, uid: string | null): string {
  return uid === null ? base + '__isolated_guest' : base + '__isolated_user_' + encodeURIComponent(uid);
}
export function localRestaurantIdForUser(uid: string | null): string {
  return uid === null ? 'local_rest_default' : 'local_' + uid;
}
let scope: string | null | undefined;
export function bindAccountScope(uid: string | null): void {
  if (scope !== undefined && scope !== uid) throw new Error('Cambio de cuenta: recarga requerida.');
  scope = uid;
}
export function boundAccountScope(): string | null {
  if (scope === undefined) throw new Error('La sesión aún no está inicializada.');
  return scope;
}
