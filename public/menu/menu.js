'use strict';
const el=id=>document.getElementById(id);
const token=location.hash.slice(1);
let menu=null,selected='',loading=false;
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
  article.append(body);
  if(p.imageUrl){const img=node('img');img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';img.addEventListener('error',()=>img.remove());img.src=p.imageUrl;article.append(img);}
  target.append(article);
 }
 if(!products.length)target.append(node('p','No hay productos disponibles para esta búsqueda.'));
}
async function load(){
 if(loading)return;loading=true;
 menu=null;el('catalog').hidden=true;el('retry').hidden=true;el('restaurant').textContent='Bienvenido';el('table').textContent='';el('products').replaceChildren();
 el('status').textContent='Consultando el menú…';
 try{
  if(!/^[a-f0-9]{64}$/.test(token)){el('status').textContent='Escanea el código QR de tu mesa para consultar el menú.';return;}
  const response=await fetch('/api/qr-menu/view',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),signal:AbortSignal.timeout(20000)});
  if(response.status===404){el('status').textContent='Este menú no está disponible. Consulta con el restaurante.';return;}
  if(!response.ok)throw new Error();
  const data=await response.json();if(!data.ok||!data.menu||!Array.isArray(data.menu.products)||!Array.isArray(data.menu.categories))throw new Error();
  menu=data.menu;selected='';el('restaurant').textContent=menu.restaurantName;el('table').textContent=menu.tableName;
  el('status').textContent='';el('catalog').hidden=false;render();
 }catch{el('status').textContent='No pudimos consultar el menú. Comprueba tu conexión e intenta nuevamente.';el('retry').hidden=false;}
 finally{loading=false;}
}
el('search').addEventListener('input',render);
el('retry').addEventListener('click',load);el('refresh').addEventListener('click',load);
window.addEventListener('hashchange',()=>location.reload());
window.addEventListener('pageshow',event=>{if(event.persisted)void load();});
void load();
