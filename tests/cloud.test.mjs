// Prueba de integración: extensión (lib/cloud.js + lib/vault.js) contra la API
// real de AsyncVault en Asyncode Hub. Requiere el servidor y PostgreSQL de prueba:
//   ASYNCVAULT_TEST_URL=http://127.0.0.1:18081 node tests/cloud.test.mjs
// Sin ASYNCVAULT_TEST_URL se omite (las pruebas unitarias no necesitan red).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const BASE = process.env.ASYNCVAULT_TEST_URL || '';
if (!BASE) {
  console.log('AsyncVault · cloud (omitida: define ASYNCVAULT_TEST_URL)');
  process.exit(0);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
globalThis.window = globalThis;
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: (await import('node:crypto')).webcrypto });
for (const f of ['lib/util.js', 'lib/crypto.js', 'lib/vault.js', 'lib/cloud.js']) {
  vm.runInThisContext(readFileSync(path.join(root, f), 'utf8'), { filename: f });
}

const MASTER = 'caballo-correcto-grapa';
const ACCOUNT_PW = 'Cuenta-Segura-2026';
const email = `cloud-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;

function makeDevice() {
  const local = { settings: { cloudUrl: BASE, autoLockMin: 15, deleteAfterCopySec: 0 } };
  let session = null;
  const storage = {
    getLocal: async (k) => {
      if (k === undefined || k === null) return { ...local };
      if (typeof k === 'string') return { [k]: local[k] };
      if (Array.isArray(k)) return Object.fromEntries(k.map((x) => [x, local[x]]));
      return Object.fromEntries(Object.keys(k).map((x) => [x, local[x]]));
    },
    setLocal: async (v) => { Object.assign(local, v); },
    removeLocal: async (keys) => { for (const k of [].concat(keys)) delete local[k]; },
    getSession: async () => session,
    setSession: async (d) => { session = JSON.parse(JSON.stringify(d)); },
    clearSession: async () => { session = null; },
  };
  const cloud = VP.cloud.createCloudEnv({ storage, fetch: (...a) => fetch(...a), defaultBase: BASE });
  const actions = VP.createVaultActions({
    storage, cloud,
    setAlarm: async () => {}, clearAlarm: async () => {},
    randomId: () => { crypto.getRandomValues(new Uint8Array(16)); return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''); },
  });
  return { storage, cloud, actions, local };
}

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { console.error('  ✗', name); console.error(e); process.exitCode = 1; }
}

console.log('AsyncVault · cloud contra', BASE);

const A = makeDevice();
const B = makeDevice();

await test('health de la API responde ok', async () => {
  const r = await A.cloud.health();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.status, 'ok');
});

await test('registro de cuenta (con código de verificación) y creación de bóveda la sube cifrada', async () => {
  const reg = await A.cloud.register({ name: 'Ada', email, password: ACCOUNT_PW });
  assert.equal(reg.ok, true, JSON.stringify(reg));
  assert.equal(reg.verificationRequired, true, JSON.stringify(reg));
  assert.ok(reg.devCode, 'el servidor de prueba debe exponer dev_code');
  const verified = await A.cloud.verifyRegister({ email, code: reg.devCode });
  assert.equal(verified.ok, true, JSON.stringify(verified));
  const r = await A.actions.setup({ name: 'Ada', email, passphrase: MASTER, hint: 'grapa' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.cloud && r.cloud.synced, true, JSON.stringify(r));
  // En el servidor solo hay JSONB cifrado v4 por secciones, sin blob antiguo ni texto plano.
  const remote = await A.cloud.getVault();
  assert.equal(remote.ok, true, JSON.stringify(remote));
  assert.equal(remote.vault.blob, '');
  assert.equal(remote.vault.data.version, 4);
  for (const section of ['passwords', 'passkeys', 'notes', 'cards', 'contacts', 'documents']) {
    assert.deepEqual(remote.vault.data[section], {}, `sección ${section} vacía`);
  }
  assert.equal(remote.vault.data.items, undefined);
  assert.equal(remote.vault.data.trash, undefined);
  assert.ok(remote.vault.data.folders && remote.vault.data.folders.iv && remote.vault.data.folders.data);
  assert.ok(!JSON.stringify(remote).includes(MASTER));
  assert.ok(!JSON.stringify(remote).includes('Secreto'));
});

let firstEntryId = '';
let firstPasswordCipher = null;
let titleCipher = null;
let usernameCipher = null;

await test('guardar una entrada envía solo su registro por PATCH y lo deja cifrado por campos', async () => {
  const r = await A.actions.saveEntry({ title: 'Ejemplo', url: 'https://example.com', username: 'ada', password: 'Secreto-Muy-Largo-1' });
  assert.equal(r.ok, true, JSON.stringify(r));
  firstEntryId = r.entry.id;
  const pushed = await A.actions.pushNow();
  assert.equal(pushed.ok, true, JSON.stringify(pushed));
  assert.equal(pushed.patched, true, 'debe usar PATCH incremental: ' + JSON.stringify(pushed));
  const remote = await A.cloud.getVault();
  assert.equal(remote.vault.count, 1);
  const fields = remote.vault.data.passwords[firstEntryId].f;
  assert.ok(fields.title && fields.title.iv && fields.title.data);
  assert.ok(fields.username && fields.username.iv && fields.username.data);
  assert.ok(fields.password && fields.password.iv && fields.password.data);
  assert.equal(fields.type, undefined, 'el tipo lo determina la sección');
  assert.deepEqual(Object.keys(remote.vault.data.passwords[firstEntryId]), ['f']);
  assert.ok(!JSON.stringify(remote).includes('Secreto-Muy-Largo-1'));
  assert.ok(!JSON.stringify(remote).includes('example.com'));
  // El JSONB del servidor coincide con el local.
  assert.deepEqual(remote.vault.data, A.local.vault.data);
  firstPasswordCipher = fields.password;
  titleCipher = fields.title;
  usernameCipher = fields.username;
});

await test('modificar solo un campo usa PATCH y conserva los cifrados de los demás en el servidor', async () => {
  const r = await A.actions.updateMeta({ id: firstEntryId, favorite: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  const pushed = await A.actions.pushNow();
  assert.equal(pushed.ok, true, JSON.stringify(pushed));
  assert.equal(pushed.patched, true, JSON.stringify(pushed));
  const remote = await A.cloud.getVault();
  const fields = remote.vault.data.passwords[firstEntryId].f;
  assert.deepEqual(fields.title, titleCipher, 'title no debe re-cifrarse');
  assert.deepEqual(fields.username, usernameCipher, 'username no debe re-cifrarse');
  assert.deepEqual(fields.password, firstPasswordCipher, 'password no debe re-cifrarse');
  assert.ok(fields.favorite && fields.favorite.iv && fields.favorite.data, 'favorite cifrado aparte');
  assert.deepEqual(remote.vault.data, A.local.vault.data);
});

// Se guarda el ciphertext de los campos que no deben cambiar al editar la contraseña.
let titleBeforePasswordEdit = null;
let usernameBeforePasswordEdit = null;
let urlBeforePasswordEdit = null;

await test('dispositivo B inicia sesión, descarga la bóveda JSONB y la descifra con la maestra', async () => {
  const login = await B.cloud.login({ email, password: ACCOUNT_PW });
  assert.equal(login.ok, true, JSON.stringify(login));
  assert.equal(login.verificationRequired, true, JSON.stringify(login));
  assert.ok(login.devCode, 'el servidor de prueba debe exponer dev_code');
  const verifiedLogin = await B.cloud.verifyLogin({ email, code: login.devCode });
  assert.equal(verifiedLogin.ok, true, JSON.stringify(verifiedLogin));
  const link = await B.actions.linkCloud();
  assert.equal(link.ok, true, JSON.stringify(link));
  assert.equal(link.changed, true, JSON.stringify(link));
  assert.equal(B.local.meta.id, A.local.meta.id, 'mismo id de bóveda (AAD)');
  assert.equal(B.local.vault.data.version, 4);
  assert.equal(B.local.vault.blob, undefined);
  const unlock = await B.actions.unlock(MASTER);
  assert.equal(unlock.ok, true, JSON.stringify(unlock));
  const list = await B.actions.list();
  assert.equal(list.ok, true);
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].password, 'Secreto-Muy-Largo-1');
  assert.equal(list.entries[0].favorite, true);
});

await test('cambio en B usa PATCH y A lo descarga (con re-bloqueo)', async () => {
  const r = await B.actions.saveEntry({ title: 'Otro', url: 'https://otro.cl', username: 'ada', password: 'Otra-Clave-Larga-2' });
  assert.equal(r.ok, true);
  const pushed = await B.actions.pushNow();
  assert.equal(pushed.ok, true, JSON.stringify(pushed));
  assert.equal(pushed.patched, true, JSON.stringify(pushed));
  // Esperar a que cambie el segundo del servidor para distinguir versiones.
  await new Promise((res) => setTimeout(res, 1100));
  const s1 = await A.actions.syncNow();
  assert.equal(s1.ok, true, JSON.stringify(s1));
  assert.equal(s1.locked, true, 'A estaba desbloqueada y debe re-bloquearse');
  const remoteB = await B.cloud.getVault();
  const remoteA = await A.cloud.getVault();
  assert.equal(remoteA.vault.updated_at, remoteB.vault.updated_at);
  assert.equal(remoteA.vault.count, 2);
  assert.equal(A.local.meta.id, B.local.meta.id);
  // A desbloquea con la nueva copia y ve las dos entradas.
  const un = await A.actions.unlock(MASTER);
  assert.equal(un.ok, true);
  const list = await A.actions.list();
  assert.equal(list.entries.length, 2);
  // Cifrados de la primera entrada siguen intactos tras el PATCH de B.
  const fields = remoteA.vault.data.passwords[firstEntryId].f;
  assert.deepEqual(fields.password, firstPasswordCipher);
  titleBeforePasswordEdit = fields.title;
  usernameBeforePasswordEdit = fields.username;
  urlBeforePasswordEdit = fields.url;
});

await test('editar solo la contraseña en A cambia ese campo en el servidor y no los demás', async () => {
  const edit = await A.actions.saveEntry({ id: firstEntryId, password: 'Clave-Cambiada-99' });
  assert.equal(edit.ok, true, JSON.stringify(edit));
  assert.equal(edit.created, false);
  const pushed = await A.actions.pushNow();
  assert.equal(pushed.ok, true, JSON.stringify(pushed));
  assert.equal(pushed.patched, true, JSON.stringify(pushed));
  const remote = await A.cloud.getVault();
  const fields = remote.vault.data.passwords[firstEntryId].f;
  assert.deepEqual(fields.title, titleBeforePasswordEdit, 'title intacto');
  assert.deepEqual(fields.username, usernameBeforePasswordEdit, 'username intacto');
  assert.deepEqual(fields.url, urlBeforePasswordEdit, 'url intacta');
  assert.notDeepEqual(fields.password, firstPasswordCipher, 'password sí cambia');
  assert.ok(!JSON.stringify(remote).includes('Clave-Cambiada-99'));
  assert.deepEqual(remote.vault.data, A.local.vault.data);
  // B sincroniza, se re-bloquea y al desbloquear descifra la contraseña nueva.
  await new Promise((res) => setTimeout(res, 1100));
  const s = await B.actions.syncNow();
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal(s.locked, true, JSON.stringify(s));
  assert.equal((await B.actions.unlock(MASTER)).ok, true);
  assert.equal((await B.actions.detail({ id: firstEntryId })).entry.password, 'Clave-Cambiada-99');
  assert.equal((await B.actions.list()).entries.length, 2);
});

await test('ediciones concurrentes en campos distintos se fusionan con PATCH + reintento', async () => {
  // A y B parten de la misma versión. A cambia title; B cambia password sin
  // haber descargado el cambio de A: su PATCH da 409, se fusiona el JSONB
  // remoto y se reintenta solo con el campo de B; ambos cambios sobreviven.
  const titleBefore = (await A.cloud.getVault()).vault.data.passwords[firstEntryId].f.title;
  const aEdit = await A.actions.saveEntry({ id: firstEntryId, title: 'Título-A' });
  assert.equal(aEdit.ok, true, JSON.stringify(aEdit));
  const aPush = await A.actions.pushNow();
  assert.equal(aPush.ok, true, JSON.stringify(aPush));
  assert.equal(aPush.patched, true, JSON.stringify(aPush));
  await new Promise((res) => setTimeout(res, 1100));
  const bEdit = await B.actions.saveEntry({ id: firstEntryId, password: 'Clave-B-77' });
  assert.equal(bEdit.ok, true, JSON.stringify(bEdit));
  const bPush = await B.actions.pushNow();
  assert.equal(bPush.ok, true, JSON.stringify(bPush));
  assert.equal(bPush.patched, true, JSON.stringify(bPush));
  const remote = await A.cloud.getVault();
  const fields = remote.vault.data.passwords[firstEntryId].f;
  assert.notDeepEqual(fields.title, titleBefore, 'title de A en el servidor');
  const key = await VPCrypto.deriveKey(MASTER, A.local.meta.salt, A.local.meta.iterations);
  const aad = `vaultpass:vault:v1:v4:${A.local.meta.id}:passwords:${firstEntryId}:`;
  assert.equal(await VPCrypto.decrypt(fields.title, key, aad + 'title'), 'Título-A');
  assert.equal(await VPCrypto.decrypt(fields.password, key, aad + 'password'), 'Clave-B-77');
  // B ya ve el título de A fusionado en su copia local.
  const bDetail = await B.actions.detail({ id: firstEntryId });
  assert.equal(bDetail.entry.title, 'Título-A');
  assert.equal(bDetail.entry.password, 'Clave-B-77');
  // A sincroniza y ve también la contraseña de B.
  await new Promise((res) => setTimeout(res, 1100));
  const s = await A.actions.syncNow();
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal(s.locked, true, JSON.stringify(s));
  assert.equal((await A.actions.unlock(MASTER)).ok, true);
  const aDetail = await A.actions.detail({ id: firstEntryId });
  assert.equal(aDetail.entry.title, 'Título-A');
  assert.equal(aDetail.entry.password, 'Clave-B-77');
});

await test('conflicto de versión: PUT y PATCH con base_updated_at viejo dan 409', async () => {
  const r = await A.cloud.putVault({
    id: A.local.meta.id, salt: A.local.meta.salt, verifier: A.local.meta.verifier, hint: 'grapa', name: 'Ada',
    data: A.local.vault.data, count: 2, base_updated_at: '2000-01-01T00:00:00Z',
  });
  assert.equal(r.ok, false);
  assert.equal(r.status, 409);
  assert.ok(r.body && r.body.vault && r.body.vault.data);
  const cipher = A.local.vault.data.passwords[firstEntryId].f.title;
  const p = await A.cloud.patchVault({
    patches: [{ path: ['passwords', firstEntryId, 'f', 'title'], value: cipher }],
    removes: [],
    count: 2,
    base_updated_at: '2000-01-01T00:00:00Z',
  });
  assert.equal(p.ok, false);
  assert.equal(p.status, 409);
  assert.ok(p.body && p.body.vault);
});

await test('PATCH rechaza valores en texto plano y rutas no permitidas', async () => {
  const plain = await A.cloud.patchVault({
    patches: [{ path: ['passwords', firstEntryId, 'f', 'title'], value: 'texto plano' }],
    removes: [],
  });
  assert.equal(plain.ok, false);
  assert.equal(plain.status, 422);
  const badPath = await A.cloud.patchVault({
    patches: [{ path: ['passwords', firstEntryId, 'otro'], value: { iv: 'x', data: 'y' } }],
    removes: [],
  });
  assert.equal(badPath.ok, false);
  assert.equal(badPath.status, 422);
  const badRemove = await A.cloud.patchVault({
    patches: [],
    removes: [['data']],
  });
  assert.equal(badRemove.ok, false);
  assert.equal(badRemove.status, 422);
  // La bóveda sigue intacta tras los intentos rechazados.
  const remote = await A.cloud.getVault();
  assert.equal(remote.vault.count, 2);
  assert.ok(remote.vault.data.passwords[firstEntryId].f.title.iv);
});

await test('cada tipo guarda en su propia sección sin pisar a los demás', async () => {
  const note = await A.actions.saveEntry({ type: 'note', title: 'Nota secreta', notes: 'Contenido solo para la nota' });
  assert.equal(note.ok, true, JSON.stringify(note));
  const card = await A.actions.saveEntry({ type: 'card', title: 'Tarjeta', cardholder: 'Ada', cardNumber: '4111111111111111', expMonth: '12', expYear: '2030' });
  assert.equal(card.ok, true, JSON.stringify(card));
  const pushed = await A.actions.pushNow();
  assert.equal(pushed.ok, true, JSON.stringify(pushed));
  assert.equal(pushed.patched, true, JSON.stringify(pushed));
  const remote = await A.cloud.getVault();
  assert.ok(remote.vault.data.passwords[firstEntryId], 'contraseña sigue en passwords');
  assert.equal(remote.vault.data.passwords[note.entry.id], undefined);
  assert.equal(remote.vault.data.passwords[card.entry.id], undefined);
  assert.ok(remote.vault.data.notes[note.entry.id].f.notes.iv, 'nota en notes');
  assert.ok(remote.vault.data.cards[card.entry.id].f.cardNumber.iv, 'tarjeta en cards');
  // cardBrand es derivado: no se persiste cifrado.
  assert.equal(remote.vault.data.cards[card.entry.id].f.cardBrand, undefined);
  assert.equal(remote.vault.data.cards[card.entry.id].f.type, undefined);
  assert.equal(remote.vault.data.notes[note.entry.id].f.type, undefined);
  assert.deepEqual(remote.vault.data, A.local.vault.data);
  // La tarjeta no aparece como contraseña al listar por tipo.
  const cards = await A.actions.list({ type: 'card' });
  assert.equal(cards.entries.length, 1);
  assert.equal(cards.entries[0].cardBrand, 'Visa');
  // Al mover una entrada a la papelera sigue en su sección cards con deletedAt cifrado.
  const del = await A.actions.deleteEntry({ id: card.entry.id });
  assert.equal(del.ok, true, JSON.stringify(del));
  const pushedDel = await A.actions.pushNow();
  assert.equal(pushedDel.ok, true, JSON.stringify(pushedDel));
  const afterDel = await A.cloud.getVault();
  assert.ok(afterDel.vault.data.cards[card.entry.id].f.deletedAt && afterDel.vault.data.cards[card.entry.id].f.deletedAt.iv);
  assert.equal(afterDel.vault.data.trash, undefined);
  // Restaurar, volver a papelera y borrar definitivamente no toca passwords.
  assert.equal((await A.actions.restoreEntry({ id: card.entry.id })).ok, true);
  assert.equal((await A.actions.deleteEntry({ id: card.entry.id })).ok, true);
  assert.equal((await A.actions.deleteForever({ id: card.entry.id })).ok, true);
  assert.equal((await A.actions.pushNow()).ok, true);
  const afterForever = await A.cloud.getVault();
  assert.equal(afterForever.vault.data.cards[card.entry.id], undefined);
  assert.ok(afterForever.vault.data.passwords[firstEntryId]);
  assert.ok(afterForever.vault.data.notes[note.entry.id]);
});

await test('borrar la bóveda la elimina en el servidor pero mantiene la cuenta', async () => {
  const r = await A.actions.clearVault();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.cloud && r.cloud.synced, true, JSON.stringify(r));
  const remote = await A.cloud.getVault();
  assert.equal(remote.ok, true);
  assert.equal(remote.vault, null);
  const me = await A.cloud.me();
  assert.equal(me.ok, true);
});

await test('logout invalida el token', async () => {
  const oldToken = A.local.vpCloud && A.local.vpCloud.token;
  assert.ok(oldToken);
  const r = await A.cloud.logout();
  assert.equal(r.ok, true);
  const remote = await A.cloud.getVault();
  assert.equal(remote.ok, false);
  assert.equal(remote.noAuth, true, JSON.stringify(remote));
  // Y el token viejo ya no sirve en el servidor.
  const raw = await fetch(BASE + '/api/vault/vault', { headers: { Authorization: 'Bearer ' + oldToken, Accept: 'application/json' } });
  assert.equal(raw.status, 401);
});

await test('recuperación: clave provisoria por correo, cambio de clave y acceso desde otro dispositivo', async () => {
  const C = makeDevice();
  const rec = await C.cloud.recover({ email });
  assert.equal(rec.ok, true, JSON.stringify(rec));
  assert.ok(rec.message && rec.message.includes('clave provisoria'));
  assert.ok(rec.devPassword, 'servidor local devuelve dev_password');
  // La contraseña anterior ya no sirve.
  const old = await C.cloud.login({ email, password: ACCOUNT_PW });
  assert.equal(old.ok, false, JSON.stringify(old));
  // La clave provisoria permite iniciar sesión (con código de correo).
  const withTemp = await C.cloud.login({ email, password: rec.devPassword });
  assert.equal(withTemp.ok, true, JSON.stringify(withTemp));
  assert.equal(withTemp.verificationRequired, true);
  const verified = await C.cloud.verifyLogin({ email, code: withTemp.devCode });
  assert.equal(verified.ok, true, JSON.stringify(verified));
  assert.equal(verified.user && verified.user.password_provisional, true);
  const me = await C.cloud.me();
  assert.equal(me.ok, true, JSON.stringify(me));
  assert.equal(me.data.password_provisional, true);
  // Debe cambiar la clave provisoria por una propia.
  const bad = await C.cloud.changePassword({ currentPassword: 'incorrecta', newPassword: 'Nueva-Clave-2026' });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 422);
  const changed = await C.cloud.changePassword({ currentPassword: rec.devPassword, newPassword: 'Nueva-Clave-2026' });
  assert.equal(changed.ok, true, JSON.stringify(changed));
  assert.equal(changed.user.password_provisional, false);
  // Tras el cambio, la clave nueva funciona y la provisoria no.
  const D = makeDevice();
  const tempAgain = await D.cloud.login({ email, password: rec.devPassword });
  assert.equal(tempAgain.ok, false);
  const fresh = await D.cloud.login({ email, password: 'Nueva-Clave-2026' });
  assert.equal(fresh.ok, true, JSON.stringify(fresh));
  const freshVerified = await D.cloud.verifyLogin({ email, code: fresh.devCode });
  assert.equal(freshVerified.ok, true);
  assert.equal(freshVerified.user.password_provisional, false);
  // La bóveda se crea y sube desde este dispositivo nuevo; otro equipo
  // entra con la clave nueva, descarga la bóveda y la descifra con la maestra.
  const setup = await D.actions.setup({ name: 'Ada', email, passphrase: MASTER, hint: 'grapa' });
  assert.equal(setup.ok, true, JSON.stringify(setup));
  const saved = await D.actions.saveEntry({ title: 'Recuperada', url: 'https://recuperada.cl', username: 'ada', password: 'Clave-Recuperada-1' });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal((await D.actions.pushNow()).ok, true);
  const E = makeDevice();
  const loginE = await E.cloud.login({ email, password: 'Nueva-Clave-2026' });
  assert.equal(loginE.ok, true, JSON.stringify(loginE));
  const verifiedE = await E.cloud.verifyLogin({ email, code: loginE.devCode });
  assert.equal(verifiedE.ok, true, JSON.stringify(verifiedE));
  const link = await E.actions.linkCloud();
  assert.equal(link.ok, true, JSON.stringify(link));
  assert.equal((await E.actions.unlock(MASTER)).ok, true);
  const listE = await E.actions.list();
  assert.equal(listE.entries.length, 1);
  assert.equal(listE.entries[0].password, 'Clave-Recuperada-1');
});

console.log(`\n${passed} pruebas de nube OK`);
