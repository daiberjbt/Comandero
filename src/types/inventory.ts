/** Quantities use integer base units (g, ml, or units); money uses integer COP. */
export type StockUnit = 'g' | 'ml' | 'unit';
export interface Ingredient {
  id: string; restaurantId: string; name: string; unit: StockUnit;
  minimumQuantity: number; active: boolean;
}
export interface StockBalance {
  ingredientId: string; restaurantId: string; quantity: number;
  inventoryValueCop: number; revision: number;
}
export interface RecipeLine {ingredientId: string; quantity: number}
export interface ProductRecipe {
  restaurantId: string; productId: string; revision: number; lines: RecipeLine[];
}
export type StockReason = 'purchase' | 'preparation' | 'waste' | 'adjustment_in' | 'adjustment_out';
export interface StockMovement {
  id: string; restaurantId: string; ingredientId: string; reason: StockReason;
  quantity: number; valueCop: number; occurredAtMs: number; actorUid: string;
  sourceId: string;
}
export interface RecipeCostSnapshot {
  restaurantId: string; productId: string; recipeRevision: number; portions: number;
  lines: Array<{ingredientId:string; quantity:number; costCop:number}>;
  totalCostCop: number;
}
