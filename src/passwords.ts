import { hashPassword as maintainedHash, verifyPassword as maintainedVerify } from '@better-auth/utils/password';
// Preserve old PBKDF2 hashes until successful login; new credentials use the
// maintained Better Auth password utility. Session/role storage stays tenant scoped.
const iterations = 100000;
const hex = (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(bytes)].map(v => v.toString(16).padStart(2, '0')).join('');
async function derive(password: string, salt: Uint8Array) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations, salt: salt as Uint8Array<ArrayBuffer> }, key, 256));
}
export async function passwordHash(password: string) {
  return 'scrypt$'+await maintainedHash(password);
}
export async function verifyPassword(password: string, hash: string | null) {
  if(hash?.startsWith('scrypt$')){
    try{return await maintainedVerify(hash.slice(7),password);}catch{return false;}
  }
  const parts = hash?.split('$');
  const valid = !!parts && parts[0] === 'pbkdf2' && parts[1] === String(iterations) && /^[a-f0-9]{32}$/.test(parts[2]) && /^[a-f0-9]{64}$/.test(parts[3]);
  // Perform the KDF even for an unknown user to avoid a cheap account-existence signal.
  const salt = valid ? Uint8Array.from(parts![2].match(/../g)!.map(v => parseInt(v, 16))) : new Uint8Array(16);
  const actual = await derive(password, salt), expected = valid ? parts![3] : '0'.repeat(64);
  let diff = 0; for (let i = 0; i < 64; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return valid && diff === 0;
}
