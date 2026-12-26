// Pruebas de la lógica de la bóveda (lib/vault.js + lib/crypto.js) con un entorno Chrome falso.
// Ejecutar: node tests/vault.test.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

// WebCrypto en Node: Node >= 19 ya expone globalThis.crypto (solo lectura)
globalThis.window = globalThis;
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: (await import('node:crypto')).webcrypto });

for (const f of ['lib/util.js', 'lib/import.js', 'lib/crypto.js', 'lib/vault.js']) {
  vm.runInThisContext(readFileSync(path.join(root, f), 'utf8'), { filename: f });
}

const SESSION_KEYS = new Set(['meta', 'vault', 'settings', 'lang', 'welcomeSeen']);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function makeFakeCloud() {
  const cloud = {
    signedIn: true,
    configured: true,
    fail: {},
    patches: [],
    puts: [],
    remote: { vault: null, settings: {} },
    account: async () => ({ ok: true, signedIn: cloud.signedIn, configured: cloud.configured, user: cloud.signedIn ? { email: 'ada@example.com' } : null }),
    isConfigured: async () => cloud.configured,
    getBase: async () => 'https://hub.example.test',
    getVault: async () => {
      if (cloud.fail.getVault) return { ok: false, offline: true, error: 'Sin conexión con la API' };
      return { ok: true, vault: cloud.remote.vault ? clone(cloud.remote.vault) : null, settings: clone(cloud.remote.settings || {}), user: { email: 'ada@example.com' } };
    },
    putVault: async (payload) => {
      const fail = typeof cloud.fail.putVault === 'function' ? cloud.fail.putVault(payload) : cloud.fail.putVault;
      if (fail) return { ok: false, offline: true, error: 'No se pudo guardar en la API' };
      cloud.puts.push(clone(payload));
      if (payload.base_updated_at && cloud.remote.vault && payload.base_updated_at !== cloud.remote.vault.updated_at) {
        return { ok: false, status: 409, error: 'Conflicto', body: { vault: clone(cloud.remote.vault) } };
      }
      const prev = cloud.remote.vault || {};
      const incomingKey = payload.server_key == null ? '' : String(payload.server_key).trim().toLowerCase();
      if (prev.server_key && incomingKey !== prev.server_key) {
        return { ok: false, status: 409, error: 'La segunda llave de la bóveda no coincide.', body: { vault: clone(prev) } };
      }
      const serverKey = prev.server_key || incomingKey;
      const ts = cloud.nextTs();
      const row = {
        id: payload.id, version: 4, kdf: payload.kdf, iterations: payload.iterations,
        salt: payload.salt, verifier: payload.verifier, hint: payload.hint || '', name: payload.name || '',
        server_key: serverKey,
        count: payload.count || 0, data: clone(payload.data), blob: '',
        created_at: prev.created_at || new Date(ts).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        updated_at: ts,
      };
      cloud.remote.vault = row;
      return { ok: true, data: { updated_at: row.updated_at } };
    },
    patchVault: async (payload) => {
      const fail = typeof cloud.fail.patchVault === 'function' ? cloud.fail.patchVault(payload) : cloud.fail.patchVault;
      if (fail) return { ok: false, offline: true, error: 'No se pudo guardar en la API' };
      cloud.patches.push(clone(payload));
      const row = cloud.remote.vault;
      if (!row) return { ok: false, status: 404, error: 'No hay bóveda' };
      if (payload.base_updated_at && payload.base_updated_at !== row.updated_at) {
        return { ok: false, status: 409, error: 'Conflicto', body: { vault: clone(row) } };
      }
      const data = clone(row.data || {});
      for (const patch of payload.patches || []) {
        const path = patch.path;
        let cur = data;
        for (let i = 0; i < path.length - 1; i++) {
          if (!cur[path[i]] || typeof cur[path[i]] !== 'object') cur[path[i]] = {};
          cur = cur[path[i]];
        }
        cur[path[path.length - 1]] = clone(patch.value);
      }
      for (const path of payload.removes || []) {
        let cur = data;
        for (let i = 0; i < path.length - 1; i++) cur = cur && cur[path[i]];
        if (cur && typeof cur === 'object') delete cur[path[path.length - 1]];
      }
      row.data = data;
      if (payload.hint !== undefined) row.hint = payload.hint;
      if (payload.name !== undefined) row.name = payload.name;
      if (payload.count !== undefined) row.count = payload.count;
      row.updated_at = cloud.nextTs();
      return { ok: true, data: { updated_at: row.updated_at } };
    },
    putSettings: async (settings) => {
      if (cloud.fail.putSettings) return { ok: false, offline: true, error: 'No se pudieron guardar los ajustes en la API' };
      cloud.remote.settings = clone(settings || {});
      return { ok: true, data: { settings: clone(cloud.remote.settings) } };
    },
    deleteVault: async () => {
      if (cloud.fail.deleteVault) {
        const f = cloud.fail.deleteVault;
        return { ok: false, status: f === true ? 500 : f.status, offline: !!f.offline, error: 'No se pudo borrar en la API' };
      }
      if (!cloud.remote.vault) return { ok: false, status: 404, error: 'No existe' };
      cloud.remote.vault = null;
      return { ok: true };
    },
    nextTs: () => { cloud._ts += 1000; return cloud._ts; },
  };
  cloud._ts = 1_700_000_000_000;
  return cloud;
}

function makeEnv() {
  // `local` simula chrome.storage.local (disco) y `state` chrome.storage.session (memoria).
  const local = {};
  const state = {};
  let sessionKey = null; // vpSession (clave derivada) dentro de chrome.storage.session
  let alarm = null;
  let clock = 1_700_000_000_500;
  let id = 0;
  const cloud = makeFakeCloud();
  const env = {
    storage: {
      getLocal: async (k) => {
        if (k == null) {
          const out = {};
          for (const [key, value] of Object.entries(state)) out[key] = clone(value);
          for (const [key, value] of Object.entries(local)) if (!SESSION_KEYS.has(key)) out[key] = clone(value);
          return out;
        }
        const names = typeof k === 'string' ? [k] : Array.isArray(k) ? k.slice() : Object.keys(k);
        const out = {};
        for (const name of names) {
          if (SESSION_KEYS.has(name)) { if (name in state) out[name] = clone(state[name]); }
          else if (name in local) out[name] = clone(local[name]);
        }
        return out;
      },
      setLocal: async (values) => {
        for (const [key, value] of Object.entries(values || {})) {
          if (SESSION_KEYS.has(key)) state[key] = clone(value);
          else local[key] = clone(value);
        }
      },
      removeLocal: async (keys) => {
        for (const name of [].concat(keys)) {
          if (SESSION_KEYS.has(name)) delete state[name];
          else delete local[name];
        }
      },
      getSession: async () => (sessionKey ? clone(sessionKey) : null),
      setSession: async (d) => { sessionKey = clone(d); },
      clearSession: async () => { sessionKey = null; },
    },
    cloud,
    setAlarm: async (name, when) => { alarm = { name, when }; },
    clearAlarm: async () => { alarm = null; },
    randomId: () => `id-${++id}`,
    now: () => clock,
  };
  return {
    env,
    cloud,
    advance: (ms) => { clock += ms; },
    dump: () => ({
      local: clone(local),
      state: clone(state),
      session: sessionKey ? clone(sessionKey) : null,
      alarm: alarm ? clone(alarm) : null,
    }),
    setLocalRaw: (v) => {
      for (const [key, value] of Object.entries(v || {})) {
        if (SESSION_KEYS.has(key)) state[key] = clone(value);
        else local[key] = clone(value);
      }
    },
    // Simula cerrar y reabrir el navegador: chrome.storage.session se vacía por completo
    // (metadatos, bóveda en memoria y ajustes); en disco solo queda vpKeepSession.
    restartBrowser: () => {
      for (const k of Object.keys(state)) delete state[k];
      sessionKey = null;
      alarm = null;
    },
    setSignedIn: (v) => { cloud.signedIn = !!v; },
  };
}

const MASTER = 'caballo-correcto-grapa';
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { console.error('  ✗', name); console.error(e); process.exitCode = 1; }
}

await test('la API es la fuente de verdad: bóveda, metadatos y ajustes nunca quedan en chrome.storage.local', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ title: 'Google', url: 'google.com', username: 'ada@gmail.com', password: 'Pass-Google-1!' });
  await a.saveSettings({ autoLockMin: 7, keepSignedIn: true });
  const local = t.dump().local;
  assert.equal(local.vault, undefined);
  assert.equal(local.meta, undefined);
  assert.equal(local.settings, undefined);
  assert.equal(local.lang, undefined);
  assert.equal(local.welcomeSeen, undefined);
  assert.ok(local.vpKeepSession, 'solo la sesión persistida opcional');
  // La API tiene la bóveda cifrada y los ajustes.
  assert.ok(t.cloud.remote.vault && t.cloud.remote.vault.data);
  assert.equal(t.cloud.remote.settings.autoLockMin, 7);
  assert.equal(t.cloud.remote.settings.keepSignedIn, true);
  // El JSONB remoto no contiene secretos en claro.
  const remoteFlat = JSON.stringify(t.cloud.remote);
  assert.ok(!remoteFlat.includes('Pass-Google-1!'));
  assert.ok(!remoteFlat.includes(MASTER));
});

await test('si la API falla al guardar, saveVault revierte la sesión y no deja cambios locales', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const before = t.dump().state.vault;
  const beforeRemote = JSON.stringify(t.cloud.remote.vault);
  t.cloud.fail.putVault = true;
  t.cloud.fail.patchVault = true;
  const r = await a.saveEntry({ title: 'No guardar', url: 'x.com', username: 'u', password: 'Pass-1!' });
  assert.equal(r.ok, false);
  assert.equal(r.offline, true);
  assert.deepEqual(t.dump().state.vault, before);
  assert.equal(JSON.stringify(t.cloud.remote.vault), beforeRemote);
  assert.equal((await a.list({})).entries.length, 0);
  assert.equal(t.dump().local.vault, undefined);
});

await test('si la API falla al guardar ajustes o pista, no se aplican localmente', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const s0 = await a.getSettings();
  t.cloud.fail.putSettings = true;
  const rs = await a.saveSettings({ autoLockMin: 3, keepSignedIn: true });
  assert.equal(rs.ok, false);
  assert.deepEqual(await a.getSettings(), s0);
  assert.equal(t.dump().local.vpKeepSession, undefined);
  t.cloud.fail.putSettings = false;
  const h0 = await a.recoveryHint();
  t.cloud.fail.patchVault = true;
  t.cloud.fail.putVault = true;
  const rh = await a.saveHint({ hint: 'nueva pista' });
  assert.equal(rh.ok, false);
  assert.equal((await a.recoveryHint()).hint, h0.hint);
  assert.equal((await a.meta()).hint, h0.hint);
});

await test('clearVault borra primero en la API; si falla, conserva la bóveda', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ title: 'Google', url: 'google.com', username: 'ada@gmail.com', password: 'Pass-Google-1!' });
  t.cloud.fail.deleteVault = { status: 500 };
  const r = await a.clearVault();
  assert.equal(r.ok, false);
  assert.ok(t.cloud.remote.vault, 'sigue en la API');
  assert.equal((await a.status()).configured, true);
  assert.equal((await a.list({})).entries.length, 1);
  t.cloud.fail.deleteVault = false;
  const ok = await a.clearVault();
  assert.equal(ok.ok, true);
  assert.equal(t.cloud.remote.vault, null);
  assert.equal(t.dump().state.meta, undefined);
  assert.equal(t.dump().state.vault, undefined);
  assert.equal(t.dump().session, null);
  assert.equal((await a.status()).configured, false);
});

await test('pullFromCloud limpia la sesión si la bóveda se borró en la API desde otro dispositivo', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ title: 'Google', url: 'google.com', username: 'ada@gmail.com', password: 'Pass-Google-1!' });
  t.cloud.remote.vault = null;
  const r = await a.pullFromCloud();
  assert.equal(r.ok, true);
  assert.equal(r.deleted, true);
  assert.equal(t.dump().state.meta, undefined);
  assert.equal(t.dump().state.vault, undefined);
  assert.equal((await a.status()).configured, false);
  // linkCloud con la API vacía no resucita copias viejas.
  const l = await a.linkCloud();
  assert.equal(l.ok, true);
  assert.equal(l.empty, true);
  assert.equal(t.cloud.remote.vault, null);
});

await test('linkCloud en un dispositivo nuevo trae la bóveda cifrada de la API y exige la maestra', async () => {
  const t1 = makeEnv();
  const a1 = VP.createVaultActions(t1.env);
  await a1.setup({ passphrase: MASTER });
  await a1.saveEntry({ title: 'GitHub', url: 'github.com', username: 'ada', password: 'gh-pass-12345' });
  await a1.saveSettings({ autoLockMin: 9, keepSignedIn: true });
  const remoteVault = JSON.parse(JSON.stringify(t1.cloud.remote.vault));
  const remoteSettings = JSON.parse(JSON.stringify(t1.cloud.remote.settings));

  const t2 = makeEnv();
  t2.cloud.remote.vault = remoteVault;
  t2.cloud.remote.settings = remoteSettings;
  const a2 = VP.createVaultActions(t2.env);
  const l = await a2.linkCloud();
  assert.equal(l.ok, true);
  assert.equal(l.pulled, true);
  const st = await a2.status();
  assert.equal(st.configured, true);
  assert.equal(st.unlocked, false);
  assert.equal(st.keepSignedIn, true);
  assert.equal((await a2.getSettings()).autoLockMin, 9);
  assert.equal((await a2.unlock('incorrecta-1234')).ok, false);
  assert.equal((await a2.unlock(MASTER)).ok, true);
  const list = await a2.list({});
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].password, 'gh-pass-12345');
  assert.equal(t2.dump().local.vault, undefined);
  assert.equal(t2.dump().local.meta, undefined);
});

