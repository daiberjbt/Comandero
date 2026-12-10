import type { Express, Request, Response, NextFunction } from 'express';
import { hasPublicMenuPro, projectPublicMenu, projectPublicOffers, qrTokenPattern } from './publicMenuPolicy.ts';
import { createSlidingWindowRateLimiter } from './requestLimits.ts';
import type { PublicMenuRepository } from './publicMenuRepository.ts';

type Dependencies={
 repository:()=>PublicMenuRepository;
 offers?:(restaurantId:string)=>Promise<import('../src/utils/menuOffers').MenuOfferRecord[]>;
 authorizeOwner:(req:Request,res:Response,restaurantId:string)=>Promise<boolean>;
 authorizeStaff?:(req:Request,res:Response,restaurantId:string)=>Promise<boolean>;
 billing:(restaurantId:string)=>Promise<{proRevoked:boolean;proExpiresAtMs:number|null}|undefined>;
};
const validId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);
const unavailable=(res:Response)=>res.status(404).json({ok:false,error:'Menú no disponible.'});
export function registerPublicMenuRoutes(app:Express,deps:Dependencies){
 const safe=(fn:(req:Request,res:Response)=>Promise<unknown>)=>(req:Request,res:Response,next:NextFunction)=>{Promise.resolve().then(()=>fn(req,res)).catch(next);};
 const globalLimit=createSlidingWindowRateLimiter(180,60000,1);
 const perToken=createSlidingWindowRateLimiter(40,60000,3000);
 const orderLimit=createSlidingWindowRateLimiter(8,60000,3000);
 const callLimit=createSlidingWindowRateLimiter(4,60000,3000);
 const inboxLimit=createSlidingWindowRateLimiter(180,60000,3000);
 const adminLimit=createSlidingWindowRateLimiter(40,60000,3000);
 const limited=(res:Response,limit:{allowed:boolean;retryAfterSec:number})=>{if(limit.allowed)return false;res.setHeader('Retry-After',String(limit.retryAfterSec));res.status(429).json({ok:false,error:'Demasiadas solicitudes. Intenta nuevamente.'});return true;};
 app.post('/api/qr-menu/manage',safe(async(req,res)=>{
  const {restaurantId,tableId,action}=req.body??{};
  if(!validId(restaurantId)||!validId(tableId)||!['status','enable','disable','rotate'].includes(action))return res.status(400).json({ok:false,error:'Solicitud inválida.'});
  if(!await deps.authorizeOwner(req,res,restaurantId))return;
  if(limited(res,adminLimit(restaurantId)))return;
  if(!hasPublicMenuPro(await deps.billing(restaurantId)))return res.status(403).json({ok:false,error:'Necesitas Plan Pro vigente.'});
  const repo=deps.repository();
  const table=await repo.table(restaurantId,tableId);
  if(!table||table.id!==tableId||table.restaurantId!==restaurantId||table.kind!=='table'||(action!=='disable'&&(table.deleted||table.status==='out_of_service')))return unavailable(res);
  const link=action==='status'?await repo.getLink(restaurantId,tableId):await repo.changeLink(restaurantId,tableId,action);
  return res.json({ok:true,enabled:link?.enabled??false,token:link?.token??null});
 }));
 // Token is sent in a POST body to avoid access logs and referrer leaks.
 app.post('/api/qr-menu/view',safe(async(req,res)=>{
  res.setHeader('Referrer-Policy','no-referrer');
  const token=req.body?.token;
  if(typeof token!=='string'||!qrTokenPattern.test(token))return unavailable(res);
  if(limited(res,globalLimit('global'))||limited(res,perToken(token)))return;
  const repo=deps.repository(),link=await repo.resolve(token);
  if(!link)return unavailable(res);
  const billing=await deps.billing(link.restaurantId);
  if(!hasPublicMenuPro(billing))return unavailable(res);
  const [restaurant,table]=await Promise.all([repo.restaurant(link.restaurantId),repo.table(link.restaurantId,link.tableId)]);
  if(!restaurant||restaurant.id!==link.restaurantId||!table||table.id!==link.tableId||table.restaurantId!==link.restaurantId||table.deleted||table.kind!=='table'||table.status==='out_of_service')return unavailable(res);
  const products=await repo.products(link.restaurantId);
  const ordering=await repo.ordering?.(link.restaurantId)===true;
  // Promotions are optional: an unavailable offer catalog must never break the menu.
  let offers:ReturnType<typeof projectPublicOffers>=[];
  if(deps.offers){try{offers=projectPublicOffers(await deps.offers(link.restaurantId),products,link.restaurantId,billing?.proExpiresAtMs??null);}catch{/* keep existing menu available */}}
  if(!hasPublicMenuPro(billing))return unavailable(res);
  return res.json({ok:true,menu:{offers,...projectPublicMenu(restaurant,table,products,ordering&&((table.status==='available'&&!table.currentOrderId)||(typeof table.currentOrderId==='string'&&validId(table.currentOrderId)&&['occupied','preparing','ready'].includes(table.status)))),orderingConfigured:ordering}});
 }));
 app.post('/api/qr-menu/config',safe(async(req,res)=>{
  const {restaurantId,enabled}=req.body??{};
  if(!validId(restaurantId)||(enabled!==undefined&&typeof enabled!=='boolean'))return res.status(400).json({ok:false});
  if(!await deps.authorizeOwner(req,res,restaurantId))return;
  if(limited(res,adminLimit(restaurantId)))return;
  if(!hasPublicMenuPro(await deps.billing(restaurantId)))return res.status(403).json({ok:false,error:'Necesitas Plan Pro vigente.'});
  const repo=deps.repository();if(!repo.ordering||!repo.setOrdering)return res.status(503).json({ok:false});
  if(enabled!==undefined)await repo.setOrdering(restaurantId,enabled);
  return res.json({ok:true,enabled:await repo.ordering(restaurantId)});
 }));
 app.post('/api/qr-menu/order',safe(async(req,res)=>{
  const {token,requestId,lines}=req.body??{};
  if(typeof token!=='string'||!qrTokenPattern.test(token)||typeof requestId!=='string'||! /^[a-f0-9-]{36}$/.test(requestId)||!Array.isArray(lines)||lines.length<1||lines.length>20)return res.status(400).json({ok:false,error:'Pedido inválido.'});
  if(limited(res,globalLimit('global'))||limited(res,orderLimit(token)))return;
  const repo=deps.repository(),link=await repo.resolve(token);
  if(!link||!repo.submit||!hasPublicMenuPro(await deps.billing(link.restaurantId)))return unavailable(res);
  const result=await repo.submit(link,requestId,lines);
  if(result==='invalid')return res.status(409).json({ok:false,error:'El menú cambió. Actualiza y revisa tu pedido.'});
  if(result==='unavailable')return res.status(409).json({ok:false,error:'No se puede enviar el pedido ahora. Consulta con el mesero o vuelve a intentar.'});
  return res.json({ok:true});
 }));
 app.post('/api/qr-menu/call',safe(async(req,res)=>{
  const token=req.body?.token;
  if(typeof token!=='string'||!qrTokenPattern.test(token))return unavailable(res);
  if(limited(res,globalLimit('global'))||limited(res,callLimit(token)))return;
  const repo=deps.repository(),link=await repo.resolve(token);
  if(!link||!repo.callWaiter||!hasPublicMenuPro(await deps.billing(link.restaurantId)))return unavailable(res);
  const result=await repo.callWaiter(link);
  if(result==='unavailable')return unavailable(res);
  return res.json({ok:true});
 }));
 app.post('/api/qr-menu/inbox',safe(async(req,res)=>{
  const {restaurantId,id,status,expectedOrderId}=req.body??{};
  if(!validId(restaurantId)||(expectedOrderId!==undefined&&!validId(expectedOrderId))||(id!==undefined&&(!validId(id)||!['accepted','rejected'].includes(status))))return res.status(400).json({ok:false});
  if(!await (deps.authorizeStaff??deps.authorizeOwner)(req,res,restaurantId))return;
  if(limited(res,inboxLimit(restaurantId)))return;
  if(!hasPublicMenuPro(await deps.billing(restaurantId)))return res.status(403).json({ok:false});
  const repo=deps.repository();if(!repo.inbox||!repo.resolveRequest)return res.status(503).json({ok:false});
  let orderId:string|null=null;
  if(id!==undefined&&status==='accepted'){
   if(!repo.acceptRequest)return res.status(503).json({ok:false});
   orderId=await repo.acceptRequest(restaurantId,id,expectedOrderId);
   if(!orderId)return res.status(409).json({ok:false,error:'La comanda aún no se ha sincronizado, cambió o tiene pagos. Revisa la mesa y vuelve a intentar.'});
  }else if(id!==undefined&&!await repo.resolveRequest(restaurantId,id,'rejected'))return res.status(409).json({ok:false,error:'La solicitud ya cambió.'});
  return res.json({ok:true,orderId,requests:await repo.inbox(restaurantId)});
 }));
}
