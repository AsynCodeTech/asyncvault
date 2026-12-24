/* AsyncVault · cliente de la API (Asyncode Hub orquesta `/api/vault/*`).
 *
 * La bóveda viaja CIFRADA (blob AES-GCM generado en el cliente); el servidor
 * nunca ve la contraseña maestra ni los datos en claro. Este módulo solo habla
 * HTTP y traduce errores a mensajes en español.
 *
 * `createCloudClient({ fetch, getBase, getToken, getDeviceName })` devuelve
 * las operaciones. La capa con la sesión de `chrome.storage` vive en
 * `createCloudEnv` (más abajo), que `background.js` usa como `cloud` para
 * `VP.createVaultActions(env)`.
 */
(function (root) {
  'use strict';

  /** Normaliza la URL base: sin barra final; si no lleva esquema, https. */
  function normalizeBase(raw) {
    let base = String(raw || '').trim();
    if (!base) return '';
    if (!/^https?:\/\//i.test(base)) base = 'https://' + base;
    return base.replace(/\/+$/, '');
  }

  /** ¿Es una URL http(s) válida? */
  function isValidBase(raw) {
    const base = normalizeBase(raw);
    if (!base) return false;
    try {
      const u = new URL(base);
      return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname;
    } catch { return false; }
  }

  function createCloudClient(opts = {}) {
    const doFetch = opts.fetch || ((...args) => fetch(...args));
    const rawBase = () => (opts.getBase ? opts.getBase() : '');
    const token = (override) => override || (opts.getToken ? opts.getToken() : '') || '';
    const deviceName = () => (opts.getDeviceName ? opts.getDeviceName() : '') || 'AsyncVault (Chrome)';

    async function request(method, path, { body, auth = true, timeoutMs = 20000, token: tokenOverride = '' } = {}) {
      const base = normalizeBase(await rawBase());
      if (!base) return { ok: false, offline: true, error: 'Configura la URL del servidor de AsyncVault en Ajustes.' };
      const headers = { Accept: 'application/json' };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (auth) {
        const t = token(tokenOverride);
        if (!t) return { ok: false, noAuth: true, error: 'Inicia sesión para sincronizar con AsyncVault.' };
        headers.Authorization = 'Bearer ' + t;
      }
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
      let res;
      try {
        res = await doFetch(base + path, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: ctrl ? ctrl.signal : undefined,
        });
      } catch (err) {
        if (timer) clearTimeout(timer);
        return { ok: false, offline: true, error: 'No se pudo conectar con el servidor de AsyncVault. Revisa tu conexión o la URL.' };
      }
      if (timer) clearTimeout(timer);
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      if (res.ok) return { ok: true, data: data && data.data !== undefined ? data.data : data, status: res.status };
      const message = (data && (data.message || (data.errors && Object.values(data.errors)[0] && Object.values(data.errors)[0][0]))) || `Error ${res.status}`;
      return { ok: false, status: res.status, error: message, errors: data && data.errors, body: data };
    }

    return {
      isConfigured: async () => isValidBase(await rawBase()),
      health: () => request('GET', '/api/vault/health', { auth: false, timeoutMs: 6000 }),
      register: ({ name, email, password }) => request('POST', '/api/vault/auth/register', { auth: false, body: { name: name || '', email: email || '', password: password || '', device_name: deviceName() } }),
      verifyRegister: ({ email, code }) => request('POST', '/api/vault/auth/register/verify', { auth: false, body: { email: email || '', code: String(code || '').trim() } }),
      login: ({ email, password }) => request('POST', '/api/vault/auth/login', { auth: false, body: { email: email || '', password: password || '', device_name: deviceName() } }),
      verifyLogin: ({ email, code }) => request('POST', '/api/vault/auth/login/verify', { auth: false, body: { email: email || '', code: String(code || '').trim() } }),
      recover: ({ email }) => request('POST', '/api/vault/auth/recover', { auth: false, body: { email: email || '' } }),
      changePassword: ({ currentPassword, newPassword }) => request('POST', '/api/vault/auth/password', { body: { current_password: currentPassword || '', new_password: newPassword || '' } }),
      logout: (tokenOverride) => request('POST', '/api/vault/auth/logout', { token: tokenOverride || '' }),
      me: () => request('GET', '/api/vault/auth/me'),
      getVault: () => request('GET', '/api/vault/vault', { timeoutMs: 8000 }),
      putVault: (payload) => request('PUT', '/api/vault/vault', { body: payload, timeoutMs: 30000 }),
      patchVault: (payload) => request('PATCH', '/api/vault/vault', { body: payload, timeoutMs: 15000 }),
      putSettings: (settings) => request('PATCH', '/api/vault/vault/settings', { body: { settings: settings || {} } }),
      deleteVault: () => request('DELETE', '/api/vault/vault'),
    };
  }

  /**
   * Entorno de nube para lib/vault.js: envuelve el cliente con la sesión de
   * cuenta (`vpCloud`: { token, user }). Vive en `chrome.storage.session` por
   * defecto; solo si el usuario activa «Mantener sesión» se persiste también en
   * `chrome.storage.local`. La URL se resuelve en los ajustes de sesión
   * (`cloudUrl`) o `DEFAULT_CLOUD_URL`.
   */
  function createCloudEnv({ storage, fetch, defaultBase = '', getDeviceName = null }) {
    let cached = null; // { token, user }
    let lastStatus = 'unknown'; // unknown | online | offline | noauth | unconfigured
    const deviceLabel = () => {
      try {
        const name = getDeviceName ? getDeviceName() : '';
        if (name && String(name).trim()) return String(name).trim().slice(0, 255);
      } catch { /* opcional */ }
      return 'AsyncVault (Chrome)';
    };

    async function readSession() {
      if (cached) return cached;
      const { vpCloud } = await storage.getLocal('vpCloud');
      cached = vpCloud && vpCloud.token ? vpCloud : null;
      return cached;
    }
    async function writeSession(session) {
      cached = session || null;
      if (session) await storage.setLocal({ vpCloud: session });
      else await storage.removeLocal(['vpCloud']);
    }
    async function getBase() {
      const { settings } = await storage.getLocal('settings');
      const fromSettings = settings && settings.cloudUrl ? settings.cloudUrl : '';
      return normalizeBase(fromSettings || defaultBase);
    }

    const client = createCloudClient({
      fetch,
      getBase,
      getToken: () => (cached && cached.token) || '',
      getDeviceName: deviceLabel,
    });
    const rawClient = client;
    const note = (r) => {
      if (r.ok) lastStatus = 'online';
      else if (r.status === 401) lastStatus = 'noauth';
      else if (r.offline) lastStatus = r.error && /Configura la URL/.test(r.error) ? 'unconfigured' : 'offline';
      else lastStatus = 'online';
      return r;
    };

    const pendingVerification = (r, fallbackEmail) => ({
      ok: true,
      verificationRequired: true,
      email: (r.data && r.data.email) || fallbackEmail || '',
      expiresIn: (r.data && r.data.expires_in) || 900,
      devCode: (r.data && r.data.dev_code) || '',
    });
    async function register({ name, email, password }) {
      await readSession();
      const r = note(await rawClient.register({ name, email, password }));
      if (!r.ok) return r;
      if (r.data && r.data.verification_required) return pendingVerification(r, email);
      await writeSession({ token: r.data.token, expiresAt: r.data.token_expires_at || null, user: r.data.user || null });
      return { ok: true, user: r.data.user || null };
    }
    async function verifyRegister({ email, code }) {
      await readSession();
      const r = note(await rawClient.verifyRegister({ email, code }));
      if (!r.ok) return r;
      await writeSession({ token: r.data.token, expiresAt: r.data.token_expires_at || null, user: r.data.user || null });
      return { ok: true, user: r.data.user || null };
    }
    async function login({ email, password }) {
      await readSession();
      const r = note(await rawClient.login({ email, password }));
      if (!r.ok) return r;
      if (r.data && r.data.verification_required) return pendingVerification(r, email);
      await writeSession({ token: r.data.token, expiresAt: r.data.token_expires_at || null, user: r.data.user || null });
      return { ok: true, user: r.data.user || null };
    }
    async function verifyLogin({ email, code }) {
      await readSession();
      const r = note(await rawClient.verifyLogin({ email, code }));
      if (!r.ok) return r;
      await writeSession({ token: r.data.token, expiresAt: r.data.token_expires_at || null, user: r.data.user || null });
      return { ok: true, user: r.data.user || null };
    }
    async function recover({ email }) {
      const r = await rawClient.recover({ email });
      note(r);
      if (!r.ok) return r;
      return {
        ok: true,
        message: (r.data && r.data.message) || 'Si el correo tiene una cuenta, enviamos una clave provisoria.',
        devPassword: (r.data && r.data.dev_password) || '',
      };
    }
    async function changePassword({ currentPassword, newPassword }) {
      await readSession();
      const r = note(await rawClient.changePassword({ currentPassword, newPassword }));
      if (!r.ok) return r;
      const user = (r.data && r.data.user) || null;
      if (cached && user) await writeSession(Object.assign({}, cached, { user }));
      return { ok: true, user };
    }
    async function logout() {
      await readSession();
      const hadToken = !!(cached && cached.token);
      // El token vigente viaja en la sesión: lo pasamos explícitamente porque
      // `getToken` del cliente lee `cached`, que se vacía después.
      const token = cached && cached.token;
      if (hadToken) {
        try { await rawClient.logout(token); } catch { /* sin red igual cerramos local */ }
      }
      await writeSession(null);
      // Sin sesión de cuenta no debe quedar la clave persistida de «Mantener sesión».
      try { await storage.removeLocal(['vpKeepSession']); } catch { /* opcional */ }
      return { ok: true };
    }
    async function account() {
      const s = await readSession();
      if (!s) return { ok: true, signedIn: false, configured: await rawClient.isConfigured() };
      return { ok: true, signedIn: true, configured: await rawClient.isConfigured(), user: s.user || null, expiresAt: s.expiresAt || null };
    }
    async function getVault() {
      await readSession();
      const r = await rawClient.getVault();
      note(r);
      if (r.ok) return { ok: true, vault: r.data.vault || null, settings: r.data.settings || {}, user: r.data.user || null };
      return r;
    }
    async function putVault(payload) {
      await readSession();
      return note(await rawClient.putVault(payload));
    }
    async function patchVault(payload) {
      await readSession();
      return note(await rawClient.patchVault(payload));
    }
    async function putSettings(settings) {
      await readSession();
      return note(await rawClient.putSettings(settings));
    }
    async function deleteVault() {
      await readSession();
      return note(await rawClient.deleteVault());
    }
    async function me() {
      await readSession();
      const r = note(await rawClient.me());
      if (r.ok && cached) { await writeSession(Object.assign({}, cached, { user: r.data || cached.user })); }
      return r;
    }
    async function health() {
      const r = await rawClient.health();
      return r;
    }

    return {
      isConfigured: () => rawClient.isConfigured(),
      getBase: async () => normalizeBase(await getBase()),
      register, verifyRegister, login, verifyLogin, recover, changePassword, logout, account, getVault, putVault, patchVault, putSettings, deleteVault, me, health,
      status: () => lastStatus,
      session: () => cached,
      get deviceName() { return deviceLabel(); },
    };
  }

  const exported = { normalizeBase, isValidBase, createCloudClient, createCloudEnv };
  // Chrome puede definir `module` sin `exports`: solo exportamos CommonJS de verdad.
  if (typeof module !== 'undefined' && module && module.exports) { module.exports = exported; return; }
  const target = typeof window !== 'undefined' ? window : globalThis;
  target.VP = target.VP || {};
  target.VP.cloud = exported;
})(typeof window !== 'undefined' ? window : globalThis);
