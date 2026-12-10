// Use real elapsed time rather than virtual-time-budget, which can expire before IndexedDB I/O.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
let endpoint='';
let target;
for(let i=0;i<200;i++){
 try{const port=(await readFile('/tmp/purchase-journal-chrome/DevToolsActivePort','utf8')).split('\n')[0];if(!/^\d+$/.test(port))throw new Error('No port');endpoint='http://127.0.0.1:'+port;const response=await fetch(endpoint+'/json/list');if(response.ok){target=(await response.json()).find(t=>t.type==='page');if(target)break;}}catch{}
 await delay(200);
}
assert.ok(target?.webSocketDebuggerUrl,'Chrome debugging endpoint unavailable');
const socket=new WebSocket(target.webSocketDebuggerUrl);
const pending=new Map();let seq=0;
await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
socket.addEventListener('message',event=>{
 const msg=JSON.parse(event.data);
 if(msg.id&&pending.has(msg.id)){const cb=pending.get(msg.id);pending.delete(msg.id);msg.error?cb.reject(new Error(JSON.stringify(msg.error))):cb.resolve(msg.result);}
 if(msg.method==='Runtime.exceptionThrown')console.error('Browser exception:',JSON.stringify(msg.params));
});
function send(method,params={}){
 const id=++seq;
 return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
}
try{
 await send('Runtime.enable');
 await send('Page.enable');
 await send('Page.navigate',{url:'http://127.0.0.1:18765/'});
 let result='';
 for(let i=0;i<150;i++){
  const evaluated=await send('Runtime.evaluate',{expression:"document.body?.textContent||''",returnByValue:true});
  result=evaluated.result?.value??'';
  if(result==='PASS'||result.startsWith('FAIL:'))break;
  await delay(200);
 }
 console.log('Purchase journal browser result:',result);
 assert.equal(result,'PASS');
}finally{socket.close();}
