import { useEffect, useState, useRef } from 'react';
import { QrCode, Download, RefreshCw, ExternalLink } from 'lucide-react';
import { useComandero } from '../../context/ComanderoContext';
import { getOrCreateDeviceId } from '../../db/indexedDb';

type LinkStatus={enabled:boolean;token:string|null};
export function QRMenuSection(){
 const {restaurant,role,firebaseUser,cloudRestaurantId,tables,entitlement,accountSession,isOnline,effectiveCloudSyncEnabled}=useComandero();
 const owner=role==='admin'&&firebaseUser?.uid===restaurant.ownerId;
 const eligible=owner&&entitlement.verified&&entitlement.proConfigured&&!entitlement.proExpired&&typeof entitlement.proExpiresAtMs==='number'&&entitlement.proExpiresAtMs>Date.now();
 const ready=!!eligible&&isOnline&&effectiveCloudSyncEnabled&&!!cloudRestaurantId&&accountSession.mode==='active'&&Number.isSafeInteger(accountSession.generation);
 const options=tables.filter(t=>t.kind==='table'&&!t.deleted&&t.status!=='out_of_service');
 const [ordering,setOrdering]=useState<boolean|null>(null);
 const [configBusy,setConfigBusy]=useState(false);
 const [configMessage,setConfigMessage]=useState('');
 const configEpoch=useRef(0);
 useEffect(()=>{
  configEpoch.current++;setOrdering(null);setConfigBusy(false);setConfigMessage('');
  return ()=>{configEpoch.current++;};
 },[ready,cloudRestaurantId,firebaseUser?.uid,accountSession.generation]);
 async function configure(enabled?:boolean){
  if(!ready||!firebaseUser||configBusy)return;
  const epoch=configEpoch.current;setConfigBusy(true);setConfigMessage('');
  try{
   const deviceId=await getOrCreateDeviceId(),idToken=await firebaseUser.getIdToken();
   if(epoch!==configEpoch.current)return;
   const response=await fetch('/api/qr-menu/config',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+idToken},body:JSON.stringify({restaurantId:cloudRestaurantId,enabled,deviceId,generation:accountSession.generation}),signal:AbortSignal.timeout(20000)});
   const data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||'No se pudo actualizar la configuración.');
   if(epoch===configEpoch.current)setOrdering(data.enabled===true);
  }catch(e){if(epoch===configEpoch.current){setOrdering(null);setConfigMessage(e instanceof Error?e.message:'Error de conexión.');}}
  finally{if(epoch===configEpoch.current)setConfigBusy(false);}
 }
 useEffect(()=>{if(ready)void configure();},[ready,cloudRestaurantId,firebaseUser?.uid,accountSession.generation]);
 const [selected,setSelected]=useState('');
 const [link,setLink]=useState<LinkStatus|null>(null);
 const [image,setImage]=useState('');
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const epoch=useRef(0);
 const controller=useRef<AbortController|null>(null);
 const active=useRef(false);
 useEffect(()=>{
  epoch.current++;controller.current?.abort();active.current=false;setLink(null);setImage('');setBusy(false);setMessage('');
  return ()=>{epoch.current++;controller.current?.abort();active.current=false;};
 },[selected,cloudRestaurantId,firebaseUser?.uid,accountSession.generation,ready]);
 const validSelection=options.some(t=>t.id===selected);
 const url=ready&&validSelection&&link?.enabled&&link.token?window.location.origin+'/menu/index.html#'+link.token:'';
 useEffect(()=>{
  let live=true;setImage('');
  if(url)void import('qrcode').then(q=>q.toDataURL(url,{width:640,margin:4,errorCorrectionLevel:'M'})).then(data=>{if(live)setImage(data);}).catch(()=>{if(live)setMessage('No se pudo dibujar el QR. Intenta nuevamente.');});
  return ()=>{live=false;};
 },[url]);
 async function manage(action:'status'|'enable'|'disable'|'rotate'){
  if(!ready||!validSelection||!firebaseUser||active.current)return;
  if(action==='rotate'&&!window.confirm('El QR anterior dejará de funcionar. ¿Generar uno nuevo?'))return;
  if(action==='disable'&&!window.confirm('Los clientes ya no podrán consultar el menú desde este QR. ¿Continuar?'))return;
  const requestEpoch=epoch.current;const abort=new AbortController();controller.current=abort;active.current=true;setBusy(true);setMessage('');
  try{
   const deviceId=await getOrCreateDeviceId(),idToken=await firebaseUser.getIdToken();
   if(abort.signal.aborted)return;
   const response=await fetch('/api/qr-menu/manage',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+idToken},body:JSON.stringify({restaurantId:cloudRestaurantId,tableId:selected,action,deviceId,generation:accountSession.generation}),signal:AbortSignal.any([abort.signal,AbortSignal.timeout(20000)])});
   const result=await response.json();
   if(!response.ok||!result.ok)throw new Error(typeof result.error==='string'?result.error:'No se pudo administrar el QR.');
   if(epoch.current===requestEpoch){setLink({enabled:result.enabled===true,token:typeof result.token==='string'&&/^[a-f0-9]{64}$/.test(result.token)?result.token:null});setMessage(action==='status'?'':action==='disable'?'Menú desactivado.':'QR actualizado.');}
  }catch(error){if(epoch.current===requestEpoch){setLink(null);setMessage(error instanceof Error?error.message:'No se pudo consultar el QR.');}}
  finally{if(epoch.current===requestEpoch){active.current=false;setBusy(false);}}
 }
 async function downloadPdf(){
  if(!image||!url)return;
  try{
   const {jsPDF}=await import('jspdf');const pdf=new jsPDF({format:'a5'});
   pdf.setFontSize(18);pdf.text(restaurant.name,74,23,{align:'center',maxWidth:126});
   pdf.setFontSize(12);pdf.text(options.find(t=>t.id===selected)?.name||'Mesa',74,44,{align:'center',maxWidth:125});
   pdf.addImage(image,'PNG',24,55,100,100);pdf.text('Escanea para consultar el menú',74,168,{align:'center'});
   pdf.save('menu-mesa.pdf');
  }catch{setMessage('No se pudo generar el PDF. Puedes descargar la imagen del QR.');}
 }
 if(!owner)return null;
 const button='rounded-xl px-3 py-2 text-xs font-semibold border border-[#E7DFD1] dark:border-[#35302A] disabled:opacity-50';
 return <section className="comandero-settings-panel rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7DFD1] dark:border-[#35302A] p-5 space-y-4 h-fit">
  <div><h2 className="text-base font-bold flex gap-2 items-center"><QrCode className="w-5 h-5"/>Menú digital por mesa <span className="text-[10px] rounded-full px-2 py-1 bg-[#FFD768] text-[#1E1B18]">PRO</span></h2><p className="text-xs text-[#6E675F] dark:text-[#A8A095] mt-1">Tus clientes escanean el código y consultan el menú sin instalar Comandero.</p></div>
  {!eligible?<p className="text-sm">Disponible con una suscripción Pro vigente.</p>:!ready?<p className="text-sm">Conecta el restaurante a la nube y valida tu sesión para administrar los QR.</p>:<>
  <div className="rounded-xl p-3 border border-[#E7DFD1] dark:border-[#35302A] space-y-2"><div className="flex items-center justify-between gap-3"><div><p className="text-sm font-semibold">Permitir pedidos desde la mesa</p><p className="text-xs text-[#6E675F] dark:text-[#A8A095]">Se aplica a todos los QR activos. El cliente puede enviar su pedido aunque la mesa aún no tenga comanda. El personal confirma las solicitudes.</p></div>{ordering===null?<button type="button" className={button} disabled={configBusy} onClick={()=>void configure()}>Consultar</button>:<button type="button" role="switch" aria-label="Permitir pedidos desde la mesa" aria-checked={ordering} className={'w-12 h-7 rounded-full shrink-0 p-1 '+(ordering?'bg-[#F5B82E]':'bg-stone-400')} disabled={configBusy} onClick={()=>void configure(!ordering)}><span className={'block w-5 h-5 rounded-full bg-white transition-transform '+(ordering?'translate-x-5':'')}/></button>}</div>{configMessage&&<p role="status" className="text-xs">{configMessage}</p>}</div>
  <label className="block text-xs font-semibold">Selecciona la mesa<select className="block mt-1 w-full rounded-xl p-2 border border-[#E7DFD1] dark:border-[#35302A] bg-[#FAF7F2] dark:bg-[#161412]" value={selected} onChange={e=>setSelected(e.target.value)} disabled={busy}><option value="">Seleccionar</option>{options.map(t=><option value={t.id} key={t.id}>{t.name}</option>)}</select></label>
  <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={!validSelection||busy} onClick={()=>void manage('status')}>Consultar QR</button><button type="button" className={button+' bg-[#FFD768] text-[#1E1B18]'} disabled={!validSelection||busy||link?.enabled===true} onClick={()=>void manage('enable')}>Activar menú</button>{link?.enabled&&<><button type="button" className={button} disabled={busy} onClick={()=>void manage('disable')}>Desactivar</button><button type="button" className={button} disabled={busy} onClick={()=>void manage('rotate')}><RefreshCw className="inline w-3 h-3 mr-1"/>Regenerar</button></>}</div>
  {busy&&<p role="status" className="text-xs">Consultando servidor…</p>}
  {message&&<p role="status" className="text-xs">{message}</p>}
  {link&&!link.enabled&&<p className="text-xs">Menú desactivado para esta mesa.</p>}
  {url&&image&&<div className="flex flex-col items-center gap-3"><img src={image} alt="Código QR del menú de la mesa seleccionada" className="w-48 h-48 bg-white rounded-xl"/><div className="flex flex-wrap gap-2 justify-center"><a href={image} download="menu-mesa.png" className={button}><Download className="inline w-3 h-3 mr-1"/>PNG</a><button type="button" onClick={()=>void downloadPdf()} className={button}>PDF para imprimir</button><a href={url} target="_blank" rel="noopener noreferrer" className={button}><ExternalLink className="inline w-3 h-3 mr-1"/>Ver menú</a></div></div>}
  <p className="text-xs text-[#6E675F] dark:text-[#A8A095]">Los pedidos se admiten en mesas disponibles o en servicio, salvo mesas en pago, reservadas o fuera de servicio. Las imágenes guardadas solo en este dispositivo no se publican.</p>
  </>}
 </section>;
}
