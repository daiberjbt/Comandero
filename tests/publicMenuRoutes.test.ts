import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { registerPublicMenuRoutes } from '../server/publicMenuRoutes';
import type { PublicMenuRepository } from '../server/publicMenuRepository';
import type { RestaurantConfig, TableNode, MenuProduct } from '../src/types/models';

test('QR routes enforce active subscription, owner authorization, token revocation and limited projection',async()=>{
 const token='a'.repeat(64);
 let offerReads=0,offerFailure=false;
 let pro=true,enabled=true,foreign=false,deleted=false,mutations=0,ordering=false;
 const restaurant={id:'r1',name:'Cafe',currency:'COP',categories:[],ownerId:'private-owner'} as unknown as RestaurantConfig;
 const table=()=>({id:'t1',restaurantId:foreign?'r2':'r1',name:'Mesa 1',kind:'table',status:'available',deleted,...(ordering?{}:{currentOrderId:'private-order'})}) as TableNode;
 const product={id:'p1',restaurantId:'r1',name:'Cafe',price:5000,available:true,deleted:false,variants:[],addons:[]} as unknown as MenuProduct;
 const record=()=>({restaurantId:'r1',tableId:'t1',token,enabled});
 const repository:PublicMenuRepository={
  ordering:async()=>ordering,
  getLink:async()=>record(),
  changeLink:async(_r,_t,action)=>{mutations++;enabled=action!=='disable';return record();},
  resolve:async raw=>raw===token&&enabled?record():null,
  restaurant:async()=>restaurant,table:async()=>table(),products:async()=>[product,{...product,id:'p2',restaurantId:'r2'}]
 };
 const app=express();app.use(express.json());
 registerPublicMenuRoutes(app,{repository:()=>repository,offers:async()=>{offerReads++;if(offerFailure)throw new Error('unavailable');return [{revision:1,offer:{id:'private-offer',name:'Dos cafés',enabled:true,startDate:'2020-01-01',endDate:'2099-12-31',weekdays:[0,1,2,3,4,5,6],startMinute:0,endMinute:1440,requirements:[{productId:'p1',quantity:2}],benefit:{kind:'combo',priceCop:8000}}}];},billing:async()=>({proRevoked:!pro,proExpiresAtMs:Date.now()+60000}),authorizeOwner:async(req,res)=>{if(req.headers.authorization==='Bearer owner')return true;res.status(403).json({ok:false});return false;}});
 const server=await new Promise<Server>(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 try{
  const addr=server.address();assert(addr&&typeof addr!=='string');
  const post=(route:string,body:unknown,owner=false)=>fetch('http://127.0.0.1:'+addr.port+'/api/qr-menu/'+route,{method:'POST',headers:{'Content-Type':'application/json',...(owner?{Authorization:'Bearer owner'}:{})},body:JSON.stringify(body)});
  const view=()=>post('view',{token});
  const manage=(action:string,owner=false)=>post('manage',{restaurantId:'r1',tableId:'t1',action},owner);
  assert.equal((await post('view',{token:'invalid'})).status,404);
  assert.equal((await manage('disable')).status,403);assert.equal(mutations,0);
  const ok=await view();assert.equal(ok.status,200);const body=await ok.json();assert.equal(body.menu.orderingEnabled,false);assert.equal(body.menu.products.length,1);assert.doesNotMatch(JSON.stringify(body),/private-owner|private-order/);
  assert.equal(body.menu.offers[0].priceCop,8000);assert.doesNotMatch(JSON.stringify(body),/private-offer/);
  offerFailure=true;assert.deepEqual((await (await view()).json()).menu.offers,[]);offerFailure=false;
  ordering=true;assert.equal((await (await view()).json()).menu.orderingEnabled,true);ordering=false;
  const readsBeforeExpiry=offerReads;pro=false;assert.equal((await view()).status,404);assert.equal(offerReads,readsBeforeExpiry);assert.equal((await manage('rotate',true)).status,403);assert.equal(mutations,0);
  pro=true;foreign=true;assert.equal((await view()).status,404);foreign=false;
  deleted=true;assert.equal((await view()).status,404);deleted=false;
  assert.equal((await manage('disable',true)).status,200);assert.equal((await view()).status,404);
  assert.equal((await manage('enable',true)).status,200);assert.equal((await view()).status,200);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