await test('desactivar «Mantener sesión» en la API desde otro dispositivo borra la clave persistida local', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveSettings({ keepSignedIn: true });
  assert.ok(t.dump().local.vpKeepSession);
  t.cloud.remote.settings.keepSignedIn = false;
  const r = await a.pullFromCloud();
  assert.equal(r.ok, true);
  assert.equal(t.dump().local.vpKeepSession, undefined);
  assert.equal((await a.getSettings()).keepSignedIn, false);
  assert.ok(t.dump().alarm && t.dump().alarm.name === 'vp-autolock');
});

await test('logout limpia clave, metadatos y estado de sincronización en memoria y sesión', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ title: 'Google', url: 'google.com', username: 'ada@gmail.com', password: 'Pass-Google-1!' });
  await a.saveSettings({ keepSignedIn: true });
  const r = await a.lock('logout');
  assert.equal(r.ok, true);
  assert.equal(t.dump().session, null);
  assert.equal(t.dump().local.vpKeepSession, undefined);
  assert.equal(t.dump().state.meta, undefined);
  assert.equal(t.dump().state.vault, undefined);
  const st = await a.status();
  assert.equal(st.configured, false);
  assert.equal(st.unlocked, false);
});


console.log('AsyncVault · lib/vault.js');

await test('scorePassword distingue débiles de fuertes', () => {
  const s = VP.scorePassword;
  assert.equal(s(''), 0);
  assert.equal(s('123456'), 1);
  assert.equal(s('password'), 1);
  assert.equal(s('aaaaaaaa'), 1);
  assert.equal(s('qwerty123'), 1);
  assert.equal(s('holamundo'), 1); // 9 letras minúsculas: un solo tipo de carácter
  assert.equal(s('holamundo-2026'), 4); // 15 chars, 2 tipos con símbolo: fuerte
  assert.equal(s('Verde-Casa-77'), 3); // 13 chars, 2 tipos: buena
  assert.equal(s('Tr0ub4dor&3x'), 3);
  assert.equal(s('CaballoGrapa-Mesa-91!'), 4);
  assert.equal(VP.scorePassword('micontraseña'), 1);
});

await test('emailSuggestions propone dominios al escribir @', () => {
  const s = VP.emailSuggestions;
  assert.deepEqual(s(''), []);
  assert.deepEqual(s('@'), []);
  assert.equal(s('ana').length, 8);
  assert.equal(s('ana')[0], 'ana@gmail.com');
  assert.ok(s('ana').includes('ana@outlook.com'));
  assert.ok(s('ana@').includes('ana@gmail.com'));
  assert.ok(s('ana@').includes('ana@outlook.com'));
  assert.deepEqual(s('ana@g'), ['ana@gmail.com', 'ana@gmx.com']);
  assert.deepEqual(s('ana@GMAIL.CO'), ['ana@gmail.com']);
  assert.deepEqual(s('ana@gmail.com'), []);
  assert.deepEqual(s('ana@dominio-propio.cl'), []);
  assert.deepEqual(s('ana@gmail.com@x'), []);
  assert.deepEqual(s('ana @g'), []);
});

await test('setup crea bóveda cifrada y no guarda la maestra', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  const st0 = await a.status();
  assert.equal(st0.configured, false);
  const r = await a.setup({ name: 'Ada', email: 'ada@example.com', passphrase: MASTER, hint: 'caballo' });
  assert.equal(r.ok, true);
  const d = t.dump();
  assert.ok(d.state.meta.salt);
  // Formato v4: un JSONB con una sección por tipo y cada campo cifrado aparte.
  assert.equal(d.state.vault.data.version, 4);
  for (const section of ['passwords', 'passkeys', 'notes', 'cards', 'contacts', 'documents']) {
    assert.deepEqual(d.state.vault.data[section], {}, `sección ${section} vacía`);
  }
  assert.equal(d.state.vault.data.items, undefined);
  assert.equal(d.state.vault.data.trash, undefined);
  assert.ok(d.state.vault.data.folders && d.state.vault.data.folders.iv && d.state.vault.data.folders.data);
  assert.equal(d.state.vault.blob, undefined);
  const flat = JSON.stringify(d.local);
  assert.ok(!flat.includes(MASTER), 'la maestra no debe aparecer en storage');
  assert.ok(d.state.meta.iterations >= 300000);
  assert.ok(d.alarm && d.alarm.name === 'vp-autolock');
  const st1 = await a.status();
  assert.equal(st1.unlocked, true);
  assert.equal(st1.lockedNow, false);
});

await test('bloquear descarta la clave y exige la maestra para volver a entrar', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ title: 'Google', url: 'https://accounts.google.com/', username: 'ada@gmail.com', password: 'S3creta!vault' });
  await a.lock('manual');
  assert.equal((await a.status()).unlocked, false);
  assert.equal(t.dump().session, null);
  assert.equal((await a.list({})).locked, true);
  assert.equal((await a.reveal({ id: 'id-1' })).locked, true);
  const ko = await a.unlock('otra-cosa-larga');
  assert.equal(ko.ok, false);
  assert.equal((await a.status()).unlocked, false);
  const ok = await a.unlock(MASTER);
  assert.equal(ok.ok, true);
  const list = await a.list({});
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].password, 'S3creta!vault');
  assert.equal(list.entries[0].host, 'accounts.google.com');
});

await test('los datos de la bóveda no se guardan en claro', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ title: 'Banco', url: 'banco.es', username: 'ada', password: 'SuperSecreto-123' });
  const flat = JSON.stringify(t.dump().local);
  assert.ok(!flat.includes('SuperSecreto-123'));
  assert.ok(!flat.includes('banco.es'));
});

await test('un service worker nuevo (sin memoria) recupera la sesión desde storage.session', async () => {
  const t = makeEnv();
  const a1 = VP.createVaultActions(t.env);
  await a1.setup({ passphrase: MASTER });
  await a1.saveEntry({ title: 'GitHub', url: 'github.com', username: 'ada', password: 'gh-pass-12345' });
  // "despertar" del SW: nueva instancia sobre el mismo almacenamiento
  const a2 = VP.createVaultActions(t.env);
  const st = await a2.status();
  assert.equal(st.unlocked, true);
  const list = await a2.list({});
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].password, 'gh-pass-12345');
});

await test('una sesión con metaId de otra bóveda no desbloquea (forjada o vieja)', async () => {
  const t = makeEnv();
  const a1 = VP.createVaultActions(t.env);
  await a1.setup({ passphrase: MASTER });
  const sess = await t.env.storage.getSession();
  assert.ok(sess && sess.keyJwk);
  const t2 = makeEnv();
  const a2 = VP.createVaultActions(t2.env);
  await a2.setup({ passphrase: MASTER });
  await t2.env.storage.setSession(Object.assign({}, sess, { metaId: 'otro-id' })); // sesión de "otra instalación"
  const a3 = VP.createVaultActions(t2.env);
  assert.equal((await a3.status()).unlocked, false);
  assert.equal((await a3.list({})).locked, true);
});

await test('bloqueo automático por inactividad', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveSettings({ autoLockMin: 5 });
  t.advance(4 * 60 * 1000);
  assert.equal((await a.status()).unlocked, true);
  t.advance(2 * 60 * 1000);
  const st = await a.status();
  assert.equal(st.unlocked, false);
  assert.equal(st.lockedNow, true);
  assert.equal(t.dump().session, null);
});
await test('la actividad reinicia el contador de inactividad', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveSettings({ autoLockMin: 2 });
  for (let i = 0; i < 5; i++) { t.advance(90 * 1000); await a.touchActivity(); }
  assert.equal((await a.status()).unlocked, true);
  t.advance(3 * 60 * 1000);
  assert.equal((await a.status()).unlocked, false);
});

await test('«mantener sesión» desactiva el bloqueo por inactividad durante más de un día', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ title: 'GitHub', url: 'github.com', username: 'ada', password: 'gh-pass-12345' });
  const s = await a.saveSettings({ keepSignedIn: true });
  assert.equal(s.settings.keepSignedIn, true);
  assert.equal(t.dump().alarm, null, 'no debe quedar alarma de auto-bloqueo');
  t.advance(25 * 60 * 60 * 1000); // más de un día sin actividad
  const st = await a.status();
  assert.equal(st.unlocked, true);
  assert.equal(st.keepSignedIn, true);
  assert.equal(st.lockedNow, false);
  assert.equal(await a.checkInactivity(), false);
  const list = await a.list({});
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].password, 'gh-pass-12345');
});

await test('«mantener sesión» sobrevive a un service worker nuevo y al reinicio del navegador', async () => {
  const t = makeEnv();
  const a1 = VP.createVaultActions(t.env);
  await a1.setup({ passphrase: MASTER });
  await a1.saveEntry({ title: 'GitHub', url: 'github.com', username: 'ada', password: 'gh-pass-12345' });
  // El SW se suspende (sin clave en memoria) y el usuario activa la opción: debe persistir la sesión.
  const a2 = VP.createVaultActions(t.env);
  await a2.saveSettings({ keepSignedIn: true });
  assert.ok(t.dump().local.vpKeepSession && t.dump().local.vpKeepSession.keyJwk, 'sesión persistida en el dispositivo');
  // Cerrar y reabrir el navegador vacía chrome.storage.session; la bóveda sigue desbloqueada.
  await t.env.storage.clearSession();
  t.advance(26 * 60 * 60 * 1000);
  const a3 = VP.createVaultActions(t.env);
  const st = await a3.status();
  assert.equal(st.unlocked, true);
  assert.equal(st.keepSignedIn, true);
  assert.equal(st.lockedNow, false);
  const list = await a3.list({});
  assert.equal(list.entries.length, 1);
  const flat = JSON.stringify(t.dump().local);
  assert.ok(!flat.includes(MASTER), 'la maestra no se guarda');
  assert.ok(!flat.includes('gh-pass-12345'), 'las contraseñas siguen cifradas');
});

await test('desactivar «mantener sesión» borra la sesión persistida y reactiva el auto-bloqueo', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ title: 'GitHub', url: 'github.com', username: 'ada', password: 'gh-pass-12345' });
  await a.saveSettings({ keepSignedIn: true });
  assert.ok(t.dump().local.vpKeepSession);
  const r = await a.saveSettings({ keepSignedIn: false });
  assert.equal(r.settings.keepSignedIn, false);
  assert.equal(t.dump().local.vpKeepSession, undefined);
  assert.ok(t.dump().alarm && t.dump().alarm.name === 'vp-autolock');
  t.advance(16 * 60 * 1000);
  const st = await a.status();
  assert.equal(st.unlocked, false);
  assert.equal(st.lockedNow, true);
  assert.equal(t.dump().session, null);
});

await test('bloquear a mano con «mantener sesión» borra también la sesión persistida', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveSettings({ keepSignedIn: true });
  assert.ok(t.dump().local.vpKeepSession);
  await a.lock('manual');
  assert.equal(t.dump().local.vpKeepSession, undefined);
  assert.equal(t.dump().session, null);
  const a2 = VP.createVaultActions(t.env);
  const st = await a2.status();
  assert.equal(st.unlocked, false);
  assert.equal(st.keepSignedIn, true);
  assert.equal((await a2.list({})).locked, true);
});

await test('guardar, editar, duplicados, favoritos, carpetas y borrar', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const r1 = await a.saveEntry({ title: 'Google', url: 'https://www.google.com', username: 'ada@gmail.com', password: 'Pass-Google-1!' });
  assert.equal(r1.created, true);
  assert.equal(r1.entry.host, 'google.com');
  // duplicado exacto -> no crea otra
  const r2 = await a.saveEntry({ title: 'Google', url: 'google.com', username: 'ada@gmail.com', password: 'Pass-Google-1!' });
  assert.equal(r2.created, false);
  assert.equal(r2.duplicate, true);
  assert.equal((await a.list({})).entries.length, 1);
  // editada
  const r3 = await a.saveEntry({ id: r1.entry.id, title: 'Google personal', url: 'google.com', username: 'ada@gmail.com', password: 'Pass-Google-2!', favorite: true, folder: 'Personal' });
  assert.equal(r3.created, false);
  assert.equal(r3.entry.favorite, true);
  assert.equal(r3.entry.folder, 'Personal');
  assert.equal((await a.detail({ id: r1.entry.id })).entry.password, 'Pass-Google-2!');
  // filtros
  const r5 = await a.saveEntry({ title: 'Netflix', url: 'netflix.com', username: 'ada@gmail.com', password: 'Pass-Google-2!', folder: 'Ocio' });
  assert.equal(r5.created, true);
  assert.equal((await a.list({ category: 'favorites' })).entries.length, 1);
  assert.equal((await a.list({ category: 'reused' })).entries.length, 2);
  assert.equal((await a.list({ category: 'weak' })).entries.length, 0);
  assert.deepEqual((await a.list({})).stats.folders, ['Ocio', 'Personal']);
  assert.equal((await a.list({ folder: 'Ocio' })).entries.length, 1);
  assert.equal((await a.list({ query: 'netfl' })).entries.length, 1);
  assert.equal((await a.list({ query: 'ada@gmail' })).entries.length, 2);
  // meta
  await a.updateMeta({ id: r1.entry.id, favorite: false });
  assert.equal((await a.list({ category: 'favorites' })).entries.length, 0);
  // borrar
  assert.equal((await a.deleteEntry({ id: r5.entry.id })).ok, true);
  assert.equal((await a.list({})).entries.length, 1);
  assert.equal((await a.deleteEntry({ id: 'no-existe' })).ok, false);
});

