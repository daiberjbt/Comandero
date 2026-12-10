import type {IDBPDatabase} from 'idb';
type JournalSchema={meta:{key:string;value:{key:string;value:unknown}}};
export type PurchaseJournalDb=IDBPDatabase<JournalSchema>;
export async function reservePurchaseOperation(db:PurchaseJournalDb,key:string,action:unknown){
 const tx=db.transaction('meta','readwrite'),row=await tx.store.get(key);
 if(row?.value!==undefined&&JSON.stringify(row.value)!==JSON.stringify(action)){await tx.done;return {ok:false as const,pending:row.value};}
 await tx.store.put({key,value:action});await tx.done;return {ok:true as const};
}
export async function clearPurchaseOperation(db:PurchaseJournalDb,key:string,action:unknown){
 const tx=db.transaction('meta','readwrite'),row=await tx.store.get(key);
 if(row&&JSON.stringify(row.value)===JSON.stringify(action))await tx.store.delete(key);
 await tx.done;
}
export async function recoverPurchaseOperation(db:PurchaseJournalDb,key:string){return (await db.get('meta',key))?.value??null;}
