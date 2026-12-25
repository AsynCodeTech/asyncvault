/* AsyncVault · service worker (extensión de contraseñas de Asyncode)
 * - La API de AsyncVault (orquestada por Asyncode Hub, con su propia base de
 *   datos) es la única fuente de verdad y almacenamiento de la bóveda cifrada.
 *   El servidor solo recibe datos cifrados (AES-256-GCM) y custodia la segunda
 *   llave aleatoria de la bóveda, que se combina en el cliente con la derivada
 *   de la contraseña maestra (HKDF-SHA256): hacen falta ambas.
 * - La bóveda, sus metadatos y los ajustes viven únicamente en
 *   chrome.storage.session (memoria del navegador, nunca en disco) y se traen
 *   de la API al iniciar sesión; cada cambio se envía a la API.
 * - Mantiene la clave final combinada solo en memoria mientras hay sesión abierta.
 *   La sesión sobrevive a la suspensión del service worker en
 *   chrome.storage.session y se borra al bloquear, al caducar por inactividad,
 *   al cerrar sesión o al cerrar el navegador.
 * - Si el usuario activa «Mantener sesión», se conservan en chrome.storage.local
 *   de este dispositivo únicamente la sesión de cuenta y la clave final
 *   (nunca la bóveda) y no caduca por inactividad ni al reiniciar el navegador
 *   (se borra al bloquear, desactivar la opción, cerrar sesión o borrar la bóveda).
 *   Sin esa opción, en disco no queda nada: todo vive en chrome.storage.session.
 * - Toda la lógica de la bóveda está en lib/vault.js (probada en Node).
 */
const VP = globalThis.VP;
const VPCrypto = globalThis.VPCrypto;
const DEFAULT_CLOUD_URL = (typeof __VP_DEFAULT_CLOUD_URL__ !== 'undefined' && __VP_DEFAULT_CLOUD_URL__) || 'https://hub.asyncode.cl';

/* La bóveda, sus metadatos, los ajustes y la sesión de cuenta viven SOLO en
 * chrome.storage.session (memoria del navegador, nunca en disco). Se traen de
 * la API al iniciar sesión y cada cambio se envía a la API; al cerrar sesión se
 * borran. En disco solo se conservan «vpKeepSession» (clave final) y el
 * token «vpCloud» cuando el usuario activa «Mantener sesión»; sin esa opción,
 * en disco no queda ningún dato de AsyncVault. */
