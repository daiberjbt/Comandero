'use strict';
const el=id=>document.getElementById(id);
const token=location.hash.slice(1);
let menu=null,selected='',loading=false,cart=[],requestId=null,sending=false;
const newRequest=()=>crypto.randomUUID();
const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const currency=value=>{try{return new Intl.NumberFormat('es-CO',{style:'currency',currency:menu.currency||'COP',maximumFractionDigits:0}).format(value);}catch{return String(value);}};
function render(){
 if(!menu)return;
 const query=el('search').value.trim().toLocaleLowerCase('es');
 const categories=el('categories');categories.replaceChildren();
 for(const c of [{id:'',name:'Todo'},...menu.categories]){
  const b=node('button',c.name);b.type='button';b.setAttribute('aria-pressed',String(selected===c.id));b.addEventListener('click',()=>{selected=c.id;render();});categories.append(b);
 }
 const target=el('products');target.replaceChildren();
 const products=menu.products.filter(p=>(!selected||p.categoryId===selected)&&(!query||(p.name+' '+(p.description||'')).toLocaleLowerCase('es').includes(query)));
 for(const p of products){
  const article=node('article'),body=node('div');
  body.append(node('h2',p.name));
  if(p.description)body.append(node('p',p.description));
  body.append(node('strong',currency(p.price)));
  for(const [title,options] of [['Variantes',p.variants],['Adiciones',p.addons]]){
   if(options.length)body.append(node('p',title+': '+options.map(o=>o.name+(o.extraPrice?' (+'+currency(o.extraPrice)+')':'')).join(' · ')));
  }
  if(menu.orderingEnabled){
   const variant=node('select');variant.setAttribute('aria-label','Variante de '+p.name);
   for(const v of p.variants){const option=node('option',v.name+' (+'+currency(v.extraPrice)+')');option.value=v.id;variant.append(option);}
   if(p.variants.length)body.append(variant);
   const checks=p.addons.map(a=>{const label=node('label'),input=node('input');input.type='checkbox';label.append(input,document.createTextNode(' '+a.name+' (+'+currency(a.extraPrice)+')'));body.append(label);return {input,a};});
   const notes=node('input');notes.placeholder='Nota opcional';notes.maxLength=200;notes.setAttribute('aria-label','Nota para '+p.name);body.append(notes);
   const add=node('button','Añadir al pedido');add.type='button';add.disabled=sending||!!requestId;add.addEventListener('click',()=>{
    if(sending||requestId||cart.length>=20)return;
    const v=p.variants.find(v=>v.id===variant.value),addons=checks.filter(c=>c.input.checked).map(c=>c.a);
    cart.push({productId:p.id,productName:p.name,quantity:1,variantId:v?.id,addonIds:addons.map(a=>a.id),notes:notes.value.trim(),price:p.price+(v?.extraPrice||0)+addons.reduce((n,a)=>n+a.extraPrice,0)});
    notes.value='';renderCart();
   });body.append(add);
  }
  article.append(body);
  if(p.imageUrl){const img=node('img');img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';img.addEventListener('error',()=>img.remove());img.src=p.imageUrl;article.append(img);}
  target.append(article);
 }
 if(!products.length)target.append(node('p','No hay productos disponibles para esta búsqueda.'));
}
function renderCart(){
 const panel=el('cart');panel.hidden=!menu?.orderingEnabled&&!requestId;
 el('consultNotice').hidden=!!menu?.orderingEnabled;
 const items=el('cartItems');items.replaceChildren();
 for(const [i,line] of cart.entries()){
  const row=node('article'),description=node('div');description.append(node('strong',line.productName),node('p',currency(line.price)+' × '+line.quantity),node('p',line.notes||''));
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
  el('status').textContent='';el('catalog').hidden=false;render();renderCart();
 }catch{el('status').textContent='No pudimos consultar el menú. Comprueba tu conexión e intenta nuevamente.';el('retry').hidden=false;}
 finally{loading=false;}
}
el('sendOrder').addEventListener('click',sendOrder);
el('search').addEventListener('input',render);
el('retry').addEventListener('click',load);el('refresh').addEventListener('click',load);
window.addEventListener('hashchange',()=>location.reload());
window.addEventListener('pageshow',event=>{if(event.persisted)void load();});
void load();
