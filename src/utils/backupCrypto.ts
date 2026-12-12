import { MAX_BACKUP_BYTES } from './backupSanitizer';

const FORMAT = 'comandero-encrypted-backup';
const VERSION = 1;
const ITERATIONS = 600_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const encoder = new TextEncoder();
const aad = encoder.encode(FORMAT + ':v1:PBKDF2-SHA256:AES-256-GCM');
export const MAX_BACKUP_FILE_BYTES = Math.ceil((MAX_BACKUP_BYTES + TAG_BYTES) / 3) * 4 + 2048;

function base64(bytes: Uint8Array): string {
  let raw = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    raw += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(raw);
}
function decode(value: unknown, max: number): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || !value.length || value.length > Math.ceil(max / 3) * 4 || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('Respaldo cifrado inválido.');
  const raw = atob(value);
  if (raw.length > max || btoa(raw) !== value) throw new Error('Respaldo cifrado inválido.');
  const result = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) result[i] = raw.charCodeAt(i);
  return result;
}
async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (!globalThis.crypto?.subtle) throw new Error('El cifrado requiere un navegador compatible y una conexión HTTPS.');
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) throw new Error('Usa una contraseña de 12 a 256 caracteres.');
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2', hash:'SHA-256', salt, iterations:ITERATIONS}, material, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
}
export function isEncryptedBackup(json: string): boolean {
  // Own-format detection also catches malformed encrypted envelopes rather than treating them as legacy backups.
  if (json.length > MAX_BACKUP_FILE_BYTES) throw new Error('El archivo supera el límite permitido.');
  const parsed = JSON.parse(json);
  return !!parsed && typeof parsed === 'object' && parsed.format === FORMAT;
}
export async function encryptBackup(json: string, password: string): Promise<string> {
  const plaintext = encoder.encode(json);
  if (!plaintext.length || plaintext.byteLength > MAX_BACKUP_BYTES) throw new Error('El respaldo supera el límite permitido de 25 MB.');
  if (!globalThis.crypto?.subtle) throw new Error('El cifrado requiere un navegador compatible y HTTPS.');
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await derive(password,salt);
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},key,plaintext);
  return JSON.stringify({format:FORMAT,version:VERSION,kdf:'PBKDF2-SHA256',iterations:ITERATIONS,cipher:'AES-256-GCM',salt:base64(salt),iv:base64(iv),ciphertext:base64(new Uint8Array(encrypted))});
}
export async function decryptBackup(json: string, password: string): Promise<string> {
  if (encoder.encode(json).byteLength > MAX_BACKUP_FILE_BYTES) throw new Error('El archivo supera el límite permitido.');
  const e = JSON.parse(json);
  if (!e || typeof e !== 'object' || e.format !== FORMAT || e.version !== VERSION || e.kdf !== 'PBKDF2-SHA256' || e.cipher !== 'AES-256-GCM' || e.iterations !== ITERATIONS) throw new Error('Formato de respaldo cifrado no compatible.');
  const salt = decode(e.salt,SALT_BYTES), iv = decode(e.iv,IV_BYTES), data = decode(e.ciphertext,MAX_BACKUP_BYTES + TAG_BYTES);
  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || data.length <= TAG_BYTES) throw new Error('Respaldo cifrado inválido.');
  const key = await derive(password,salt);
  let result: ArrayBuffer;
  try { result = await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},key,data); }
  catch { throw new Error('Contraseña incorrecta o archivo alterado. No se restauró ningún dato.'); }
  if (result.byteLength > MAX_BACKUP_BYTES) throw new Error('El respaldo supera el límite permitido.');
  return new TextDecoder('utf-8',{fatal:true}).decode(result);
}