const SESSION_STATE_KEYS = new Set(['meta', 'vault', 'settings', 'lang', 'welcomeSeen', 'vpCloud']);
const LEGACY_LOCAL_KEYS = ['vault', 'meta', 'settings', 'lang', 'welcomeSeen'];
const KEEP_SESSION_KEY = 'vpKeepSession';
async function hasKeepMarker() {
  try { const got = await chrome.storage.local.get(KEEP_SESSION_KEY); return !!(got && got[KEEP_SESSION_KEY]); } catch { return false; }
}
/** Permite que los content scripts lean `lang` de chrome.storage.session. */
function allowSessionForContentScripts() {
  try {
    const p = chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch { /* storage.session no disponible */ }
}
/**
 * Migra (a la sesión) los ajustes/idioma antiguos y borra cualquier resto de
 * bóveda o metadatos que versiones previas guardaban en disco. En disco solo
 * quedan la sesión de cuenta (`vpCloud`) y la clave persistida opcional.
 */
async function purgeLegacyLocalState({ migrate = true } = {}) {
  try {
    const local = await chrome.storage.local.get(LEGACY_LOCAL_KEYS);
    if (migrate) {
      const session = await chrome.storage.session.get(LEGACY_LOCAL_KEYS);
      const move = {};
      for (const k of ['settings', 'lang', 'welcomeSeen']) {
        if (local[k] !== undefined && session[k] === undefined) move[k] = local[k];
      }
      if (Object.keys(move).length) await chrome.storage.session.set(move);
    }
    const present = LEGACY_LOCAL_KEYS.filter((k) => local[k] !== undefined);
    if (present.length) await chrome.storage.local.remove(present);
    // vpCloud en disco solo es válido si «Mantener sesión» está activo: en ese
    // caso se restaura en la sesión; si no, se elimina cualquier resto.
    const persistedCloud = await chrome.storage.local.get(['vpCloud', KEEP_SESSION_KEY]);
    if (persistedCloud.vpCloud !== undefined) {
      if (persistedCloud[KEEP_SESSION_KEY]) {
        const sessCloud = await chrome.storage.session.get('vpCloud');
        if (sessCloud.vpCloud === undefined) await chrome.storage.session.set({ vpCloud: persistedCloud.vpCloud });
      } else {
        await chrome.storage.local.remove('vpCloud');
      }
    }
  } catch { /* opcional */ }
}
allowSessionForContentScripts();
const keyList = (keys) => {
  if (keys == null) return null;
  if (typeof keys === 'string') return [keys];
  if (Array.isArray(keys)) return keys.slice();
  return Object.keys(keys);
};
const localStore = {
  getLocal: async (keys) => {
    const names = keyList(keys);
    if (!names) {
      const [local, session] = await Promise.all([chrome.storage.local.get(null), chrome.storage.session.get(null)]);
      const out = {};
      for (const [k, v] of Object.entries(local)) if (!SESSION_STATE_KEYS.has(k)) out[k] = v;
      for (const k of Object.keys(session)) if (SESSION_STATE_KEYS.has(k)) out[k] = session[k];
      if (out.vpCloud === undefined) {
        const persisted = await chrome.storage.local.get('vpCloud');
        if (persisted.vpCloud && await hasKeepMarker()) {
          out.vpCloud = persisted.vpCloud;
          try { await chrome.storage.session.set({ vpCloud: persisted.vpCloud }); } catch { /* opcional */ }
        }
      }
      return out;
    }
    const localKeys = names.filter((k) => !SESSION_STATE_KEYS.has(k));
    const sessionKeys = names.filter((k) => SESSION_STATE_KEYS.has(k));
    const [local, session] = await Promise.all([
      localKeys.length ? chrome.storage.local.get(localKeys) : Promise.resolve({}),
      sessionKeys.length ? chrome.storage.session.get(sessionKeys) : Promise.resolve({}),
    ]);
    const out = Object.assign({}, local, session);
    if (names.includes('vpCloud') && out.vpCloud === undefined) {
      const persisted = await chrome.storage.local.get('vpCloud');
      if (persisted.vpCloud && await hasKeepMarker()) {
        out.vpCloud = persisted.vpCloud;
        try { await chrome.storage.session.set({ vpCloud: persisted.vpCloud }); } catch { /* opcional */ }
      }
    }
    return out;
  },
  setLocal: async (values) => {
    const localValues = {}, sessionValues = {};
    for (const [k, v] of Object.entries(values || {})) {
      if (SESSION_STATE_KEYS.has(k)) sessionValues[k] = v;
      else localValues[k] = v;
    }
    if (Object.keys(sessionValues).length) await chrome.storage.session.set(sessionValues);
    if (Object.keys(localValues).length) await chrome.storage.local.set(localValues);
    const hasKeepValue = Object.prototype.hasOwnProperty.call(localValues, KEEP_SESSION_KEY);
    if (hasKeepValue && localValues[KEEP_SESSION_KEY]) {
      // Al activar «Mantener sesión», se persiste también la sesión de cuenta.
      const sessCloud = sessionValues.vpCloud !== undefined ? sessionValues.vpCloud : (await chrome.storage.session.get('vpCloud')).vpCloud;
      if (sessCloud) await chrome.storage.local.set({ vpCloud: sessCloud });
    } else if (hasKeepValue) {
      await chrome.storage.local.remove('vpCloud');
    } else if (sessionValues.vpCloud !== undefined && await hasKeepMarker()) {
      // «Mantener sesión» ya está activo: mantenemos el token en disco al día.
      if (sessionValues.vpCloud) await chrome.storage.local.set({ vpCloud: sessionValues.vpCloud });
      else await chrome.storage.local.remove('vpCloud');
    }
  },
  removeLocal: async (keys) => {
    const names = keyList(keys) || [];
    const localKeys = names.filter((k) => !SESSION_STATE_KEYS.has(k));
    const sessionKeys = names.filter((k) => SESSION_STATE_KEYS.has(k));
    if (sessionKeys.length) await chrome.storage.session.remove(sessionKeys);
    const localToRemove = localKeys.slice();
    if (names.includes('vpCloud') || names.includes(KEEP_SESSION_KEY)) localToRemove.push('vpCloud');
    const unique = [...new Set(localToRemove)];
    if (unique.length) await chrome.storage.local.remove(unique);
  },
  getSession: async () => { try { return (await chrome.storage.session.get('vpSession')).vpSession || null; } catch { return null; } },
  setSession: async (data) => { try { await chrome.storage.session.set({ vpSession: data }); } catch { /* storage.session no disponible */ } },
  clearSession: async () => { try { await chrome.storage.session.remove('vpSession'); } catch { /* opcional */ } },
};

function deviceLabel() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : 'Navegador';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : '';
  return `AsyncVault (${browser}${os ? ' · ' + os : ''})`;
}

