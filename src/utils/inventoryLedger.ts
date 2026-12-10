import type { Ingredient, ProductRecipe, RecipeCostSnapshot, StockBalance, StockMovement, StockUnit } from '../types/inventory';

const ID=/^[A-Za-z0-9_-]{1,128}$/;
const MAX_LINES=100;
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
const nonnegative=(n:number)=>Number.isSafeInteger(n)&&n>=0;
function requireValid(ok:boolean, message:string): asserts ok {if(!ok) throw new Error(message);}
function validId(id:string):boolean{return typeof id==='string'&&ID.test(id);}
function safeAdd(a:number,b:number):number{const n=a+b;requireValid(nonnegative(n),'Valor fuera de rango');return n;}
function safeMultiply(a:number,b:number):number{const n=a*b;requireValid(positive(n),'Cantidad fuera de rango');return n;}
function proportion(value:number,part:number,total:number):number{
  requireValid(nonnegative(value)&&nonnegative(part)&&positive(total)&&part<=total,'Proporción inválida');
  // Integer arithmetic avoids floating point drift and preserves the full remaining value on depletion.
  return Number((BigInt(value)*BigInt(part)+BigInt(total)/2n)/BigInt(total));
}
export function toBaseQuantity(quantity:string,unit:StockUnit|'kg'|'l'):number {
  requireValid(typeof quantity==='string'&&/^\d{1,12}(?:[.,]\d{1,3})?$/.test(quantity),'Cantidad inválida');
  requireValid(['g','ml','unit','kg','l'].includes(unit),'Unidad inválida');
  const [whole,fraction='']=quantity.replace(',','.').split('.');
  const milli=BigInt(whole)*1000n+BigInt(fraction.padEnd(3,'0'));
  const base=unit==='kg'||unit==='l'?milli:milli/1000n;
  requireValid((unit==='kg'||unit==='l'||milli%1000n===0n)&&base>0n&&base<=BigInt(Number.MAX_SAFE_INTEGER),'Usa cantidades enteras en la unidad base');
  return Number(base);
}
export function validateIngredient(i:Ingredient):void{
  requireValid(validId(i.id)&&validId(i.restaurantId)&&typeof i.name==='string'&&i.name.trim().length>0&&i.name.length<=120&&['g','ml','unit'].includes(i.unit)&&nonnegative(i.minimumQuantity)&&typeof i.active==='boolean','Insumo inválido');
}
function validateBalance(b:StockBalance):void{
  requireValid(validId(b.restaurantId)&&validId(b.ingredientId)&&nonnegative(b.quantity)&&nonnegative(b.inventoryValueCop)&&nonnegative(b.revision)&&(b.quantity!==0||b.inventoryValueCop===0),'Saldo inválido');
}
/** Pure transition. Caller must persist movement and balance atomically with a unique movement ID. */
export function applyStockMovement(balance:StockBalance, movement:StockMovement, existingMovement?:StockMovement):StockBalance{
  validateBalance(balance);
  requireValid(movement.restaurantId===balance.restaurantId&&movement.ingredientId===balance.ingredientId&&validId(movement.id)&&validId(movement.sourceId)&&validId(movement.actorUid)&&positive(movement.quantity)&&nonnegative(movement.valueCop)&&positive(movement.occurredAtMs),'Movimiento inválido');
  requireValid(['purchase','preparation','waste','adjustment_in','adjustment_out'].includes(movement.reason),'Tipo de movimiento inválido');
  if(existingMovement){
    const fields=['id','restaurantId','ingredientId','reason','quantity','valueCop','occurredAtMs','actorUid','sourceId'] as const;
    requireValid(fields.every(k=>existingMovement[k]===movement[k]),'Identificador de movimiento en conflicto');
    return balance;
  }
  const incoming=movement.reason==='purchase'||movement.reason==='adjustment_in';
  if(incoming)return {...balance,quantity:safeAdd(balance.quantity,movement.quantity),inventoryValueCop:safeAdd(balance.inventoryValueCop,movement.valueCop),revision:safeAdd(balance.revision,1)};
  requireValid(movement.quantity<=balance.quantity,'Existencias insuficientes');
  const expected=proportion(balance.inventoryValueCop,movement.quantity,balance.quantity);
  requireValid(movement.valueCop===expected,'Costo de salida desactualizado');
  return {...balance,quantity:balance.quantity-movement.quantity,inventoryValueCop:balance.inventoryValueCop-expected,revision:safeAdd(balance.revision,1)};
}
export function stockIssueCost(balance:StockBalance,quantity:number):number{
  validateBalance(balance);requireValid(positive(quantity)&&quantity<=balance.quantity,'Existencias insuficientes');
  return proportion(balance.inventoryValueCop,quantity,balance.quantity);
}
export function isLowStock(ingredient:Ingredient,balance:StockBalance):boolean{
  validateIngredient(ingredient);validateBalance(balance);
  requireValid(ingredient.id===balance.ingredientId&&ingredient.restaurantId===balance.restaurantId,'Insumo de otro restaurante');
  return ingredient.active&&balance.quantity<=ingredient.minimumQuantity;
}
export function estimateRecipeCost(recipe:ProductRecipe,portions:number,balances:ReadonlyMap<string,StockBalance>):RecipeCostSnapshot{
  requireValid(validId(recipe.restaurantId)&&validId(recipe.productId)&&positive(recipe.revision)&&positive(portions)&&Array.isArray(recipe.lines)&&recipe.lines.length>0&&recipe.lines.length<=MAX_LINES,'Receta inválida');
  const seen=new Set<string>();let totalCostCop=0;
  const lines=recipe.lines.map(line=>{
    requireValid(validId(line.ingredientId)&&positive(line.quantity)&&!seen.has(line.ingredientId),'Ingrediente duplicado o inválido');seen.add(line.ingredientId);
    const balance=balances.get(line.ingredientId);
    requireValid(!!balance&&balance.restaurantId===recipe.restaurantId&&balance.ingredientId===line.ingredientId,'Insumo de otro restaurante o inexistente');
    const quantity=safeMultiply(line.quantity,portions);const costCop=stockIssueCost(balance,quantity);
    totalCostCop=safeAdd(totalCostCop,costCop);return {ingredientId:line.ingredientId,quantity,costCop};
  });
  return {restaurantId:recipe.restaurantId,productId:recipe.productId,recipeRevision:recipe.revision,portions,lines,totalCostCop};
}
export function directMargin(netRevenueCop:number,costCop:number):{marginCop:number;percent:number|null}{
  requireValid(nonnegative(netRevenueCop)&&nonnegative(costCop),'Importe inválido');
  const marginCop=netRevenueCop-costCop;
  return {marginCop,percent:netRevenueCop===0?null:Math.round(marginCop/netRevenueCop*10000)/100};
}
