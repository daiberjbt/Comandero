import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// QRCode already depends on pngjs; resolve from that package even with isolated installs.
const require = createRequire(import.meta.url);
const { PNG } = createRequire(require.resolve('qrcode'))('pngjs');

export function generateAppIcons(publicDir: string): void {
  const original = PNG.sync.read(fs.readFileSync(path.join(publicDir,'assets/comandero-app-icon.png')));
  if(original.width!==original.height || original.width<512) throw new Error('Comandero app icon must be square, at least 512 px');
  for(const [name,size,maskable] of [
    ['comandero-favicon-v2.png',32,false],
    ['comandero-apple-v2.png',180,false],
    ['comandero-pwa-192-v2.png',192,false],
    ['comandero-pwa-512-v2.png',512,false],
    ['comandero-maskable-512-v2.png',512,true],
  ] as const){
    const out = new PNG({width:size,height:size});
    // Maskable icons have an opaque background and all artwork within the central safe circle.
    const inner=maskable?Math.floor(size*0.55):size;
    const offset=Math.floor((size-inner)/2);
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const dst=(y*size+x)*4;
      if(maskable){out.data[dst]=250;out.data[dst+1]=247;out.data[dst+2]=242;out.data[dst+3]=255;}
      if(x<offset||y<offset||x>=offset+inner||y>=offset+inner)continue;
      const x0=Math.floor((x-offset)*original.width/inner),x1=Math.ceil((x-offset+1)*original.width/inner);
      const y0=Math.floor((y-offset)*original.height/inner),y1=Math.ceil((y-offset+1)*original.height/inner);
      let a=0,r=0,g=0,b=0,n=0;
      for(let sy=y0;sy<y1;sy++)for(let sx=x0;sx<x1;sx++){
        const i=(sy*original.width+sx)*4,alpha=original.data[i+3]/255;
        a+=alpha;r+=original.data[i]*alpha;g+=original.data[i+1]*alpha;b+=original.data[i+2]*alpha;n++;
      }
      if(maskable){
        out.data[dst]=Math.round(r/n+250*(1-a/n));
        out.data[dst+1]=Math.round(g/n+247*(1-a/n));
        out.data[dst+2]=Math.round(b/n+242*(1-a/n));
      }else{
        out.data[dst]=a?Math.round(r/a):0;out.data[dst+1]=a?Math.round(g/a):0;out.data[dst+2]=a?Math.round(b/a):0;out.data[dst+3]=Math.round(255*a/n);
      }
    }
    fs.writeFileSync(path.join(publicDir,name),PNG.sync.write(out));
  }
}