const cloud = VP.cloud.createCloudEnv({
  storage: localStore,
  fetch: (...args) => fetch(...args),
  defaultBase: DEFAULT_CLOUD_URL,
  getDeviceName: deviceLabel,
});

const actions = VP.createVaultActions({
  storage: localStore,
  cloud,
  setAlarm: async (name, when) => { try { await chrome.alarms.create(name, { when }); } catch { /* sin alarma */ } },
  clearAlarm: async (name) => { try { await chrome.alarms.clear(name); } catch { /* opcional */ } },
  randomId: () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + VPCrypto.hex(VPCrypto.randomBytes(8))),
});

const broadcast = (message) => { try { chrome.runtime.sendMessage(message).catch(() => {}); } catch { /* sin receptores */ } };

/** Avisa a los content scripts de todas las pestañas (p. ej. para cerrar la tarjeta al bloquear). */
async function notifyTabs(message) {
  try {
    const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
    await Promise.all(tabs.map((t) => (t.id ? chrome.tabs.sendMessage(t.id, message, { frameId: 0 }).catch(() => {}) : null)));
  } catch { /* sin pestañas */ }
}

const isHttp = (t) => !!(t && /^https?:/i.test(t.url || ''));

/* ------------------------------------------------------------------ */
/* Puentes con Chrome                                                  */
/* ------------------------------------------------------------------ */

/* El panel vive en su propia pestaña, así que cuando está en primer plano la
 * pestaña "activa" es la extensión. Recordamos la última pestaña web que el
 * usuario tuvo delante para poder rellenar en ella y mostrar su sitio. */
let lastHttpTabId = null;

async function resolveActiveTab() {
  let active = null;
  try { [active] = await chrome.tabs.query({ active: true, currentWindow: true }); } catch { /* sin ventana */ }
  if (isHttp(active)) { lastHttpTabId = active.id; return active; }
  // La pestaña activa es la extensión (o una página chrome://): buscamos la última web.
  try {
    if (lastHttpTabId) {
      const t = await chrome.tabs.get(lastHttpTabId);
      if (isHttp(t)) return t;
    }
  } catch { lastHttpTabId = null; }
  try {
    const all = (await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] })).filter(isHttp);
    if (!all.length) return null;
    all.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    lastHttpTabId = all[0].id;
    return all[0];
  } catch { return null; }
}

chrome.tabs.onRemoved.addListener((tabId) => { if (tabId === lastHttpTabId) lastHttpTabId = null; });
chrome.tabs.onReplaced.addListener((_added, removed) => { if (removed === lastHttpTabId) lastHttpTabId = null; });

/** Rellena en la última pestaña web activa la credencial indicada. */
async function fillInActiveTab({ id, tabId } = {}) {
  const v = await actions.reveal({ id });
  if (!v.ok) return v;
  let tab = null;
  if (tabId) { try { tab = await chrome.tabs.get(tabId); } catch { tab = null; } }
  if (!isHttp(tab)) tab = await resolveActiveTab();
  if (!isHttp(tab) || !tab.id) {
    return { ok: false, error: 'Abre la web donde quieras iniciar sesión y vuelve a intentarlo.' };
  }
  let res;
  try {
    res = await chrome.tabs.sendMessage(tab.id, { type: 'vp:fill-site', username: v.username, password: v.password }, { frameId: 0 });
  } catch {
    return { ok: false, error: 'Recarga la página para que AsyncVault pueda rellenar el formulario.' };
  }
  if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'No encuentro un formulario de acceso en esta página.' };
  await actions.touchUse({ id, kind: 'use' });
  broadcast({ type: 'vp:filled', id, tabId: tab.id });
  return { ok: true, tabId: tab.id };
}

/** Abre el panel de la bóveda (o enfoca el ya abierto) con la sección/entrada pedida. */
async function openPanel({ editId, view } = {}) {
  let hash = '';
  if (editId) hash = '#entry=' + encodeURIComponent(editId);
  else if (view) hash = '#' + encodeURIComponent(view);
  // Sin hash: el panel toma el sitio de la última pestaña web activa (lastAccessed).
  // Si pusiéramos #site=... aquí, el hash apuntaría a la pestaña *del propio panel*
  // cuando el usuario pulsa el icono estando en el panel.
  const url = chrome.runtime.getURL('panel.html') + hash;
  const existing = (await chrome.tabs.query({ url: chrome.runtime.getURL('panel.html') + '*' }))[0];
  if (existing && existing.id) {
    await chrome.tabs.update(existing.id, { url, active: true });
    try { await chrome.windows.update(existing.windowId, { focused: true }); } catch { /* opcional */ }
  } else {
    await chrome.tabs.create({ url });
  }
  return { ok: true };
}

