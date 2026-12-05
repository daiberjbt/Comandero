import { createPrivateKey, sign } from 'node:crypto';

const ENDPOINT = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/datastore';
const PROJECT = 'gen-lang-client-0199498723';
const DATABASE = 'ai-studio-0c9bf12b-1f60-4f9e-aeb7-368942529fcb';
const EMAIL = 'comandero-runtime@'+PROJECT+'.iam.gserviceaccount.com';

export function dedicatedServiceAccountProvider(raw: string, project: string, database: string, request: typeof fetch = fetch, clock = Date.now): () => Promise<string> {
  if(project !== PROJECT || database !== DATABASE) throw new Error('Identidad comercial: destino no autorizado.');
  let key: ReturnType<typeof createPrivateKey>;
  try {
    const c = JSON.parse(raw);
    if(c.type !== 'service_account' || c.project_id !== PROJECT || c.client_email !== EMAIL || c.token_uri !== ENDPOINT || typeof c.private_key !== 'string') throw new Error();
    key = createPrivateKey(c.private_key);
    if(key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw new Error();
  } catch { throw new Error('Credencial comercial dedicada inválida.'); }
  let cache: {token:string;expires:number}|undefined;
  let pending: Promise<string>|undefined;
  const exchange = async () => {
    try {
      const iat = Math.floor(clock()/1000);
      const header=Buffer.from(JSON.stringify({alg:'RS256',typ:'JWT'})).toString('base64url');
      const claims=Buffer.from(JSON.stringify({iss:EMAIL,scope:SCOPE,aud:ENDPOINT,iat,exp:iat+3600})).toString('base64url');
      const unsigned=header+'.'+claims;
      const assertion=unsigned+'.'+sign('RSA-SHA256',Buffer.from(unsigned),key).toString('base64url');
      const response=await request(ENDPOINT,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
      if(!response.ok) throw new Error();
      const data=await response.json();
      if(typeof data.access_token !== 'string' || !data.access_token || String(data.token_type).toLowerCase() !== 'bearer' || !Number.isFinite(data.expires_in) || data.expires_in <= 60 || data.expires_in > 3600) throw new Error();
      cache={token:data.access_token,expires:clock()+data.expires_in*1000};
      return cache.token;
    } catch { throw new Error('No se pudo obtener autorización comercial.'); }
  };
  return async()=>{
    if(cache && cache.expires > clock()+60000) return cache.token;
    if(pending) return pending;
    pending=exchange();
    try { return await pending; } finally { pending=undefined; }
  };
}
