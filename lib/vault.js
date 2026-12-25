/* AsyncVault · lógica de la bóveda (independiente de Chrome: recibe un "env")
 *
 * El service worker la conecta con chrome.storage/alarms; tests/vault.test.mjs
 * la ejecuta en Node con un entorno falso en memoria.
 */
(function (root) {
  'use strict';

  const ALARM = 'vp-autolock';
  const AUTOLOCK_MAX_MS = 15 * 60 * 1000;
  const MAX_FAILS = 5; // fallos seguidos -> pausa
  const COOLDOWN_MS = 30 * 1000;
  const VAULT_AAD_PREFIX = 'vaultpass:vault:v1';
  // Clave en chrome.storage.local para «Mantener sesión» (solo si el usuario lo activa).
  // Sin la opción, la sesión vive únicamente en chrome.storage.session (memoria).
  const KEEP_SESSION_KEY = 'vpKeepSession';
  // Tipos de elemento admitidos. Las bóvedas antiguas (sin `type`) son contraseñas.
  const ENTRY_TYPES = ['password', 'passkey', 'note', 'card', 'contact', 'document'];
  // Papelera: los elementos eliminados se conservan 30 días y luego se purgan solos.
  const TRASH_RETENTION_DAYS = 30;
  const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;
  // Tamaño máximo de un documento adjunto (se guarda cifrado dentro de la bóveda).
  const DOC_MAX_BYTES = 1024 * 1024;
  const DOC_MAX_DATA_URL = 1_500_000;

  // Frases comunes: si la contraseña aparece aquí, siempre cuenta como débil.
  const COMMON = new Set([
    'password', 'password1', 'password123', 'contraseña', 'contrasena', '123456', '12345678', '123456789',
    '1234567890', 'qwerty', 'qwertyuiop', 'qwerty123', 'abc123', 'iloveyou', 'admin', 'admin123', 'welcome',
    'bienvenido', 'letmein', 'monkey', 'dragon', 'football', 'futbol', 'campeon', '111111', '000000', '123123',
    'asdfgh', 'zxcvbn', 'hola123', 'secreto', 'miclave', 'clave123', 'españa', 'madrid', 'barcelona', 'google',
    'facebook', 'instagram', 'princesa', 'corazon', 'amor123', 'usuario', 'usuario123', 'cambiaesto', 'cambiame',
  ]);

  /** 0 sin contraseña · 1 débil · 2 aceptable · 3 buena · 4 fuerte */
  function scorePassword(pw) {
    const s = String(pw || '');
    if (!s) return 0;
    const lower = s.toLowerCase();
    if (COMMON.has(lower)) return 1;
    const hasLower = /[a-záéíóúüñ]/.test(s);
    const hasUpper = /[A-ZÁÉÍÓÚÜÑ]/.test(s);
    const hasDigit = /[0-9]/.test(s);
    const hasSymbol = /[^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ]/.test(s);
    const classes = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
    if (s.length < 6) return 1;
    if (s.length < 8) return 2;
    if (/^(.)\1+$/.test(s)) return 1; // "aaaaaaaa"
    if (/(0123|1234|abcd|qwer|asdf|zxcv)/i.test(lower) && s.length <= 9) return 2; // teclado / secuencia + corta
    if (classes === 1) return s.length >= 16 ? 2 : 1; // solo un tipo de carácter
    let score = 2;
    if (s.length >= 10 && classes >= 3) score = 3;
    if (s.length >= 16 && classes === 2) score = 3;
    if (s.length >= 14 && classes >= 3 && entropyBits(s) >= 70) score = 4;
    return score;
  }

  /** Estimación aproximada de entropía (bits) para puntuar con más criterio. */
  function entropyBits(s) {
    let pool = 0;
    if (/[a-z]/.test(s)) pool += 26;
    if (/[A-Z]/.test(s)) pool += 26;
    if (/[0-9]/.test(s)) pool += 10;
    if (/[^a-zA-Z0-9]/.test(s)) pool += 33;
    return s.length * Math.log2(Math.max(pool, 2));
  }

  /** Normaliza la segunda llave que entrega la API (64 hex = 32 bytes). */
  function normalizeServerKey(value) {
    const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return VPCrypto.isValidServerKey(key) ? key : '';
  }

  function createVaultActions(env) {
    const { storage, setAlarm, clearAlarm, randomId } = env;
    const cloud = env.cloud || null; // opcional: sincroniza con AsyncVault (lib/cloud.js)
    const now = () => (env.now ? env.now() : Date.now());
    // Estado de la sincronización con la nube (no se persiste).
    const sync = { remoteUpdatedAt: null, baseUpdatedAt: null, dirty: false, lastSync: 0, error: '' };
    let pushChain = Promise.resolve();

    // Estado en memoria del service worker.
    const mem = {
      key: null, // CryptoKey en memoria (rápida, no persistente)
      meta: null,
      lastActivity: 0,
      failCount: 0,
      cooldownUntil: 0,
      // Caché en memoria de la bóveda descifrada y del JSONB cifrado de la
      // sesión. Permite listar/guardar sin descifrar toda la bóveda cada vez.
      cache: null,
    };

    async function autoLockMs() {
      const st = await getSettings();
      const min = Number(st.autoLockMin) || 15;
      return Math.min(AUTOLOCK_MAX_MS, Math.max(1, min) * 60 * 1000);
    }

    async function keepMarkerPresent() {
      try {
        const got = await storage.getLocal(KEEP_SESSION_KEY);
        return !!(got && got[KEEP_SESSION_KEY]);
      } catch { return false; }
    }

    async function getSettings() {
      const { settings } = await storage.getLocal('settings');
      const next = Object.assign({ autoLockMin: 15, deleteAfterCopySec: 0, keepSignedIn: false }, settings || {});
      // «Mantener sesión» sobrevive al reinicio mediante el marcador local que
      // guarda la clave de sesión persistida: si existe, la opción sigue activa.
      if (await keepMarkerPresent()) next.keepSignedIn = true;
      // Campos retirados que pudieran quedar en instalaciones antiguas.
      delete next.locale;
      delete next.hidePasswords;
      return next;
    }

    async function isKeepSignedIn() {
      return !!(await getSettings()).keepSignedIn;
    }

    async function saveSettings(patch) {
      const cur = await getSettings();
      const next = Object.assign({}, cur, patch || {});
      next.autoLockMin = Math.min(15, Math.max(1, Math.round(Number(next.autoLockMin) || 15)));
      next.deleteAfterCopySec = Math.max(0, Math.min(120, Math.round(Number(next.deleteAfterCopySec) || 0)));
      next.keepSignedIn = !!next.keepSignedIn;
      delete next.locale;
      delete next.hidePasswords;
      // La API es la fuente de verdad también para los ajustes de la cuenta.
      if (!cloud) return { ok: false, error: 'La nube no está disponible.' };
      const acc = await cloud.account();
      if (!acc || !acc.signedIn) return { ok: false, error: 'Inicia sesión en AsyncVault para guardar los ajustes.' };
      if (!(await cloud.isConfigured())) return { ok: false, error: 'Configura la URL del servidor de AsyncVault.' };
      const saved = await cloud.putSettings(next);
      if (!saved.ok) {
        return { ok: false, error: saved.error || 'No se pudieron guardar los ajustes en AsyncVault.', offline: !!saved.offline };
      }
      const keepChanged = !!cur.keepSignedIn !== next.keepSignedIn;
      await storage.setLocal({ settings: next });
      if (keepChanged) {
        if (next.keepSignedIn) {
          const key = mem.key || await ensureKey();
          if (key) {
            mem.lastActivity = now();
            await persistSession(key);
          }
        } else {
          await storage.removeLocal(KEEP_SESSION_KEY);
          const key = mem.key || await ensureKey();
          if (key) {
            mem.lastActivity = now();
            await persistSession(key);
          }
        }
      }
      await touchActivity();
      return { ok: true, settings: next };
    }

    async function getMeta() {
      if (mem.meta) return mem.meta;
      const { meta } = await storage.getLocal('meta');
      mem.meta = meta || null;
      return mem.meta;
    }

    async function getVaultRaw() {
      const { vault } = await storage.getLocal('vault');
      return vault || null;
    }

    /* ---------- formato v4: una sección JSONB por tipo, campo a campo ----------
     * data = {
     *   version: 4,
     *   passwords|passkeys|notes|cards|contacts|documents: { "<id>": { f: { "<campo>": {iv,data} } } },
     *   folders: {iv,data} | null
     * }
     * - La sección determina el tipo: `type` no se guarda dentro de los campos.
     * - La papelera ya no es una colección aparte: `deletedAt` es un campo
     *   cifrado más dentro de la sección del elemento.
     * - `cardBrand`, `mimeType` y `fileSize` son derivados (se recalculan al
     *   descifrar) y tampoco se persisten.
     * - AAD: vaultpass:vault:v1:v4:<vaultId>:<seccion>:<id>:<campo>
     *   y vaultpass:vault:v1:v4:<vaultId>:folders.
     */
    const VAULT_V4_PREFIX = VAULT_AAD_PREFIX + ':v4';
    const TYPE_SECTIONS = {
      password: 'passwords',
      passkey: 'passkeys',
      note: 'notes',
      card: 'cards',
      contact: 'contacts',
      document: 'documents',
    };
    const SECTION_LIST = ['passwords', 'passkeys', 'notes', 'cards', 'contacts', 'documents'];
    const SECTION_TYPES = {};
    for (const [type, section] of Object.entries(TYPE_SECTIONS)) SECTION_TYPES[section] = type;
    const DERIVED_FIELDS = new Set(['id', 'type', 'cardBrand', 'mimeType', 'fileSize']);
    const PENDING_MAX_OPS = 80;

    function isV4Data(data) {
      return !!(data && typeof data === 'object' && !Array.isArray(data) && data.version === 4);
    }

    // Compatibilidad con el JSONB v3 anterior (se migra al leerlo).
    const VAULT_V3_PREFIX = VAULT_AAD_PREFIX + ':v3';

    function isV3Data(data) {
      return !!(data && typeof data === 'object' && !Array.isArray(data)
        && (data.version === 3 || (data.version === undefined && data.items && typeof data.items === 'object' && data.trash && typeof data.trash === 'object')));
    }

    function v3FieldAad(vaultId, collection, id, field) {
      return `${VAULT_V3_PREFIX}:${vaultId}:${collection}:${id}:${field}`;
    }

    function v3FoldersAad(vaultId) {
      return `${VAULT_V3_PREFIX}:${vaultId}:folders`;
    }

    function fieldAad(vaultId, section, id, field) {
      return `${VAULT_V4_PREFIX}:${vaultId}:${section}:${id}:${field}`;
    }

    function foldersAad(vaultId) {
      return `${VAULT_V4_PREFIX}:${vaultId}:folders`;
    }

    /** Campos con valor propio (los valores por defecto y derivados se omiten). */
    function serializableEntryFields(entry) {
      const out = {};
      for (const [key, value] of Object.entries(entry)) {
        if (DERIVED_FIELDS.has(key) || value === undefined || value === null) continue;
        if (typeof value === 'string') { if (value !== '') out[key] = value; }
        else if (typeof value === 'number') { if (value !== 0) out[key] = value; }
        else if (typeof value === 'boolean') { if (value) out[key] = value; }
      }
      return out;
    }

    function sameFolderList(a, b) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
      return true;
    }

    function cloneContainer(container) {
      return {
        items: (container && Array.isArray(container.items) ? container.items : []).map((e) => Object.assign({}, e)),
        trash: (container && Array.isArray(container.trash) ? container.trash : []).map((e) => Object.assign({}, e)),
        folders: container && Array.isArray(container.folders) ? container.folders.slice() : [],
      };
    }

    function shadowOfContainer(container) {
      const items = {}, trash = {};
      for (const entry of container.items) items[entry.id] = Object.assign({}, entry);
      for (const entry of container.trash) trash[entry.id] = Object.assign({}, entry);
      return { items, trash, folders: (container.folders || []).slice() };
    }

    function setCache(raw, container) {
      mem.cache = {
        id: raw.id,
        rev: raw.rev || 0,
        data: raw.data || null,
        container,
        shadow: shadowOfContainer(container),
      };
    }

    function emptyV4Data() {
      const out = { version: 4 };
      for (const section of SECTION_LIST) out[section] = {};
      out.folders = null;
      return out;
    }

    /**
     * Construye el JSONB v4 a partir de la bóveda descifrada reutilizando los
     * cifrados de los campos que no cambiaron. Devuelve también las rutas
     * (`patches`/`removes`) que el servidor debe aplicar con `jsonb_set`/#-.
     */
    async function buildV4Data(container, prevData, prevPlain, key, vaultId) {
      const prevV4 = isV4Data(prevData) ? prevData : null;
      const data = emptyV4Data();
      const patches = [];
      const removes = [];
      const prevPlainEntries = {};
      if (prevV4 && prevPlain) {
        for (const e of Object.values(prevPlain.items || {})) prevPlainEntries[e.id] = e;
        for (const e of Object.values(prevPlain.trash || {})) prevPlainEntries[e.id] = e;
      }
      const entries = [].concat(
        Array.isArray(container.items) ? container.items : [],
        Array.isArray(container.trash) ? container.trash : [],
      );
      for (const entry of entries) {
        const id = entry.id;
        if (!id) continue;
        const section = TYPE_SECTIONS[normalizeType(entry.type)];
        const prevMap = prevV4 && prevV4[section] && typeof prevV4[section] === 'object' ? prevV4[section] : {};
        const prevRec = prevV4 ? prevMap[id] : null;
        const prevFields = prevRec && prevRec.f && typeof prevRec.f === 'object' ? prevRec.f : {};
        const prevEntry = prevV4 ? (prevPlainEntries[id] || null) : null;
        const curFields = serializableEntryFields(entry);
        const nextFields = {};
        const changed = [];
        for (const [field, value] of Object.entries(curFields)) {
          if (prevFields[field] && prevEntry && Object.prototype.hasOwnProperty.call(prevEntry, field) && prevEntry[field] === value) {
            nextFields[field] = prevFields[field];
          } else {
            changed.push([field, value]);
          }
        }
        let encrypted = [];
        if (changed.length) {
          encrypted = await Promise.all(changed.map(async ([field, value]) => (
            [field, await VPCrypto.encrypt(value, key, fieldAad(vaultId, section, id, field))]
          )));
          for (const [field, cipher] of encrypted) nextFields[field] = cipher;
        }
        const removedFields = Object.keys(prevFields).filter((field) => !(field in nextFields));
        if (!prevRec || !prevEntry) {
          patches.push({ path: [section, id], value: { f: nextFields } });
        } else {
          for (const [field, cipher] of encrypted) {
            patches.push({ path: [section, id, 'f', field], value: cipher });
          }
          for (const field of removedFields) {
            removes.push([section, id, 'f', field]);
          }
        }
        data[section][id] = { f: nextFields };
      }
      for (const section of SECTION_LIST) {
        const prevMap = prevV4 && prevV4[section] && typeof prevV4[section] === 'object' ? prevV4[section] : {};
        for (const id of Object.keys(prevMap)) {
          if (!data[section][id]) removes.push([section, id]);
        }
      }
      const curFolders = Array.isArray(container.folders) ? container.folders.slice() : [];
      const prevFoldersCipher = prevV4 ? (prevV4.folders || null) : null;
      const prevFoldersPlain = prevV4 && prevPlain ? prevPlain.folders : null;
      if (prevFoldersCipher && sameFolderList(prevFoldersPlain, curFolders)) {
        data.folders = prevFoldersCipher;
      } else {
        data.folders = await VPCrypto.encrypt(curFolders, key, foldersAad(vaultId));
        patches.push({ path: ['folders'], value: data.folders });
      }
      return { data, patches, removes };
    }

    /** Descifra el JSONB v4. La sección de cada registro define su tipo. */
    async function decryptV4Data(data, key, vaultId) {
      const items = [];
      const trash = [];
      const jobs = [];
      for (const section of SECTION_LIST) {
        const map = data && data[section] && typeof data[section] === 'object' ? data[section] : {};
        for (const [id, rec] of Object.entries(map)) {
          const fields = rec && rec.f && typeof rec.f === 'object' ? rec.f : {};
          jobs.push((async () => {
            const raw = { id, type: SECTION_TYPES[section] };
            for (const [field, cipher] of Object.entries(fields)) {
              raw[field] = await VPCrypto.decrypt(cipher, key, fieldAad(vaultId, section, id, field));
            }
            const entry = cleanEntry(raw);
            if ((Number(entry.deletedAt) || 0) > 0) trash.push(entry);
            else items.push(entry);
          })());
        }
      }
      let folders = [];
      if (data && data.folders) {
        folders = await VPCrypto.decrypt(data.folders, key, foldersAad(vaultId));
        if (!Array.isArray(folders)) folders = [];
      }
      await Promise.all(jobs);
      return normalizeContainer({ items, trash, folders });
    }

    /** Descifra el JSONB v3 (solo para migrar bóvedas de dispositivos antiguos). */
    async function decryptV3Data(data, key, vaultId) {
      const decoded = { items: [], trash: [] };
      const jobs = [];
      for (const collection of ['items', 'trash']) {
        const map = data && data[collection] && typeof data[collection] === 'object' ? data[collection] : {};
        for (const [id, rec] of Object.entries(map)) {
          const fields = rec && rec.f && typeof rec.f === 'object' ? rec.f : {};
          const entry = { id };
          jobs.push((async () => {
            for (const [field, cipher] of Object.entries(fields)) {
              entry[field] = await VPCrypto.decrypt(cipher, key, v3FieldAad(vaultId, collection, id, field));
            }
          })());
          decoded[collection].push(entry);
        }
      }
      let folders = [];
      if (data && data.folders) {
        folders = await VPCrypto.decrypt(data.folders, key, v3FoldersAad(vaultId));
        if (!Array.isArray(folders)) folders = [];
      }
      await Promise.all(jobs);
      return normalizeContainer({ items: decoded.items, trash: decoded.trash, folders });
    }

    function cloneJson(value) {
      return JSON.parse(JSON.stringify(value));
    }

    function ensureSectionsV4(out) {
      out.version = 4;
      for (const section of SECTION_LIST) {
        if (!out[section] || typeof out[section] !== 'object' || Array.isArray(out[section])) out[section] = {};
      }
      if (!('folders' in out)) out.folders = null;
      delete out.items;
      delete out.trash;
    }

    /**
     * Aplica localmente los mismos `patches`/`removes` que recibe el servidor
     * (jsonb_set/#-) sobre un JSONB v4 (o v3 durante la compatibilidad). Sirve
     * para fusionar los campos que cambió otro dispositivo tras un 409.
     */
    function applyPatchToData(data, patches, removes) {
      const out = cloneJson(data && typeof data === 'object' && !Array.isArray(data) ? data : {});
      if (isV4Data(out)) {
        ensureSectionsV4(out);
      } else if (isV3Data(out)) {
        out.version = 3;
        out.items = out.items && typeof out.items === 'object' ? out.items : {};
        out.trash = out.trash && typeof out.trash === 'object' ? out.trash : {};
        if (!('folders' in out)) out.folders = null;
      } else {
        ensureSectionsV4(out);
      }
      for (const patch of patches || []) {
        const path = patch && Array.isArray(patch.path) ? patch.path : null;
        if (!path || !path.length) continue;
        let cur = out;
        for (let i = 0; i < path.length - 1; i++) {
          const key = String(path[i]);
          if (!cur[key] || typeof cur[key] !== 'object' || Array.isArray(cur[key])) cur[key] = {};
          cur = cur[key];
        }
        cur[String(path[path.length - 1])] = cloneJson(patch.value);
      }
      for (const path of removes || []) {
        if (!Array.isArray(path) || !path.length) continue;
        let cur = out;
        let ok = true;
        for (let i = 0; i < path.length - 1; i++) {
          const key = String(path[i]);
          if (!cur[key] || typeof cur[key] !== 'object' || Array.isArray(cur[key])) { ok = false; break; }
          cur = cur[key];
        }
        if (ok && cur && typeof cur === 'object') delete cur[String(path[path.length - 1])];
      }
      return out;
    }

    async function initialV4Data(key, vaultId) {
      const empty = normalizeContainer({ items: [], trash: [], folders: [] });
      const built = await buildV4Data(empty, null, null, key, vaultId);
      return built.data;
    }

    function b64TimestampMs(value) {
      if (!value) return 0;
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return parsed;
      const numeric = Number(value);
      return Number.isFinite(numeric) ? numeric : 0;
    }

    /** Convierte milisegundos al formato de `updated_at` del servidor (sin fracciones). */
    function isoFromMs(ms) {
      if (!ms) return null;
      const date = new Date(Number(ms));
      return Number.isFinite(date.getTime()) ? date.toISOString().replace(/\.\d{3}Z$/, 'Z') : null;
    }

    /**
     * Guarda la bóveda en la sesión y la envía a la API. Solo cifra los campos
     * que cambiaron respecto a la caché anterior y anota esas rutas en
     * `raw.pending` para que el PATCH envíe únicamente el campo modificado.
     */
    async function saveVault(input) {
      const raw = await getVaultRaw();
      if (!raw) return { ok: false, error: 'No hay datos de bóveda.' };
      // Formato v2: { version, items, trash, folders }. Se acepta también un
      // array (formato antiguo) para no romper llamadas ni bóvedas existentes.
      const data = normalizeContainer(input);
      const key = mem.key;
      if (!key) return { ok: false, locked: true, error: 'La bóveda está bloqueada.' };
      if (!cloud) return { ok: false, error: 'La nube no está disponible.' };
      const acc = await cloud.account();
      if (!acc || !acc.signedIn) return { ok: false, error: 'Inicia sesión en AsyncVault para guardar cambios.' };
      if (!(await cloud.isConfigured())) return { ok: false, error: 'Configura la URL del servidor de AsyncVault.' };
      const prevRaw = cloneJson(raw);
      const prevCache = mem.cache;
      const prevSync = { dirty: sync.dirty, remoteUpdatedAt: sync.remoteUpdatedAt, baseUpdatedAt: sync.baseUpdatedAt };
      const prevData = isV4Data(raw.data) ? raw.data : null;
      const cacheUsable = !!(prevData && mem.cache && mem.cache.id === raw.id && (mem.cache.rev || 0) === (raw.rev || 0));
      const built = await buildV4Data(
        data,
        prevData || emptyV4Data(),
        cacheUsable ? mem.cache.shadow : null,
        key,
        raw.id,
      );
      const changed = built.patches.length > 0 || built.removes.length > 0;
      raw.data = built.data;
      delete raw.blob;
      raw.rev = (raw.rev || 0) + 1;
      raw.updatedAt = now();
      raw.count = data.items.length;
      if (changed) {
        raw.dirty = true;
        if (cacheUsable && !raw.pendingFull) {
          if (!raw.pending) raw.pending = { patches: [], removes: [] };
          raw.pending.patches.push(...built.patches);
          raw.pending.removes.push(...built.removes);
          if (raw.pending.patches.length + raw.pending.removes.length > PENDING_MAX_OPS) {
            raw.pending = null;
            raw.pendingFull = true;
          }
        } else {
          raw.pending = null;
          raw.pendingFull = true;
        }
      }
      await storage.setLocal({ vault: raw });
      setCache(raw, cloneContainer(data));
      // La API es la fuente de verdad: cada cambio se envía al guardarlo y, si
      // falla, se revierte el estado en memoria/sesión para no divergir.
      if (changed || raw.dirty) {
        sync.dirty = true;
        const pushed = await pushNow();
        if (!pushed || !pushed.ok) {
          await storage.setLocal({ vault: prevRaw });
          mem.cache = prevCache;
          sync.dirty = prevSync.dirty;
          sync.remoteUpdatedAt = prevSync.remoteUpdatedAt;
          sync.baseUpdatedAt = prevSync.baseUpdatedAt;
          return { ok: false, error: (pushed && pushed.error) || 'No se pudo guardar en AsyncVault.', offline: !!(pushed && pushed.offline) };
        }
        if (pushed.locked) {
          return { ok: false, locked: true, error: 'La bóveda cambió en otro dispositivo. Vuelve a introducir tu contraseña maestra.' };
        }
        if (pushed.pulled) {
          return { ok: false, error: 'La bóveda se actualizó desde otro dispositivo. Vuelve a intentarlo.' };
        }
      }
      return { ok: true, raw };
    }

    /* ---------- sincronización con AsyncVault (la API solo ve texto cifrado) ---------- */
    function schedulePush() {
      if (!cloud || !mem.key) return;
      if (mem.pushTimer) clearTimeout(mem.pushTimer);
      // El temporizador se "desreferencia" para que los tests en Node no esperen por él.
      mem.pushTimer = setTimeout(() => { mem.pushTimer = null; pushNow(); }, 700);
      if (mem.pushTimer && typeof mem.pushTimer.unref === 'function') mem.pushTimer.unref();
    }

    /** Sube la bóveda cifrada al servidor si hay sesión de cuenta (serializado). */
    function pushNow({ force = false } = {}) {
      pushChain = pushChain.then(() => doPush({ force })).catch(() => ({ ok: false, error: 'No se pudo sincronizar.' }));
      return pushChain;
    }

    async function fetchRemoteState() {
      if (!cloud || !(await cloud.isConfigured())) return { ok: false, configured: false };
      const acc = await cloud.account();
      if (!acc.signedIn) return { ok: false, noAuth: true };
      const r = await cloud.getVault();
      if (!r.ok) return { ok: false, offline: !!r.offline, error: r.error, status: r.status };
      return { ok: true, exists: !!r.vault, updatedAt: r.vault ? r.vault.updated_at || null : null, vault: r.vault || null };
    }

    function mergePendingPatch(raw, built) {
      if (!raw.pending) raw.pending = { patches: [], removes: [] };
      raw.pending.patches.push(...built.patches);
      raw.pending.removes.push(...built.removes);
      if (raw.pending.patches.length + raw.pending.removes.length > PENDING_MAX_OPS) {
        raw.pending = null;
        raw.pendingFull = true;
      }
    }

    /**
     * Sube la bóveda de la sesión si hay cuenta conectada. Antes consulta la
     * versión remota: si cambió en otro dispositivo desde la última
     * sincronización y no hay cambios en la sesión, se trae primero. Si hay
     * cambios en la sesión y la remota no cambió, se aplica un PATCH con solo
     * los campos modificados.
     */
    async function doPush({ force = false } = {}) {
      if (!cloud) return { ok: false, error: 'La nube no está disponible.' };
      const acc = await cloud.account();
      if (!acc.signedIn) return { ok: false, error: 'Inicia sesión en AsyncVault para sincronizar.' };
      if (!(await cloud.isConfigured())) return { ok: false, error: 'Configura la URL del servidor de AsyncVault.' };
      const raw = await getVaultRaw();
      const meta = await getMeta();
      if (!raw || !meta) return { ok: false, error: 'No hay bóveda que sincronizar.' };
      // El servidor es la fuente de verdad: si el servidor aún no tiene bóveda
      // (o tiene otra), no hay PATCH posible; primero baja/subirá completa.
      const serverState = await fetchRemoteState();
      if (serverState.noAuth) return { ok: false, error: 'Inicia sesión en AsyncVault para sincronizar.' };
      if (!serverState.ok) {
        // Sin conexión para comprobar la versión: solo un PATCH con base conocida
        // puede intentarse sin GET previo.
        const canTryDirect = !force && !raw.pendingFull && !!(raw.pending && (raw.pending.patches.length || raw.pending.removes.length))
          && isV4Data(raw.data) && !!(sync.baseUpdatedAt || raw.remoteUpdatedAtIso || isoFromMs(raw.remoteUpdatedAt));
        if (!canTryDirect) return { ok: false, error: serverState.error || 'No se pudo consultar la nube.', offline: !!serverState.offline };
      }

      const hasPending = !!(raw.pending && (raw.pending.patches.length || raw.pending.removes.length));
      const knownBase = sync.baseUpdatedAt || raw.remoteUpdatedAtIso || isoFromMs(raw.remoteUpdatedAt);
      // Si ya hay una base conocida y solo hay parches de campos, se envía el
      // PATCH directamente sin descargar toda la bóveda antes.
      const canPatchDirect = !force && !raw.pendingFull && hasPending && isV4Data(raw.data) && !!knownBase;
      let remote = null;

      // Si ya se subió esta revisión (o se acaba de subir y quedó dirty por
      // un guardado en vuelo), no hay nada nuevo que enviar, salvo que cambie
      // un metadato como la pista o el nombre.
      const serverMeta = serverState.ok ? serverState.vault : null;
      const metaChanged = !!serverMeta && (
        String(serverMeta.hint || '') !== String(meta.hint || '') ||
        String(serverMeta.name || '') !== String(meta.name || '')
      );
      if (!force && !raw.dirty && !hasPending && !raw.pendingFull && !metaChanged) {
        return { ok: true, updatedAt: sync.remoteUpdatedAt || null };
      }

      // Si el servidor no tiene bóveda, no hay PATCH posible: se sube completa.
      const serverVault = serverState.ok ? serverState.vault : null;
      if (serverVault) {
        const remoteMs = b64TimestampMs(serverVault.updated_at);
        const localBase = Number(raw.remoteUpdatedAt) || 0;
        const remoteChanged = localBase ? remoteMs > localBase : true;
        if (remoteChanged) {
          if (!raw.dirty) {
            const pulled = await pullFromCloud();
            if (pulled.ok && pulled.changed) return { ok: true, pulled: true, locked: !!pulled.locked, updatedAt: sync.remoteUpdatedAt };
            if (!pulled.ok) return { ok: false, error: pulled.error, offline: pulled.offline };
            if (pulled.pushPending) sync.baseUpdatedAt = serverVault.updated_at || null;
          } else {
            // Hay cambios locales y la remota cambió: gana la copia local
            // (last-write-wins) y se sube completa, como antes.
            raw.pendingFull = true;
            sync.baseUpdatedAt = serverVault.updated_at || null;
            raw.remoteUpdatedAtIso = serverVault.updated_at || null;
          }
        }
      } else {
        raw.pendingFull = true;
      }
      const basePayload = {
        id: raw.id, kdf: raw.kdf || 'PBKDF2-SHA256', iterations: raw.iterations || VPCrypto.ITERATIONS,
        salt: raw.salt || meta.salt, verifier: meta.verifier, hint: meta.hint || '', name: meta.name || '',
        server_key: normalizeServerKey(raw.serverKey) || normalizeServerKey(meta.serverKey),
        count: raw.count || 0,
      };
      const sentRev = raw.rev || 0;
      const currentHasPending = !!(raw.pending && (raw.pending.patches.length || raw.pending.removes.length));
      const usePatch = !force && !raw.pendingFull && currentHasPending && isV4Data(raw.data)
        && (canPatchDirect || !!(remote && remote.exists));

      if (usePatch) {
        const sentPatches = raw.pending.patches.slice();
        const sentRemoves = raw.pending.removes.slice();
        const patchPayload = Object.assign({}, basePayload, { patches: sentPatches, removes: sentRemoves });
        const base = sync.baseUpdatedAt || (remote && remote.updatedAt) || knownBase;
        if (base) patchPayload.base_updated_at = base;
        let r = null;
        let conflictData = null;
        let pulledOnConflict = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          r = await cloud.patchVault(patchPayload);
          if (r.ok || r.status !== 409 || !r.body || !r.body.vault) break;
          const conflict = r.body.vault;
          sync.baseUpdatedAt = conflict.updated_at || null;
          if (conflict.updated_at) {
            raw.remoteUpdatedAt = b64TimestampMs(conflict.updated_at);
            raw.remoteUpdatedAtIso = conflict.updated_at;
          }
          if (conflict.id === raw.id && isV4Data(conflict.data)) {
            // Otro dispositivo cambió otros campos: nos quedamos con su JSONB y
            // reaplicamos solo nuestros parches sobre él (`jsonb_set` no toca el
            // resto). Así ambos cambios sobreviven y el estado local queda igual
            // al del servidor.
            conflictData = conflict.data;
            raw.data = applyPatchToData(conflictData, sentPatches, sentRemoves);
            patchPayload.base_updated_at = conflict.updated_at || base;
            continue;
          }
          // La bóveda remota es de otro formato/id: bajar para no pisarla.
          pulledOnConflict = await pullFromCloud();
          if (pulledOnConflict.ok && pulledOnConflict.changed) return { ok: true, pulled: true, locked: !!pulledOnConflict.locked, updatedAt: sync.remoteUpdatedAt };
          if (pulledOnConflict.ok && pulledOnConflict.pushPending) raw.pendingFull = true;
          else if (!pulledOnConflict.ok) return { ok: false, error: pulledOnConflict.error, offline: pulledOnConflict.offline };
          else return { ok: true, synced: true, updatedAt: sync.remoteUpdatedAt };
          break;
        }
        if (!r.ok && r.status === 409 && r.body && r.body.vault) {
          // Conflictos repetidos: se sube la copia local (ya fusionada) completa.
          raw.pendingFull = true;
        } else if (!r.ok && r.status === 404) {
          // El servidor no tiene bóveda JSONB todavía: subir completa.
          raw.pendingFull = true;
        } else if (r.ok) {
          const updatedAt = (r.data && r.data.updated_at) || sync.remoteUpdatedAt;
          sync.remoteUpdatedAt = updatedAt;
          sync.baseUpdatedAt = updatedAt;
          sync.error = '';
          sync.lastSync = now();
          const remoteMs = b64TimestampMs(updatedAt);
          const cur = await getVaultRaw();
          if (cur) {
            cur.remoteUpdatedAt = remoteMs;
            cur.remoteUpdatedAtIso = updatedAt || null;
            const sameRev = (cur.rev || 0) === sentRev;
            if (sameRev) {
              cur.dirty = false;
              cur.pending = null;
              cur.pendingFull = false;
              sync.dirty = false;
            } else {
              // Se guardó algo más mientras el PATCH estaba en vuelo: quitar
              // las operaciones ya enviadas y dejar las nuevas pendientes.
              if (cur.pending) {
                cur.pending.patches = cur.pending.patches.slice(sentPatches.length);
                cur.pending.removes = cur.pending.removes.slice(sentRemoves.length);
                if (!cur.pending.patches.length && !cur.pending.removes.length) cur.pending = null;
              }
              const stillDirty = !!cur.pending || !!cur.pendingFull;
              cur.dirty = stillDirty;
              sync.dirty = stillDirty;
            }
            if (conflictData && !cur.pendingFull) {
              // Fusionar la versión remota con TODOS los parches locales
              // (enviados y, si hubo guardados durante el vuelo, los nuevos).
              const allPatches = cur.pending ? sentPatches.concat(cur.pending.patches) : sentPatches;
              const allRemoves = cur.pending ? sentRemoves.concat(cur.pending.removes) : sentRemoves;
              cur.data = applyPatchToData(conflictData, allPatches, allRemoves);
              mem.cache = null;
            }
            await storage.setLocal({ vault: cur });
            if (cur.dirty) schedulePush();
          } else {
            sync.dirty = false;
          }
          return { ok: true, updatedAt: sync.remoteUpdatedAt, patched: true };
        } else if (!raw.pendingFull) {
          sync.error = r.error || 'No se pudo sincronizar.';
          return { ok: false, error: sync.error, offline: !!r.offline };
        }
      }

      // Subida completa (primera vez, migración de formato o cambios masivos).
      const payload = Object.assign({}, basePayload, { force: true });
      if (isV4Data(raw.data)) payload.data = raw.data;
      else if (isV3Data(raw.data)) payload.data = raw.data;
      else if (raw.blob) payload.blob = raw.blob;
      else payload.data = raw.data || emptyV4Data();
      // Control optimista estricto: si conocemos la versión remota, el servidor
      // rechaza con 409 si otro dispositivo guardó mientras tanto.
      if (sync.baseUpdatedAt && !force) payload.base_updated_at = sync.baseUpdatedAt;
      let r = await cloud.putVault(payload);
      if (!r.ok && r.status === 409 && r.body && r.body.vault) {
        // Otra sesión/dispositivo ya fijó una segunda llave distinta (p. ej.
        // migró la misma bóveda antigua a la vez): no insistimos con la
        // nuestra; bajamos la versión migrada y pedimos desbloquear de nuevo.
        const conflictKey = normalizeServerKey(r.body.vault.server_key);
        const sentKey = normalizeServerKey(payload.server_key);
        if (conflictKey && conflictKey !== sentKey) {
          const pulled = await pullFromCloud({ force: true });
          if (pulled.ok && pulled.changed) return { ok: true, pulled: true, locked: !!pulled.locked, updatedAt: sync.remoteUpdatedAt };
          return { ok: false, error: r.error || 'La segunda llave de la bóveda no coincide.' };
        }
        if (force) {
          delete payload.base_updated_at;
          r = await cloud.putVault(payload);
        } else {
          // Otro dispositivo guardó entre el GET y el PUT: gana el más nuevo.
          sync.baseUpdatedAt = r.body.vault.updated_at || null;
          const pulled = await pullFromCloud();
          if (pulled.ok && pulled.changed) return { ok: true, pulled: true, locked: !!pulled.locked, updatedAt: sync.remoteUpdatedAt };
          if (pulled.ok && pulled.pushPending) {
            // La base ya es la remota actual: reintentar la subida local una vez.
            const retryPayload = Object.assign({}, payload);
            if (sync.baseUpdatedAt) retryPayload.base_updated_at = sync.baseUpdatedAt;
            else delete retryPayload.base_updated_at;
            r = await cloud.putVault(retryPayload);
          } else {
            return pulled.ok ? { ok: true, synced: true, updatedAt: sync.remoteUpdatedAt } : { ok: false, error: pulled.error, offline: pulled.offline };
          }
        }
      }
      if (!r.ok) { sync.error = r.error || 'No se pudo sincronizar.'; return { ok: false, error: sync.error, offline: !!r.offline }; }
      sync.remoteUpdatedAt = r.data.updated_at || sync.remoteUpdatedAt;
      sync.baseUpdatedAt = sync.remoteUpdatedAt;
      sync.error = '';
      sync.lastSync = now();
      // Persistimos la versión del servidor y si quedó algún cambio local más
      // nuevo que el enviado (se guardó mientras el PUT estaba en vuelo).
      const remoteMs = b64TimestampMs(sync.remoteUpdatedAt);
      const cur = await getVaultRaw();
      if (cur) {
        const stillDirty = (cur.rev || 0) !== sentRev;
        cur.remoteUpdatedAt = remoteMs;
        cur.remoteUpdatedAtIso = sync.remoteUpdatedAt || null;
        cur.dirty = stillDirty;
        if (!stillDirty) { cur.pending = null; cur.pendingFull = false; }
        await storage.setLocal({ vault: cur });
        sync.dirty = stillDirty;
        if (stillDirty) schedulePush();
      } else {
        sync.dirty = false;
      }
      return { ok: true, updatedAt: sync.remoteUpdatedAt };
    }

    async function applyRemoteSettings(remoteSettings) {
      if (!remoteSettings || typeof remoteSettings !== 'object' || !Object.keys(remoteSettings).length) return;
      const next = Object.assign({ autoLockMin: 15, deleteAfterCopySec: 0, keepSignedIn: false }, remoteSettings);
      next.autoLockMin = Math.min(15, Math.max(1, Math.round(Number(next.autoLockMin) || 15)));
      next.deleteAfterCopySec = Math.max(0, Math.min(120, Math.round(Number(next.deleteAfterCopySec) || 0)));
      // Si la API trae una preferencia explícita manda (también al desactivarla
      // en otro dispositivo); si no la trae, el marcador local de este equipo
      // indica que «Mantener sesión» estaba activo.
      const explicitKeep = Object.prototype.hasOwnProperty.call(remoteSettings, 'keepSignedIn');
      if (explicitKeep) next.keepSignedIn = !!remoteSettings.keepSignedIn;
      else next.keepSignedIn = !!next.keepSignedIn || await keepMarkerPresent();
      delete next.locale;
      delete next.hidePasswords;
      await storage.setLocal({ settings: next });
      if (explicitKeep) {
        // Si la API desactiva «Mantener sesión» (o lo cambia) desde otro equipo,
        // la clave persistida de este equipo debe dejar de existir.
        if (next.keepSignedIn) {
          if (mem.key) { mem.lastActivity = now(); await persistSession(mem.key); }
        } else if (await keepMarkerPresent()) {
          await storage.removeLocal(KEEP_SESSION_KEY);
          if (mem.key) {
            mem.lastActivity = now();
            await persistSession(mem.key);
          }
        }
      }
    }

    /** Descarga la bóveda del servidor si es más nueva (o si no hay copia en sesión). Devuelve si cambió. */
    async function pullFromCloud({ force = false } = {}) {
      if (!cloud) return { ok: false, changed: false };
      const acc = await cloud.account();
      if (!acc.signedIn || !(await cloud.isConfigured())) return { ok: false, changed: false };
      const r = await cloud.getVault();
      if (!r.ok) { sync.error = r.error || 'No se pudo consultar la nube.'; return { ok: false, changed: false, error: sync.error, offline: !!r.offline, status: r.status }; }
      sync.error = '';
      // Las preferencias también viven en la API: al traer la bóveda aplicamos
      // las remotas sobre la sesión (el marcador local de «Mantener sesión» manda).
      await applyRemoteSettings(r.settings);
      const remote = r.vault;
      sync.remoteUpdatedAt = remote ? remote.updated_at || null : null;
      sync.baseUpdatedAt = sync.remoteUpdatedAt;
      if (!remote) {
        // La API es la fuente de verdad: si el servidor no tiene bóveda, no
        // debe quedar una copia de sesión de una bóveda ya borrada o de otra cuenta.
        const hadLocal = !!(await getVaultRaw()) || !!(await getMeta());
        await hardLock('remoto-borrado');
        mem.meta = null;
        sync.dirty = false;
        sync.remoteUpdatedAt = null;
        sync.baseUpdatedAt = null;
        await storage.removeLocal(['meta', 'vault']);
        return { ok: true, changed: hadLocal, deleted: hadLocal, locked: false, remoteUpdatedAt: null };
      }
      const remoteMs = remote.updated_at ? (Date.parse(remote.updated_at) || Number(remote.updated_at) || 0) : (Number(remote.updated_at) || 0);
      const local = await getVaultRaw();
      const localMeta = await getMeta();
      if (!force && local && localMeta && local.id === remote.id) {
        const localBase = Number(local.remoteUpdatedAt) || 0;
        // El servidor no tiene nada más nuevo que nuestra última sincronización.
        if (remoteMs <= localBase) {
          sync.dirty = !!local.dirty;
          return { ok: true, changed: false };
        }
        // Hay cambios locales pendientes: no los pisamos; `syncNow` los subirá.
        if (local.dirty) {
          sync.dirty = true;
          sync.baseUpdatedAt = remote.updated_at || null;
          return { ok: true, changed: false, pushPending: true };
        }
      }
      const serverKey = normalizeServerKey(remote.server_key);
      const meta = {
        id: remote.id, version: remote.version || 1, kdf: remote.kdf || 'PBKDF2-SHA256', iterations: remote.iterations || VPCrypto.ITERATIONS,
        salt: remote.salt, serverKey, verifier: remote.verifier, hint: remote.hint || '', name: remote.name || '', email: (acc.user && acc.user.email) || '',
        createdAt: remote.created_at ? Date.parse(remote.created_at) : now(),
      };
      const raw = {
        id: remote.id, salt: remote.salt, serverKey, kdf: meta.kdf, iterations: meta.iterations, verifier: remote.verifier,
        createdAt: meta.createdAt, updatedAt: remoteMs || now(), remoteUpdatedAt: remoteMs,
        remoteUpdatedAtIso: remote.updated_at || null,
        count: remote.count || 0, dirty: false, pending: null, pendingFull: false,
        rev: ((local && local.rev) || 0) + 1,
      };
      if (isV4Data(remote.data) || isV3Data(remote.data)) raw.data = remote.data;
      else raw.blob = remote.blob;
      await storage.setLocal({ meta, vault: raw });
      mem.meta = meta;
      mem.cache = null;
      sync.dirty = false;
      sync.lastSync = now();
      // Si la bóveda cambió debajo de nosotros con la clave en memoria, hay que volver a desbloquear.
      const locked = !!mem.key;
      if (mem.key) await hardLock('sincronizacion');
      return { ok: true, changed: true, locked };
    }

    async function syncNow() {
      if (!cloud) return { ok: true, configured: false };
      const acc = await cloud.account();
      if (!acc.signedIn) return { ok: false, error: 'Inicia sesión en AsyncVault para sincronizar.', noAuth: true };
      if (!(await cloud.isConfigured())) return { ok: false, error: 'Configura la URL del servidor de AsyncVault.' };
      const pulled = await pullFromCloud();
      if (!pulled.ok) return { ok: false, error: pulled.error, offline: pulled.offline, status: pulled.status };
      if (pulled.locked) return { ok: true, synced: true, locked: true, message: 'La bóveda se actualizó desde la nube. Vuelve a introducir tu contraseña maestra.' };
      const localRaw = await getVaultRaw();
      if (sync.dirty || (localRaw && localRaw.dirty)) {
        const pushed = await pushNow();
        if (!pushed.ok) return { ok: false, error: pushed.error, offline: pushed.offline };
        if (pushed.pulled) {
          return pushed.locked
            ? { ok: true, synced: true, locked: true, message: 'La bóveda se actualizó desde la nube. Vuelve a introducir tu contraseña maestra.' }
            : { ok: true, synced: true, remoteUpdatedAt: sync.remoteUpdatedAt, lastSync: sync.lastSync };
        }
      }
      return { ok: true, synced: true, remoteUpdatedAt: sync.remoteUpdatedAt, lastSync: sync.lastSync };
    }

    /**
     * Tras iniciar sesión en una cuenta: si el servidor no tiene bóveda y hay
     * una en la sesión, la sube; si el servidor tiene una, la descarga (y queda
     * bloqueada a la espera de la contraseña maestra).
     */
    async function linkCloud() {
      if (!cloud) return { ok: false, error: 'La nube no está disponible.' };
      if (!(await cloud.isConfigured())) return { ok: false, error: 'Configura la URL del servidor de AsyncVault.' };
      const acc = await cloud.account();
      if (!acc.signedIn) return { ok: false, error: 'Inicia sesión en AsyncVault para sincronizar.' };
      const r = await cloud.getVault();
      if (!r.ok) return { ok: false, error: r.error || 'No se pudo consultar la nube.', offline: !!r.offline };
      await applyRemoteSettings(r.settings);
      const remote = r.vault;
      const local = await getVaultRaw();
      if (remote) {
        // Si es la misma bóveda y no hay cambios pendientes, no toca nada.
        const localMeta = await getMeta();
        if (local && localMeta && local.id === remote.id) {
          sync.baseUpdatedAt = remote.updated_at || null;
          if (local.dirty || sync.dirty) {
            const pushed = await pushNow();
            return pushed.ok ? Object.assign({ ok: true, pushed: true }, pushed) : pushed;
          }
          const pulled = await pullFromCloud();
          return pulled.ok ? { ok: true, pulled: true, changed: pulled.changed, locked: !!pulled.locked } : pulled;
        }
        const pulled = await pullFromCloud();
        return pulled.ok ? { ok: true, pulled: true, changed: pulled.changed, locked: !!pulled.locked } : pulled;
      }
      // Cuenta sin bóveda en el servidor: no resucitamos copias de sesión viejas.
      await hardLock('remoto-borrado');
      mem.meta = null;
      sync.dirty = false;
      sync.remoteUpdatedAt = null;
      sync.baseUpdatedAt = null;
      await storage.removeLocal(['meta', 'vault']);
      return { ok: true, empty: true };
    }

    function syncStatus() {
      return { remoteUpdatedAt: sync.remoteUpdatedAt, dirty: sync.dirty, lastSync: sync.lastSync, error: sync.error };
    }

    async function decryptVault() {
      const key = await ensureKey();
      if (!key) return { ok: false, locked: true, error: 'La bóveda está bloqueada.' };
      const raw = await getVaultRaw();
      if (!raw) return { ok: false, error: 'No hay datos de bóveda.' };
      if (mem.cache && mem.cache.id === raw.id && (mem.cache.rev || 0) === (raw.rev || 0)) {
        // Trabajamos sobre una copia: si el guardado en la API falla, la caché
        // original queda intacta para hacer rollback.
        const container = cloneContainer(mem.cache.container);
        // Purga automática: cualquier elemento con más de 30 días en la papelera
        // desaparece en cuanto se accede a la bóveda.
        const purged = purgeExpiredFrom(container, now());
        if (purged) {
          const saved = await saveVault(container);
          if (!saved.ok) return saved;
        }
        return { ok: true, items: container.items, trash: container.trash, folders: container.folders, purged };
      }
      try {
        let container;
        if (isV4Data(raw.data)) {
          container = await decryptV4Data(raw.data, key, raw.id);
          const purged = purgeExpiredFrom(container, now());
          // Si se purgó algo, guardar antes de cachear para que se generen los
          // removes del JSONB remoto; si no, basta con cachear lo descifrado.
          if (purged) {
            const saved = await saveVault(container);
            if (!saved.ok) return saved;
          } else {
            setCache(raw, cloneContainer(container));
          }
          return { ok: true, items: container.items, trash: container.trash, folders: container.folders, purged };
        }
        if (isV3Data(raw.data) || raw.blob) {
          // Bóvedas de versiones anteriores (JSONB v3 o blob v2): se descifran
          // una vez con su AAD antiguo y se migran al JSONB v4 por secciones,
          // cifrando todo de nuevo con el AAD v4.
          if (isV3Data(raw.data)) {
            container = await decryptV3Data(raw.data, key, raw.id);
          } else {
            const decrypted = await VPCrypto.decrypt(raw.blob, key, VAULT_AAD_PREFIX + ':' + raw.id);
            container = normalizeContainer(decrypted);
          }
          const purged = purgeExpiredFrom(container, now());
          const prevRaw = cloneJson(raw);
          const prevCache = mem.cache;
          const prevSync = { dirty: sync.dirty, remoteUpdatedAt: sync.remoteUpdatedAt, baseUpdatedAt: sync.baseUpdatedAt };
          const built = await buildV4Data(container, null, null, key, raw.id);
          raw.data = built.data;
          delete raw.blob;
          raw.rev = (raw.rev || 0) + 1;
          raw.updatedAt = now();
          raw.count = container.items.length;
          raw.dirty = true;
          raw.pending = null;
          raw.pendingFull = true; // migración: subir la bóveda v4 completa
          await storage.setLocal({ vault: raw });
          setCache(raw, cloneContainer(container));
          if (cloud) {
            sync.dirty = true;
            const pushed = await pushNow();
            if (!pushed || !pushed.ok) {
              await storage.setLocal({ vault: prevRaw });
              mem.cache = prevCache;
              sync.dirty = prevSync.dirty;
              sync.remoteUpdatedAt = prevSync.remoteUpdatedAt;
              sync.baseUpdatedAt = prevSync.baseUpdatedAt;
              return { ok: false, error: (pushed && pushed.error) || 'No se pudo migrar la bóveda en AsyncVault.', offline: !!(pushed && pushed.offline) };
            }
            if (pushed.locked || pushed.pulled) {
              return { ok: false, locked: !!pushed.locked, error: 'La bóveda cambió en AsyncVault mientras se migraba. Vuelve a introducir tu contraseña maestra.' };
            }
          }
          return { ok: true, items: container.items, trash: container.trash, folders: container.folders, purged };
        }
        return { ok: false, error: 'No hay datos de bóveda.' };
      } catch {
        await hardLock();
        return { ok: false, locked: true, error: 'No se pudo descifrar la bóveda.' };
      }
    }

    /* ---------- sesión ---------- */
    async function ensureKey() {
      const keep = await isKeepSignedIn();
      if (mem.key) {
        if (!keep && now() - mem.lastActivity > (await autoLockMs())) {
          await hardLock('inactividad');
          mem.autoLocked = true;
          return null;
        }
        return mem.key;
      }
      let sess = await storage.getSession();
      let fromPersistent = false;
      if (!sess && keep) {
        const raw = await storage.getLocal(KEEP_SESSION_KEY);
        if (raw && raw[KEEP_SESSION_KEY]) { sess = raw[KEEP_SESSION_KEY]; fromPersistent = true; }
      }
      const meta = await getMeta();
      if (!sess || !meta || sess.metaId !== meta.id || !sess.keyJwk) return null;
      // Si la bóveda cambió de llave/verificador (p. ej. al activar la segunda
      // llave), la clave persistida de este equipo ya no sirve.
      if (sess.verifier && meta.verifier && sess.verifier !== meta.verifier) {
        await storage.removeLocal([KEEP_SESSION_KEY]);
        await storage.clearSession();
        return null;
      }
      if (!keep && now() - sess.lastActivity > (await autoLockMs())) {
        await hardLock('inactividad');
        mem.autoLocked = true;
        return null;
      }
      mem.key = await crypto.subtle.importKey('jwk', sess.keyJwk, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
      mem.lastActivity = keep ? now() : sess.lastActivity;
      mem.alarmAt = 0;
      if (keep && !fromPersistent) await persistSession(mem.key);
      return mem.key;
    }

    async function persistSession(key) {
      const jwk = await crypto.subtle.exportKey('jwk', key);
      const meta = await getMeta();
      const data = { metaId: meta.id, keyJwk: jwk, verifier: meta.verifier || '', lastActivity: mem.lastActivity, createdAt: now() };
      await storage.setSession(data);
      if (await isKeepSignedIn()) {
        // «Mantener sesión»: conserva la clave de sesión en este dispositivo para
        // no bloquear por inactividad ni al reabrir el navegador. Se borra al
        // pulsar Bloquear, al desactivar la opción o al borrar la bóveda.
        await storage.setLocal({ [KEEP_SESSION_KEY]: data });
        mem.alarmAt = 0;
        await clearAlarm(ALARM);
      } else {
        await storage.removeLocal(KEEP_SESSION_KEY);
        mem.alarmAt = now() + (await autoLockMs());
        await setAlarm(ALARM, mem.alarmAt);
      }
    }

    async function touchActivity() {
      if (!mem.key) return;
      const t = now();
      if (await isKeepSignedIn()) {
        mem.lastActivity = t;
        return;
      }
      // Evita escribir en storage.session y recrear la alarma en cada mensaje.
      if (t - mem.lastActivity < 1000 && mem.alarmAt && mem.alarmAt > t) return;
      mem.lastActivity = t;
      const meta = await getMeta();
      await storage.setSession({ metaId: meta.id, keyJwk: await crypto.subtle.exportKey('jwk', mem.key), verifier: meta.verifier || '', lastActivity: mem.lastActivity, createdAt: now() });
      mem.alarmAt = t + (await autoLockMs());
      await setAlarm(ALARM, mem.alarmAt);
    }

    /** Borra la clave de memoria, de sesión y la persistida por «Mantener sesión». */
    async function hardLock(reason) {
      mem.key = null;
      mem.cache = null;
      mem.lastActivity = 0;
      mem.alarmAt = 0;
      await storage.clearSession();
      await storage.removeLocal([KEEP_SESSION_KEY]);
      await clearAlarm(ALARM);
      return { ok: true, locked: true, reason: reason || 'manual' };
    }

    async function lock(reason) {
      const why = reason || 'manual';
      await hardLock(why);
      if (why === 'logout') {
        // Cerrar sesión descarta también los metadatos en memoria, la sesión y
        // el estado de sincronización: la próxima sesión parte de la API.
        mem.meta = null;
        mem.failCount = 0;
        mem.cooldownUntil = 0;
        sync.dirty = false;
        sync.remoteUpdatedAt = null;
        sync.baseUpdatedAt = null;
        sync.lastSync = 0;
        sync.error = '';
        await storage.removeLocal(['meta', 'vault']);
      }
      return { ok: true, locked: true };
    }

    async function status() {
      const meta = await getMeta();
      const cooldownUntil = mem.cooldownUntil > now() ? mem.cooldownUntil : 0;
      if (!meta) return { ok: true, configured: false, unlocked: false, cooldownUntil };
      const key = await ensureKey();
      // ensureKey bloquea por inactividad si venció: mem.autoLocked lo refleja una sola vez.
      const lockedNow = !key && !!mem.autoLocked;
      mem.autoLocked = false;
      let cloudInfo;
      if (cloud) {
        const acc = await cloud.account();
        cloudInfo = { signedIn: !!acc.signedIn, configured: await cloud.isConfigured(), url: await cloud.getBase(), user: acc.user || null, dirty: sync.dirty, lastSync: sync.lastSync, error: sync.error };
      }
      const st = await getSettings();
      return {
        ok: true, configured: true, unlocked: !!key, cooldownUntil, lockedNow,
        name: meta.name || '', email: meta.email || '', autoLockMin: st.autoLockMin, keepSignedIn: !!st.keepSignedIn,
        cloud: cloudInfo,
      };
    }

    /* ---------- configuración / desbloqueo ---------- */
    async function setup({ name, email, passphrase, hint }) {
      if (await getMeta()) return { ok: false, error: 'La bóveda ya está configurada.' };
      const pw = String(passphrase || '');
      if (pw.length < 10) return { ok: false, error: 'La contraseña maestra debe tener al menos 10 caracteres.' };
      // Sin cuenta de AsyncVault no se crea bóveda: la fuente de verdad es la API.
      if (cloud) {
        const acc = await cloud.account();
        if (!acc || !acc.signedIn) return { ok: false, error: 'Inicia sesión en AsyncVault para crear tu bóveda.' };
        if (!(await cloud.isConfigured())) return { ok: false, error: 'Configura la URL del servidor de AsyncVault.' };
      }
      const salt = VPCrypto.hex(VPCrypto.randomBytes(16));
      // Segunda llave aleatoria de esta bóveda: se guarda en la API y se
      // combina con la derivada de la maestra para obtener la clave final.
      const serverKey = VPCrypto.generateServerKey();
      const key = await VPCrypto.deriveVaultKey(pw, salt, VPCrypto.ITERATIONS, serverKey);
      const meta = {
        id: randomId(), version: 4, kdf: 'PBKDF2-SHA256', iterations: VPCrypto.ITERATIONS, salt, serverKey,
        verifier: await VPCrypto.makeVerifier(key),
        hint: String(hint || '').trim().slice(0, 80),
        name: String(name || '').trim().slice(0, 60), email: String(email || '').trim().slice(0, 120),
        createdAt: now(),
      };
      mem.meta = meta;
      mem.key = key;
      mem.lastActivity = now();
      mem.failCount = 0; mem.cooldownUntil = 0;
      const raw = {
        id: meta.id, salt, serverKey, createdAt: now(), updatedAt: now(), count: 0, rev: 1,
        data: await initialV4Data(key, meta.id), dirty: false, pending: null, pendingFull: false,
      };
      await storage.setLocal({ meta, vault: raw });
      setCache(raw, normalizeContainer({ items: [], trash: [], folders: [] }));
      await persistSession(key);
      let cloudRes;
      if (cloud) {
        sync.dirty = true;
        cloudRes = await pushNow({ force: true });
        if (!cloudRes || !cloudRes.ok) {
          // No dejamos una bóveda huérfana en memoria si la API no la guardó.
          await hardLock('setup');
          mem.meta = null;
          mem.cache = null;
          await storage.removeLocal(['meta', 'vault']);
          return { ok: false, error: (cloudRes && cloudRes.error) || 'No se pudo guardar la bóveda en AsyncVault.' };
        }
      }
      return { ok: true, meta: { name: meta.name, email: meta.email }, cloud: cloudRes ? { synced: !!cloudRes.ok, pulled: !!cloudRes.pulled, error: cloudRes.error || '' } : undefined };
    }

    async function decryptRawWithKey(raw, key) {
      if (!raw) return null;
      if (isV4Data(raw.data)) return decryptV4Data(raw.data, key, raw.id);
      if (isV3Data(raw.data)) return decryptV3Data(raw.data, key, raw.id);
      if (raw.blob) return normalizeContainer(await VPCrypto.decrypt(raw.blob, key, VAULT_AAD_PREFIX + ':' + raw.id));
      return normalizeContainer({ items: [], trash: [], folders: [] });
    }

    /**
     * Bóvedas anteriores sin segunda llave: al desbloquear con la maestra se
     * genera una llave aleatoria, se combina con la derivada y se recifra la
     * bóveda completa. Si la API no confirma, se revierte y la sesión sigue
     * funcionando con el esquema anterior (se reintenta al siguiente desbloqueo).
     */
    async function upgradeLegacyVault(meta, legacyKey) {
      const raw = await getVaultRaw();
      if (!raw) return { ok: true, key: legacyKey };
      let container;
      try { container = await decryptRawWithKey(raw, legacyKey); }
      catch { return { ok: true, key: legacyKey, error: 'No se pudo leer la bóveda para activar la segunda llave.' }; }
      const serverKey = VPCrypto.generateServerKey();
      const newKey = await VPCrypto.combineKey(legacyKey, serverKey);
      const newVerifier = await VPCrypto.makeVerifier(newKey);
      const built = await buildV4Data(container, null, null, newKey, raw.id);
      const prevMeta = meta ? cloneJson(meta) : null;
      const prevRaw = cloneJson(raw);
      const prevCache = mem.cache;
      const prevSync = { dirty: sync.dirty, remoteUpdatedAt: sync.remoteUpdatedAt, baseUpdatedAt: sync.baseUpdatedAt, lastSync: sync.lastSync, error: sync.error };
      const iterations = meta.iterations || raw.iterations || VPCrypto.ITERATIONS;
      const newMeta = Object.assign({}, meta, { serverKey, verifier: newVerifier, version: 4, kdf: meta.kdf || 'PBKDF2-SHA256', iterations });
      const newRaw = Object.assign({}, raw, {
        serverKey, verifier: newVerifier, salt: meta.salt, kdf: newMeta.kdf, iterations,
        data: built.data, version: 4, rev: (raw.rev || 0) + 1, updatedAt: now(), count: container.items.length,
        dirty: true, pending: null, pendingFull: true,
      });
      delete newRaw.blob;
      mem.meta = newMeta;
      mem.key = newKey;
      sync.dirty = true;
      await storage.setLocal({ meta: newMeta, vault: newRaw });
      setCache(newRaw, cloneContainer(container));
      const pushed = cloud ? await pushNow() : { ok: false, error: 'La nube no está disponible.' };
      if (pushed && pushed.ok && !pushed.locked && !pushed.pulled) return { ok: true, key: newKey, migrated: true };
      if (pushed && (pushed.locked || pushed.pulled)) {
        // La bóveda cambió en la API o se volvió a bloquear: no pisamos la copia remota.
        await hardLock('migracion');
        return { ok: false, locked: true, error: 'La bóveda cambió en AsyncVault mientras se activaba la segunda llave. Vuelve a introducir tu contraseña maestra.' };
      }
      // Sin conexión/error: restauramos el estado anterior y seguimos con la llave derivada clásica.
      mem.meta = prevMeta;
      mem.key = legacyKey;
      mem.cache = prevCache;
      Object.assign(sync, prevSync);
      await storage.setLocal({ meta: prevMeta, vault: prevRaw });
      return { ok: true, key: legacyKey, error: (pushed && pushed.error) || '' };
    }

    async function unlock(passphrase) {
      const meta = await getMeta();
      if (!meta) return { ok: false, error: 'Todavía no hay ninguna bóveda configurada.' };
      const t = now();
      if (mem.cooldownUntil > t) {
        return { ok: false, error: `Demasiados intentos fallidos. Espera ${Math.ceil((mem.cooldownUntil - t) / 1000)} s.`, cooldownUntil: mem.cooldownUntil };
      }
      mem.cooldownUntil = 0;
      const serverKey = normalizeServerKey(meta.serverKey);
      const masterKey = await VPCrypto.deriveKey(passphrase, meta.salt, meta.iterations || VPCrypto.ITERATIONS);
      const key = serverKey ? await VPCrypto.combineKey(masterKey, serverKey) : masterKey;
      const ok = await VPCrypto.verify(key, meta.verifier);
      if (!ok) {
        mem.failCount += 1;
        if (mem.failCount >= MAX_FAILS) {
          // Pausa tras demasiados fallos seguidos; una maestra correcta durante la pausa no entra.
          mem.cooldownUntil = t + COOLDOWN_MS;
          mem.failCount = 0;
          return { ok: false, error: `Demasiados intentos fallidos. Espera ${Math.ceil(COOLDOWN_MS / 1000)} s.`, cooldownUntil: mem.cooldownUntil };
        }
        return { ok: false, error: 'Contraseña maestra incorrecta.' };
      }
      mem.key = key;
      mem.lastActivity = t;
      mem.failCount = 0; mem.cooldownUntil = 0;
      let finalKey = key;
      if (!serverKey) {
        const upgraded = await upgradeLegacyVault(meta, key);
        if (!upgraded.ok) return upgraded;
        finalKey = upgraded.key || key;
        mem.key = finalKey;
      }
      await persistSession(finalKey);
      return { ok: true, meta: { name: meta.name || '', email: meta.email || '' } };
    }

    async function checkInactivity() {
      if (await isKeepSignedIn()) {
        // Con «Mantener sesión» no se bloquea por inactividad.
        if (mem.key) mem.lastActivity = now();
        return false;
      }
      const key = await ensureKey(); // ensureKey aplica el bloqueo si venció
      if (!key) return !!mem.autoLocked;
      const left = (await autoLockMs()) - (now() - mem.lastActivity);
      if (left <= 0) { await hardLock('inactividad'); return true; }
      await setAlarm(ALARM, now() + left);
      return false;
    }

    /* ---------- entradas ---------- */
    function normalizeHost(host) {
      return String(host || '').toLowerCase().replace(/^www\./, '').trim();
    }

    // Host de URL: la lógica vive en util.js para que todas las vistas coincidan.
    const hostFromUrl = VP.hostFromUrl;

    function normalizeType(type) {
      return ENTRY_TYPES.includes(type) ? type : 'password';
    }

    function normalizeFolderName(name) {
      return String(name == null ? '' : name).trim().slice(0, 40);
    }

    function normalizeFolderList(list) {
      const seen = new Map();
      for (const raw of list || []) {
        const name = normalizeFolderName(raw && typeof raw === 'object' ? raw.name : raw);
        if (!name) continue;
        const key = name.toLocaleLowerCase('es');
        if (!seen.has(key)) seen.set(key, name);
      }
      return [...seen.values()].sort((a, b) => a.localeCompare(b, 'es'));
    }

    function cardBrandOf(digits) {
      const n = String(digits || '');
      if (/^4/.test(n)) return 'Visa';
      if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(n)) return 'Mastercard';
      if (/^3[47]/.test(n)) return 'Amex';
      if (/^6(011|5)/.test(n)) return 'Discover';
      return n ? 'Otra' : '';
    }

    /** Luhn: la misma verificación que hace la validación de importación. */
    function luhnValid(value) {
      const digits = String(value || '').replace(/\D/g, '');
      if (!digits) return false;
      let sum = 0;
      let double = false;
      for (let i = digits.length - 1; i >= 0; i--) {
        let n = digits.charCodeAt(i) - 48;
        if (double) { n *= 2; if (n > 9) n -= 9; }
        sum += n;
        double = !double;
      }
      return sum % 10 === 0;
    }

    function isValidFileData(s) {
      return /^data:[\w.+-]+\/[\w.+-]+(?:;[^,;]+)*;base64,[A-Za-z0-9+/=]+$/.test(String(s || ''));
    }

    function cleanEntry(e) {
      const t = now();
      const type = normalizeType(e.type);
      const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
      const out = {
        id: e.id || randomId(),
        type,
        title: str(e.title, 120),
        folder: normalizeFolderName(e.folder),
        favorite: !!e.favorite,
        notes: '',
        favicon: typeof e.favicon === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/i.test(e.favicon) && e.favicon.length < 60000 ? e.favicon : '',
        createdAt: Number(e.createdAt) || t,
        updatedAt: Number(e.updatedAt) || t,
        lastUsedAt: Number(e.lastUsedAt) || 0,
        copyCount: Number(e.copyCount) || 0,
        useCount: Number(e.useCount) || 0,
        deletedAt: Number(e.deletedAt) || 0,
        url: '',
        host: '',
        username: '',
        password: '',
        rpId: '',
        credentialId: '',
        publicKey: '',
        privateKey: '',
        cardholder: '',
        cardNumber: '',
        cardBrand: '',
        expMonth: '',
        expYear: '',
        cvv: '',
        contactName: '',
        email: '',
        phone: '',
        address: '',
        company: '',
        documentType: '',
        documentNumber: '',
        documentHolder: '',
        documentExpiry: '',
        documentIssuer: '',
        fileName: '',
        mimeType: '',
        fileData: '',
        fileSize: 0,
      };

      if (type === 'password') {
        out.url = str(e.url, 500);
        out.host = normalizeHost(e.host || '');
        out.username = str(e.username, 200);
        out.password = String(e.password == null ? '' : e.password);
        out.notes = String(e.notes == null ? '' : e.notes).slice(0, 4000);
        // Dominio desde la URL o el título si no venía. Si la URL es una IP o
        // localhost con puerto (p. ej. http://127.0.0.1:8080), se conserva el
        // puerto en el host: si no, todos los sitios locales colisionarían.
        if (!out.host && out.url) out.host = hostFromUrl(out.url);
        if (!out.host && out.title) out.host = normalizeHost(VP.hostnameOf('https://' + out.title));
        if (!out.url && out.host) out.url = 'https://' + out.host;
        if (!out.title) out.title = str(VP.baseName(out.host) || out.host || 'Sin título', 120);
      } else if (type === 'passkey') {
        out.url = str(e.url, 500);
        const rp = normalizeHost(e.rpId || '');
        out.host = normalizeHost(e.host || '') || rp;
        if (!out.host && out.url) out.host = hostFromUrl(out.url);
        if (!out.host && out.title) out.host = normalizeHost(VP.hostnameOf('https://' + out.title));
        out.rpId = out.host || rp;
        if (!out.url && out.host) out.url = 'https://' + out.host;
        out.username = str(e.username, 200);
        out.credentialId = str(e.credentialId, 2048);
        out.publicKey = str(e.publicKey, 8192);
        out.privateKey = String(e.privateKey == null ? '' : e.privateKey).slice(0, 16384);
        out.notes = String(e.notes == null ? '' : e.notes).slice(0, 4000);
        if (!out.title) out.title = str(VP.baseName(out.host) || out.rpId || out.username || 'Passkey', 120);
      } else if (type === 'note') {
        out.notes = String(e.notes == null ? '' : e.notes).slice(0, 20000);
        if (!out.title) out.title = 'Nota segura';
      } else if (type === 'card') {
        out.cardholder = str(e.cardholder, 120);
        out.cardNumber = String(e.cardNumber == null ? '' : e.cardNumber).replace(/\D/g, '').slice(0, 24);
        out.cardBrand = cardBrandOf(out.cardNumber);
        out.expMonth = String(e.expMonth == null ? '' : e.expMonth).replace(/\D/g, '').slice(0, 2);
        out.expYear = String(e.expYear == null ? '' : e.expYear).replace(/\D/g, '').slice(0, 4);
        out.cvv = String(e.cvv == null ? '' : e.cvv).replace(/\D/g, '').slice(0, 4);
        out.notes = String(e.notes == null ? '' : e.notes).slice(0, 4000);
        if (!out.title) out.title = str(out.cardBrand && out.cardNumber ? `${out.cardBrand} •••• ${out.cardNumber.slice(-4)}` : 'Tarjeta', 120);
      } else if (type === 'contact') {
        out.contactName = str(e.contactName, 120);
        out.email = str(e.email, 200);
        out.phone = str(e.phone, 60);
        out.address = str(e.address, 300);
        out.company = str(e.company, 120);
        out.notes = String(e.notes == null ? '' : e.notes).slice(0, 4000);
        if (!out.title) out.title = str(out.contactName || out.email || out.phone || 'Contacto', 120);
      } else if (type === 'document') {
        out.documentType = str(e.documentType, 40);
        out.documentNumber = str(e.documentNumber, 100);
        out.documentHolder = str(e.documentHolder, 120);
        out.documentExpiry = str(e.documentExpiry, 20);
        out.documentIssuer = str(e.documentIssuer, 120);
        out.fileName = str(e.fileName, 200);
        const rawFile = typeof e.fileData === 'string' ? e.fileData.trim() : '';
        const validFile = isValidFileData(rawFile) && rawFile.length <= DOC_MAX_DATA_URL;
        out.fileData = validFile ? rawFile : '';
        if (out.fileData) {
          const comma = out.fileData.indexOf(',');
          const meta = out.fileData.slice(5, comma);
          out.mimeType = str(e.mimeType || meta.split(';')[0], 120);
          const b64 = out.fileData.slice(comma + 1);
          out.fileSize = Number(e.fileSize) > 0 ? Math.round(Number(e.fileSize)) : Math.max(0, Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0));
        } else {
          out.mimeType = '';
          out.fileSize = 0;
        }
        out.notes = String(e.notes == null ? '' : e.notes).slice(0, 4000);
        if (!out.title) out.title = str(out.fileName || out.documentNumber || 'Documento', 120);
      }
      return out;
    }

    /** Normaliza el contenido descifrado (array antiguo o contenedor v2). */
    function normalizeContainer(payload) {
      let itemsRaw = [];
      let trashRaw = [];
      let foldersRaw = [];
      if (Array.isArray(payload)) {
        itemsRaw = payload;
      } else if (payload && typeof payload === 'object') {
        itemsRaw = Array.isArray(payload.items) ? payload.items : (Array.isArray(payload.entries) ? payload.entries : []);
        trashRaw = Array.isArray(payload.trash) ? payload.trash : [];
        foldersRaw = Array.isArray(payload.folders) ? payload.folders : [];
      }
      const items = [];
      const seen = new Set();
      for (const raw of itemsRaw) {
        if (!raw || typeof raw !== 'object') continue;
        const c = cleanEntry(Object.assign({}, raw, { deletedAt: 0 }));
        if (seen.has(c.id)) c.id = randomId();
        seen.add(c.id);
        items.push(c);
      }
      const trash = [];
      for (const raw of trashRaw) {
        if (!raw || typeof raw !== 'object') continue;
        const c = cleanEntry(raw);
        if (!c.deletedAt) c.deletedAt = now();
        if (seen.has(c.id)) c.id = randomId();
        seen.add(c.id);
        trash.push(c);
      }
      const folders = normalizeFolderList(foldersRaw.concat(items.map((e) => e.folder), trash.map((e) => e.folder)));
      return { version: 2, items, trash, folders };
    }

    /** Elimina de la papelera los elementos con más de 30 días. Devuelve cuántos quitó. */
    function purgeExpiredFrom(data, t) {
      const before = data.trash.length;
      data.trash = data.trash.filter((e) => (Number(e.deletedAt) || 0) + TRASH_RETENTION_MS > t);
      return before - data.trash.length;
    }

    function entryError(entry, type) {
      if (type === 'passkey' && !entry.credentialId) return 'Indica el ID de la credencial de la passkey.';
      if (type === 'card' && (!/^\d{12,19}$/.test(entry.cardNumber) || !luhnValid(entry.cardNumber))) return 'El número de tarjeta debe tener entre 12 y 19 dígitos y pasar la verificación Luhn.';
      if (type === 'contact' && !entry.contactName && !entry.email && !entry.phone) return 'Indica al menos un nombre, correo o teléfono del contacto.';
      if (type === 'note' && !entry.notes.trim()) return 'Escribe el contenido de la nota segura.';
      if (type === 'document' && !entry.fileData && !entry.fileName && !entry.documentNumber && !entry.documentHolder && (!entry.title || entry.title === 'Documento')) return 'Añade al menos un título, un archivo o un número de documento.';
      return '';
    }

    function checkFilePayload(type, rawFile) {
      if (type !== 'document' || !rawFile) return '';
      if (typeof rawFile !== 'string') return 'El archivo adjunto no es válido.';
      if (rawFile.length > DOC_MAX_DATA_URL) return 'El documento es demasiado grande (máximo 1 MB).';
      if (!isValidFileData(rawFile)) return 'El archivo adjunto no es válido.';
      return '';
    }

    /** Lo que viaja a la tarjeta incrustada en las webs: nunca incluye secretos. */
    function tldrOf(e) {
      const type = normalizeType(e.type);
      const out = {
        id: e.id, type, title: e.title, url: e.url, host: e.host,
        folder: e.folder, favorite: !!e.favorite, favicon: e.favicon,
        createdAt: e.createdAt, updatedAt: e.updatedAt, lastUsedAt: e.lastUsedAt,
        notes: e.notes || '',
      };
      if (type === 'password') {
        out.username = e.username || '';
      } else if (type === 'passkey') {
        out.username = e.username || '';
        out.rpId = e.rpId || e.host || '';
        out.credentialId = e.credentialId || '';
      } else if (type === 'card') {
        out.cardholder = e.cardholder || '';
        out.cardBrand = e.cardBrand || '';
        out.cardLast4 = String(e.cardNumber || '').slice(-4);
        out.expMonth = e.expMonth || '';
        out.expYear = e.expYear || '';
      } else if (type === 'contact') {
        out.contactName = e.contactName || '';
        out.email = e.email || '';
        out.phone = e.phone || '';
        out.company = e.company || '';
        out.address = e.address || '';
      } else if (type === 'document') {
        out.documentType = e.documentType || '';
        out.documentNumber = e.documentNumber || '';
        out.documentHolder = e.documentHolder || '';
        out.documentExpiry = e.documentExpiry || '';
        out.documentIssuer = e.documentIssuer || '';
        out.fileName = e.fileName || '';
        out.mimeType = e.mimeType || '';
        out.fileSize = e.fileSize || 0;
        out.hasFile = !!e.fileData;
      }
      return out;
    }

    /** Entrada completa para el popup/panel (incluye secretos ya descifrados). */
    function fullOf(e, opts = {}) {
      const type = normalizeType(e.type);
      const out = Object.assign(tldrOf(e), {
        copyCount: e.copyCount || 0,
        useCount: e.useCount || 0,
        strength: type === 'password' ? scorePassword(e.password) : 0,
      });
      if (type === 'password') {
        out.password = e.password || '';
      } else if (type === 'passkey') {
        out.publicKey = e.publicKey || '';
        out.privateKey = e.privateKey || '';
      } else if (type === 'card') {
        out.cardNumber = e.cardNumber || '';
        out.cvv = e.cvv || '';
      } else if (type === 'document') {
        if (!opts.omitFile) out.fileData = e.fileData || '';
      }
      return out;
    }

    function healthOf(items) {
      let weak = 0, reused = 0, total = 0, empty = 0;
      const buckets = new Map();
      for (const e of items) {
        if (normalizeType(e.type) !== 'password') continue;
        if (!e.password) { empty++; continue; }
        total++;
        if (scorePassword(e.password) <= 2) weak++;
        buckets.set(e.password, (buckets.get(e.password) || 0) + 1);
      }
      for (const n of buckets.values()) if (n > 1) reused += n;
      return { weak, reused, total, empty };
    }

    function sortEntries(items) {
      return items.slice().sort((a, b) => (b.favorite - a.favorite) || (b.updatedAt - a.updatedAt) || (b.createdAt - a.createdAt));
    }

    function entrySearchText(e) {
      return [
        e.title, e.username, e.host, e.notes, e.folder, e.url,
        e.email, e.phone, e.contactName, e.company, e.address,
        e.cardholder, String(e.cardNumber || '').slice(-4), e.cardBrand,
        e.documentNumber, e.documentHolder, e.documentIssuer, e.fileName, e.documentType,
        e.rpId, e.credentialId,
      ].map((v) => String(v == null ? '' : v).toLowerCase()).join('\n');
    }

    function foldersFor(items, explicit) {
      return normalizeFolderList((explicit || []).concat(items.map((e) => e.folder).filter(Boolean)));
    }

    async function list({ query, category, folder, type } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      let items = v.items;
      const cat = String(category || '');
      const typeFilter = type || (cat.startsWith('type:') ? cat.slice(5) : '');
      if (typeFilter) items = items.filter((e) => normalizeType(e.type) === typeFilter);
      if (cat === 'favorites') items = items.filter((e) => e.favorite);
      if (cat === 'weak') items = items.filter((e) => normalizeType(e.type) === 'password' && e.password && scorePassword(e.password) <= 2);
      if (cat === 'reused') {
        const counts = new Map();
        v.items.forEach((e) => { if (normalizeType(e.type) === 'password' && e.password) counts.set(e.password, (counts.get(e.password) || 0) + 1); });
        items = items.filter((e) => normalizeType(e.type) === 'password' && e.password && counts.get(e.password) > 1);
      }
      if (folder) items = items.filter((e) => e.folder === folder);
      const q = String(query || '').trim().toLowerCase();
      if (q) items = items.filter((e) => entrySearchText(e).includes(q));
      const folders = foldersFor(v.items, v.folders);
      const byType = {};
      for (const t of ENTRY_TYPES) byType[t] = 0;
      for (const e of v.items) byType[normalizeType(e.type)] = (byType[normalizeType(e.type)] || 0) + 1;
      return {
        ok: true,
        entries: sortEntries(items).map((e) => fullOf(e, { omitFile: true })),
        stats: {
          total: v.items.length,
          passwords: byType.password || 0,
          byType,
          folders,
          favorites: v.items.filter((e) => e.favorite).length,
          trash: v.trash.length,
        },
        health: healthOf(v.items),
      };
    }

    async function detail({ id }) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const e = v.items.find((x) => x.id === id);
      if (!e) return { ok: false, error: 'Ese elemento ya no existe.' };
      return { ok: true, entry: fullOf(e) };
    }

    async function findForHost({ host, hosts } = {}) {
      const wanted = new Set((Array.isArray(hosts) ? hosts : [host]).map(normalizeHost).filter(Boolean));
      const v = await decryptVault();
      if (!v.ok) return v;
      const items = sortByUsage(v.items.filter((e) => normalizeType(e.type) === 'password' && wanted.has(e.host))).map(tldrOf);
      return { ok: true, tldrs: items };
    }

    /** Correos guardados en la bóveda (únicos, sin contraseñas) para sugerirlos en formularios de alta. */
    async function knownEmails() {
      const v = await decryptVault();
      if (!v.ok) return v;
      const seen = new Map();
      for (const e of sortByUsage(v.items.filter((x) => normalizeType(x.type) === 'password'))) {
        const email = String(e.username || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) continue;
        const key = email.toLowerCase();
        if (!seen.has(key)) seen.set(key, { email, host: e.host || '', count: 0, lastUsedAt: e.lastUsedAt || 0 });
        seen.get(key).count += 1;
      }
      const emails = [...seen.values()].sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0) || (b.count - a.count) || a.email.localeCompare(b.email));
      return { ok: true, emails };
    }

    /** Todas las credenciales guardadas como resúmenes (sin contraseña) para reutilizarlas en un alta. */
    async function savedCredentials() {
      const v = await decryptVault();
      if (!v.ok) return v;
      return { ok: true, entries: sortEntries(v.items.filter((x) => normalizeType(x.type) === 'password')).map(tldrOf) };
    }

    function sortByUsage(items) {
      return items.slice().sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0) || (b.updatedAt - a.updatedAt));
    }

    async function reveal({ id }) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const e = v.items.find((x) => x.id === id);
      if (!e) return { ok: false, error: 'Esa contraseña ya no existe.' };
      if (normalizeType(e.type) !== 'password') return { ok: false, error: 'Ese elemento no es una contraseña.' };
      return { ok: true, id: e.id, username: e.username, password: e.password };
    }

    function entryDedupeKey(e) {
      const type = normalizeType(e.type);
      if (type === 'password') return ['p', e.host, e.username, e.password].join('\u0001');
      return [type, e.title, e.credentialId, e.cardNumber, e.contactName, e.email, e.documentNumber, e.fileName, e.notes].join('\u0001');
    }

    async function saveEntry(payload) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const items = v.items;
      const p = payload || {};
      const t = now();
      const idx = p.id ? items.findIndex((e) => e.id === p.id) : -1;
      if (idx >= 0) {
        const prev = items[idx];
        const type = normalizeType(p.type || prev.type);
        const rawFile = type === 'document' ? (p.fileData !== undefined ? p.fileData : prev.fileData) : '';
        const fileErr = checkFilePayload(type, rawFile);
        if (fileErr) return { ok: false, error: fileErr };
        const merged = cleanEntry(Object.assign({}, prev, p, {
          id: prev.id, type, createdAt: prev.createdAt, updatedAt: t,
          lastUsedAt: prev.lastUsedAt, useCount: prev.useCount, copyCount: prev.copyCount, deletedAt: 0,
        }));
        const err = entryError(merged, type);
        if (err) return { ok: false, error: err };
        items[idx] = merged;
        const saved = await saveVault(v);
        if (!saved.ok) return saved;
        return { ok: true, entry: fullOf(merged), created: false };
      }
      const type = normalizeType(p.type || 'password');
      const rawFile = type === 'document' ? p.fileData : '';
      const fileErr = checkFilePayload(type, rawFile);
      if (fileErr) return { ok: false, error: fileErr };
      const entry = cleanEntry(Object.assign({}, p, { type, createdAt: t, updatedAt: t, deletedAt: 0, lastUsedAt: 0, useCount: 0, copyCount: 0 }));
      const err = entryError(entry, type);
      if (err) return { ok: false, error: err };
      // Duplicado exacto (solo contraseñas): mismo host + usuario + contraseña
      if (type === 'password') {
        const host = entry.host || normalizeHost(p.host || hostFromUrl(p.url || '') || (p.title ? VP.hostnameOf('https://' + p.title) : ''));
        const user = String(p.username || '').trim();
        const dup = items.find((e) => normalizeType(e.type) === 'password' && e.host === host && e.username === user && e.password === String(p.password || ''));
        if (dup) {
          dup.updatedAt = t;
          const saved = await saveVault(v);
          if (!saved.ok) return saved;
          return { ok: true, entry: fullOf(dup), created: false, duplicate: true };
        }
      }
      // Reemplazo explícito (autoguardado sobre una entrada existente del mismo host y usuario)
      if (p.replaceId && type === 'password') {
        const ri = items.findIndex((e) => e.id === p.replaceId);
        if (ri >= 0) {
          const prev = items[ri];
          items[ri] = cleanEntry(Object.assign({}, prev, p, {
            id: prev.id, type, createdAt: prev.createdAt, updatedAt: t,
            lastUsedAt: prev.lastUsedAt, useCount: prev.useCount, copyCount: prev.copyCount, deletedAt: 0,
          }));
          const saved = await saveVault(v);
          if (!saved.ok) return saved;
          return { ok: true, entry: fullOf(items[ri]), created: false, updated: true };
        }
      }
      items.push(entry);
      const saved = await saveVault(v);
      if (!saved.ok) return saved;
      return { ok: true, entry: fullOf(entry), created: true };
    }

    /** Mueve un elemento a la papelera (30 días de recuperación). */
    async function deleteEntry({ id } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const idx = v.items.findIndex((e) => e.id === id);
      if (idx < 0) return { ok: false, error: 'Ese elemento ya no existe.' };
      const t = now();
      const [e] = v.items.splice(idx, 1);
      e.deletedAt = t;
      e.updatedAt = t;
      v.trash.push(e);
      const saved = await saveVault(v);
      if (!saved.ok) return saved;
      return { ok: true, trashed: true, id: e.id, purgeAt: t + TRASH_RETENTION_MS, retentionDays: TRASH_RETENTION_DAYS };
    }

    async function listTrash() {
      const v = await decryptVault();
      if (!v.ok) return v;
      const t = now();
      const entries = v.trash.slice().sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0)).map((e) => Object.assign(tldrOf(e), {
        deletedAt: e.deletedAt,
        purgeAt: (e.deletedAt || 0) + TRASH_RETENTION_MS,
        daysLeft: Math.max(1, Math.ceil(((e.deletedAt || 0) + TRASH_RETENTION_MS - t) / DAY_MS)),
      }));
      return { ok: true, entries, retentionDays: TRASH_RETENTION_DAYS, purged: v.purged || 0 };
    }

    async function restoreEntry({ id } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const idx = v.trash.findIndex((e) => e.id === id);
      if (idx < 0) return { ok: false, error: 'Ese elemento ya no está en la papelera.' };
      const [e] = v.trash.splice(idx, 1);
      e.deletedAt = 0;
      e.updatedAt = now();
      v.items.push(e);
      const saved = await saveVault(v);
      if (!saved.ok) return saved;
      return { ok: true, entry: fullOf(e) };
    }

    async function deleteForever({ id } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const idx = v.trash.findIndex((e) => e.id === id);
      if (idx < 0) return { ok: false, error: 'Ese elemento ya no está en la papelera.' };
      v.trash.splice(idx, 1);
      const saved = await saveVault(v);
      if (!saved.ok) return saved;
      return { ok: true };
    }

    async function emptyTrash() {
      const v = await decryptVault();
      if (!v.ok) return v;
      const removed = v.trash.length;
      if (!removed) return { ok: true, removed: 0 };
      v.trash = [];
      const saved = await saveVault(v);
      if (!saved.ok) return saved;
      return { ok: true, removed };
    }

    async function purgeTrash() {
      const v = await decryptVault();
      if (!v.ok) return v;
      return { ok: true, purged: v.purged || 0, remaining: v.trash.length };
    }

    /* ---------- carpetas ---------- */
    async function listFolders() {
      const v = await decryptVault();
      if (!v.ok) return v;
      const folders = foldersFor(v.items, v.folders);
      const counts = {};
      for (const f of folders) counts[f] = v.items.filter((e) => e.folder === f).length;
      return { ok: true, folders, counts };
    }

    async function createFolder({ name } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const n = normalizeFolderName(name);
      if (!n) return { ok: false, error: 'Escribe un nombre para la carpeta.' };
      const exists = foldersFor(v.items, v.folders).some((f) => f.toLocaleLowerCase('es') === n.toLocaleLowerCase('es'));
      if (exists) return { ok: false, error: 'Ya existe una carpeta con ese nombre.' };
      v.folders.push(n);
      v.folders = normalizeFolderList(v.folders);
      const saved = await saveVault(v);
      if (!saved.ok) return saved;
      return { ok: true, name: n, folders: v.folders };
    }

    async function renameFolder({ name, newName } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const oldN = normalizeFolderName(name);
      const newN = normalizeFolderName(newName);
      if (!oldN || !newN) return { ok: false, error: 'Escribe el nombre de la carpeta.' };
      const folders = foldersFor(v.items, v.folders);
      const oldLow = oldN.toLocaleLowerCase('es');
      const idx = folders.findIndex((f) => f.toLocaleLowerCase('es') === oldLow);
      if (idx < 0) return { ok: false, error: 'Esa carpeta no existe.' };
      const oldName = folders[idx];
      const newLow = newN.toLocaleLowerCase('es');
      if (newLow !== oldLow && folders.some((f) => f.toLocaleLowerCase('es') === newLow)) return { ok: false, error: 'Ya existe una carpeta con ese nombre.' };
      let renamed = 0;
      const apply = (e) => { if (e.folder && e.folder.toLocaleLowerCase('es') === oldLow) { e.folder = newN; e.updatedAt = now(); renamed++; } };
      v.items.forEach(apply);
      v.trash.forEach(apply);
      v.folders = normalizeFolderList(folders.map((f) => (f === oldName ? newN : f)));
      const saved = await saveVault(v);
      if (!saved.ok) return saved;
      return { ok: true, name: newN, renamed, folders: v.folders };
    }

    async function deleteFolder({ name } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const n = normalizeFolderName(name);
      if (!n) return { ok: false, error: 'Esa carpeta no existe.' };
      const low = n.toLocaleLowerCase('es');
      const folders = foldersFor(v.items, v.folders);
      const target = folders.find((f) => f.toLocaleLowerCase('es') === low);
      if (!target) return { ok: false, error: 'Esa carpeta no existe.' };
      let moved = 0;
      const clear = (e) => { if (e.folder && e.folder.toLocaleLowerCase('es') === low) { e.folder = ''; e.updatedAt = now(); moved++; } };
      v.items.forEach(clear);
      v.trash.forEach(clear);
      v.folders = folders.filter((f) => f !== target);
      const saved = await saveVault(v);
      if (!saved.ok) return saved;
      return { ok: true, moved };
    }

    async function updateMeta(patch) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const items = v.items;
      const e = items.find((x) => x.id === patch.id);
      if (!e) return { ok: false, error: 'Ese elemento ya no existe.' };
      if (patch.favorite !== undefined) e.favorite = !!patch.favorite;
      if (patch.folder !== undefined) e.folder = normalizeFolderName(patch.folder);
      e.updatedAt = now();
      const saved = await saveVault(v);
      if (!saved.ok) return saved;
      return { ok: true, entry: fullOf(e, { omitFile: true }) };
    }

    async function touchUse({ id, kind } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const e = v.items.find((x) => x.id === id);
      if (!e) return { ok: false };
      e.lastUsedAt = now();
      if (kind === 'copy') e.copyCount = (e.copyCount || 0) + 1;
      else e.useCount = (e.useCount || 0) + 1;
      const saved = await saveVault(v);
      if (!saved.ok) return saved;
      return { ok: true };
    }

    /** ¿Existe ya esta contraseña para el host? Devuelve la entrada que se reemplazaría. */
    async function checkSave({ host, username, password } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const items = v.items.filter((e) => normalizeType(e.type) === 'password');
      // El host puede llegar con o sin puerto; normalizamos como lo haría una URL.
      const h = hostFromUrl(host) || normalizeHost(host);
      const u = String(username || '').trim();
      const samePass = items.find((e) => e.host === h && e.password === password);
      if (samePass) return { ok: true, exists: true, entry: tldrOf(samePass) };
      const sameUser = u ? items.find((e) => e.host === h && e.username === u) : null;
      return { ok: true, exists: false, entry: sameUser ? tldrOf(sameUser) : null };
    }


    /* ---------- bóveda remota (AsyncVault): fusionar sin desbloquear ---------- */
    /**
     * Crea la bóveda de la sesión a partir de la remota (cuando este navegador
     * aún no tiene ninguna) y la deja desbloqueada. La contraseña maestra la
     * valida el verificador igual que en `unlock`.
     */
    async function importRemote({ passphrase, salt, iterations, verifier, id, blob, data: remoteData, hint, name, email, remoteUpdatedAt, serverKey: remoteServerKey }) {
      if (await getMeta()) return { ok: false, error: 'La bóveda ya está configurada.' };
      const t = now();
      if (mem.cooldownUntil > t) {
        return { ok: false, error: `Demasiados intentos fallidos. Espera ${Math.ceil((mem.cooldownUntil - t) / 1000)} s.`, cooldownUntil: mem.cooldownUntil };
      }
      const serverKey = normalizeServerKey(remoteServerKey);
      const masterKey = await VPCrypto.deriveKey(passphrase, salt, iterations);
      const key = serverKey ? await VPCrypto.combineKey(masterKey, serverKey) : masterKey;
      if (!(await VPCrypto.verify(key, verifier))) {
        mem.failCount += 1;
        if (mem.failCount >= MAX_FAILS) {
          mem.cooldownUntil = t + COOLDOWN_MS; mem.failCount = 0;
          return { ok: false, error: `Demasiados intentos fallidos. Espera ${Math.ceil(COOLDOWN_MS / 1000)} s.`, cooldownUntil: mem.cooldownUntil };
        }
        return { ok: false, error: 'Contraseña maestra incorrecta.' };
      }
      let container;
      const remoteV4 = isV4Data(remoteData);
      try {
        if (remoteV4) container = await decryptV4Data(remoteData, key, id);
        else if (isV3Data(remoteData)) container = await decryptV3Data(remoteData, key, id);
        else if (blob) container = normalizeContainer(await VPCrypto.decrypt(blob, key, VAULT_AAD_PREFIX + ':' + id));
        else container = normalizeContainer({ items: [], trash: [], folders: [] });
      } catch { await hardLock(); return { ok: false, locked: true, error: 'No se pudo descifrar la bóveda.' }; }
      const createdAt = Number(new Date()) || t;
      // Bóveda antigua sin segunda llave: se migra aquí mismo con una llave
      // nueva y se recifra todo; si la subida falla no se guarda nada local.
      const upgraded = !serverKey;
      const finalServerKey = upgraded ? VPCrypto.generateServerKey() : serverKey;
      const finalKey = upgraded ? await VPCrypto.combineKey(masterKey, finalServerKey) : key;
      const finalVerifier = upgraded ? await VPCrypto.makeVerifier(finalKey) : verifier;
      const meta = {
        id, version: 4, kdf: 'PBKDF2-SHA256', iterations: iterations || VPCrypto.ITERATIONS, salt, serverKey: finalServerKey,
        verifier: finalVerifier, hint: String(hint || '').slice(0, 80), name: String(name || '').slice(0, 60),
        email: String(email || '').slice(0, 120), createdAt,
      };
      const remoteMs = b64TimestampMs(remoteUpdatedAt);
      const remoteIso = typeof remoteUpdatedAt === 'string' ? remoteUpdatedAt : isoFromMs(remoteMs);
      const raw = {
        id: meta.id, salt, serverKey: finalServerKey, kdf: meta.kdf, iterations: meta.iterations, verifier: finalVerifier, createdAt, updatedAt: now(),
        remoteUpdatedAt: remoteMs, remoteUpdatedAtIso: remoteIso, count: container.items.length,
        rev: 1, dirty: false, pending: null, pendingFull: false,
      };
      if (remoteV4 && !upgraded) {
        raw.data = remoteData;
      } else {
        // v3/blob o bóveda antigua sin segunda llave: se reconstruye en v4 con
        // la llave final y se programa la subida completa para actualizar el servidor.
        const built = await buildV4Data(container, null, null, finalKey, id);
        raw.data = built.data;
        raw.rev = 2;
        raw.dirty = true;
        raw.pending = null;
        raw.pendingFull = true;
      }
      await storage.setLocal({ meta, vault: raw });
      setCache(raw, cloneContainer(container));
      mem.meta = meta; mem.key = finalKey; mem.lastActivity = t; mem.failCount = 0; mem.cooldownUntil = 0;
      await persistSession(finalKey);
      sync.dirty = !!raw.dirty; sync.remoteUpdatedAt = remoteIso || remoteUpdatedAt || null; sync.baseUpdatedAt = sync.remoteUpdatedAt; sync.error = '';
      if (raw.dirty && cloud) {
        const pushed = await pushNow();
        if (!pushed || !pushed.ok) {
          await hardLock('importacion');
          mem.meta = null;
          mem.cache = null;
          await storage.removeLocal(['meta', 'vault']);
          return { ok: false, error: (pushed && pushed.error) || 'No se pudo guardar la migración en AsyncVault.', offline: !!(pushed && pushed.offline) };
        }
        if (pushed.locked || pushed.pulled) {
          return { ok: false, locked: !!pushed.locked, error: 'La bóveda cambió en AsyncVault mientras se abría. Vuelve a introducir tu contraseña maestra.' };
        }
      }
      return { ok: true, meta: { name: meta.name, email: meta.email } };
    }

    /* ---------- importar / exportar ---------- */
    /** Normaliza los alias de una entrada ya validada por VPImport.validateStructuredEntry. */
    function fromValidated(raw) {
      const type = normalizeType(raw.type);
      const base = {
        id: raw.id,
        createdAt: raw.createdAt, updatedAt: raw.updatedAt, lastUsedAt: raw.lastUsedAt, deletedAt: raw.deletedAt,
        copyCount: raw.copyCount, useCount: raw.useCount, favicon: raw.favicon,
      };
      const common = Object.assign({}, base, { type, title: raw.title || '', notes: raw.notes || '', folder: raw.folder || '', favorite: !!raw.favorite });
      if (type === 'password') {
        return cleanEntry(Object.assign(common, { url: raw.url || '', username: raw.username || '', password: raw.password, host: raw.host || '' }));
      }
      if (type === 'note') return cleanEntry(Object.assign(common, { notes: raw.notes }));
      if (type === 'passkey') {
        return cleanEntry(Object.assign(common, {
          url: raw.url || '', host: raw.host || '', rpId: raw.rpId || '', username: raw.username || '',
          credentialId: raw.credentialId || '', publicKey: raw.publicKey || '', privateKey: raw.privateKey || '',
        }));
      }
      if (type === 'card') {
        return cleanEntry(Object.assign(common, {
          cardholder: raw.cardholder || '', cardNumber: raw.cardNumber || '', cvv: raw.cvv || '',
          expMonth: raw.expMonth || '', expYear: raw.expYear || '',
        }));
      }
      if (type === 'contact') {
        return cleanEntry(Object.assign(common, {
          contactName: raw.contactName || '', email: raw.email || '', phone: raw.phone || '',
          address: raw.address || '', company: raw.company || '',
        }));
      }
      return cleanEntry(Object.assign(common, {
        documentType: raw.documentType || '', documentNumber: raw.documentNumber || '', documentHolder: raw.documentHolder || '',
        documentExpiry: raw.documentExpiry || '', documentIssuer: raw.documentIssuer || '', fileName: raw.fileName || '',
        fileData: raw.fileData || '', mimeType: raw.mimeType || '',
      }));
    }

    /** Convierte una entrada importada (posiblemente de otro gestor) al modelo actual. */
    function fromImport(raw) {
      const type = normalizeType(raw.type || 'password');
      if (type === 'password') {
        if (typeof raw.password !== 'string' || !raw.password) return null;
        return cleanEntry({
          type,
          title: raw.title || raw.name || '', url: raw.url || '', host: raw.host || raw.hostname || raw.domain || '',
          username: raw.username || raw.user || raw.email || '', password: raw.password,
          notes: raw.notes || raw.note || '', folder: raw.folder || raw.group || '', favorite: !!raw.favorite,
        });
      }
      if (type === 'document' && checkFilePayload(type, raw.fileData)) return null;
      const aliases = type === 'card' ? {
        cardholder: raw.cardholder || raw.cardholder_name || raw.card_holder || raw.cardholdername || '',
        cardNumber: raw.cardNumber || raw.cardnumber || raw.card_number || '',
        cvv: raw.cvv || raw.cvc || '',
        expMonth: raw.expMonth || raw.exp_month || raw.expiry_month || '',
        expYear: raw.expYear || raw.exp_year || raw.expiry_year || '',
      } : {};
      return cleanEntry(Object.assign({}, raw, aliases, {
        type,
        cvv: raw.cvv || raw.cvc,
        title: raw.title || raw.name || '',
        notes: raw.notes || raw.note || '',
        folder: raw.folder || raw.group || '',
        favorite: !!raw.favorite,
        contactName: raw.contactName || (type === 'contact' ? raw.name || '' : ''),
        documentType: raw.documentType || '',
      }));
    }

    function exportEntry(e) {
      const type = normalizeType(e.type);
      const base = { type, title: e.title, notes: e.notes, folder: e.folder, favorite: !!e.favorite };
      if (type === 'password') return Object.assign(base, { url: e.url, host: e.host, username: e.username, password: e.password });
      if (type === 'passkey') return Object.assign(base, { url: e.url, host: e.host, rpId: e.rpId, username: e.username, credentialId: e.credentialId, publicKey: e.publicKey, privateKey: e.privateKey });
      if (type === 'card') return Object.assign(base, { cardholder: e.cardholder, cardNumber: e.cardNumber, cardBrand: e.cardBrand, expMonth: e.expMonth, expYear: e.expYear, cvv: e.cvv });
      if (type === 'contact') return Object.assign(base, { contactName: e.contactName, email: e.email, phone: e.phone, address: e.address, company: e.company });
      if (type === 'document') return Object.assign(base, {
        documentType: e.documentType, documentNumber: e.documentNumber, documentHolder: e.documentHolder,
        documentExpiry: e.documentExpiry, documentIssuer: e.documentIssuer, fileName: e.fileName,
        mimeType: e.mimeType, fileSize: e.fileSize, fileData: e.fileData,
      });
      return base;
    }

    async function importItems({ text, replace } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      let parsed;
      try { parsed = JSON.parse(text); } catch { return { ok: false, error: 'El archivo no es un JSON válido.' }; }
      const incoming = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.entries) ? parsed.entries : null);
      if (!incoming) return { ok: false, error: 'Formato no reconocido: se esperaba una lista de entradas o { "entries": [...] }.' };
      if (!root.VPImport || typeof root.VPImport.parseJsonText !== 'function') {
        return { ok: false, error: 'No se pudo cargar el validador de importación.' };
      }
      const check = root.VPImport.parseJsonText(text);
      if (!check.ok) return { ok: false, error: check.error || 'No se pudo validar el JSON.' };
      if (check.errors && check.errors.length) {
        return { ok: false, error: 'El archivo JSON contiene errores de validación. Corrígelo antes de importar.', errors: check.errors };
      }
      if (!check.entries.length && !(replace && check.trashCount)) {
        return { ok: false, error: 'El archivo no contiene elementos para importar.' };
      }
      const work = replace
        ? { items: [], trash: [], folders: (parsed && !Array.isArray(parsed) && Array.isArray(parsed.folders)) ? normalizeFolderList(parsed.folders) : [] }
        : { items: v.items, trash: v.trash, folders: v.folders };
      let added = 0, skipped = 0;
      const ids = new Set(work.items.concat(work.trash).map((e) => e.id));
      if (replace && parsed && !Array.isArray(parsed) && Array.isArray(parsed.trash)) {
        const t = now();
        for (const raw of parsed.trash) {
          const e = fromValidated(raw);
          e.deletedAt = (Number(raw.deletedAt) || t) + 0;
          if (raw.fileData === undefined) e.fileData = '';
          if (ids.has(e.id)) e.id = randomId();
          ids.add(e.id);
          work.trash.push(e);
          added++;
        }
      }
      const seen = new Set(work.items.map(entryDedupeKey));
      for (const raw of check.entries) {
        const e = fromValidated(raw);
        if (ids.has(e.id)) e.id = randomId();
        const key = entryDedupeKey(e);
        if (seen.has(key)) { skipped++; continue; }
        seen.add(key);
        ids.add(e.id);
        work.items.push(e);
        added++;
      }
      work.folders = foldersFor(work.items, work.folders);
      const saved = await saveVault(work);
      if (!saved.ok) return saved;
      return { ok: true, added, skipped, total: work.items.length };
    }

    async function importExternal(entries) {
      const v = await decryptVault();
      if (!v.ok) return v;
      const items = v.items;
      const seen = new Set(items.map((e) => [e.host, e.username, e.password].join('\u0001')));
      let added = 0, skipped = 0;
      for (const raw of entries || []) {
        const host = normalizeHost(raw.host || VP.hostnameOf(raw.url || ('https://' + (raw.origin || ''))));
        if (!host || !raw.password) { skipped++; continue; }
        const user = String(raw.username || '').trim();
        const key = [host, user, raw.password].join('\u0001');
        if (seen.has(key)) { skipped++; continue; }
        seen.add(key);
        items.push(cleanEntry({ title: VP.baseName(host) || host, url: raw.url || `https://${host}`, host, username: user, password: raw.password, folder: 'Importadas' }));
        added++;
      }
      if (added) {
        const saved = await saveVault(items);
        if (!saved.ok) return saved;
      }
      return { ok: true, added, skipped };
    }

    /**
     * Importa elementos ya normalizados (CSV, Excel u otros gestores) con el
     * mismo modelo de tipos y carpetas que la bóveda. Omite inválidos y
     * duplicados exactos; con `replace` sustituye el contenido actual.
     */
    async function importEntries({ entries, replace } = {}) {
      const v = await decryptVault();
      if (!v.ok) return v;
      if (!root.VPImport || typeof root.VPImport.validateEntries !== 'function') {
        return { ok: false, error: 'No se pudo cargar el validador de importación.' };
      }
      const check = root.VPImport.validateEntries(entries || []);
      if (!check.ok) return { ok: false, error: check.error || 'No se pudo validar la importación.' };
      if (check.errors && check.errors.length) {
        return { ok: false, error: 'El archivo contiene errores de validación. Corrígelo antes de importar.', errors: check.errors };
      }
      if (!check.entries.length) {
        return { ok: false, error: 'El archivo no contiene elementos para importar.' };
      }
      const work = replace ? { items: [], trash: [], folders: [] } : { items: v.items, trash: v.trash, folders: v.folders };
      let added = 0, skipped = 0;
      const ids = new Set(work.items.concat(work.trash).map((e) => e.id));
      const seen = new Set(work.items.map(entryDedupeKey));
      for (const raw of check.entries) {
        const e = fromValidated(raw);
        const err = entryError(e, e.type);
        if (err) return { ok: false, error: err };
        if (ids.has(e.id)) e.id = randomId();
        const key = entryDedupeKey(e);
        if (seen.has(key)) { skipped++; continue; }
        seen.add(key);
        ids.add(e.id);
        work.items.push(e);
        added++;
      }
      work.folders = foldersFor(work.items, work.folders);
      if (!added && !replace) return { ok: true, added: 0, skipped, total: work.items.length };
      const saved = await saveVault(work);
      if (!saved.ok) return saved;
      return { ok: true, added, skipped, total: work.items.length };
    }

    async function exportData() {
      const v = await decryptVault();
      if (!v.ok) return v;
      const meta = await getMeta();
      return {
        ok: true, app: 'AsyncVault', version: 2, exportedAt: new Date(now()).toISOString(), vaultName: meta && meta.email || '',
        folders: foldersFor(v.items, v.folders),
        entries: v.items.map(exportEntry),
        trash: v.trash.map((e) => Object.assign(exportEntry(e), { deletedAt: e.deletedAt })),
      };
    }

    async function clearVault() {
      // La API es la fuente de verdad: primero borramos en el servidor y solo
      // si confirma, limpiamos la sesión local.
      if (!cloud) return { ok: false, error: 'La nube no está disponible.' };
      const acc = await cloud.account();
      if (!acc || !acc.signedIn) return { ok: false, error: 'Inicia sesión en AsyncVault para borrar la bóveda.' };
      if (!(await cloud.isConfigured())) return { ok: false, error: 'Configura la URL del servidor de AsyncVault.' };
      const r = await cloud.deleteVault();
      if (!r.ok) {
        // 404 = la bóveda ya no existe en el servidor; seguimos limpiando.
        if (r.status !== 404) return { ok: false, error: r.error || 'No se pudo borrar la bóveda en AsyncVault.', offline: !!r.offline };
      }
      await hardLock('borrado');
      mem.meta = null;
      mem.failCount = 0; mem.cooldownUntil = 0;
      sync.dirty = false; sync.remoteUpdatedAt = null; sync.baseUpdatedAt = null;
      await storage.removeLocal(['meta', 'vault']);
      return { ok: true, cloud: { synced: true, error: '' } };
    }

    async function recoveryHint() {
      const meta = await getMeta();
      if (!meta) return { ok: false, error: 'No hay bóveda configurada.' };
      return { ok: true, hint: meta.hint || '', createdAt: meta.createdAt };
    }

    /** Cambia la pista de recuperación. Requiere la bóveda desbloqueada. */
    async function saveHint({ hint } = {}) {
      const key = await ensureKey();
      if (!key) return { ok: false, locked: true, error: 'La bóveda está bloqueada.' };
      if (!cloud) return { ok: false, error: 'La nube no está disponible.' };
      const acc = await cloud.account();
      if (!acc || !acc.signedIn) return { ok: false, error: 'Inicia sesión en AsyncVault para guardar la pista.' };
      if (!(await cloud.isConfigured())) return { ok: false, error: 'Configura la URL del servidor de AsyncVault.' };
      const prev = await getMeta();
      const prevMeta = prev ? cloneJson(prev) : null;
      const prevSync = { dirty: sync.dirty, remoteUpdatedAt: sync.remoteUpdatedAt, baseUpdatedAt: sync.baseUpdatedAt };
      const prevRaw = await getVaultRaw();
      const newHint = String(hint || '').trim().slice(0, 80);
      // La pista viaja como metadato del PATCH/PUT (basePayload.hint), sin tocar
      // la bóveda cifrada ni marcarla como modificada.
      mem.meta = Object.assign({}, prev, { hint: newHint });
      const pushed = await pushNow();
      if (!pushed || !pushed.ok) {
        mem.meta = prevMeta;
        await storage.setLocal({ meta: prevMeta });
        sync.dirty = prevSync.dirty;
        sync.remoteUpdatedAt = prevSync.remoteUpdatedAt;
        sync.baseUpdatedAt = prevSync.baseUpdatedAt;
        return { ok: false, error: (pushed && pushed.error) || 'No se pudo guardar la pista en AsyncVault.', offline: !!(pushed && pushed.offline) };
      }
      if (pushed.locked || pushed.pulled) {
        mem.meta = prevMeta;
        await storage.setLocal({ meta: prevMeta });
        sync.dirty = prevSync.dirty;
        sync.remoteUpdatedAt = prevSync.remoteUpdatedAt;
        sync.baseUpdatedAt = prevSync.baseUpdatedAt;
        return { ok: false, locked: !!pushed.locked, error: 'La bóveda cambió en AsyncVault. Vuelve a intentarlo.' };
      }
      const meta = Object.assign({}, prev, { hint: newHint });
      mem.meta = meta;
      await storage.setLocal({ meta });
      return { ok: true, hint: meta.hint };
    }

    async function meta() {
      const m = await getMeta();
      if (!m) return { ok: true, configured: false };
      return { ok: true, configured: true, name: m.name || '', email: m.email || '', createdAt: m.createdAt, hint: m.hint || '', stats: null };
    }

    return {
      ALARM, ENTRY_TYPES, TRASH_RETENTION_DAYS, TRASH_RETENTION_MS, DOC_MAX_BYTES,
      status, setup, unlock, lock, touchActivity, checkInactivity, list, detail, findForHost, knownEmails, savedCredentials, reveal,
      saveEntry, deleteEntry, updateMeta, touchUse, checkSave,
      listTrash, restoreEntry, deleteForever, emptyTrash, purgeTrash,
      listFolders, createFolder, renameFolder, deleteFolder,
      importItems, importExternal, importEntries, exportData,
      clearVault, recoveryHint, saveHint, meta, getSettings, saveSettings, scorePassword, healthOf,
      syncNow, syncStatus, pushNow, pullFromCloud, importRemote, linkCloud,
    };
  }

  root.VP = root.VP || {};
  root.VP.createVaultActions = createVaultActions;
  root.VP.scorePassword = scorePassword;
  if (typeof module !== 'undefined' && module.exports) module.exports = { createVaultActions, scorePassword };
})(typeof window !== 'undefined' ? window : globalThis);