async function activeTabInfo() {
  const tab = await resolveActiveTab();
  return { ok: true, tab: tab ? { id: tab.id, url: tab.url || '', title: tab.title || '' } : null };
}

/** Última pestaña web activa (si existe) + todas las pestañas web abiertas con sus hosts. */
async function favTabs() {
  const active = await resolveActiveTab();
  const all = (await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] })).filter(isHttp);
  const tabs = all.map((t) => ({ id: t.id, title: t.title || '', url: t.url, host: VP.hostnameOf(t.url) }));
  return { ok: true, tab: isHttp(active) ? { id: active.id, title: active.title || '', url: active.url, host: VP.hostnameOf(active.url) } : null, tabs };
}

/** Lee las contraseñas que Chrome tiene guardadas para la importación inicial. */
async function importFromChrome() {
  if (!chrome.passwords || !chrome.passwords.list) return { ok: false, error: 'Este navegador no expone las contraseñas guardadas.' };
  let logins;
  try { logins = await chrome.passwords.list(); } catch { return { ok: false, error: 'No se pudo leer el gestor de contraseñas del navegador.' }; }
  const entries = (logins || []).map((l) => ({ host: VP.hostnameOf(l.url || '') || 'localhost', url: l.url || '', username: l.username || '', password: l.password || '' }));
  return actions.importExternal(entries);
}

/* ------------------------------------------------------------------ */
/* Candidatos a guardar (login/registro) entre navegaciones             */
/* ------------------------------------------------------------------ */
/* Se guardan SOLO en chrome.storage.session (memoria del navegador, nunca
 * en disco ni en el servidor) y se borran al guardar, descartar o caducar. */
const pendingFallback = new Map();
const PENDING_TTL_MS = 2 * 60 * 1000;
const pendingKey = (tabId) => 'vpPendingSave:' + tabId;

function cleanPending(m) {
  const str = (v, n) => String(v == null ? '' : v).slice(0, n);
  const fav = typeof m.favicon === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/i.test(m.favicon) && m.favicon.length < 60000 ? m.favicon : '';
  return {
    host: str(m.host, 255),
    url: str(m.url, 500),
    pageUrl: str(m.pageUrl, 1000),
    title: str(m.title, 120),
    username: str(m.username, 200),
    password: str(m.password, 1024),
    favicon: fav,
    intent: !!m.intent,
    ts: Date.now(),
  };
}

async function stagePendingSave(m, sender) {
  const tabId = sender && sender.tab && sender.tab.id;
  if (!tabId) return { ok: false };
  const entry = cleanPending(m || {});
  if (!entry.host || !entry.password) return { ok: false };
  try { await chrome.storage.session.set({ [pendingKey(tabId)]: entry }); }
  catch { pendingFallback.set(tabId, entry); }
  return { ok: true };
}

async function peekPendingSave(_m, sender) {
  const tabId = sender && sender.tab && sender.tab.id;
  if (!tabId) return { ok: true, pending: null };
  let entry = pendingFallback.get(tabId) || null;
  try {
    const k = pendingKey(tabId);
    const got = await chrome.storage.session.get(k);
    if (got && got[k]) entry = got[k];
  } catch { /* sin storage.session */ }
  if (!entry) return { ok: true, pending: null };
  if (Date.now() - (Number(entry.ts) || 0) > PENDING_TTL_MS) {
    await clearPendingSave(_m, sender);
    return { ok: true, pending: null };
  }
  return { ok: true, pending: entry };
}

async function clearPendingSave(_m, sender) {
  const tabId = sender && sender.tab && sender.tab.id;
  if (!tabId) return { ok: true };
  pendingFallback.delete(tabId);
  try { await chrome.storage.session.remove(pendingKey(tabId)); } catch { /* opcional */ }
  return { ok: true };
}

