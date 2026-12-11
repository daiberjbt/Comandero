'use strict';
const el=id=>document.getElementById(id);
const token=location.hash.slice(1);
let menu=null,selected='',loading=false,cart=[],requestId=null,sending=false;
const newRequest=()=>crypto.randomUUID();
const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
function photo(p,className='product-photo'){
 const frame=node('div');frame.className=className;
 const fallback=node('span','Sin foto');fallback.className='photo-fallback';frame.append(fallback);
 if(p?.imageUrl){const img=node('img');img.alt=p.name||'';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';img.addEventListener('load',()=>fallback.hidden=true);img.addEventListener('error',()=>{img.remove();fallback.hidden=false;});img.src=p.imageUrl;frame.append(img);}
 return frame;
}
const currency=value=>{try{return new Intl.NumberFormat('es-CO',{style:'currency',currency:menu.currency||'COP',maximumFractionDigits:0}).format(value);}catch{return String(value);}};
function renderOffers(){
 const target=el('offerList');target.replaceChildren();
 const offers=Array.isArray(menu?.offers)?menu.offers:[];
 for(const offer of offers){
  if(!offer||typeof offer.name!=='string'||!Array.isArray(offer.requirements)||!Number.isSafeInteger(offer.priceCop)||!Number.isSafeInteger(offer.savingsCop)||!Number.isSafeInteger(offer.baseCop)||offer.savingsCop<=0)continue;
  const card=node('article');card.className='offer-card';
  const content=node('div');content.className='offer-content';
  const badge=node('span','OFERTA ACTIVA');badge.className='offer-badge';
  content.append(badge,node('h3',offer.name),node('p',offer.requirements.map(r=>r.quantity+' × '+r.name).join(' · ')));
  const imageProduct=offer.requirements.map(r=>menu.products.find(p=>p.id===r.productId)).find(p=>p?.imageUrl);
  if(imageProduct)card.append(photo(imageProduct,'offer-photo'));
  card.append(content);
  const prices=node('div');prices.className='offer-prices';prices.append(node('del',currency(offer.baseCop)),node('strong',currency(offer.priceCop)),node('span','Ahorra '+currency(offer.savingsCop)));content.append(prices);target.append(card);
 }
 el('offers').hidden=!target.childElementCount;
}
function render(){
 if(!menu)return;
 const query=el('search').value.trim().toLocaleLowerCase('es');
 const categories=el('categories');categories.replaceChildren();
 for(const c of [{id:'',name:'Todo'},...menu.categories]){
  const b=node('button',c.name);b.type='button';b.setAttribute('aria-pressed',String(selected===c.id));b.addEventListener('click',()=>{selected=c.id;render();});categories.append(b);
 }
 const target=el('products');target.replaceChildren();
 const products=menu.products.filter(p=>(!selected||p.categoryId===selected)&&(!query||(p.name+' '+(p.description||'')).toLocaleLowerCase('es').includes(query)));
 el('sectionTitle').textContent=selected?(menu.categories.find(c=>c.id===selected)?.name||'Nuestra carta'):'Nuestra carta';
 el('productCount').textContent=products.length+' '+(products.length===1?'plato':'platos');
 for(const p of products){
  const card=node('button');card.type='button';card.className='product-card';
  const image=photo(p);
  const body=node('div');body.className='product-body';body.append(node('h3',p.name));
  if(p.description)body.append(node('p',p.description));
  const bottom=node('div');bottom.className='product-bottom';const action=node('span',menu.orderingEnabled?'+':'›');action.className='product-action';action.setAttribute('aria-hidden','true');bottom.append(node('strong',currency(p.price)),action);card.setAttribute('aria-label',(menu.orderingEnabled?'Elegir ':'Ver detalle de ')+p.name+' · '+currency(p.price));body.append(bottom);card.append(image,body);
  card.addEventListener('click',()=>showDetail(p));target.append(card);
 }
 if(!products.length)target.append(node('p','No hay productos disponibles para esta búsqueda.'));
}
function showDetail(p){
 const dialog=el('detail'),body=el('detailBody');body.replaceChildren();
 if(p.imageUrl)body.append(photo(p,'detail-photo'));
 const title=node('h2',p.name);title.id='detailTitle';body.append(title,node('strong',currency(p.price)));
 if(p.description)body.append(node('p',p.description));
 const variant=node('select');variant.setAttribute('aria-label','Variante');
 if(p.variants.length){body.append(node('h3','Variantes'));for(const v of p.variants){const o=node('option',v.name+' · +'+currency(v.extraPrice));o.value=v.id;variant.append(o);}if(menu.orderingEnabled)body.append(variant);else body.append(node('p',p.variants.map(v=>v.name+' · +'+currency(v.extraPrice)).join(' / ')));}
 const checks=[];
 if(p.addons.length){body.append(node('h3','Adiciones'));for(const a of p.addons){const label=node('label');label.className='option';const input=node('input');input.type='checkbox';if(menu.orderingEnabled){label.append(input);checks.push({input,a});}label.append(document.createTextNode(a.name+' · +'+currency(a.extraPrice)));body.append(label);}}
 if(menu.orderingEnabled){
  const qty=node('select');qty.setAttribute('aria-label','Cantidad');for(let i=1;i<=10;i++){const o=node('option',String(i));o.value=String(i);qty.append(o);}
  const notes=node('textarea');notes.placeholder='Ej. Sin cebolla, salsa aparte';notes.maxLength=200;notes.rows=3;notes.setAttribute('aria-label','Observaciones');
  const counter=node('p','0 / 200 caracteres · opcional');notes.addEventListener('input',()=>{counter.textContent=notes.value.length+' / 200 caracteres · opcional';});body.append(node('h3','Cantidad'),qty,node('h3','Observaciones'),notes,counter);
  const add=node('button');add.className='primary detail-add';add.disabled=sending||!!requestId;
  const price=()=>p.price+(p.variants.find(v=>v.id===variant.value)?.extraPrice||0)+checks.filter(c=>c.input.checked).reduce((n,c)=>n+c.a.extraPrice,0);
  const update=()=>{add.textContent='Añadir · '+currency(price()*Number(qty.value));};variant.addEventListener('change',update);qty.addEventListener('change',update);checks.forEach(c=>c.input.addEventListener('change',update));update();
  add.addEventListener('click',()=>{if(sending||requestId||cart.length>=20||cart.reduce((n,l)=>n+l.quantity,0)+Number(qty.value)>40){add.textContent='Límite de pedido alcanzado';return;}const v=p.variants.find(v=>v.id===variant.value),addons=checks.filter(c=>c.input.checked).map(c=>c.a);cart.push({productId:p.id,productName:p.name,quantity:Number(qty.value),variantId:v?.id,variantName:v?.name,addonIds:addons.map(a=>a.id),addonNames:addons.map(a=>a.name),notes:notes.value.trim(),price:price()});renderCart();dialog.close();});body.append(add);
 }
 dialog.showModal();
}
function renderCart(){
 const panel=el('cart');panel.hidden=!menu?.orderingEnabled&&!requestId;
 el('consultNotice').hidden=!!menu?.orderingEnabled;
 el('consultNotice').textContent=menu?.orderingConfigured?'Los pedidos digitales no están disponibles en esta mesa por el momento. Solicita atención al mesero.':'Consulta la carta y solicita atención al mesero.';
 el('modeLabel').textContent=menu?.orderingEnabled?'Pedidos disponibles':'Solo consulta';
 el('jumpCart').hidden=!menu?.orderingEnabled&&!requestId;
 const units=cart.reduce((n,l)=>n+l.quantity,0);
 el('jumpCart').textContent=units?'Ver pedido · '+units+' · '+currency(cart.reduce((n,l)=>n+l.price*l.quantity,0)):'Mi pedido';
 el('welcomeText').textContent=menu?.orderingEnabled?'Explora nuestra carta y pide desde tu mesa.':'Explora nuestra carta. Nuestro equipo tomará tu pedido.';
 const items=el('cartItems');items.replaceChildren();
 for(const [i,line] of cart.entries()){
  const row=node('article'),description=node('div');description.append(node('strong',line.productName),node('p',currency(line.price)+' × '+line.quantity),node('p',[line.variantName,...(line.addonNames||[]),line.notes].filter(Boolean).join(' · ')));
  const qty=node('select');qty.setAttribute('aria-label','Cantidad de '+line.productName);qty.disabled=sending||!!requestId;
  for(let n=1;n<=10;n++){const opt=node('option',String(n));opt.value=String(n);qty.append(opt);}qty.value=String(line.quantity);
  qty.addEventListener('change',()=>{line.quantity=Number(qty.value);renderCart();});
  const remove=node('button','Quitar');remove.disabled=sending||!!requestId;remove.addEventListener('click',()=>{cart.splice(i,1);renderCart();});
  row.append(description,qty,remove);items.append(row);
 }
 el('cartTotal').textContent='Subtotal estimado: '+currency(cart.reduce((n,l)=>n+l.price*l.quantity,0))+' (impuestos y servicio según el restaurante)';
 el('sendOrder').disabled=sending||!cart.length||(!menu?.orderingEnabled&&!requestId)||cart.reduce((n,l)=>n+l.quantity,0)>40;
}
async function sendOrder(){
 if(sending||!cart.length||(!menu?.orderingEnabled&&!requestId))return;
 sending=true;requestId=requestId||newRequest();render();renderCart();
 el('orderStatus').textContent='Enviando solicitud…';
 try{
  const response=await fetch('/api/qr-menu/order',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,requestId,lines:cart.map(({productId,quantity,variantId,addonIds,notes})=>({productId,quantity,variantId,addonIds,notes}))}),signal:AbortSignal.timeout(25000)});
  const data=await response.json();
  if(!response.ok||!data.ok){
   if(response.status===400||response.status===409||response.status===404){requestId=null;el('orderStatus').textContent=data.error||'No se pudo enviar. Consulta con el mesero.';return;}
   throw new Error();
  }
  cart=[];requestId=null;el('orderStatus').textContent='Solicitud recibida. Un mesero confirmará tu pedido.';
 }catch{el('orderStatus').textContent='No se pudo confirmar el envío. Pulsa enviar nuevamente para comprobar la misma solicitud sin duplicarla.';}
 finally{sending=false;render();renderCart();}
}
async function load(){
 if(loading||sending||requestId)return;loading=true;
 menu=null;el('catalog').hidden=true;el('retry').hidden=true;el('restaurant').textContent='Bienvenido';el('table').textContent='';el('products').replaceChildren();
 el('status').textContent='Consultando el menú…';
 try{
  if(!/^[a-f0-9]{64}$/.test(token)){el('status').textContent='Escanea el código QR de tu mesa para consultar el menú.';return;}
  const response=await fetch('/api/qr-menu/view',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),signal:AbortSignal.timeout(20000)});
  if(response.status===404){el('status').textContent='Este menú no está disponible. Consulta con el restaurante.';return;}
  if(!response.ok)throw new Error();
  const data=await response.json();if(!data.ok||!data.menu||!Array.isArray(data.menu.products)||!Array.isArray(data.menu.categories))throw new Error();
  menu=data.menu;selected='';if(!requestId)cart=[];el('restaurant').textContent=menu.restaurantName;el('table').textContent=menu.tableName;
  el('status').textContent='';el('catalog').hidden=false;renderOffers();render();renderCart();
 }catch{el('status').textContent='No pudimos consultar el menú. Comprueba tu conexión e intenta nuevamente.';el('retry').hidden=false;}
 finally{loading=false;}
}
el('closeDetail').addEventListener('click',()=>el('detail').close());
el('jumpCart').addEventListener('click',()=>el('cart').scrollIntoView({behavior:'smooth',block:'start'}));
el('callWaiter').addEventListener('click',async()=>{
 const button=el('callWaiter');if(button.disabled)return;button.disabled=true;el('callStatus').textContent='Solicitando atención…';
 try{const res=await fetch('/api/qr-menu/call',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),signal:AbortSignal.timeout(15000)});const data=await res.json();if(!res.ok||!data.ok)throw new Error(data.error||'No se pudo solicitar atención.');el('callStatus').textContent='El personal recibió tu solicitud de atención.';setTimeout(()=>{button.disabled=false;},60000);}
 catch(e){el('callStatus').textContent=e.message||'No se pudo solicitar atención.';button.disabled=false;}
});
el('sendOrder').addEventListener('click',sendOrder);
el('search').addEventListener('input',render);
el('retry').addEventListener('click',load);el('refresh').addEventListener('click',()=>{if(!cart.length||window.confirm('Actualizar el menú vaciará tu pedido sin enviar. ¿Continuar?'))void load();});
window.addEventListener('hashchange',()=>location.reload());
window.addEventListener('pageshow',event=>{if(event.persisted)void load();});
void load();
