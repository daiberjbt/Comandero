// Internal local adapter. Do not expose in UI before server/rules/sync/backup integration.
import { getDb } from './indexedDb';
import { boundAccountScope } from './accountScope';
import { applyStockMovement, validateIngredient } from '../utils/inventoryLedger';
import { canUseProModule, type ProModule, type ProSessionMode, type ProModuleSettings } from '../utils/proModules';
import type { EffectiveEntitlementState, UserRole } from '../types/models';
import type { Ingredient, StockBalance, StockMovement, ProductRecipe } from '../types/inventory';

export interface InventoryAccess {
  uid:string; restaurantId:string; role:UserRole; sessionMode:ProSessionMode;
  entitlement:EffectiveEntitlementState; settings:ProModuleSettings;
}
type AccessProvider=()=>InventoryAccess;
const validId=(v:string)=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
function requireAccess(current:AccessProvider,module:ProModule,expected?:InventoryAccess):InventoryAccess{
  const a=current();
  if(!validId(a.uid)||!validId(a.restaurantId)||boundAccountScope()!==a.uid||
    (expected&&(expected.uid!==a.uid||expected.restaurantId!==a.restaurantId))||
    !canUseProModule({...a,module}))throw new Error('Acceso Pro no autorizado');
  return a;
}
export function createInventoryRepository(current:AccessProvider){
  async function list(){
    const a=requireAccess(current,'inventory');
    const db=await getDb();requireAccess(current,'inventory',a);
    const tx=db.transaction(['ingredients','stockBalances'],'readonly');
    const [ingredients,balances]=await Promise.all([
      tx.objectStore('ingredients').index('by-restaurant').getAll(a.restaurantId),
      tx.objectStore('stockBalances').index('by-restaurant').getAll(a.restaurantId),
    ]);
    await tx.done;requireAccess(current,'inventory',a);
    return {ingredients,balances};
  }
  async function saveIngredient(ingredient:Ingredient){
    const a=requireAccess(current,'inventory');
    validateIngredient(ingredient);
    if(ingredient.restaurantId!==a.restaurantId)throw new Error('Insumo de otro restaurante');
    const db=await getDb();requireAccess(current,'inventory',a);
    const tx=db.transaction(['ingredients','stockBalances'],'readwrite');
    try{
      const key:[string,string]=[a.restaurantId,ingredient.id];
      const old=await tx.objectStore('ingredients').get(key);
      const balance=await tx.objectStore('stockBalances').get(key);
      requireAccess(current,'inventory',a);
      // Never reinterpret historical quantities under a different unit.
      if(old&&old.unit!==ingredient.unit)throw new Error('No se puede cambiar la unidad base de un insumo existente');
      if(!old&&balance)throw new Error('Saldo sin insumo');
      await tx.objectStore('ingredients').put(ingredient);
      if(!balance)await tx.objectStore('stockBalances').put({restaurantId:a.restaurantId,ingredientId:ingredient.id,quantity:0,inventoryValueCop:0,revision:0});
      await tx.done;
    }catch(e){try{tx.abort()}catch{};await tx.done.catch(()=>{});throw e;}
  }
  async function recordMovement(movement:StockMovement):Promise<StockBalance>{
    const a=requireAccess(current,'inventory');
    if(movement.restaurantId!==a.restaurantId||movement.actorUid!==a.uid)throw new Error('Movimiento no autorizado');
    const db=await getDb();requireAccess(current,'inventory',a);
    const tx=db.transaction(['ingredients','stockBalances','stockMovements'],'readwrite');
    try{
      const key:[string,string]=[a.restaurantId,movement.ingredientId];
      const [ingredient,balance,previous]=await Promise.all([
        tx.objectStore('ingredients').get(key),tx.objectStore('stockBalances').get(key),
        tx.objectStore('stockMovements').get([a.restaurantId,movement.id]),
      ]);
      requireAccess(current,'inventory',a);
      if(!ingredient||!balance||(!ingredient.active&&!previous))throw new Error('Insumo no disponible');
      const next=applyStockMovement(balance,movement,previous);
      if(!previous){
        await tx.objectStore('stockMovements').add(movement);
        await tx.objectStore('stockBalances').put(next);
      }
      await tx.done;return next;
    }catch(e){try{tx.abort()}catch{};await tx.done.catch(()=>{});throw e;}
  }
  async function saveRecipe(recipe:ProductRecipe,expectedRevision:number){
    const a=requireAccess(current,'recipes');
    if(recipe.restaurantId!==a.restaurantId||!validId(recipe.productId)||
      !Number.isSafeInteger(expectedRevision)||expectedRevision<0||
      !Number.isSafeInteger(recipe.revision)||recipe.revision!==expectedRevision+1||
      !Array.isArray(recipe.lines)||recipe.lines.length<1||recipe.lines.length>100)throw new Error('Receta inválida');
    const seen=new Set<string>();
    for(const line of recipe.lines){
      if(!validId(line.ingredientId)||seen.has(line.ingredientId)||!Number.isSafeInteger(line.quantity)||line.quantity<=0)throw new Error('Ingrediente inválido o duplicado');
      seen.add(line.ingredientId);
    }
    const db=await getDb();requireAccess(current,'recipes',a);
    const tx=db.transaction(['productRecipes','ingredients','products'],'readwrite');
    try{
      const key:[string,string]=[a.restaurantId,recipe.productId];
      const [old,product,ingredients]=await Promise.all([
        tx.objectStore('productRecipes').get(key),tx.objectStore('products').get(recipe.productId),
        Promise.all(recipe.lines.map(l=>tx.objectStore('ingredients').get([a.restaurantId,l.ingredientId]))),
      ]);
      requireAccess(current,'recipes',a);
      if(!product||product.restaurantId!==a.restaurantId||product.deleted||
        (old?.revision??0)!==expectedRevision||ingredients.some(i=>!i||!i.active||i.restaurantId!==a.restaurantId))throw new Error('Receta desactualizada o producto/insumo no disponible');
      await tx.objectStore('productRecipes').put(recipe);await tx.done;
    }catch(e){try{tx.abort()}catch{};await tx.done.catch(()=>{});throw e;}
  }
  async function listRecipes(){
    const a=requireAccess(current,'recipes');const db=await getDb();requireAccess(current,'recipes',a);
    const rows=await db.getAllFromIndex('productRecipes','by-restaurant',a.restaurantId);
    requireAccess(current,'recipes',a);return rows;
  }
  return {list,saveIngredient,recordMovement,saveRecipe,listRecipes};
}
