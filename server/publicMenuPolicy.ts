import { randomBytes, createHash } from 'node:crypto';
import type { MenuProduct, RestaurantConfig, TableNode } from '../src/types/models';

export function hasPublicMenuPro(billing: { proRevoked: boolean; proExpiresAtMs: number | null } | undefined, now = Date.now()): boolean {
  return !!billing && billing.proRevoked === false && typeof billing.proExpiresAtMs === 'number' && Number.isFinite(billing.proExpiresAtMs) && billing.proExpiresAtMs > now;
}
export const qrTokenPattern = /^[a-f0-9]{64}$/;
export function generateMenuToken(): string { return randomBytes(32).toString('hex'); }
export function hashMenuToken(token: string): string {
  if (!qrTokenPattern.test(token)) throw new Error('Invalid menu token');
  return createHash('sha256').update(token).digest('hex');
}
function safeImage(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
}
export function projectPublicMenu(restaurant: RestaurantConfig, table: TableNode, products: MenuProduct[], orderingEnabled: boolean) {
  if (table.restaurantId !== restaurant.id || table.deleted || table.kind !== 'table' || table.status === 'out_of_service') throw new Error('Menu unavailable');
  const options = (items: MenuProduct['variants']) => items.filter(o => Number.isSafeInteger(o.extraPrice) && o.extraPrice >= 0).map(o => ({id:o.id,name:o.name,extraPrice:o.extraPrice}));
  return {
    restaurantName: restaurant.name, tableName: table.name, currency: restaurant.currency,
    orderingEnabled: orderingEnabled === true,
    categories: restaurant.categories.map(c => ({id:c.id,name:c.name})),
    products: products.filter(p => p.restaurantId === restaurant.id && !p.deleted && p.available && Number.isSafeInteger(p.price) && p.price >= 0).map(p => ({
      id:p.id,name:p.name,description:p.description,categoryId:p.categoryId,price:p.price,
      variants:options(p.variants),addons:options(p.addons),imageUrl:safeImage(p.imageUrl)
    }))
  };
}