await test('findForHost solo devuelve resúmenes sin contraseña del host exacto', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ title: 'Google', url: 'https://accounts.google.com/signin', username: 'ada@gmail.com', password: 'Pass-Google-1!' });
  await a.saveEntry({ title: 'Google 2', url: 'https://accounts.google.com', username: 'otra@gmail.com', password: 'Pass-Google-2!' });
  await a.saveEntry({ title: 'Google main', url: 'https://google.com', username: 'ada@gmail.com', password: 'Pass-Google-3!' });
  const r = await a.findForHost({ host: 'accounts.google.com' });
  assert.equal(r.tldrs.length, 2);
  for (const x of r.tldrs) {
    assert.ok(x.username);
    assert.equal('password' in x, false, 'no debe incluir la contraseña');
  }
  const r2 = await a.findForHost({ host: 'www.accounts.google.com' });
  assert.equal(r2.tldrs.length, 2);
  assert.equal((await a.findForHost({ host: 'evil.com' })).tldrs.length, 0);
  assert.equal((await a.findForHost({ hosts: ['google.com'] })).tldrs.length, 1);
});

await test('checkSave detecta duplicado o entrada del mismo usuario', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ host: 'github.com', username: 'ada', password: 'gh-old-pass-123' });
  const c1 = await a.checkSave({ host: 'github.com', username: 'ada', password: 'gh-old-pass-123' });
  assert.equal(c1.exists, true);
  const c2 = await a.checkSave({ host: 'github.com', username: 'ada', password: 'gh-new-pass-456' });
  assert.equal(c2.exists, false);
  assert.ok(c2.entry && c2.entry.id);
  assert.equal('password' in c2.entry, false);
  const c3 = await a.checkSave({ host: 'github.com', username: 'otro', password: 'x' });
  assert.equal(c3.exists, false);
  assert.equal(c3.entry, null);
});

await test('exportar e importar JSON (fusionar y reemplazar, sin duplicados)', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ title: 'Uno', url: 'uno.com', username: 'u', password: 'pw-uno-1' });
  const exp = await a.exportData();
  assert.equal(exp.entries.length, 1);
  const json = JSON.stringify(exp);
  const imp = await a.importItems({ text: json });
  assert.equal(imp.added, 0);
  assert.equal(imp.skipped, 1);
  const imp2 = await a.importItems({ text: JSON.stringify({ entries: [{ name: 'Dos', url: 'dos.com', user: 'x', password: 'pw-dos-2', group: 'G' }] }) });
  assert.equal(imp2.added, 1);
  assert.equal(imp2.total, 2);
  const bad = await a.importItems({ text: '{no json' });
  assert.equal(bad.ok, false);
  const rep = await a.importItems({ text: JSON.stringify([{ title: 'Solo', url: 'solo.com', username: 's', password: 'p' }]), replace: true });
  assert.equal(rep.total, 1);
});

await test('importExternal (contraseñas de Chrome) deduplica y agrupa en "Importadas"', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ host: 'github.com', username: 'ada', password: 'gh-1' });
  const r = await a.importExternal([
    { url: 'https://github.com', username: 'ada', password: 'gh-1' }, // duplicado
    { url: 'https://www.twitter.com/login', username: '@ada', password: 'tw-2' },
    { url: 'https://www.twitter.com/login', username: '@ada', password: 'tw-2' }, // duplicado del lote
    { url: 'chrome://settings', username: 'x', password: 'ignorar' }, // chrome:// tiene hostname "settings": se importa con host settings
  ]);
  assert.equal(r.ok, true);
  assert.equal(r.added, 2);
  assert.equal(r.skipped, 2);
  const list = await a.list({});
  const hosts = list.entries.map((e) => e.host).sort();
  assert.deepEqual(hosts, ['github.com', 'settings', 'twitter.com'].sort());
  assert.equal(list.entries.find((e) => e.host === 'twitter.com').folder, 'Importadas');
  assert.equal(list.entries.filter((e) => e.host === 'github.com').length, 1);
});

await test('fuerza bruta: 5 fallos seguidos -> pausa de 30 s; durante la pausa no entra ni la correcta', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.lock();
  let res;
  for (let i = 0; i < 4; i++) { res = await a.unlock('mala-' + i + '-xxxx'); assert.equal(res.ok, false); assert.equal(res.cooldownUntil, undefined); }
  res = await a.unlock('mala-4-xxxx');
  assert.ok(res.cooldownUntil > 0, 'el 5.º fallo abre la pausa');
  const during = await a.unlock(MASTER);
  assert.equal(during.ok, false);
  assert.ok(during.cooldownUntil > 0);
  // La pausa no se puede saltar pidiendo /vp:status ni llamando a unlock antes de tiempo.
  t.advance(10 * 1000);
  assert.equal((await a.unlock(MASTER)).ok, false);
  t.advance(21 * 1000);
  const after = await a.unlock(MASTER);
  assert.equal(after.ok, true);
  // tras entrar, un par de fallos no abren pausa
  await a.lock();
  await a.unlock('mala-a-xxxx'); await a.unlock('mala-b-xxxx');
  assert.equal((await a.unlock(MASTER)).ok, true);
});

await test('clearVault borra todo y vuelve a pedir configuración', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.clearVault();
  const st = await a.status();
  assert.equal(st.configured, false);
  assert.equal(t.dump().session, null);
});

await test('recoveryHint devuelve la pista sin desbloquear', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER, hint: 'mi pista' });
  await a.lock();
  assert.equal((await a.recoveryHint()).hint, 'mi pista');
});

await test('JSONB v4: cada campo se cifra por separado con su propio IV y AAD', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const r = await a.saveEntry({ title: 'Banco', url: 'https://banco.cl', username: 'ada', password: 'SuperSecreto-123' });
  const raw = t.dump().state.vault;
  assert.equal(raw.data.version, 4);
  assert.ok(raw.data.passwords[r.entry.id], 'la contraseña vive en la sección passwords');
  assert.equal(raw.data.items, undefined);
  assert.equal(raw.data.trash, undefined);
  const fields = raw.data.passwords[r.entry.id].f;
  assert.equal(fields.type, undefined, 'el tipo lo determina la sección, no un campo');
  assert.equal(fields.cardBrand, undefined);
  for (const name of ['title', 'url', 'host', 'username', 'password', 'createdAt', 'updatedAt']) {
    assert.ok(fields[name] && fields[name].iv && fields[name].data, `campo cifrado ${name}`);
    assert.deepEqual(Object.keys(fields[name]).sort(), ['data', 'iv']);
  }
  const flat = JSON.stringify(raw);
  for (const secret of ['Banco', 'banco.cl', 'SuperSecreto-123', 'ada']) assert.ok(!flat.includes(secret), `sin texto plano: ${secret}`);
  // Se puede descifrar cada campo con su AAD de bóveda/colección/id/campo.
  const key = await VPCrypto.deriveVaultKey(MASTER, t.dump().state.meta.salt, t.dump().state.meta.iterations, t.dump().state.meta.serverKey);
  const title = await VPCrypto.decrypt(fields.title, key, `vaultpass:vault:v1:v4:${raw.id}:passwords:${r.entry.id}:title`);
  assert.equal(title, 'Banco');
  const password = await VPCrypto.decrypt(fields.password, key, `vaultpass:vault:v1:v4:${raw.id}:passwords:${r.entry.id}:password`);
  assert.equal(password, 'SuperSecreto-123');
  // Un cifrado de un campo no sirve en otro campo (AAD distinta).
  await assert.rejects(() => VPCrypto.decrypt(fields.title, key, `vaultpass:vault:v1:v4:${raw.id}:passwords:${r.entry.id}:password`));
  // Tampoco sirve en otra sección (AAD con la sección).
  await assert.rejects(() => VPCrypto.decrypt(fields.title, key, `vaultpass:vault:v1:v4:${raw.id}:notes:${r.entry.id}:title`));
});

await test('editar un solo campo conserva los cifrados de los demás y anota solo ese parche', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const r = await a.saveEntry({ title: 'Correo', url: 'https://correo.cl', username: 'ada', password: 'Clave-Original-1' });
  const id = r.entry.id;
  const before = t.dump().state.vault.data.passwords[id].f;
  // Cambiar solo favorite (más updatedAt que siempre se actualiza).
  t.advance(1000);
  await a.updateMeta({ id, favorite: true });
  let raw = t.dump().state.vault;
  let after = raw.data.passwords[id].f;
  assert.deepEqual(after.title, before.title);
  assert.deepEqual(after.username, before.username);
  assert.deepEqual(after.password, before.password);
  assert.deepEqual(after.url, before.url);
  assert.ok(after.favorite && after.favorite.data !== before.favorite);
  assert.notDeepEqual(after.updatedAt, before.updatedAt);
  // El parche parcial se envía a la API y solo toca el campo modificado.
  const lastPatch = t.cloud.patches[t.cloud.patches.length - 1];
  assert.ok(lastPatch && lastPatch.patches.length >= 1, JSON.stringify(lastPatch));
  const paths = lastPatch.patches.map((p) => p.path.join('.'));
  assert.ok(paths.includes(`passwords.${id}.f.favorite`), JSON.stringify(paths));
  assert.ok(!paths.includes(`passwords.${id}.f.title`), JSON.stringify(paths));
  assert.ok(!paths.includes(`passwords.${id}.f.password`), JSON.stringify(paths));
  assert.ok(!paths.includes(`passwords.${id}.f.username`), JSON.stringify(paths));
  // Cambiar solo la contraseña: url/title/username conservan exactamente su cifrado.
  const prevCipher = raw.data.passwords[id].f;
  t.advance(1000);
  await a.saveEntry({ id, password: 'Clave-Nueva-2' });
  raw = t.dump().state.vault;
  after = raw.data.passwords[id].f;
  assert.deepEqual(after.title, prevCipher.title);
  assert.deepEqual(after.username, prevCipher.username);
  assert.deepEqual(after.url, prevCipher.url);
  assert.notDeepEqual(after.password, prevCipher.password);
  const lastPatch2 = t.cloud.patches[t.cloud.patches.length - 1];
  const paths2 = lastPatch2.patches.map((p) => p.path.join('.'));
  assert.ok(paths2.includes(`passwords.${id}.f.password`), JSON.stringify(paths2));
  assert.ok(!paths2.includes(`passwords.${id}.f.title`), JSON.stringify(paths2));
  assert.equal((await a.detail({ id })).entry.password, 'Clave-Nueva-2');
});

await test('JSONB v4: cada tipo tiene su propia sección, sin campos derivados y con papelera por campo', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const pw = await a.saveEntry({ type: 'password', title: 'Banco', url: 'https://banco.cl', username: 'ada', password: 'Clave-Banco-1' });
  const note = await a.saveEntry({ type: 'note', title: 'Nota', notes: 'Texto secreto de la nota' });
  const card = await a.saveEntry({ type: 'card', title: 'Tarjeta', cardholder: 'Ada', cardNumber: '4111111111111111', expMonth: '12', expYear: '2030' });
  const passkey = await a.saveEntry({ type: 'passkey', title: 'Passkey', rpId: 'example.com', credentialId: 'cred-123', publicKey: 'pub' });
  const contact = await a.saveEntry({ type: 'contact', title: 'Contacto', contactName: 'Ada', email: 'ada@example.com' });
  const doc = await a.saveEntry({ type: 'document', title: 'Documento', fileName: 'nota.txt', fileData: 'data:text/plain;base64,' + Buffer.from('hola').toString('base64') });
  for (const r of [pw, note, card, passkey, contact, doc]) assert.equal(r.ok, true, JSON.stringify(r));
  const data = t.dump().state.vault.data;
  assert.equal(data.version, 4);
  assert.ok(data.passwords[pw.entry.id] && !data.notes[pw.entry.id] && !data.cards[pw.entry.id]);
  assert.ok(data.notes[note.entry.id] && !data.passwords[note.entry.id]);
  assert.ok(data.cards[card.entry.id] && !data.notes[card.entry.id]);
  assert.ok(data.passkeys[passkey.entry.id] && !data.passwords[passkey.entry.id]);
  assert.ok(data.contacts[contact.entry.id] && !data.passwords[contact.entry.id]);
  assert.ok(data.documents[doc.entry.id] && !data.passwords[doc.entry.id]);
  assert.equal(data.items, undefined);
  assert.equal(data.trash, undefined);
  for (const section of ['passwords', 'notes', 'cards', 'passkeys', 'contacts', 'documents']) {
    for (const rec of Object.values(data[section])) {
      assert.equal(rec.f.type, undefined, 'type no se guarda: lo determina la sección');
    }
  }
  assert.equal(data.cards[card.entry.id].f.cardBrand, undefined, 'cardBrand es derivado');
  assert.equal(data.documents[doc.entry.id].f.mimeType, undefined, 'mimeType es derivado');
  assert.equal(data.documents[doc.entry.id].f.fileSize, undefined, 'fileSize es derivado');
  // La sección define el tipo al descifrar.
  const list = await a.list({});
  const types = Object.fromEntries(list.entries.map((e) => [e.id, e.type]));
  assert.equal(types[pw.entry.id], 'password');
  assert.equal(types[note.entry.id], 'note');
  assert.equal(types[card.entry.id], 'card');
  assert.equal(types[passkey.entry.id], 'passkey');
  assert.equal(types[contact.entry.id], 'contact');
  assert.equal(types[doc.entry.id], 'document');
  // Derivados recalculados al descifrar.
  const detailCard = (await a.detail({ id: card.entry.id })).entry;
  assert.equal(detailCard.cardBrand, 'Visa');
  const detailDoc = (await a.detail({ id: doc.entry.id })).entry;
  assert.equal(detailDoc.fileSize, 4);
  assert.equal(detailDoc.mimeType, 'text/plain');
  // Papelera: deletedAt cifrado dentro de la sección del tipo, no en data.trash.
  await a.deleteEntry({ id: note.entry.id });
  const afterDel = t.dump().state.vault.data;
  assert.ok(afterDel.notes[note.entry.id].f.deletedAt && afterDel.notes[note.entry.id].f.deletedAt.iv);
  assert.equal(afterDel.trash, undefined);
  assert.ok((await a.listTrash()).entries.some((e) => e.id === note.entry.id));
  // La AAD incluye la sección: no se puede reutilizar un cifrado en otra sección.
  const key = await VPCrypto.deriveVaultKey(MASTER, t.dump().state.meta.salt, t.dump().state.meta.iterations, t.dump().state.meta.serverKey);
  const id = t.dump().state.vault.id;
  const cipher = afterDel.passwords[pw.entry.id].f.title;
  await assert.rejects(() => VPCrypto.decrypt(cipher, key, `vaultpass:vault:v1:v4:${id}:notes:${pw.entry.id}:title`));
});