const handlers = {
  'vp:status': async () => { const st = await actions.status(); if (!st.lockedNow) await actions.touchActivity(); return st; },
  'vp:setup': (m) => actions.setup(m),
  'vp:unlock': (m) => actions.unlock(m.passphrase),
  'vp:lock': async (m) => {
    const r = await actions.lock(m && m.reason);
    notifyTabs({ type: 'vp:lock-ui' });
    broadcast({ type: 'vp:locked', reason: (m && m.reason) || 'manual' });
    return r;
  },
  'vp:activity': async () => { await actions.touchActivity(); return { ok: true }; },
  'vp:list': (m) => actions.list({ query: m.query, category: m.category, folder: m.folder, type: m.entryType }),
  'vp:detail': (m) => actions.detail(m),
  'vp:find': (m) => actions.findForHost(m),
  'vp:known-emails': () => actions.knownEmails(),
  'vp:saved-credentials': () => actions.savedCredentials(),
  'vp:reveal': (m) => actions.reveal(m),
  'vp:save-entry': (m) => actions.saveEntry(m.payload),
  'vp:save': async (m, sender) => {
    const r = await actions.saveEntry(m.payload);
    if (r && r.ok) await clearPendingSave(null, sender);
    return r;
  },
  'vp:check-save': (m) => actions.checkSave(m),
  'vp:stage-save': stagePendingSave,
  'vp:peek-pending-save': peekPendingSave,
  'vp:clear-pending-save': clearPendingSave,
  'vp:delete': (m) => actions.deleteEntry(m),
  'vp:trash-list': () => actions.listTrash(),
  'vp:restore': (m) => actions.restoreEntry(m),
  'vp:delete-forever': (m) => actions.deleteForever(m),
  'vp:empty-trash': () => actions.emptyTrash(),
  'vp:purge-trash': () => actions.purgeTrash(),
  'vp:folders': () => actions.listFolders(),
  'vp:save-folder': (m) => actions.createFolder(m),
  'vp:rename-folder': (m) => actions.renameFolder(m),
  'vp:delete-folder': (m) => actions.deleteFolder(m),
  'vp:update-meta': (m) => actions.updateMeta(m),
  'vp:mark-copied': (m) => actions.touchUse({ id: m.id, kind: 'copy' }),
  'vp:used': (m) => actions.touchUse({ id: m.id, kind: 'use' }),
  'vp:fill': fillInActiveTab,
  'vp:open-panel': openPanel,
  'vp:open': () => openPanel(),
  'vp:settings': () => actions.getSettings(),
  'vp:save-settings': (m) => actions.saveSettings(m.patch),
  'vp:export': () => actions.exportData(),
  'vp:import': (m) => actions.importItems(m),
  'vp:import-external': (m) => actions.importExternal(m.entries),
  'vp:import-data': (m) => actions.importEntries(m),
  'vp:import-chrome': importFromChrome,
  'vp:clear': () => actions.clearVault(),
  'vp:recovery-hint': () => actions.recoveryHint(),
  'vp:save-hint': (m) => actions.saveHint(m),
  'vp:meta': () => actions.meta(),
  'vp:active-tab': activeTabInfo,
  'vp:fav-tabs': favTabs,
  /* ---- AsyncVault: cuenta y sincronización (base propia en el servidor) ---- */
  'vp:cloud-account': async () => {
    const acc = await cloud.account();
    return {
      ok: true, signedIn: !!acc.signedIn, configured: !!acc.configured, user: acc.user || null,
      passwordProvisional: !!(acc.user && acc.user.password_provisional),
      device: cloud.deviceName, base: await cloud.getBase(),
    };
  },
  'vp:cloud-register': async (m) => {
    const r = await cloud.register({ name: m.name, email: m.email, password: m.password });
    if (!r.ok) return r;
    if (r.verificationRequired) return { ok: true, verificationRequired: true, email: r.email, expiresIn: r.expiresIn, devCode: r.devCode };
    broadcast({ type: 'vp:cloud' });
    return { ok: true, user: r.user };
  },
  'vp:cloud-register-verify': async (m) => {
    const r = await cloud.verifyRegister({ email: m.email, code: m.code });
    if (!r.ok) return r;
    broadcast({ type: 'vp:cloud' });
    return { ok: true, user: r.user };
  },
  'vp:cloud-login': async (m) => {
    const r = await cloud.login({ email: m.email, password: m.password });
    if (!r.ok) return r;
    if (r.verificationRequired) return { ok: true, verificationRequired: true, email: r.email, expiresIn: r.expiresIn, devCode: r.devCode };
    broadcast({ type: 'vp:cloud' });
    return { ok: true, user: r.user };
  },
  'vp:cloud-login-verify': async (m) => {
    const r = await cloud.verifyLogin({ email: m.email, code: m.code });
    if (!r.ok) return r;
    broadcast({ type: 'vp:cloud' });
    return { ok: true, user: r.user };
  },
  'vp:cloud-recover': async (m) => cloud.recover({ email: m.email }),
  'vp:cloud-change-password': async (m) => {
    const r = await cloud.changePassword({ currentPassword: m.currentPassword, newPassword: m.newPassword });
    if (!r.ok) return r;
    broadcast({ type: 'vp:cloud' });
    return { ok: true, user: r.user };
  },
  'vp:cloud-logout': async () => {
    const r = await cloud.logout();
    // Cerrar sesión borra la clave, la bóveda en memoria y cualquier resto local.
    try { await actions.lock('logout'); } catch { /* opcional */ }
    try { await chrome.storage.session.clear(); } catch { /* opcional */ }
    try { await chrome.storage.local.remove(LEGACY_LOCAL_KEYS.concat(['vpKeepSession', 'vpCloud'])); } catch { /* opcional */ }
    pendingFallback.clear();
    notifyTabs({ type: 'vp:lock-ui' });
    broadcast({ type: 'vp:locked', reason: 'logout' });
    broadcast({ type: 'vp:cloud' });
    return r;
  },
  'vp:cloud-health': async () => {
    const r = await cloud.health();
    return r.ok ? { ok: true, status: r.data && r.data.status, database: !!(r.data && r.data.database) } : { ok: false, error: r.error || 'Sin conexión' };
  },
  'vp:sync': async () => {
    const r = await actions.syncNow();
    if (r.locked) { notifyTabs({ type: 'vp:lock-ui' }); broadcast({ type: 'vp:locked', reason: 'sincronizacion' }); }
    broadcast({ type: 'vp:synced', ok: !!r.ok });
    return r;
  },
  'vp:cloud-pull': async () => {
    const r = await actions.pullFromCloud();
    if (r.locked) { notifyTabs({ type: 'vp:lock-ui' }); broadcast({ type: 'vp:locked', reason: 'sincronizacion' }); }
    broadcast({ type: 'vp:synced', ok: !!r.ok });
    return r;
  },
  'vp:sync-push': async () => actions.pushNow(),
  'vp:cloud-link': async () => {
    const r = await actions.linkCloud();
    if (r && r.locked) { notifyTabs({ type: 'vp:lock-ui' }); broadcast({ type: 'vp:locked', reason: 'sincronizacion' }); }
    broadcast({ type: 'vp:cloud' });
    return r;
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || !handlers[msg.type]) return;
  Promise.resolve()
    .then(() => handlers[msg.type](msg, sender))
    .then((res) => sendResponse(res || { ok: false }))
    .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : 'Error interno.' }));
  return true;
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== actions.ALARM) return;
  const locked = await actions.checkInactivity();
  if (locked) { broadcast({ type: 'vp:locked', reason: 'inactividad' }); notifyTabs({ type: 'vp:lock-ui' }); }
  else {
    // Purga automática de la papelera (elementos con más de 30 días).
    try {
      const p = await actions.purgeTrash();
      if (p && p.ok && p.purged) broadcast({ type: 'vp:synced', ok: true });
    } catch { /* opcional */ }
  }
});

chrome.runtime.onStartup.addListener(async () => {
  allowSessionForContentScripts();
  // En disco solo deben quedar la sesión de cuenta y la clave persistida opcional.
  await purgeLegacyLocalState();
  try {
    const acc = await cloud.account();
    if (acc && acc.signedIn && await cloud.isConfigured()) {
      // La API es la fuente de verdad: traemos bóveda, metadatos y ajustes antes
      // de intentar restaurar una sesión persistida («Mantener sesión»).
      await actions.pullFromCloud().catch(() => {});
    }
  } catch { /* sin red o sin sesión */ }
  const st = await actions.status().catch(() => null);
  if (!st || !st.configured) return;
  if (st.keepSignedIn && st.unlocked) return;
  await actions.lock('reinicio');
  broadcast({ type: 'vp:locked', reason: 'reinicio' });
  notifyTabs({ type: 'vp:lock-ui' });
});

chrome.runtime.onInstalled.addListener(async (details) => {
  allowSessionForContentScripts();
  await purgeLegacyLocalState();
  if (details.reason !== 'install') return;
  try {
    const { welcomeSeen } = await chrome.storage.session.get('welcomeSeen');
    if (!welcomeSeen) await chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
  } catch { /* opcional */ }
});
