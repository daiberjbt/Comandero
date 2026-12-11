// A bounded, deliberately published JPEG thumbnail. Full local images remain excluded from sync.
export const MAX_QR_THUMBNAIL_CHARS = 12000;
export const MAX_QR_THUMBNAIL_DIMENSION = 320;
const prefix = 'data:image/jpeg;base64,';
export function isQrThumbnailJpeg(value: unknown): value is string {
 if(typeof value!=='string'||value.length<32||value.length>MAX_QR_THUMBNAIL_CHARS||value.length%4!==0||!/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value))return false;
 try{
  const b=atob(value);if(btoa(b)!==value||b.charCodeAt(0)!==255||b.charCodeAt(1)!==216||b.charCodeAt(b.length-2)!==255||b.charCodeAt(b.length-1)!==217)return false;
  let i=2,frame=false;
  while(i+3<b.length){
   if(b.charCodeAt(i++)!==255)return false;
   while(i<b.length&&b.charCodeAt(i)===255)i++;
   const marker=b.charCodeAt(i++);
   if(marker===217||marker===216||marker===0||marker===1||(marker>=208&&marker<=215))return false;
   if(i+1>=b.length)return false;
   const len=(b.charCodeAt(i)<<8)|b.charCodeAt(i+1);
   if(len<2||i+len>b.length-2)return false;
   if(marker===192||marker===194){
    if(frame||len<11||b.charCodeAt(i+2)!==8)return false;
    const h=(b.charCodeAt(i+3)<<8)|b.charCodeAt(i+4),w=(b.charCodeAt(i+5)<<8)|b.charCodeAt(i+6),components=b.charCodeAt(i+7);
    if(!w||!h||w>MAX_QR_THUMBNAIL_DIMENSION||h>MAX_QR_THUMBNAIL_DIMENSION||![1,3].includes(components)||len!==8+3*components)return false;
    frame=true;
   }else if(marker>=192&&marker<=207&&![196,204].includes(marker))return false;
   if(marker===218)return frame&&len>=6&&i+len<b.length-2;
   i+=len;
  }
 }catch{return false;}
 return false;
}
export function normalizeQrThumbnailJpeg(value:unknown):string|null|undefined{
 return value===null?null:isQrThumbnailJpeg(value)?value:undefined;
}
export function qrThumbnailDataUrl(value:unknown):string|undefined{
 return isQrThumbnailJpeg(value)?prefix+value:undefined;
}
// Convert existing local photos only on explicit product save, without uploading originals.
export async function makeQrThumbnail(dataUrl:string):Promise<string>{
 if(typeof dataUrl!=='string'||dataUrl.length>350000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl))throw new Error('Foto local inválida.');
 const image=await new Promise<HTMLImageElement>((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('No se pudo preparar la foto.'));img.src=dataUrl;});
 if(!image.naturalWidth||!image.naturalHeight)throw new Error('Foto sin dimensiones.');
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)throw new Error('No se pudo preparar la foto.');
 for(const dim of [280,240,200,160,120,96]){
  const scale=Math.min(1,dim/Math.max(image.naturalWidth,image.naturalHeight));
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
  for(const quality of [0.72,0.58,0.45,0.32]){
   const url=canvas.toDataURL('image/jpeg',quality);const encoded=url.startsWith(prefix)?url.slice(prefix.length):'';
   if(isQrThumbnailJpeg(encoded))return encoded;
  }
 }
 throw new Error('No se pudo reducir la foto al tamaño permitido. Intenta con otra imagen.');
}
