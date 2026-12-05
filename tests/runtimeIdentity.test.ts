import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { dedicatedServiceAccountProvider } from '../server/runtimeIdentity.ts';
const project='gen-lang-client-0199498723', database='ai-studio-0c9bf12b-1f60-4f9e-aeb7-368942529fcb';
const keys=generateKeyPairSync('rsa',{modulusLength:2048});
const cred={type:'service_account',project_id:project,client_email:'comandero-runtime@'+project+'.iam.gserviceaccount.com',token_uri:'https://oauth2.googleapis.com/token',private_key:keys.privateKey.export({format:'pem',type:'pkcs8'}).toString()};
test('JWT is signed, scoped, cached and deduplicated',async()=>{
 let calls=0, now=1700000000000;
 const request:typeof fetch=async(url,init)=>{
   calls++;
   assert.equal(url,cred.token_uri);
   const assertion=new URLSearchParams(String(init?.body)).get('assertion')!;
   const [h,p,s]=assertion.split('.');
   assert.ok(verify('RSA-SHA256',Buffer.from(h+'.'+p),keys.publicKey,Buffer.from(s,'base64url')));
   const claims=JSON.parse(Buffer.from(p,'base64url').toString());
   assert.equal(claims.scope,'https://www.googleapis.com/auth/datastore');
   assert.equal(claims.iss,cred.client_email);
   assert.equal(claims.exp-claims.iat,3600);
   return Response.json({access_token:'token-'+calls,token_type:'Bearer',expires_in:3600});
 };
 const get=dedicatedServiceAccountProvider(JSON.stringify(cred),project,database,request,()=>now);
 assert.deepEqual(await Promise.all([get(),get(),get()]),['token-1','token-1','token-1']);
 now+=3600000; assert.equal(await get(),'token-2');
});
test('rejects wrong identity, destination and token endpoint',()=>{
 for(const c of [{...cred,client_email:'other@example.com'},{...cred,token_uri:'https://example.com'},{...cred,private_key:'invalid'}]) assert.throws(()=>dedicatedServiceAccountProvider(JSON.stringify(c),project,database));
 assert.throws(()=>dedicatedServiceAccountProvider(JSON.stringify(cred),project,'(default)'));
});
test('failure is sanitized and retried on next request',async()=>{
 let calls=0;const get=dedicatedServiceAccountProvider(JSON.stringify(cred),project,database,async()=>++calls===1?new Response('private content',{status:403}):Response.json({access_token:'ok',token_type:'Bearer',expires_in:3600}));
 await assert.rejects(get(),/No se pudo obtener autorización comercial/);assert.equal(await get(),'ok');
});