await test('migración: una bóveda antigua sin segunda llave se descifra con la maestra y se recifra con la llave del servidor', async () => {
  const t = makeEnv();
  const salt = VPCrypto.hex(VPCrypto.randomBytes(16));
  const legacyKey = await VPCrypto.deriveKey(MASTER, salt, VPCrypto.ITERATIONS);
  const vaultId = 'vieja-boveda-1';
  const legacyEntry = {
    id: 'vieja-1', type: 'password', title: 'Vieja', url: 'https://vieja.cl', host: 'vieja.cl',
    username: 'ada', password: 'Clave-Vieja-9', createdAt: 1, updatedAt: 2, deletedAt: 0,
  };
  const blob = await VPCrypto.encrypt({ version: 2, items: [legacyEntry], trash: [], folders: ['Legado'] }, legacyKey, `vaultpass:vault:v1:${vaultId}`);
  const verifier = await VPCrypto.makeVerifier(legacyKey);
  const created = '2026-01-01T00:00:00Z';
  t.cloud.remote.vault = {
    id: vaultId, version: 1, kdf: 'PBKDF2-SHA256', iterations: VPCrypto.ITERATIONS, salt, verifier,
    hint: 'pista vieja', name: 'Vieja', server_key: '', blob, data: {}, count: 1,
    created_at: created, updated_at: created,
  };
  const a = VP.createVaultActions(t.env);
  const linked = await a.linkCloud();
  assert.equal(linked.ok, true, JSON.stringify(linked));
  assert.equal(t.dump().state.meta.serverKey, '', 'la bóveda antigua aún no tiene segunda llave');
  const unlocked = await a.unlock(MASTER);
  assert.equal(unlocked.ok, true, JSON.stringify(unlocked));
  // Se migró a v4 cifrado con la segunda llave y se guardó en la API.
  const remote = t.cloud.remote.vault;
  assert.match(remote.server_key, /^[0-9a-f]{64}$/, 'la API recibe la segunda llave aleatoria');
  assert.equal(remote.data.version, 4);
  assert.equal(remote.blob, '');
  assert.equal(remote.verifier, t.dump().state.meta.verifier);
  assert.notEqual(remote.verifier, verifier, 'el verificador cambia al combinar la segunda llave');
  assert.ok(remote.data.passwords['vieja-1'].f.password.iv);
  assert.ok(!JSON.stringify(remote).includes('Clave-Vieja-9'));
  const list = await a.list({});
  assert.equal(list.ok, true, JSON.stringify(list));
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].title, 'Vieja');
  assert.equal((await a.detail({ id: 'vieja-1' })).entry.password, 'Clave-Vieja-9');
  assert.equal(list.stats.folders.includes('Legado'), true);
  // Tras bloquear, ya se abre con la maestra + segunda llave.
  await a.lock('manual');
  assert.equal((await a.unlock('mala-clave-123')).ok, false);
  assert.equal((await a.unlock(MASTER)).ok, true);
  assert.equal((await a.detail({ id: 'vieja-1' })).entry.password, 'Clave-Vieja-9');
});

await test('segunda llave: importRemote migra una bóveda antigua sin segunda llave al abrirla', async () => {
  const t = makeEnv();
  const salt = VPCrypto.hex(VPCrypto.randomBytes(16));
  const legacyKey = await VPCrypto.deriveKey(MASTER, salt, VPCrypto.ITERATIONS);
  const vaultId = 'remota-vieja-1';
  const blob = await VPCrypto.encrypt({ version: 2, items: [{
    id: 'remota-1', type: 'password', title: 'Remota', url: 'remota.cl', host: 'remota.cl',
    username: 'ada', password: 'Clave-Remota-9', createdAt: 1, updatedAt: 2, deletedAt: 0,
  }], trash: [], folders: [] }, legacyKey, `vaultpass:vault:v1:${vaultId}`);
  const verifier = await VPCrypto.makeVerifier(legacyKey);
  const created = '2026-01-02T00:00:00Z';
  t.cloud.remote.vault = {
    id: vaultId, version: 1, kdf: 'PBKDF2-SHA256', iterations: VPCrypto.ITERATIONS, salt, verifier,
    hint: '', name: 'Remota', server_key: '', blob, data: {}, count: 1, created_at: created, updated_at: created,
  };
  const a = VP.createVaultActions(t.env);
  const r = await a.importRemote({
    passphrase: MASTER, salt, iterations: VPCrypto.ITERATIONS, verifier, id: vaultId, blob,
    data: {}, hint: '', name: 'Remota', email: 'ada@example.com', remoteUpdatedAt: created, serverKey: '',
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const remote = t.cloud.remote.vault;
  assert.match(remote.server_key, /^[0-9a-f]{64}$/, 'la importación genera y sube la segunda llave');
  assert.equal(remote.data.version, 4);
  assert.equal(remote.blob, '');
  assert.notEqual(remote.verifier, verifier);
  assert.equal(t.dump().state.meta.serverKey, remote.server_key);
  const list = await a.list({});
  assert.equal(list.entries.length, 1);
  assert.equal((await a.detail({ id: 'remota-1' })).entry.password, 'Clave-Remota-9');
  await a.lock('manual');
  assert.equal((await a.unlock(MASTER)).ok, true);
  assert.equal((await a.detail({ id: 'remota-1' })).entry.password, 'Clave-Remota-9');
});

await test('segunda llave: dos dispositivos que migran a la vez no dejan la bóveda ilegible', async () => {
  const salt = VPCrypto.hex(VPCrypto.randomBytes(16));
  const legacyKey = await VPCrypto.deriveKey(MASTER, salt, VPCrypto.ITERATIONS);
  const verifier = await VPCrypto.makeVerifier(legacyKey);
  const created = '2023-01-03T00:00:00Z';
  const legacyRemote = () => ({
    id: 'carrera-1', version: 4, kdf: 'PBKDF2-SHA256', iterations: VPCrypto.ITERATIONS, salt, verifier,
    hint: '', name: 'Carrera', server_key: '', blob: '',
    data: { version: 4, passwords: {}, passkeys: {}, notes: {}, cards: {}, contacts: {}, documents: {}, folders: null },
    count: 0, created_at: created, updated_at: created,
  });
  // Dispositivo 1 migra primero.
  const t1 = makeEnv();
  t1.cloud.remote.vault = legacyRemote();
  const a1 = VP.createVaultActions(t1.env);
  assert.equal((await a1.linkCloud()).ok, true);
  const migrated = await a1.unlock(MASTER);
  assert.equal(migrated.ok, true, JSON.stringify(migrated));
  const winner = clone(t1.cloud.remote.vault);
  assert.match(winner.server_key, /^[0-9a-f]{64}$/);
  // Dispositivo 2 ya había descargado la versión antigua y desbloquea cuando
  // el servidor ya tiene la segunda llave del dispositivo 1.
  const t2 = makeEnv();
  t2.cloud.remote.vault = legacyRemote();
  const a2 = VP.createVaultActions(t2.env);
  assert.equal((await a2.linkCloud()).ok, true);
  t2.cloud.remote.vault = clone(winner);
  const raced = await a2.unlock(MASTER);
  assert.equal(raced.ok, false);
  assert.equal(raced.locked, true, 'al detectar otra segunda llave se baja la versión migrada y se bloquea');
  assert.equal(t2.cloud.remote.vault.server_key, winner.server_key, 'la llave ganadora no se sobrescribe');
  // Al reintentar con la versión migrada ya baja, la maestra vuelve a abrirla.
  const again = await a2.unlock(MASTER);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal((await a2.list({})).ok, true);
});

await test('segunda llave: sin la llave del servidor la maestra correcta no descifra la bóveda', async () => {
  const t1 = makeEnv();
  const a1 = VP.createVaultActions(t1.env);
  await a1.setup({ passphrase: MASTER });
  await a1.saveEntry({ title: 'GitHub', url: 'github.com', username: 'ada', password: 'gh-pass-12345' });
  const remote = clone(t1.cloud.remote.vault);
  assert.match(remote.server_key, /^[0-9a-f]{64}$/);
  // Otro dispositivo recibe la bóveda sin la segunda llave (o con otra).
  for (const badKey of ['', VPCrypto.generateServerKey(), VPCrypto.generateServerKey().toUpperCase() === remote.server_key ? '0'.repeat(64) : remote.server_key.slice(0, 63) + (remote.server_key.endsWith('0') ? '1' : '0')]) {
    const t2 = makeEnv();
    t2.cloud.remote.vault = Object.assign(clone(remote), { server_key: badKey });
    const a2 = VP.createVaultActions(t2.env);
    assert.equal((await a2.linkCloud()).ok, true);
    assert.equal((await a2.unlock(MASTER)).ok, false, `sin la segunda llave correcta no debe abrir (${badKey})`);
  }
});

await test('segunda llave: dos cuentas con la misma maestra usan llaves y cifrados distintos', async () => {
  const t1 = makeEnv();
  const a1 = VP.createVaultActions(t1.env);
  await a1.setup({ passphrase: MASTER });
  const r1 = await a1.saveEntry({ title: 'Banco', url: 'banco.cl', username: 'ada', password: 'Mismo-Dato-1' });
  const t2 = makeEnv();
  const a2 = VP.createVaultActions(t2.env);
  await a2.setup({ passphrase: MASTER });
  const r2 = await a2.saveEntry({ title: 'Banco', url: 'banco.cl', username: 'ada', password: 'Mismo-Dato-1' });
  const m1 = t1.dump().state.meta;
  const m2 = t2.dump().state.meta;
  assert.notEqual(m1.serverKey, m2.serverKey, 'cada bóveda tiene su segunda llave aleatoria');
  assert.notEqual(m1.salt, m2.salt);
  const k1 = await VPCrypto.deriveVaultKey(MASTER, m1.salt, m1.iterations, m1.serverKey);
  const k2 = await VPCrypto.deriveVaultKey(MASTER, m2.salt, m2.iterations, m2.serverKey);
  const id1 = t1.dump().state.vault.id;
  const id2 = t2.dump().state.vault.id;
  const c1 = t1.dump().state.vault.data.passwords[r1.entry.id].f.password;
  const c2 = t2.dump().state.vault.data.passwords[r2.entry.id].f.password;
  assert.equal(await VPCrypto.decrypt(c1, k1, `vaultpass:vault:v1:v4:${id1}:passwords:${r1.entry.id}:password`), 'Mismo-Dato-1');
  assert.equal(await VPCrypto.decrypt(c2, k2, `vaultpass:vault:v1:v4:${id2}:passwords:${r2.entry.id}:password`), 'Mismo-Dato-1');
  await assert.rejects(() => VPCrypto.decrypt(c1, k2, `vaultpass:vault:v1:v4:${id1}:passwords:${r1.entry.id}:password`));
});

await test('segunda llave: si no hay red al migrar una bóveda antigua, sigue funcionando y reintenta al siguiente desbloqueo', async () => {
  const t = makeEnv();
  const salt = VPCrypto.hex(VPCrypto.randomBytes(16));
  const legacyKey = await VPCrypto.deriveKey(MASTER, salt, VPCrypto.ITERATIONS);
  const verifier = await VPCrypto.makeVerifier(legacyKey);
  const created = '2026-01-01T00:00:00Z';
  t.cloud.remote.vault = {
    id: 'vieja-offline', version: 4, kdf: 'PBKDF2-SHA256', iterations: VPCrypto.ITERATIONS, salt, verifier,
    hint: '', name: '', server_key: '', blob: '',
    data: { version: 4, passwords: {}, passkeys: {}, notes: {}, cards: {}, contacts: {}, documents: {}, folders: null },
    count: 0, created_at: created, updated_at: created,
  };
  const a = VP.createVaultActions(t.env);
  assert.equal((await a.linkCloud()).ok, true);
  t.cloud.fail.putVault = true;
  t.cloud.fail.patchVault = true;
  const u1 = await a.unlock(MASTER);
  assert.equal(u1.ok, true, JSON.stringify(u1));
  assert.equal(t.dump().state.meta.serverKey, '', 'sin red no se activa la segunda llave todavía');
  assert.equal((await a.saveEntry({ title: 'Local', url: 'local.cl', username: 'u', password: 'p' })).ok, false, 'sin API no se guarda');
  assert.equal((await a.list({})).entries.length, 0);
  t.cloud.fail.putVault = false;
  t.cloud.fail.patchVault = false;
  await a.lock('manual');
  assert.equal((await a.unlock(MASTER)).ok, true);
  assert.match(t.cloud.remote.vault.server_key, /^[0-9a-f]{64}$/);
  assert.equal(t.cloud.remote.vault.data.version, 4);
  assert.match(t.cloud.remote.vault.verifier, /^[A-Za-z0-9_-]+$/);
});

await test('saveEntry con replaceId actualiza la entrada existente (autoguardado)', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const r1 = await a.saveEntry({ host: 'google.com', username: 'ada@gmail.com', password: 'vieja-pass-1' });
  const r2 = await a.saveEntry({ host: 'google.com', username: 'ada@gmail.com', password: 'nueva-pass-2', replaceId: r1.entry.id });
  assert.equal(r2.updated, true);
  const list = await a.list({});
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].password, 'nueva-pass-2');
});

