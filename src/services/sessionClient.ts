import {doc,onSnapshot} from 'firebase/firestore';
import {db,auth} from './firebaseClient';
import {getMeta,setMeta} from '../db/indexedDb';
import type {User} from 'firebase/auth';
export type SessionLease={uid:string;deviceId:string;generation:number;issuedAtMs:number;expiresAtMs:number;kind:string;keyId:string;staffProExpiresAtMs?:number;restaurantId?:string};
type Envelope={token:string;signingPublicKey:{keyId:string;publicJwk:JsonWebKey}};
export type SessionResult={mode:'active'|'finish_only'|'blocked'|'conflict'|'limit'|'unavailable'|'replaced'|'reauthenticate'|'slot_unavailable'|'subscription_suspended'|'member_revoked'|'access_restored';restaurantId?:string;generation?:number;expiresAtMs?:number};
const key=(uid:string)=>'sessionLease::'+uid;
const decode=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
async function verify(e:Envelope,uid:string,deviceId:string):Promise<SessionLease|null>{
 try{
 if(typeof e?.token!=='string'||e.token.length>8192)return null;
 const [p,s,...rest]=e.token.split('.');if(!p||!s||rest.length)return null;
 const jwk=e.signingPublicKey.publicJwk;if(jwk.kty!=='EC'||jwk.crv!=='P-256')return null;
 const k=await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
 if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},k,decode(s),new TextEncoder().encode(p)))return null;
 const l=JSON.parse(new TextDecoder().decode(decode(p))) as SessionLease;
 if(l.kind!=='comandero-session-v1'||l.keyId!==e.signingPublicKey.keyId||l.uid!==uid||l.deviceId!==deviceId||![l.generation,l.issuedAtMs,l.expiresAtMs].every(Number.isSafeInteger)||l.generation<1||l.expiresAtMs<=l.issuedAtMs||l.expiresAtMs-l.issuedAtMs>72*3600000)return null;
 if(l.restaurantId!==undefined&&(typeof l.restaurantId!=='string'||! /^[a-zA-Z0-9_-]{1,128}$/.test(l.restaurantId)))return null;
 if(l.staffProExpiresAtMs!==undefined&&(!Number.isSafeInteger(l.staffProExpiresAtMs)||l.staffProExpiresAtMs<l.issuedAtMs))return null;
 return l;
 }catch{return null;}
}
export async function clearSessionLease(uid:string){await setMeta(key(uid),null);}
export async function checkOfflineSession(uid:string,deviceId:string):Promise<SessionResult>{
 const e=await getMeta<Envelope|null>(key(uid),null);if(!e)return {mode:'blocked'};
 const l=await verify(e,uid,deviceId);if(!l)return {mode:'blocked'};
 const now=Date.now(),previous=await getMeta<number>('sessionClock::'+uid,0);
 if(now+60000<Math.max(previous,l.issuedAtMs))return {mode:'blocked'};
 await setMeta('sessionClock::'+uid,Math.max(now,previous,l.issuedAtMs));
 if(typeof l.staffProExpiresAtMs==='number'&&now>=l.staffProExpiresAtMs)return {mode:'subscription_suspended'};
 return {mode:now>=l.expiresAtMs?'finish_only':'active',generation:l.generation,expiresAtMs:l.expiresAtMs,restaurantId:l.restaurantId};
}
export async function authorizeSession(user:User,deviceId:string,restaurantId:string,confirmGeneration?:number,canContinue:()=>boolean=()=>true):Promise<SessionResult>{
 const current=()=>canContinue()&&auth.currentUser?.uid===user.uid;
 if(!current())return {mode:'blocked'};
 const cached=await checkOfflineSession(user.uid,deviceId);
 if(!current())return {mode:'blocked'};
 if(!navigator.onLine)return cached;
 try{
 const response=await fetch('/api/session/authorize',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+await user.getIdToken()},body:JSON.stringify({deviceId,restaurantId,confirmGeneration}),signal:AbortSignal.timeout(15000)});
 const data=await response.json();
 if(!current())return {mode:'blocked'};
 if(response.status===409){
 if(data.code==='session_conflict'||data.code==='session_changed'){
 const replaced=cached.generation!==undefined&&confirmGeneration===undefined;await clearSessionLease(user.uid);return {mode:replaced?'replaced':'conflict',generation:data.generation};
 }
 if(data.code==='transfer_limit')return {mode:'limit',generation:data.generation};
 if(data.code==='session_reauthenticate')return {mode:'reauthenticate'};
 if(data.code==='subscription_suspended'){await clearSessionLease(user.uid);return {mode:'subscription_suspended'};}
 if(data.code==='device_slot_unavailable'){await clearSessionLease(user.uid);return {mode:'slot_unavailable'};}
 }
 if(data.code==='member_revoked'){await clearSessionLease(user.uid);return {mode:'member_revoked'};}
 if(response.status===401||response.status===403){await clearSessionLease(user.uid);return {mode:'blocked'};}
 if(!response.ok||!data.ok)return response.status>=500||response.status===429?(cached.mode==='blocked'?{mode:'unavailable'}:cached):{mode:'blocked'};
 const envelope:Envelope={token:data.token,signingPublicKey:data.signingPublicKey};
 const l=await verify(envelope,user.uid,deviceId);if(!l||!current()||(l.restaurantId&&l.restaurantId!==data.restaurantId))return {mode:'blocked'};
 await setMeta(key(user.uid),envelope);
 if(!current()){await clearSessionLease(user.uid);return {mode:'blocked'};}
 await setMeta('sessionClock::'+user.uid,l.issuedAtMs);
 const result=await checkOfflineSession(user.uid,deviceId);
 if(!current()){await clearSessionLease(user.uid);return {mode:'blocked'};}
 return {...result,restaurantId:l.restaurantId??(typeof data.restaurantId==='string'?data.restaurantId:undefined),mode:data.restored===true&&result.mode==='active'?'access_restored':result.mode};
 }catch{return !current()?{mode:'blocked'}:cached.mode==='blocked'?{mode:'unavailable'}:cached;}
}

export async function checkRemoteSession(user:User,deviceId:string,generation:number):Promise<'current'|'replaced'|'unavailable'|'subscription_suspended'|'member_revoked'>{
 try{
 const res=await fetch('/api/session/status',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+await user.getIdToken()},body:JSON.stringify({deviceId,generation}),signal:AbortSignal.timeout(15000)});
 if(!res.ok)return 'unavailable';
 const data=await res.json();
 if(data.code==='subscription_suspended')return 'subscription_suspended';
 if(data.code==='member_revoked')return 'member_revoked';
 return data.ok===true&&typeof data.current==='boolean'?(data.current?'current':'replaced'):'unavailable';
 }catch{return 'unavailable';}
}

/** Observe a minimal server-owned signal; never trust cached snapshots for revocation. */
export function observeAccountSession(uid:string,generation:number,onReplaced:()=>void,onUnavailable:()=>void):()=>void{
 return onSnapshot(doc(db,'accountSessions',uid),{includeMetadataChanges:true},snap=>{
   if(snap.metadata.fromCache)return;
   if(!snap.exists()){onUnavailable();return;}
   const value=snap.data();
   if(!Number.isSafeInteger(value.generation)){onUnavailable();return;}
   if(value.generation>generation)onReplaced();
   else if(value.generation<generation)onUnavailable();
 },()=>onUnavailable());
}
