/* AsyncVault · primitivas criptográficas (WebCrypto, sin dependencias)
 *
 * - Contraseña maestra -> clave maestra con PBKDF2-SHA256 (310 000 iteraciones) + sal aleatoria.
 * - Segunda llave aleatoria por bóveda, almacenada en el servidor y obtenida
 *   solo con la sesión de cuenta autenticada. La clave final de la bóveda es
 *   HKDF-SHA256(clave maestra, segunda llave): hacen falta ambas para cifrar o
 *   descifrar. Sin segunda llave (bóvedas antiguas) se usa solo la maestra.
 * - Verificador para comprobar la contraseña maestra sin revelar la clave.
 * - Bóveda v4 (y v3 mientras se migra): cada campo se cifra por separado con
 *   AES-256-GCM, IV aleatorio y AAD que incluye bóveda/sección/id/campo (así
 *   se actualiza solo un campo de su sección JSONB). También se usa para el
 *   blob v2 antiguo, la migración v3 y el verificador.
 */
(function (root) {
  'use strict';

  const ITERATIONS = 310000;
  const HASH = 'SHA-256';
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function randomBytes(n) {
    const b = new Uint8Array(n);
    crypto.getRandomValues(b);
    return b;
  }

  function hex(bytes) {
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function fromHex(h) {
    const out = new Uint8Array(h.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
    return out;
  }

  function toB64(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }

  function fromB64(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function toB64Url(bytes) {
    return toB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromB64Url(s) {
    const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
    return fromB64(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  }

  /** Deriva una clave AES-GCM de 256 bits a partir de la contraseña maestra.
   *  La clave es "extraíble" solo para poder guardarla en storage.session (memoria
   *  del navegador, nunca en disco): así el service worker sobrevive a su suspensión. */
  async function deriveKey(passphrase, saltHexOrBytes, iterations) {
    const salt = typeof saltHexOrBytes === 'string' ? fromHex(saltHexOrBytes) : saltHexOrBytes;
    const rounds = Number.isFinite(Number(iterations)) && Number(iterations) > 0 ? Math.round(Number(iterations)) : ITERATIONS;
    const base = await crypto.subtle.importKey('raw', enc.encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: rounds, hash: HASH },
      base,
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt'],
    );
  }

  /** Segunda llave aleatoria (32 bytes en hexadecimal) que custodia el servidor. */
  const SERVER_KEY_BYTES = 32;
  function generateServerKey() {
    return hex(randomBytes(SERVER_KEY_BYTES));
  }

  function isValidServerKey(value) {
    return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value.trim());
  }

  /** Combina la clave derivada de la maestra con la segunda llave del servidor.
   *  HKDF-SHA256 usa la segunda llave como sal: la clave final cambia aunque dos
   *  cuentas usen la misma contraseña maestra. */
  async function combineKey(masterKey, serverKeyHexOrBytes) {
    const salt = typeof serverKeyHexOrBytes === 'string' ? fromHex(serverKeyHexOrBytes.trim()) : serverKeyHexOrBytes;
    if (!salt || salt.length !== SERVER_KEY_BYTES) throw new Error('La segunda llave de la bóveda no es válida.');
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', masterKey));
    const ikm = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: HASH, salt, info: enc.encode('asyncvault:vault-key:v1') },
      ikm,
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt'],
    );
  }

  /** Clave AES-GCM de la bóveda: combina la maestra con la segunda llave si existe.
   *  Sin segunda llave mantiene la derivación clásica para leer bóvedas antiguas. */
  async function deriveVaultKey(passphrase, saltHexOrBytes, iterations, serverKey) {
    const master = await deriveKey(passphrase, saltHexOrBytes, iterations);
    const second = typeof serverKey === 'string' ? serverKey.trim() : '';
    if (!second) return master;
    if (!isValidServerKey(second)) throw new Error('La segunda llave de la bóveda no es válida.');
    return combineKey(master, second);
  }

  /** Comprobante de la clave derivada: cifra un texto fijo y guarda IV||ciphertext.
   *  Con la maestra correcta se descifra y coincide; con otra, AES-GCM falla al autenticar. */
  const VERIFIER_TEXT = 'vaultpass:verifier:v1';
  async function makeVerifier(key) {
    const iv = randomBytes(12);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(VERIFIER_TEXT)));
    const out = new Uint8Array(iv.length + ct.length);
    out.set(iv, 0);
    out.set(ct, iv.length);
    return toB64Url(out);
  }

  async function verify(key, verifier) {
    try {
      const raw = fromB64Url(verifier);
      const iv = raw.slice(0, 12);
      const ct = raw.slice(12);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return dec.decode(plain) === VERIFIER_TEXT;
    } catch {
      return false;
    }
  }

  /** Cifra un objeto JSON. Devuelve { iv, data } en base64. */
  async function encrypt(obj, key, aad = 'vaultpass:vault:v1') {
    const iv = randomBytes(12);
    const plain = enc.encode(JSON.stringify(obj));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, plain);
    const bytes = new Uint8Array(ct);
    return { iv: toB64(iv), data: toB64(bytes) };
  }

  async function decrypt(blob, key, aad = 'vaultpass:vault:v1') {
    const iv = fromB64(blob.iv);
    const ct = fromB64(blob.data);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, ct);
    return JSON.parse(dec.decode(plain));
  }

  root.VPCrypto = {
    ITERATIONS, HASH, SERVER_KEY_BYTES, randomBytes, hex, fromHex, toB64, fromB64,
    deriveKey, generateServerKey, isValidServerKey, combineKey, deriveVaultKey,
    makeVerifier, verify, encrypt, decrypt,
  };
})(typeof window !== 'undefined' ? window : globalThis);