await test('knownEmails devuelve correos únicos y ordenados sin contraseñas', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ host: 'google.com', username: 'ada@gmail.com', password: 'Pass-1!' });
  await a.saveEntry({ host: 'github.com', username: 'ADA@gmail.com', password: 'Pass-2!' });
  await a.saveEntry({ host: 'foro.com', username: 'ada_lopez', password: 'Pass-3!' });
  await a.saveEntry({ host: 'otro.com', username: 'luis@example.org', password: 'Pass-4!' });
  const r = await a.knownEmails();
  assert.equal(r.ok, true);
  assert.deepEqual(r.emails.map((e) => e.email).sort(), ['ada@gmail.com', 'luis@example.org']);
  const ada = r.emails.find((e) => e.email.toLowerCase() === 'ada@gmail.com');
  assert.equal(ada.count, 2);
  for (const e of r.emails) assert.equal('password' in e, false, 'no debe incluir la contraseña');
  // Con la bóveda bloqueada no filtra nada.
  await a.lock();
  const locked = await a.knownEmails();
  assert.equal(locked.ok, false);
});

await test('savedCredentials lista todas las credenciales como resúmenes sin contraseña', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveEntry({ host: 'google.com', username: 'ada@gmail.com', password: 'Pass-1!' });
  await a.saveEntry({ host: 'github.com', username: 'otra@github.com', password: 'Pass-2!' });
  const r = await a.savedCredentials();
  assert.equal(r.ok, true);
  assert.equal(r.entries.length, 2);
  for (const e of r.entries) {
    assert.ok(e.id && e.host && e.username);
    assert.equal('password' in e, false, 'no debe incluir la contraseña');
  }
});

await test('parsePasswordPolicy respeta longitud mínima exacta y restricciones de la página', () => {
  // «mínimo 8» → longitud 8
  const p8 = VP.parsePasswordPolicy({ minLength: 8 }, 'Mínimo 8 caracteres. Debe incluir mayúscula, minúscula, número y símbolo.');
  assert.equal(p8.minLength, 8);
  assert.equal(p8.length, 8);
  assert.deepEqual([p8.lower, p8.upper, p8.digits, p8.symbols], [true, true, true, true]);
  // rango y solo alfanumérico desde el texto
  const alnum = VP.parsePasswordPolicy({}, 'Entre 8 y 20 caracteres. Solo letras y números (sin símbolos).');
  assert.equal(alnum.length, 8);
  assert.equal(alnum.maxLength, 20);
  assert.equal(alnum.symbols, false);
  // pattern con lookaheads y clase permitida: 8-20 alfanumérico con mayúscula, minúscula y número
  const pattern = '(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9])[A-Za-z0-9]{8,20}';
  const pp = VP.parsePasswordPolicy({ minLength: 8, maxLength: 20, pattern }, 'Mínimo 8 caracteres y máximo 20. Sin símbolos.');
  assert.equal(pp.length, 8);
  assert.equal(pp.symbols, false);
  assert.deepEqual([pp.lower, pp.upper, pp.digits], [true, true, true]);
  // máximo menor que el mínimo: se acota al máximo
  const short = VP.parsePasswordPolicy({ minLength: 12, maxLength: 10 }, '');
  assert.equal(short.length, 10);
});

await test('generatePasswordFromPolicy cumple longitud, clases, pattern y símbolos permitidos', () => {
  const pattern = '(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9])[A-Za-z0-9]{8,20}';
  const pol = VP.parsePasswordPolicy({ minLength: 8, maxLength: 20, pattern }, 'Mínimo 8 caracteres y máximo 20. Sin símbolos.');
  const re = new RegExp('^(?:' + pattern + ')$');
  for (let i = 0; i < 80; i++) {
    const pw = VP.generatePasswordFromPolicy(pol);
    assert.equal(pw.length, 8, 'la longitud debe ser la mínima pedida por la página');
    assert.match(pw, /^[A-Za-z0-9]+$/);
    assert.match(pw, /[A-Z]/);
    assert.match(pw, /[a-z]/);
    assert.match(pw, /[0-9]/);
    assert.match(pw, re);
  }
  // Política con solo minúsculas y dígitos (pattern de longitud fija)
  const p10 = VP.parsePasswordPolicy({ pattern: '^[a-z0-9]{10}$' }, '');
  assert.equal(p10.length, 10);
  for (let i = 0; i < 30; i++) {
    const pw = VP.generatePasswordFromPolicy(p10);
    assert.equal(pw.length, 10);
    assert.match(pw, /^[a-z0-9]+$/);
  }
  // Sin símbolos permitidos
  const noSym = VP.parsePasswordPolicy({}, 'Solo letras y números, mínimo 12');
  assert.equal(noSym.length, 12);
  for (let i = 0; i < 30; i++) {
    const pw = VP.generatePasswordFromPolicy(noSym);
    assert.equal(pw.length, 12);
    assert.match(pw, /^[A-Za-z0-9]+$/);
    assert.match(pw, /[a-z]/);
    assert.match(pw, /[A-Z]/);
    assert.match(pw, /[0-9]/);
  }
});


await test('tipos de elemento: passkey, nota segura, tarjeta, contacto y documento', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const pk = await a.saveEntry({ type: 'passkey', title: 'Passkey Google', url: 'https://accounts.google.com', username: 'ada@gmail.com', credentialId: 'cred-123', publicKey: 'pk-publica', privateKey: 'pk-privada', notes: 'Ordenador de casa' });
  assert.equal(pk.ok, true); assert.equal(pk.entry.type, 'passkey'); assert.equal(pk.entry.rpId, 'accounts.google.com');
  const nt = await a.saveEntry({ type: 'note', title: 'Claves recuperación', notes: 'AAAA-BBBB-CCCC', folder: 'Personal' });
  assert.equal(nt.ok, true); assert.equal(nt.entry.type, 'note');
  const cd = await a.saveEntry({ type: 'card', title: 'Visa banco', cardholder: 'ADA LOVELACE', cardNumber: '4111 1111 1111 1111', expMonth: '12', expYear: '2028', cvv: '123', folder: 'Banca' });
  assert.equal(cd.ok, true); assert.equal(cd.entry.type, 'card'); assert.equal(cd.entry.cardNumber, '4111111111111111'); assert.equal(cd.entry.cardBrand, 'Visa');
  const ct = await a.saveEntry({ type: 'contact', title: 'Juan', contactName: 'Juan Pérez', email: 'juan@example.com', phone: '+34 600 000 000', company: 'Acme' });
  assert.equal(ct.ok, true); assert.equal(ct.entry.type, 'contact');
  const fileData = 'data:text/plain;base64,SG9sYSBtdW5kbw==';
  const dc = await a.saveEntry({ type: 'document', title: 'DNI', documentType: 'DNI', documentNumber: '12345678A', documentHolder: 'Ada Lovelace', fileName: 'dni.txt', fileData });
  assert.equal(dc.ok, true); assert.equal(dc.entry.type, 'document'); assert.equal(dc.entry.hasFile, true); assert.equal(dc.entry.fileSize, 10);
  // Validaciones
  assert.equal((await a.saveEntry({ type: 'passkey', title: 'Sin id' })).ok, false);
  assert.equal((await a.saveEntry({ type: 'note', title: 'Vacía', notes: '   ' })).ok, false);
  assert.equal((await a.saveEntry({ type: 'card', cardNumber: '123' })).ok, false);
  assert.equal((await a.saveEntry({ type: 'contact', title: 'Nada' })).ok, false);
  assert.equal((await a.saveEntry({ type: 'document', fileName: 'x.txt', fileData: 'data:text/plain;base64,' + 'A'.repeat(2000000) })).ok, false);
  // list y detalle
  const list = await a.list({});
  assert.equal(list.entries.length, 5);
  assert.deepEqual(list.stats.byType, { password: 0, passkey: 1, note: 1, card: 1, contact: 1, document: 1 });
  assert.equal(list.stats.total, 5);
  assert.equal(list.health.total, 0, 'solo las contraseñas cuentan para la salud');
  // detalle de documento trae fileData; list no
  const det = await a.detail({ id: dc.entry.id });
  assert.equal(det.entry.fileData, fileData);
  assert.equal(list.entries.find((e) => e.id === dc.entry.id).fileData, undefined);
  assert.equal(list.entries.find((e) => e.id === dc.entry.id).hasFile, true);
  // filtro por tipo y búsqueda
  assert.equal((await a.list({ category: 'type:card' })).entries.length, 1);
  assert.equal((await a.list({ query: 'lovelace' })).entries.length, 2);
  assert.equal((await a.list({ query: 'AAAA-BBBB' })).entries.length, 1);
  // los datos siguen cifrados
  const flat = JSON.stringify(t.dump().local);
  assert.ok(!flat.includes('AAAA-BBBB-CCCC'));
  assert.ok(!flat.includes('4111111111111111'));
  assert.ok(!flat.includes('12345678A'));
  assert.ok(!flat.includes('SG9sYSBtdW5kbw'));
  // reveal solo funciona con contraseñas
  assert.equal((await a.reveal({ id: nt.entry.id })).ok, false);
});

await test('las entradas antiguas sin tipo se tratan como contraseñas', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const r = await a.saveEntry({ title: 'Antigua', url: 'https://vieja.com', username: 'u', password: 'pw-vieja-1' });
  assert.equal(r.entry.type, 'password');
  const list = await a.list({});
  assert.equal(list.entries[0].type, 'password');
  assert.equal(list.stats.byType.password, 1);
});

await test('papelera: eliminar conserva 30 días, restaurar y eliminar definitivamente', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const r1 = await a.saveEntry({ title: 'Google', url: 'google.com', username: 'ada@gmail.com', password: 'Pass-1!' });
  const r2 = await a.saveEntry({ title: 'Nota', type: 'note', notes: 'secreta' });
  // eliminar -> va a la papelera, no a la lista
  const d = await a.deleteEntry({ id: r1.entry.id });
  assert.equal(d.ok, true); assert.equal(d.trashed, true); assert.equal(d.retentionDays, 30);
  assert.equal((await a.list({})).entries.length, 1);
  assert.equal((await a.list({})).stats.trash, 1);
  assert.equal((await a.findForHost({ host: 'google.com' })).tldrs.length, 0);
  assert.equal((await a.knownEmails()).emails.length, 0);
  assert.equal((await a.savedCredentials()).entries.length, 0);
  const tr = await a.listTrash();
  assert.equal(tr.entries.length, 1);
  assert.equal(tr.entries[0].id, r1.entry.id);
  assert.equal(tr.entries[0].daysLeft, 30);
  assert.equal(tr.entries[0].password, undefined, 'la papelera no expone secretos en el resumen');
  assert.equal('password' in tr.entries[0], false);
  // restaurar
  const rr = await a.restoreEntry({ id: r1.entry.id });
  assert.equal(rr.ok, true);
  assert.equal((await a.list({})).entries.length, 2);
  assert.equal((await a.listTrash()).entries.length, 0);
  // eliminar definitivamente
  await a.deleteEntry({ id: r2.entry.id });
  const df = await a.deleteForever({ id: r2.entry.id });
  assert.equal(df.ok, true);
  assert.equal((await a.listTrash()).entries.length, 0);
  // vaciar
  await a.deleteEntry({ id: r1.entry.id });
  const em = await a.emptyTrash();
  assert.equal(em.removed, 1);
  assert.equal((await a.listTrash()).entries.length, 0);
});

