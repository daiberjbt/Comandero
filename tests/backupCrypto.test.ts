import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptBackup,decryptBackup,isEncryptedBackup,MAX_BACKUP_FILE_BYTES } from '../src/utils/backupCrypto';
const sample=JSON.stringify({schemaVersion:1,restaurant:{name:'Restaurante de prueba'},orders:[{notes:'Dato privado de ejemplo'}]});
const password='password-demo-1234';
test('password-protected backup round trips, uses fresh salt and IV and hides records',async()=>{
 const a=await encryptBackup(sample,password),b=await encryptBackup(sample,password);
 assert.equal(isEncryptedBackup(a),true);assert.equal(isEncryptedBackup(sample),false);
 assert.notEqual(a,b);assert.doesNotMatch(a,/Restaurante de prueba|Dato privado de ejemplo/);
 assert.equal(await decryptBackup(a,password),sample);
 assert.notEqual(JSON.parse(a).salt,JSON.parse(b).salt);assert.notEqual(JSON.parse(a).iv,JSON.parse(b).iv);
});
test('wrong password, tampering and untrusted parameters fail before restoration',async()=>{
 const a=await encryptBackup(sample,password);const e=JSON.parse(a);
 await assert.rejects(decryptBackup(a,'wrong-password-123'),/Contraseña incorrecta/);
 const raw=atob(e.ciphertext);e.ciphertext=btoa(String.fromCharCode(raw.charCodeAt(0)^1)+raw.slice(1));
 await assert.rejects(decryptBackup(JSON.stringify(e),password),/alterado/);
 await assert.rejects(decryptBackup(JSON.stringify({...e,iterations:999999999}),password),/no compatible/);
 await assert.rejects(decryptBackup(JSON.stringify({...e,salt:'AAAA'}),password),/inválido/);
 await assert.rejects(encryptBackup(sample,'short'),/12 a 256/);
 assert.ok(MAX_BACKUP_FILE_BYTES>25*1024*1024);
});
