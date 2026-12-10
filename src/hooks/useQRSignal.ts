import { useEffect,useState,useRef } from 'react';
import { doc,onSnapshot } from 'firebase/firestore';
import { db } from '../services/firebaseClient';
import { useComandero } from '../context/ComanderoContext';
export function useQRSignal(){
 const {role,firebaseUser,cloudRestaurantId,entitlement,accountSession,effectiveCloudSyncEnabled,isOnline}=useComandero();
 const enabled=['admin','mesero','cajero'].includes(role)&&entitlement.verified&&entitlement.proConfigured&&!entitlement.proExpired&&typeof entitlement.proExpiresAtMs==='number'&&entitlement.proExpiresAtMs>Date.now()&&effectiveCloudSyncEnabled&&isOnline&&!!firebaseUser&&!!cloudRestaurantId&&accountSession.mode==='active';
 const [eventId,setEventId]=useState('');
 const [unread,setUnread]=useState(false);
 const previous=useRef('');
 useEffect(()=>{
  setEventId('');setUnread(false);previous.current='';
  if(!enabled)return;
  let live=true;
  const unsub=onSnapshot(doc(db,'restaurants',cloudRestaurantId,'qrSignals','inbox'),{includeMetadataChanges:true},snap=>{
   if(!live||snap.metadata.fromCache||!snap.exists())return;
   const value=snap.data();const id=value.eventId;
   if(typeof id!=='string'||! /^[a-f0-9]{64}$/.test(id)||id===previous.current)return;
   const first=!previous.current;previous.current=id;setEventId(id);
   const at=value.updatedAt?.toMillis?.();
   if(value.kind==='new'&&(!first||(typeof at==='number'&&Date.now()-at<120000)))setUnread(true);
   else if(value.kind==='resolved')setUnread(false);
  },()=>{if(live){setUnread(false);}});
  return()=>{live=false;unsub();};
 },[enabled,cloudRestaurantId,firebaseUser?.uid,accountSession.generation,role]);
 return {eventId:enabled?eventId:'',unread:enabled&&unread,acknowledge:()=>setUnread(false)};
}
