import type { Express, Request, Response, NextFunction } from 'express';
import { hasPublicMenuPro, projectPublicMenu, qrTokenPattern } from './publicMenuPolicy.ts';
import { createSlidingWindowRateLimiter } from './requestLimits.ts';
import type { PublicMenuRepository } from './publicMenuRepository.ts';

type Dependencies={
 repository:()=>PublicMenuRepository;
 authorizeOwner:(req:Request,res:Response,restaurantId:string)=>Promise<boolean>;
 billing:(restaurantId:string)=>Promise<{proRevoked:boolean;proExpiresAtMs:number|null}|undefined>;
};
const validId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);
const unavailable=(res:Response)=>res.status(404).json({ok:false,error:'Menú no disponible.'});
export function registerPublicMenuRoutes(app:Express,deps:Dependencies){
 const safe=(fn:(req:Request,res:Response)=>Promise<unknown>)=>(req:Request,res:Response,next:NextFunction)=>{Promise.resolve().then(()=>fn(req,res)).catch(next);};
 const globalLimit=createSlidingWindowRateLimiter(180,60000,1);
 const perToken=createSlidingWindowRateLimiter(40,60000,3000);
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
  if(!link||!hasPublicMenuPro(await deps.billing(link.restaurantId)))return unavailable(res);
  const [restaurant,table]=await Promise.all([repo.restaurant(link.restaurantId),repo.table(link.restaurantId,link.tableId)]);
  if(!restaurant||restaurant.id!==link.restaurantId||!table||table.id!==link.tableId||table.restaurantId!==link.restaurantId||table.deleted||table.kind!=='table'||table.status==='out_of_service')return unavailable(res);
  const products=await repo.products(link.restaurantId);
  // Orders remain disabled until their independently authorized endpoint exists.
  return res.json({ok:true,menu:projectPublicMenu(restaurant,table,products,false)});
 }));
}