await test('papelera: purga automática a los 30 días (reloj)', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.saveSettings({ keepSignedIn: true }); // simula días sin actividad sin auto-bloqueo
  const r1 = await a.saveEntry({ title: 'Uno', url: 'uno.com', username: 'u', password: 'pw-uno-1' });
  const r2 = await a.saveEntry({ title: 'Dos', url: 'dos.com', username: 'u', password: 'pw-dos-2' });
  await a.deleteEntry({ id: r1.entry.id });
  t.advance(20 * 24 * 60 * 60 * 1000);
  await a.deleteEntry({ id: r2.entry.id });
  // A los 20 días sigue todo
  let tr = await a.listTrash();
  assert.equal(tr.entries.length, 2);
  assert.equal(tr.entries.find((e) => e.id === r1.entry.id).daysLeft, 10);
  // 10 días y un segundo más: r1 se purga, r2 sigue
  t.advance(10 * 24 * 60 * 60 * 1000 + 1000);
  tr = await a.listTrash();
  assert.equal(tr.entries.length, 1);
  assert.equal(tr.entries[0].id, r2.entry.id);
  assert.equal(tr.purged, 1);
  // y a los 30 días de r2 desaparece también
  t.advance(30 * 24 * 60 * 60 * 1000);
  tr = await a.listTrash();
  assert.equal(tr.entries.length, 0);
  const list = await a.list({});
  assert.equal(list.stats.trash, 0);
  assert.equal(list.stats.total, 0);
});

await test('carpetas: crear, renombrar, eliminar y mantener elementos', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  const c1 = await a.createFolder({ name: 'Trabajo' });
  assert.equal(c1.ok, true);
  assert.equal((await a.createFolder({ name: 'trabajo' })).ok, false, 'no duplica ignorando mayúsculas');
  assert.equal((await a.createFolder({ name: '  ' })).ok, false);
  await a.createFolder({ name: 'Personal' });
  // carpeta vacía aparece en list
  assert.deepEqual((await a.list({})).stats.folders, ['Personal', 'Trabajo']);
  assert.equal((await a.list({ folder: 'Trabajo' })).entries.length, 0);
  const r = await a.saveEntry({ title: 'Correo corporativo', url: 'mail.empresa.com', username: 'ada', password: 'Pass-Emp-1!', folder: 'Trabajo' });
  const n = await a.saveEntry({ title: 'Nota trabajo', type: 'note', notes: 'reunión', folder: 'Trabajo' });
  assert.equal((await a.list({ folder: 'Trabajo' })).entries.length, 2);
  // dibujar carpeta en un elemento
  await a.updateMeta({ id: n.entry.id, folder: 'Personal' });
  assert.equal((await a.list({ folder: 'Personal' })).entries.length, 1);
  // renombrar mueve los elementos
  const rn = await a.renameFolder({ name: 'Trabajo', newName: 'Oficina' });
  assert.equal(rn.ok, true); assert.equal(rn.renamed, 1);
  assert.equal((await a.detail({ id: r.entry.id })).entry.folder, 'Oficina');
  assert.ok((await a.list({})).stats.folders.includes('Oficina'));
  assert.ok(!(await a.list({})).stats.folders.includes('Trabajo'));
  assert.equal((await a.renameFolder({ name: 'Oficina', newName: 'personal' })).ok, false);
  // eliminar carpeta no borra elementos
  const del = await a.deleteFolder({ name: 'Oficina' });
  assert.equal(del.ok, true); assert.equal(del.moved, 1);
  assert.equal((await a.detail({ id: r.entry.id })).entry.folder, '');
  assert.equal((await a.list({})).entries.length, 2);
  assert.equal((await a.list({})).stats.folders.includes('Oficina'), false);
  // también afecta a la papelera
  await a.deleteEntry({ id: n.entry.id });
  await a.deleteFolder({ name: 'Personal' });
  assert.equal((await a.listTrash()).entries[0].folder, '');
});

await test('exportar e importar conserva tipos, carpetas y papelera', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.createFolder({ name: 'Banca' });
  const card = await a.saveEntry({ type: 'card', title: 'Visa', cardholder: 'ADA', cardNumber: '4111111111111111', expMonth: '12', expYear: '2028', cvv: '123', folder: 'Banca' });
  const note = await a.saveEntry({ type: 'note', title: 'Nota', notes: 'contenido cifrado', folder: 'Banca' });
  const doc = await a.saveEntry({ type: 'document', title: 'DNI', documentNumber: 'X123', fileName: 'a.txt', fileData: 'data:text/plain;base64,SG9sYQ==' });
  await a.deleteEntry({ id: note.entry.id });
  const exp = await a.exportData();
  assert.equal(exp.version, 2);
  assert.equal(exp.entries.length, 2);
  assert.equal(exp.trash.length, 1);
  assert.deepEqual(exp.folders, ['Banca']);
  assert.equal(exp.entries.find((e) => e.type === 'document').fileData, 'data:text/plain;base64,SG9sYQ==');
  // en otro entorno con bóveda nueva: reemplazar
  const t2 = makeEnv();
  const b = VP.createVaultActions(t2.env);
  await b.setup({ passphrase: MASTER });
  const imp = await b.importItems({ text: JSON.stringify(exp), replace: true });
  assert.equal(imp.ok, true);
  assert.equal(imp.added, 3);
  const list = await b.list({});
  assert.equal(list.stats.byType.card, 1);
  assert.equal(list.stats.byType.document, 1);
  assert.equal(list.stats.trash, 1);
  assert.ok(list.stats.folders.includes('Banca'));
  const card2 = list.entries.find((e) => e.type === 'card');
  const doc2 = list.entries.find((e) => e.type === 'document');
  assert.equal((await b.detail({ id: card2.id })).entry.cvv, '123');
  assert.equal((await b.detail({ id: doc2.id })).entry.fileData, 'data:text/plain;base64,SG9sYQ==');
  // fusionar no duplica
  const imp2 = await b.importItems({ text: JSON.stringify(exp) });
  assert.equal(imp2.added, 0);
});

await test('el blob guarda la papelera y las carpetas cifradas y sobrevive a un SW nuevo', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.createFolder({ name: 'Secreta' });
  const r = await a.saveEntry({ title: 'Uno', url: 'uno.com', username: 'u', password: 'pw-uno-1', folder: 'Secreta' });
  await a.deleteEntry({ id: r.entry.id });
  const flat = JSON.stringify(t.dump().local);
  assert.ok(!flat.includes('Secreta'));
  assert.ok(!flat.includes('pw-uno-1'));
  const a2 = VP.createVaultActions(t.env);
  const tr = await a2.listTrash();
  assert.equal(tr.entries.length, 1);
  assert.equal((await a2.list({})).stats.folders.includes('Secreta'), true);
});


await test('importar CSV: columnas NordPass, alias en español, tipos y carpetas', async () => {
  const I = globalThis.VPImport;
  const H = I.TEMPLATE_HEADERS;
  const row = (o) => H.map((h) => o[h] || '');
  const rows = [
    H,
    row({ name: 'GitHub', url: 'https://github.com', username: 'ada', password: 'gh-pass, "rara"', note: 'Línea 1\nLínea 2', folder: 'Trabajo', totp: 'JBSWY3DPEHPK3PXP' }),
    row({ name: 'Visa', cardholdername: 'ADA LOVELACE', cardnumber: '4111 1111 1111 1111', cvc: '123', expirydate: '12/2028', folder: 'Banca' }),
    row({ name: 'Nota segura', note: 'Códigos de recuperación', folder: 'Personal' }),
    row({ name: 'Contacto', full_name: 'Ada Lovelace', phone_number: '+56 9 1234', email: 'ada@example.com', address1: 'Calle 1', address2: 'Depto 2', city: 'Santiago', state: 'RM', zipcode: '8320000', country: 'Chile', folder: 'Amigos' }),
  ];
  const csv = I.buildCsv(rows);
  const res = I.parseCsvText(csv);
  assert.equal(res.ok, true);
  assert.equal(res.entries.length, 4);
  assert.equal(res.skipped, 0);
  const [pw, card, note, contact] = res.entries;
  assert.equal(pw.type, 'password');
  assert.equal(pw.password, 'gh-pass, "rara"');
  assert.equal(pw.notes, 'Línea 1\nLínea 2\n\nTOTP: JBSWY3DPEHPK3PXP');
  assert.equal(pw.folder, 'Trabajo');
  assert.equal(pw.host, 'github.com');
  assert.equal(card.type, 'card');
  assert.equal(card.cardNumber, '4111111111111111');
  assert.equal(card.cvc, '123');
  assert.equal(card.expMonth, '12');
  assert.equal(card.expYear, '2028');
  assert.equal(card.folder, 'Banca');
  assert.equal(note.type, 'note');
  assert.equal(note.notes, 'Códigos de recuperación');
  assert.equal(contact.type, 'contact');
  assert.equal(contact.contactName, 'Ada Lovelace');
  assert.equal(contact.email, 'ada@example.com');
  assert.equal(contact.phone, '+56 9 1234');
  assert.match(contact.address, /Calle 1, Depto 2, Santiago, RM, 8320000, Chile/);
  assert.equal(contact.folder, 'Amigos');

  // Alias en español, separador punto y coma y cabecera precedida de título.
  const csvEs = '\uFEFFNombre;Usuario;Contraseña;Sitio web;Nota;Carpeta\nCorreo;ada@example.com;clave-1;https://mail.example.com;nota;Trabajo\n';
  const es = I.parseCsvText(csvEs);
  assert.equal(es.ok, true);
  assert.equal(es.entries.length, 1);
  assert.equal(es.entries[0].title, 'Correo');
  assert.equal(es.entries[0].username, 'ada@example.com');
  assert.equal(es.entries[0].password, 'clave-1');
  assert.equal(es.entries[0].url, 'https://mail.example.com');
  assert.equal(es.entries[0].folder, 'Trabajo');

  // Las filas inválidas se reportan con detalle y bloquean la importación completa.
  const bad = I.parseCsvText('name,url,username,password,cardnumber\nSin pass,https://x.com,u,,, \nTarjeta mala,,,,1234\nBuena,https://ok.com,u,p,, \n');
  assert.equal(bad.ok, true);
  assert.equal(bad.entries.length, 1);
  assert.equal(bad.skipped, 2);
  assert.equal(bad.errors.length, 2);
  assert.match(I.formatIssue(bad.errors[0], 'es'), /Fila 2 · password: Falta la contraseña/);
  assert.match(I.formatIssue(bad.errors[1], 'es'), /Fila 3 · cardnumber: El número de tarjeta no es válido/);
  assert.match(I.formatIssue(bad.errors[0], 'en'), /Row 2 · password: The item is missing its password/);
  assert.match(I.formatIssue(bad.errors[1], 'en'), /Row 3 · cardnumber: The card number is not valid/);
});

