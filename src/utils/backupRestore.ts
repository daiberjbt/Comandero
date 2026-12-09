import type {MenuProduct,TableNode} from '../types/models';

type Versioned={id:string;version:number;deleted?:boolean;updatedAtMs:number;restaurantId:string};
/** Merge only live backup records; an old tombstone is never a request to delete current data. */
export function restoreLiveRecords<T extends Versioned>(backup:readonly T[],current:readonly T[],restaurantId:string,now:number):T[]{
 const existing=new Map(current.filter(x=>x.restaurantId===restaurantId).map(x=>[x.id,x]));
 const result=new Map<string,T>();
 for(const item of backup){
  if(item.deleted||item.restaurantId!==restaurantId)continue;
  const old=existing.get(item.id);
  result.set(item.id,{...item,deleted:false,version:Math.max(0,old?.version||0,item.version||0)+1,updatedAtMs:now});
 }
 return [...result.values()];
}
export function restoreCatalog(backup:readonly MenuProduct[],current:readonly MenuProduct[],restaurantId:string,now:number){
 return restoreLiveRecords(backup,current,restaurantId,now);
}
/** Restore layout without reopening an old paid order or overwriting a live table assignment. */
export function restoreTableLayout(backup:readonly TableNode[],current:readonly TableNode[],restaurantId:string,now:number):TableNode[]{
 const existing=new Map(current.filter(t=>t.restaurantId===restaurantId).map(t=>[t.id,t]));
 return restoreLiveRecords(backup,current,restaurantId,now).map(t=>{
  const old=existing.get(t.id);
  if(old&&!old.deleted)return {...t,status:old.status,currentOrderId:old.currentOrderId,guestCount:old.guestCount,occupiedAt:old.occupiedAt};
  return {...t,status:t.status==='out_of_service'?'out_of_service':'available',currentOrderId:undefined,guestCount:undefined,occupiedAt:undefined};
 });
}