await test('validación estricta de importación: campos, encabezados, tipos y JSON', async () => {
  const I = globalThis.VPImport;
  // Campos incorrectos: URL y correo en contraseña; teléfono en contacto; Luhn, CVC y caducidad en tarjeta.
  const badLogin = I.parseCsvText('name,url,username,password,email\nA,not a url,u,p,mal@\n');
  assert.equal(badLogin.entries.length, 0);
  assert.ok(badLogin.errors.some((e) => e.code === 'invalid_url'));
  assert.ok(badLogin.errors.some((e) => e.code === 'invalid_email'));
  const badContact = I.parseCsvText('name,full_name,email,phone_number\nA,Ada,ada@example.com,123\n');
  assert.equal(badContact.entries.length, 0);
  assert.ok(badContact.errors.some((e) => e.code === 'invalid_phone'));
  const badCard = I.parseCsvText('name,cardnumber,cvc,expirydate\nVisa,4111111111111112,12,13/2028\n');
  assert.equal(badCard.entries.length, 0);
  const codes = new Set(badCard.errors.map((e) => e.code));
  for (const c of ['invalid_luhn', 'invalid_cvc', 'invalid_expiry']) assert.ok(codes.has(c), c);

  // Columnas duplicadas: no se puede saber cuál usar y se bloquea todo.
  const dup = I.parseCsvText('name,title,url,username,password\nA,B,https://x.com,u,p\n');
  assert.equal(dup.ok, true);
  assert.equal(dup.entries.length, 0);
  assert.ok(dup.errors.some((e) => e.code === 'duplicate_column'));

  // Columna desconocida con datos = error (se perderían); vacía = solo advertencia.
  const unknownData = I.parseCsvText('name,url,username,password,foobar\nA,https://x.com,u,p,zzz\n');
  assert.equal(unknownData.entries.length, 0);
  assert.ok(unknownData.errors.some((e) => e.code === 'unknown_column_data'));
  const unknownEmpty = I.parseCsvText('name,url,username,password,foobar\nA,https://x.com,u,p,\n');
  assert.equal(unknownEmpty.entries.length, 1);
  assert.equal(unknownEmpty.errors.length, 0);
  assert.ok(unknownEmpty.warnings.some((e) => e.code === 'unknown_columns'));
  // Celdas sin encabezado también bloquean.
  const extra = I.parseCsvText('name,url,username,password\nA,https://x.com,u,p,sobra\n');
  assert.equal(extra.entries.length, 0);
  assert.ok(extra.errors.some((e) => e.code === 'extra_cells'));

  // Datos que el tipo declarado ignoraría: error con los campos concretos.
  const conflict = I.parseCsvText('type,name,url,username,password,cardnumber\npassword,A,https://x.com,u,p,4111111111111111\n');
  assert.equal(conflict.entries.length, 0);
  assert.ok(conflict.errors.some((e) => e.code === 'conflicting_fields' && /cardnumber/.test(e.params.fields)));
  const inferConflict = I.parseCsvText('name,url,username,password,cardnumber\nA,https://x.com,u,p,4111111111111111\n');
  assert.equal(inferConflict.entries.length, 0);
  assert.ok(inferConflict.errors.some((e) => e.code === 'conflicting_fields'));
  const unknownType = I.parseCsvText('type,name,username,password\nwifi,A,u,p\n');
  assert.equal(unknownType.entries.length, 0);
  assert.ok(unknownType.errors.some((e) => e.code === 'invalid_type'));
  const shared = I.parseCsvText('name,url,username,password,folder,shared_folder\nA,https://x.com,u,p,Uno,Dos\n');
  assert.equal(shared.entries.length, 0);
  assert.ok(shared.errors.some((e) => e.code === 'conflicting_fields' && /shared_folder/.test(e.params.fields)));

  // Longitudes y formato de campos: no se truncan en silencio.
  const tooLong = I.parseCsvText('name,url,username,password,folder\n' + 'A'.repeat(121) + ',https://x.com,u,p,' + 'F'.repeat(41) + '\n');
  assert.equal(tooLong.entries.length, 0);
  assert.ok(tooLong.errors.some((e) => e.code === 'too_long' && e.field === 'name'));
  assert.ok(tooLong.errors.some((e) => e.code === 'too_long' && e.field === 'folder'));
  const badFavorite = I.parseCsvText('name,url,username,password,favorite\nA,https://x.com,u,p,talvez\n');
  assert.equal(badFavorite.entries.length, 0);
  assert.ok(badFavorite.errors.some((e) => e.code === 'invalid_favorite'));
  const badExpiryPair = I.parseCsvText('name,cardnumber,exp_month,exp_year\nVisa,4111111111111111,13,28\n');
  assert.equal(badExpiryPair.entries.length, 0);
  assert.ok(badExpiryPair.errors.some((e) => e.code === 'invalid_expiry_month'));
  const mismatch = I.parseCsvText('name,cardnumber,exp_month,exp_year,expirydate\nVisa,4111111111111111,12,2028,11/2028\n');
  assert.equal(mismatch.entries.length, 0);
  assert.ok(mismatch.errors.some((e) => e.code === 'expiry_mismatch'));

  // CSV mal formado.
  const unclosed = I.parseCsvText('name,url,username,password\n"A,https://x.com,u,p\n');
  assert.equal(unclosed.ok, false);
  assert.match(unclosed.error, /comillas sin cerrar/);

  // JSON: estructura, campos, papelera y carpetas.
  const goodJson = I.parseJsonText(JSON.stringify([{ type: 'password', title: 'X', url: 'https://x.com', username: 'u', password: 'p' }]));
  assert.equal(goodJson.errors.length, 0);
  assert.equal(goodJson.entries.length, 1);
  const badJson = I.parseJsonText(JSON.stringify([
    { type: 'password', title: 'X', url: 'bad url', username: 'u', password: '' },
    { type: 'card', title: 'C', cardNumber: '1234' },
    { type: 'unknown', title: 'T' },
    { type: 'password', title: 'ColCinco', username: 'u', password: 'p', algoRaro: 'dato' },
    null,
  ]));
  assert.equal(badJson.ok, true);
  assert.equal(badJson.entries.length, 0);
  const jcodes = badJson.errors.map((e) => e.code);
  for (const c of ['invalid_url', 'missing_password', 'invalid_card_number', 'unknown_type', 'conflicting_fields', 'invalid_entry_object']) assert.ok(jcodes.includes(c), c);
  const badTrash = I.parseJsonText(JSON.stringify({ entries: [], trash: [{ type: 'note', notes: '   ' }], folders: 'no-lista' }));
  assert.ok(badTrash.errors.some((e) => e.code === 'invalid_trash' || e.code === 'invalid_folders'));
  assert.ok(badTrash.errors.some((e) => e.code === 'empty_note' && e.context === 'trash'));
  const badFolders = I.parseJsonText(JSON.stringify({ entries: [], folders: [''] }));
  assert.ok(badFolders.errors.some((e) => e.code === 'invalid_folders'));
  // La exportación propia (con campos derivados) sigue siendo válida.
  const own = await (async () => {
    const t = makeEnv();
    const a = VP.createVaultActions(t.env);
    await a.setup({ passphrase: MASTER });
    await a.saveEntry({ type: 'card', title: 'Visa', cardNumber: '4111111111111111', cvv: '123', expMonth: '12', expYear: '2028', folder: 'F' });
    await a.saveEntry({ type: 'document', title: 'DNI', documentNumber: 'X123', fileName: 'a.txt', fileData: 'data:text/plain;base64,SG9sYQ==' });
    return await a.exportData();
  })();
  const ownJson = I.parseJsonText(JSON.stringify(own));
  assert.equal(ownJson.errors.length, 0, JSON.stringify(ownJson.errors));
  assert.equal(ownJson.entries.length, own.entries.length);
});

await test('asistente de mapeo: analiza columnas, propone campos y aplica el mapa manual', async () => {
  const I = globalThis.VPImport;
  // Paso 1: análisis de un CSV con encabezados propios de otro gestor (columnas, muestras y sugerencias).
  const generic = 'ColUno,ColDos,ColTres,ColCuatro,ColCinco\nMapeada,https://map.example.com,ada,Clave-1!,dato\nOtra,https://otra.example.com,bob,Clave-2!,más\n';
  const an = I.analyzeCsv(generic);
  assert.equal(an.ok, true);
  const sheet = an.sheets[0];
  assert.equal(sheet.headerIndex, 0);
  assert.deepEqual(sheet.columns.map((c) => c.name), ['ColUno', 'ColDos', 'ColTres', 'ColCuatro', 'ColCinco']);
  assert.equal(sheet.columns[0].suggested, '');
  assert.equal(sheet.columns[0].nonEmpty, 2);
  assert.deepEqual(sheet.columns[0].samples, ['Mapeada', 'Otra']);
  assert.deepEqual(Object.values(sheet.guessed), [false, false, false, false, false, false]);
  // Encabezados reconocidos: sugerencia por columna y tipo detectado.
  const nord = I.analyzeCsv('name,url,username,password,note,folder\nGitHub,https://github.com,ada,pw,nota,Trabajo\n');
  const ns = nord.sheets[0];
  assert.deepEqual(ns.columns.map((c) => c.suggested), ['title', 'url', 'username', 'password', 'notes', 'folder']);
  assert.equal(ns.guessed.password, true);
  assert.equal(ns.guessed.card, false);
  // Un CSV mal formado se informa sin romper la interfaz.
  const broken = I.analyzeCsv('name,url\n"A,https://x.com\n');
  assert.equal(broken.ok, false);
  assert.match(broken.error, /comillas sin cerrar/);

  // Paso 2: con el rol elegido en el paso 1 se proponen columnas y se detectan obligatorios ausentes.
  const cols = ns.columns;
  const full = I.mapForType(cols, { 0: 'title', 1: 'url', 2: 'username', 3: 'password', 4: 'notes', 5: 'folder' }, 'password');
  assert.deepEqual(full.missingRequired, []);
  assert.equal(full.colMap[3], 'password');
  assert.ok(full.filled.includes('password'));
  const noPass = I.mapForType(cols, { 0: 'title', 1: 'url', 2: 'username', 3: 'ignore', 4: 'notes', 5: 'folder' }, 'password');
  assert.deepEqual(noPass.missingRequired, ['password']);
  assert.equal(noPass.colMap[3], undefined);
  // Sin tocar el rol, se usan las sugerencias del encabezado.
  const auto = I.mapForType(cols, {}, 'password');
  assert.equal(auto.untouched, true);
  assert.equal(auto.colMap[0], 'title');
  assert.equal(auto.colMap[3], 'password');
  assert.equal(auto.required[0], 'password');
  // Tabla: el obligatorio es la tarjeta y el contacto admite nombre, correo o teléfono.
  const cardCols = I.analyzeCsv('name,cardnumber,cvc,expirydate\nVisa,4111111111111111,123,12/2028\n').sheets[0].columns;
  assert.deepEqual(I.mapForType(cardCols, {}, 'card').missingRequired, []);
  const contactCols = I.analyzeCsv('name,full_name,phone_number\nAda,Ada Lovelace,+34600111222\n').sheets[0].columns;
  assert.deepEqual(I.mapForType(contactCols, {}, 'contact').missingRequired, []);
  assert.deepEqual(I.mapForType(contactCols, { 1: 'ignore', 2: 'ignore' }, 'contact').missingRequired, ['contact_name']);

  // Mapa manual (Paso 1) sobre columnas no reconocidas: cada columna va a un campo o a «No se carga».
  const map = { 0: 'title', 1: 'url', 2: 'username', 3: 'password', 4: 'ignore' };
  const rows = I.parseCsv(generic);
  const mapped = I.entriesFromRows(rows, { customMap: map });
  assert.equal(mapped.ok, true);
  assert.equal(mapped.errors.length, 0);
  assert.equal(mapped.entries.length, 2);
  assert.equal(mapped.entries[0].title, 'Mapeada');
  assert.equal(mapped.entries[0].url, 'https://map.example.com');
  assert.equal(mapped.entries[0].password, 'Clave-1!');
  assert.doesNotMatch(JSON.stringify(mapped.entries), /dato/);
  assert.ok(mapped.warnings.some((w) => w.code === 'ignored_columns' && /ColCinco/.test(w.params.names)));
  assert.equal(mapped.warnings.some((w) => w.code === 'unknown_columns'), false);

  // Columna sin asignar con datos (omit) bloquea; «No se carga» (ignore) no bloquea.
  const omitted = I.entriesFromRows(rows, { customMap: { 0: 'title', 1: 'url', 2: 'username', 3: 'password' } });
  assert.equal(omitted.entries.length, 0);
  assert.ok(omitted.errors.some((e) => e.code === 'unknown_column_data' && /ColCinco/.test(e.params.names)));
  // Una celda con datos fuera del ancho del encabezado bloquea aunque el resto esté bien mapeado.
  const extraCell = I.parseCsv('ColUno,ColDos\nMapeada,Clave-1!,sobra\n');
  const extraRes = I.entriesFromRows(extraCell, { customMap: { 0: 'title', 1: 'password' } });
  assert.equal(extraRes.entries.length, 0);
  assert.ok(extraRes.errors.some((e) => e.code === 'extra_cells'));
  // Dos columnas al mismo campo: la segunda queda sin asignar y con datos bloquea.
  const dupTarget = I.entriesFromRows(rows, { customMap: { 0: 'title', 1: 'url', 2: 'username', 3: 'password', 4: 'password' } });
  assert.equal(dupTarget.entries.length, 0);
  assert.ok(dupTarget.errors.some((e) => e.code === 'unknown_column_data' && /ColCinco/.test(e.params.names)));

  // Columna de tipo mapeada al campo especial «type»: cada fila decide su tipo.
  const mixed = 'name,type,url,username,password\nUno,password,https://a.example.com,ada,pw-1\nDos,note,,,\n';
  const mixedRows = I.parseCsv(mixed);
  // Una nota necesita contenido; sin columna de notas válida, se bloquea (no se inventa).
  const mixedRes = I.entriesFromRows(mixedRows, { customMap: { 0: 'title', 1: 'type', 2: 'url', 3: 'username', 4: 'password' } });
  assert.equal(mixedRes.entries.length, 1);
  assert.equal(mixedRes.entries[0].type, 'password');
  assert.ok(mixedRes.errors.some((e) => e.code === 'empty_note' && e.row === 3));
  // Las filas de contraseña con «type» funcionan y la columna de tipo no se guarda como campo.
  const typed = I.parseCsv('Tipo,Sitio,Secreto\npassword,ConTipo,Clave-9!\n');
  const typedRes = I.entriesFromRows(typed, { customMap: { 0: 'type', 1: 'title', 2: 'password' }, headerIndex: 0 });
  assert.equal(typedRes.errors.length, 0, JSON.stringify(typedRes.errors));
  assert.equal(typedRes.entries.length, 1);
  assert.equal(typedRes.entries[0].title, 'ConTipo');
  assert.equal(typedRes.entries[0].password, 'Clave-9!');

  // parseCsvText acepta el mismo mapa manual.
  const csvMapped = I.parseCsvText(generic, { customMap: map });
  assert.equal(csvMapped.errors.length, 0);
  assert.equal(csvMapped.entries.length, 2);

  // Excel: analyzeXlsx y parseXlsxBytes con mapa por hoja y hoja omitida.
  const xlsx = I.buildXlsx([
    { name: 'Datos', rows: [['ColUno', 'ColDos', 'ColTres', 'ColCuatro', 'ColCinco'], ['ExcelMap', 'https://ex.example.com', 'ada', 'Clave-X!', 'fuera']] },
    { name: 'Formato', rows: [['Columna', 'Qué escribir'], ['name', 'Nombre']] },
  ]);
  const xan = await I.analyzeXlsx(xlsx);
  assert.equal(xan.ok, true);
  assert.deepEqual(xan.sheets.map((s) => s.name), ['Datos', 'Formato']);
  assert.deepEqual(xan.sheets[0].columns.map((c) => c.name), ['ColUno', 'ColDos', 'ColTres', 'ColCuatro', 'ColCinco']);
  const xres = await I.parseXlsxBytes(xlsx, {
    sheets: {
      Datos: { map: { 0: 'title', 1: 'url', 2: 'username', 3: 'password', 4: 'ignore' }, headerIndex: 0 },
      Formato: { skip: true },
    },
  });
  assert.equal(xres.ok, true);
  assert.equal(xres.errors.length, 0, JSON.stringify(xres.errors));
  assert.equal(xres.entries.length, 1);
  assert.equal(xres.entries[0].title, 'ExcelMap');
  assert.equal(xres.entries[0].password, 'Clave-X!');
  assert.equal(xres.warnings.some((w) => w.code === 'omitted_sheet'), false);
  // Al omitir la hoja de datos y no quedar ninguna hoja con encabezados, se informa.
  const xskip = await I.parseXlsxBytes(xlsx, { sheets: { Datos: { skip: true }, Formato: { skip: true } } });
  assert.equal(xskip.ok, false);
  assert.equal(xskip.code, 'no_header');
  // Sin mapa manual, un Excel con encabezados desconocidos pide usar el asistente.
  const xdefault = await I.parseXlsxBytes(xlsx, { sheets: { Formato: { skip: true } } });
  assert.equal(xdefault.ok, false);
  assert.equal(xdefault.code, 'no_header');
  // Con encabezados reconocidos, una columna desconocida con datos bloquea.
  const xknown = I.buildXlsx([{ name: 'Datos', rows: [['name', 'url', 'password', 'CosaRara'], ['A', 'https://a.example.com', 'pw', 'zzz']] }]);
  const xk = await I.parseXlsxBytes(xknown);
  assert.equal(xk.entries.length, 0);
  assert.ok(xk.errors.some((e) => e.code === 'unknown_column_data'));
});

await test('importar Excel .xlsx: plantilla, exportación y lectura de hojas compartidas/ocultas', async () => {
  const I = globalThis.VPImport;
  // Plantilla: hoja Elementos + hoja Formato.
  const tpl = I.buildTemplateXlsx();
  const tplSheets = await I.parseXlsx(tpl);
  assert.equal(tplSheets.length, 2);
  assert.equal(tplSheets[0].name, 'Elementos');
  assert.equal(tplSheets[0].rows[0].length, 21);
  assert.equal(tplSheets[0].rows[0][7], 'cvc');
  assert.ok(tplSheets[1].rows.length > 10);
  const tplParse = await I.parseXlsxBytes(tpl);
  assert.equal(tplParse.ok, true);
  assert.equal(tplParse.entries.length, 0);

  // Exportación y reimportación (todos los tipos).
  const entries = [
    { type: 'password', title: 'GitHub', url: 'https://github.com', username: 'ada', password: 'p<&"1', notes: 'nota\ncon salto', folder: 'Trabajo' },
    { type: 'card', title: 'Visa', cardholder: 'ADA', cardNumber: '4111111111111111', cvv: '123', expMonth: '12', expYear: '2028', folder: 'Banca' },
    { type: 'note', title: 'Nota', notes: 'secreto', folder: 'Personal' },
    { type: 'contact', title: 'Ada', contactName: 'Ada Lovelace', email: 'ada@example.com', phone: '+56 9 1234', address: 'Calle 1', folder: 'Amigos' },
    { type: 'document', title: 'DNI', documentNumber: 'X123', notes: 'copia', folder: 'Docs' },
  ];
  const xlsx = I.buildExportXlsx(entries);
  const rt = await I.parseXlsxBytes(xlsx);
  assert.equal(rt.ok, true);
  assert.equal(rt.entries.length, 5);
  assert.equal(rt.entries[0].password, 'p<&"1');
  assert.equal(rt.entries[0].notes, 'nota\ncon salto');
  assert.equal(rt.entries[1].cardNumber, '4111111111111111');
  assert.equal(rt.entries[2].type, 'note');
  assert.equal(rt.entries[3].type, 'contact');
  assert.equal(rt.entries[3].email, 'ada@example.com');
  assert.equal(rt.entries[4].type, 'note'); // documentos: el contenido queda en la nota
  assert.match(rt.entries[4].notes, /X123/);

  // XLSX creado por Excel/LibreOffice: compresión deflate, sharedStrings, hoja oculta y fecha numérica.
  const { deflateRawSync } = await import('node:zlib');
  const enc = new TextEncoder();
  const shared = ['name', 'url', 'username', 'password', 'note', 'folder', 'Alt', 'https://example.com', 'ada', 'p@ss', 'Hola', 'Trabajo'];
  const ssXml = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="12" uniqueCount="12">${shared.map((t) => `<si><t>${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</t></si>`).join('')}</sst>`;
  const s1 = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`
    + `<row r="1">${['name', 'cardholdername', 'cardnumber', 'cvc', 'expirydate', 'folder'].map((t, i) => `<c r="${'ABCDEF'[i]}1" t="inlineStr"><is><t>${t}</t></is></c>`).join('')}</row>`
    + `<row r="2"><c r="A2" t="inlineStr"><is><t>Visa</t></is></c><c r="B2" t="inlineStr"><is><t>ADA</t></is></c><c r="C2"><v>4111111111111111</v></c><c r="D2" t="inlineStr"><is><t>123</t></is></c><c r="E2"><v>46388</v></c><c r="F2" t="inlineStr"><is><t>Banca</t></is></c></row>`
    + `</sheetData></worksheet>`;
  const s2 = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`
    + `<row r="1">${[0, 1, 2, 3, 4, 5].map((n, i) => `<c r="${'ABCDEF'[i]}1" t="s"><v>${n}</v></c>`).join('')}</row>`
    + `<row r="2">${[6, 7, 8, 9, 10, 11].map((n, i) => `<c r="${'ABCDEF'[i]}2" t="s"><v>${n}</v></c>`).join('')}</row>`
    + `</sheetData></worksheet>`;
  const s3 = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`
    + `<row r="1"><c r="A1" t="inlineStr"><is><t>name</t></is></c><c r="B1" t="inlineStr"><is><t>password</t></is></c></row>`
    + `<row r="2"><c r="A2" t="inlineStr"><is><t>Oculta</t></is></c><c r="B2" t="inlineStr"><is><t>no-importar</t></is></c></row>`
    + `</sheetData></worksheet>`;
  const parts = [
    ['[Content_Types].xml', `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Tarjetas" sheetId="1" r:id="rId1"/><sheet name="Logins" sheetId="2" r:id="rId2"/><sheet name="Oculta" sheetId="3" state="hidden" r:id="rId3"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`],
    ['xl/sharedStrings.xml', ssXml],
    ['xl/worksheets/sheet1.xml', s1],
    ['xl/worksheets/sheet2.xml', s2],
    ['xl/worksheets/sheet3.xml', s3],
  ];
  const encZip = new TextEncoder();
  const chunks = []; let offset = 0; const central = [];
  for (const [name, xml] of parts) {
    const nameB = encZip.encode(name);
    const data = encZip.encode(xml);
    const comp = deflateRawSync(data);
    const crc = I.crc32(data);
    const lh = new Uint8Array(30 + nameB.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 8, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, comp.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, nameB.length, true);
    lh.set(nameB, 30);
    const localOffset = offset;
    chunks.push(lh, comp); offset += lh.length + comp.length;
    const cd = new Uint8Array(46 + nameB.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true); cv.setUint32(16, crc, true); cv.setUint32(20, comp.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameB.length, true); cv.setUint32(42, localOffset, true);
    cd.set(nameB, 46);
    central.push(cd);
  }
  let cdSize = 0;
  for (const c of central) { chunks.push(c); cdSize += c.length; }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, parts.length, true); ev.setUint16(10, parts.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
  chunks.push(eocd);
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const zip = new Uint8Array(total); let at = 0;
  for (const c of chunks) { zip.set(c, at); at += c.length; }
  const real = await I.parseXlsxBytes(zip);
  assert.equal(real.ok, true);
  assert.equal(real.entries.length, 2, 'la hoja oculta no se importa');
  const realCard = real.entries.find((e) => e.type === 'card');
  assert.equal(realCard.cardNumber, '4111111111111111');
  assert.equal(realCard.expMonth, '01');
  assert.equal(realCard.expYear, '2027');
  const realLogin = real.entries.find((e) => e.type === 'password');
  assert.equal(realLogin.title, 'Alt');
  assert.equal(realLogin.username, 'ada');
  assert.equal(realLogin.password, 'p@ss');
  assert.equal(realLogin.notes, 'Hola');
  assert.equal(realLogin.folder, 'Trabajo');

  // Formatos no soportados y archivos corruptos devuelven error legible.
  const oldXls = await I.parseXlsxBytes(new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0, 0, 0, 0]));
  assert.equal(oldXls.ok, false);
  assert.match(oldXls.error, /\.xls/);
  const broken = await I.parseXlsxBytes(new Uint8Array([0x50, 0x4B, 3, 4, 0, 0, 0, 0]));
  assert.equal(broken.ok, false);
});

await test('importEntries: importa todos los tipos, conserva carpetas, deduplica y reemplaza', async () => {
  const t = makeEnv();
  const a = VP.createVaultActions(t.env);
  await a.setup({ passphrase: MASTER });
  await a.createFolder({ name: 'Oficina' });
  await a.saveEntry({ title: 'Existente', url: 'https://exist.com', username: 'ada', password: 'pw-existente', folder: 'Oficina' });
  const batch = [
    { type: 'password', title: 'Existente', url: 'https://exist.com', username: 'ada', password: 'pw-existente', folder: 'Oficina' }, // duplicado
    { type: 'password', title: 'Nueva', url: 'https://nueva.com', username: 'ada', password: 'pw-nueva', folder: 'Nueva carpeta' },
    { type: 'card', title: 'Visa', cardholder: 'ADA', cardNumber: '4111111111111111', cvc: '123', expMonth: '12', expYear: '2028', folder: 'Banca' },
    { type: 'note', title: 'Nota', notes: 'contenido', folder: 'Personal' },
    { type: 'contact', title: 'Ada', contactName: 'Ada Lovelace', email: 'ada@example.com', phone: '+56 9 1234' },
    { type: 'document', title: 'DNI', documentNumber: 'X123', folder: 'Docs' },
  ];
  // Un lote con errores se rechaza completo y no altera la bóveda.
  const before = (await a.list({})).entries.length;
  const invalid = await a.importEntries({ entries: batch.concat([
    { type: 'card', title: 'Mala', cardNumber: '1234' }, // inválida
    { type: 'note', title: 'Vacía', notes: '   ' }, // inválida
  ]) });
  assert.equal(invalid.ok, false);
  assert.ok(Array.isArray(invalid.errors) && invalid.errors.length >= 2);
  assert.equal((await a.list({})).entries.length, before, 'no debe importar nada si hay errores');
  const r = await a.importEntries({ entries: batch });
  assert.equal(r.ok, true);
  assert.equal(r.added, 5);
  assert.equal(r.skipped, 1);
  assert.equal(r.total, 6);
  const list = await a.list({});
  assert.equal(list.stats.byType.password, 2);
  assert.equal(list.stats.byType.card, 1);
  assert.equal(list.stats.byType.note, 1);
  assert.equal(list.stats.byType.contact, 1);
  assert.equal(list.stats.byType.document, 1);
  const savedCard = list.entries.find((e) => e.type === 'card');
  const savedCardFull = await a.detail({ id: savedCard.id });
  assert.equal(savedCardFull.entry.cvv, '123');
  assert.equal(savedCardFull.entry.expMonth, '12');
  assert.ok(list.stats.folders.includes('Oficina'));
  assert.ok(list.stats.folders.includes('Nueva carpeta'));
  assert.ok(list.stats.folders.includes('Banca'));
  // reimportar el mismo lote no duplica
  const again = await a.importEntries({ entries: batch });
  assert.equal(again.added, 0);
  assert.equal(again.skipped, 6);
  // reemplazar deja solo el lote nuevo
  const rep = await a.importEntries({ entries: [{ type: 'password', title: 'Solo', url: 'https://solo.com', username: 's', password: 'p' }], replace: true });
  assert.equal(rep.ok, true);
  assert.equal(rep.added, 1);
  assert.equal(rep.total, 1);
  assert.equal((await a.list({})).stats.byType.password, 1);
});

await test('sello de integridad: recomputado en Node coincide con integrity.json', async () => {
  const { createHash } = await import('node:crypto');
  const { computeIntegrity } = await import('../scripts/build-sello.mjs');
  const pub = JSON.parse(readFileSync(path.join(root, 'integrity.json'), 'utf8'));
  const re = computeIntegrity(root);
  assert.equal(re.sha256, pub.sha256, 'la huella de integrity.json debe coincidir con los archivos actuales');
  assert.equal(re.fileCount, pub.fileCount);
  assert.deepEqual(Object.keys(pub.files).sort(), re.files);
  // Regla documentada: ruta + NUL + tamaño + NUL + contenido, ordenado por ruta.
  const h = createHash('sha256');
  for (const f of re.files.slice().sort()) {
    const buf = readFileSync(path.join(root, f));
    h.update(f); h.update(Buffer.from([0])); h.update(String(buf.length)); h.update(Buffer.from([0])); h.update(buf);
  }
  assert.equal(h.digest('hex'), pub.sha256);
  // Los archivos del sello existen y no incluye tests/ ni scripts/ ni el propio integrity.json.
  assert.ok(!re.files.some((f) => f.startsWith('tests/') || f.startsWith('scripts/') || f === 'integrity.json'));
  assert.ok(!re.files.some((f) => f.startsWith('.')));
  // La lista de archivos de privacy.js coincide con la del sello (la página recalcula lo mismo).
  const js = readFileSync(path.join(root, 'privacy.js'), 'utf8');
  const m = js.match(/const FILES = \[([\s\S]*?)\];/);
  assert.ok(m, 'privacy.js debe declarar FILES');
  const listed = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  assert.deepEqual(listed, Object.keys(pub.files).sort());
});

console.log(`\n${passed} pruebas OK`);
