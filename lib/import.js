/* AsyncVault · importación/exportación de hojas (CSV y XLSX) sin dependencias
 *
 * - Lee CSV (coma, punto y coma o tabulador) y Excel .xlsx (ZIP + XML de
 *   Office Open XML) por completo en el dispositivo, sin cargar código remoto.
 * - Reconoce las columnas de NordPass y también las cabeceras habituales de
 *   Chrome, Bitwarden, LastPass, 1Password, KeePass, Dashlane y CSV propios en
 *   español o inglés.
 * - Genera la plantilla descargable y las exportaciones Excel/CSV con las
 *   mismas columnas de NordPass para poder reimportarlas en AsyncVault o en
 *   otros gestores.
 *
 * Se usa desde panel.js (navegador) y se prueba en Node (tests/vault.test.mjs).
 */
(function (root) {
  'use strict';

  // Columnas de la plantilla oficial de NordPass (A–U).
  const TEMPLATE_HEADERS = [
    'name', 'url', 'username', 'password', 'note', 'cardholdername', 'cardnumber',
    'cvc', 'expirydate', 'zipcode', 'folder', 'full_name', 'phone_number', 'email',
    'address1', 'address2', 'city', 'country', 'state', 'totp', 'shared_folder',
  ];

  const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
  const MAX_IMPORT_ROWS = 20000;
  const MAX_IMPORT_ENTRIES = 15000;

  /* ---------------------------------------------------------------- */
  /* Utilidades de texto                                               */
  /* ---------------------------------------------------------------- */
  function normHeader(value) {
    return String(value == null ? '' : value)
      .replace(/^\uFEFF/, '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function decodeXml(value) {
    return String(value == null ? '' : value).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, name) => {
      const key = name.toLowerCase();
      if (key[0] === '#') {
        const code = key[1] === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
        try { return Number.isFinite(code) ? String.fromCodePoint(code) : m; } catch { return m; }
      }
      return Object.prototype.hasOwnProperty.call(XML_ENTITIES, key) ? XML_ENTITIES[key] : m;
    });
  }

  function xmlEscape(value) {
    return String(value == null ? '' : value)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function cleanCellText(value) {
    return String(value == null ? '' : value).replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  }

  /* ---------------------------------------------------------------- */
  /* Cabeceras y alias                                                 */
  /* ---------------------------------------------------------------- */
  const RAW_ALIASES = {
    type: ['type', 'item_type', 'kind', 'tipo', 'tipo_elemento'],
    title: ['name', 'title', 'nombre', 'titulo', 'account', 'item_name', 'login_title', 'servicio', 'website_name'],
    url: ['url', 'website', 'web_site', 'site', 'web', 'login_uri', 'login_url', 'uri', 'link', 'pagina', 'sitio', 'sitio_web', 'dominio', 'domain'],
    username: ['username', 'user', 'user_name', 'login_username', 'login_name', 'login', 'usuario', 'usuario_correo', 'nombre_usuario'],
    password: ['password', 'pass', 'login_password', 'contrasena', 'clave'],
    notes: ['notes', 'note', 'extra', 'comments', 'comment', 'nota', 'notas', 'comentarios', 'descripcion', 'description'],
    custom_fields: ['fields', 'custom_fields', 'campos_personalizados'],
    folder: ['folder', 'carpeta', 'group', 'grouping', 'collection', 'coleccion', 'category', 'categoria'],
    shared_folder: ['shared_folder', 'sharedfolder', 'carpeta_compartida'],
    favorite: ['favorite', 'favourite', 'fav', 'favorito', 'starred'],
    cardholder: ['cardholdername', 'cardholder_name', 'card_holder', 'cardholder', 'titular', 'titular_tarjeta', 'name_on_card'],
    cardnumber: ['cardnumber', 'card_number', 'number', 'numero_tarjeta', 'numero_de_tarjeta', 'credit_card_number', 'card_no', 'tarjeta_numero'],
    cvc: ['cvc', 'cvv', 'card_cvc', 'security_code', 'codigo_seguridad'],
    expirydate: ['expirydate', 'expiry_date', 'expiry', 'expirationdate', 'expiration_date', 'expiration', 'card_expiry', 'exp_date', 'fecha_caducidad', 'caducidad', 'vencimiento'],
    expmonth: ['exp_month', 'expmonth', 'expiry_month', 'expiration_month', 'month', 'mes', 'mes_caducidad'],
    expyear: ['exp_year', 'expyear', 'expiry_year', 'expiration_year', 'year', 'ano', 'year_caducidad', 'ano_caducidad'],
    zipcode: ['zipcode', 'zip_code', 'zip', 'postal_code', 'codigo_postal', 'cp'],
    contact_name: ['full_name', 'fullname', 'contact_name', 'contactname', 'nombre_completo', 'nombre_y_apellidos'],
    phone: ['phone_number', 'phone', 'telefono', 'movil', 'mobile', 'cell'],
    email: ['email', 'email_address', 'correo', 'correo_electronico', 'e_mail', 'mail'],
    address: ['address1', 'address_1', 'address', 'direccion', 'direccion1'],
    address2: ['address2', 'address_2', 'direccion2'],
    city: ['city', 'ciudad'],
    state: ['state', 'provincia', 'region', 'estado'],
    country: ['country', 'pais'],
    company: ['company', 'empresa', 'organization', 'organisation', 'organizacion'],
    totp: ['totp', 'login_totp', 'otpauth', 'otp', 'two_factor', '2fa'],
    credential_id: ['credential_id', 'credentialid', 'passkey_id'],
    public_key: ['public_key', 'publickey'],
    private_key: ['private_key', 'privatekey'],
    rp_id: ['rp_id', 'rpid'],
    document_type: ['document_type', 'tipo_documento'],
    document_number: ['document_number', 'numero_documento'],
    document_holder: ['document_holder', 'titular_documento'],
    document_expiry: ['document_expiry', 'caducidad_documento'],
    document_issuer: ['document_issuer', 'organismo_emisor'],
    file_name: ['file_name', 'filename', 'archivo', 'nombre_archivo'],
  };

  // normalizado -> canónica. La primera coincidencia gana.
  const ALIAS_MAP = new Map();
  for (const [canonical, aliases] of Object.entries(RAW_ALIASES)) {
    for (const alias of aliases) {
      const key = normHeader(alias);
      if (key && !ALIAS_MAP.has(key)) ALIAS_MAP.set(key, canonical);
    }
  }

  const IDENTITY_KEYS = ['title', 'url', 'username', 'password', 'notes', 'cardnumber', 'contact_name', 'email', 'phone', 'document_number', 'credential_id'];

  function buildHeaderMap(row) {
    const map = new Map();
    let recognized = 0;
    (row || []).forEach((cell, index) => {
      const canonical = ALIAS_MAP.get(normHeader(cell));
      if (!canonical) return;
      if (!map.has(canonical)) { map.set(canonical, index); recognized++; }
    });
    return { map, recognized };
  }

  function findHeaderRow(rows) {
    let best = null;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const info = buildHeaderMap(rows[i]);
      const hasIdentity = IDENTITY_KEYS.some((k) => info.map.has(k));
      if (info.recognized >= 2 && hasIdentity) return { index: i, map: info.map, recognized: info.recognized };
      if (!best && info.recognized > 0) best = { index: i, map: info.map, recognized: info.recognized };
    }
    return null;
  }

  /* ---------------------------------------------------------------- */
  /* CSV                                                               */
  /* ---------------------------------------------------------------- */
  function detectDelimiter(text) {
    const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
    const sample = lines[0] || '';
    const counts = { ',': 0, ';': 0, '\t': 0 };
    let inQuotes = false;
    for (let i = 0; i < sample.length; i++) {
      const ch = sample[i];
      if (ch === '"') { if (inQuotes && sample[i + 1] === '"') i++; else inQuotes = !inQuotes; }
      else if (!inQuotes && ch in counts) counts[ch]++;
    }
    let best = ',';
    for (const d of [';', '\t']) if (counts[d] > counts[best]) best = d;
    return best;
  }

  function parseCsv(input, delimiter) {
    let text = String(input == null ? '' : input).replace(/^\uFEFF/, '');
    let delim = delimiter || '';
    const sepLine = /^sep=(.)\r?\n/i.exec(text);
    if (sepLine) { delim = sepLine[1]; text = text.slice(sepLine[0].length); }
    if (!delim) delim = detectDelimiter(text);
    const rows = [];
    let row = [];
    let cur = '';
    let inQuotes = false;
    let started = false;
    const endRow = () => {
      row.push(cur);
      cur = '';
      if (row.some((c) => String(c).trim() !== '')) rows.push(row);
      row = [];
      started = false;
    };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cur += '"'; i++; }
          else inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"' && cur === '') {
        inQuotes = true;
        started = true;
      } else if (ch === delim) {
        row.push(cur); cur = ''; started = true;
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        endRow();
      } else {
        cur += ch;
        started = true;
      }
    }
    if (started || cur !== '' || row.length) endRow();
    return rows;
  }

  function csvCell(value) {
    const s = String(value == null ? '' : value);
    if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function buildCsv(rows, opts = {}) {
    const delim = opts.delimiter || ',';
    const lines = (rows || []).map((r) => (r || []).map(csvCell).join(delim));
    return (opts.bom === false ? '' : '\uFEFF') + lines.join('\r\n') + '\r\n';
  }

  /* ---------------------------------------------------------------- */
  /* ZIP (lectura y escritura) + CRC32                                 */
  /* ---------------------------------------------------------------- */
  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function u16(view, off) { return view.getUint16(off, true); }
  function u32(view, off) { return view.getUint32(off, true); }

  const MAX_XLSX_UNCOMPRESSED = 64 * 1024 * 1024;

  async function inflateRaw(bytes, maxBytes = MAX_XLSX_UNCOMPRESSED) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Tu navegador no puede descomprimir archivos Excel.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* noop */ }
        throw new Error('El Excel descomprimido supera el límite de 64 MB.');
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }

  async function unzip(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.length < 22) throw new Error('El archivo Excel está vacío o incompleto.');
    const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    const min = Math.max(0, u8.length - 65557);
    for (let i = u8.length - 22; i >= min; i--) {
      if (u32(view, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('El archivo no es un Excel .xlsx válido (ZIP dañado).');
    const count = u16(view, eocd + 10);
    const cdSize = u32(view, eocd + 12);
    const cdOffset = u32(view, eocd + 16);
    if (cdOffset === 0xFFFFFFFF || cdSize === 0xFFFFFFFF || count === 0xFFFF) {
      throw new Error('El Excel usa un formato ZIP64 no compatible. Vuelve a guardarlo como .xlsx estándar o CSV.');
    }
    if (cdOffset + cdSize > u8.length) throw new Error('El archivo Excel está dañado.');
    const decoder = new TextDecoder('utf-8');
    const files = new Map();
    let totalOut = 0;
    let p = cdOffset;
    for (let n = 0; n < count; n++) {
      if (p + 46 > u8.length || u32(view, p) !== 0x02014b50) throw new Error('El archivo Excel está dañado (directorio ZIP).');
      const method = u16(view, p + 10);
      const crc = u32(view, p + 16);
      const compSize = u32(view, p + 20);
      const nameLen = u16(view, p + 28);
      const extraLen = u16(view, p + 30);
      const commentLen = u16(view, p + 32);
      const localOffset = u32(view, p + 42);
      const name = decoder.decode(u8.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/').replace(/^\/+/, '');
      p += 46 + nameLen + extraLen + commentLen;
      if (localOffset + 30 > u8.length || u32(view, localOffset) !== 0x04034b50) throw new Error('El archivo Excel está dañado (cabecera ZIP).');
      const lNameLen = u16(view, localOffset + 26);
      const lExtraLen = u16(view, localOffset + 28);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      if (dataStart + compSize > u8.length) throw new Error('El archivo Excel está dañado (datos ZIP).');
      const comp = u8.subarray(dataStart, dataStart + compSize);
      let out;
      if (method === 0) out = new Uint8Array(comp);
      else if (method === 8) out = await inflateRaw(comp, MAX_XLSX_UNCOMPRESSED - totalOut);
      else throw new Error('El Excel usa una compresión no compatible (' + method + ').');
      totalOut += out.length;
      if (crc32(out) !== crc) throw new Error('El archivo Excel está dañado (CRC).');
      files.set(name, out);
    }
    return files;
  }

  function zipStore(entries) {
    const enc = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;
    const push = (arr) => { chunks.push(arr); offset += arr.length; };
    for (const entry of entries) {
      const name = enc.encode(entry.name);
      const data = entry.data instanceof Uint8Array ? entry.data : enc.encode(String(entry.data));
      const crc = crc32(data);
      const local = new Uint8Array(30 + name.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x0021, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, name.length, true);
      lv.setUint16(28, 0, true);
      local.set(name, 30);
      const localOffset = offset;
      push(local);
      push(data);
      const cd = new Uint8Array(46 + name.length);
      const cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x0021, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint16(38, 0, true);
      cv.setUint32(42, localOffset, true);
      cd.set(name, 46);
      central.push(cd);
    }
    let cdSize = 0;
    for (const c of central) { push(c); cdSize += c.length; }
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset - cdSize, true);
    push(eocd);
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }

  /* ---------------------------------------------------------------- */
  /* XLSX: lectura XML                                                 */
  /* ---------------------------------------------------------------- */
  function collectXmlText(xml) {
    const withoutPhonetic = String(xml || '').replace(/<(?:[A-Za-z0-9]+:)?rPh\b[^>]*>[\s\S]*?<\/(?:[A-Za-z0-9]+:)?rPh>/g, '');
    let out = '';
    const re = /<(?:[A-Za-z0-9]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?t>/g;
    let m;
    while ((m = re.exec(withoutPhonetic))) out += decodeXml(m[1]);
    return out;
  }

  function parseSharedStrings(xml) {
    const out = [];
    if (!xml) return out;
    const re = /<(?:[A-Za-z0-9]+:)?si\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?si>/g;
    let m;
    while ((m = re.exec(xml))) out.push(collectXmlText(m[1]));
    return out;
  }

  function getAttr(attrs, name) {
    const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp('(?:^|\\s)' + escaped + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(String(attrs || ''));
    return m ? decodeXml(m[1] !== undefined ? m[1] : m[2]) : '';
  }

  function colToIndex(letters) {
    let n = 0;
    for (const ch of String(letters || '').toUpperCase()) {
      const code = ch.charCodeAt(0);
      if (code < 65 || code > 90) return -1;
      n = n * 26 + (code - 64);
    }
    return n - 1;
  }

  function indexToCol(index) {
    let n = index + 1;
    let s = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function parseWorksheet(xml, shared) {
    const rows = [];
    if (!xml) return rows;
    const rowRe = /<(?:[A-Za-z0-9]+:)?row\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?row>/g;
    let rm;
    while ((rm = rowRe.exec(xml))) {
      if (rows.length >= MAX_IMPORT_ROWS) throw new Error('El archivo tiene demasiadas filas (máximo ' + MAX_IMPORT_ROWS + ').');
      const rowContent = rm[1];
      const row = [];
      let nextCol = 0;
      const cellRe = /<(?:[A-Za-z0-9]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?c>)/g;
      let cm;
      while ((cm = cellRe.exec(rowContent))) {
        const attrs = cm[1] || '';
        const inner = cm[2] || '';
        const ref = getAttr(attrs, 'r');
        const type = getAttr(attrs, 't');
        let col = nextCol;
        const refMatch = /^([A-Za-z]+)(\d+)$/.exec(ref);
        if (refMatch) {
          const parsed = colToIndex(refMatch[1]);
          if (parsed >= 0) col = parsed;
        }
        nextCol = col + 1;
        let value = '';
        if (type === 'inlineStr') {
          value = collectXmlText(inner);
        } else {
          const vm = /<(?:[A-Za-z0-9]+:)?v\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?v>/.exec(inner);
          const raw = vm ? decodeXml(vm[1]) : '';
          if (type === 's') {
            const idx = parseInt(raw, 10);
            value = Number.isFinite(idx) && idx >= 0 && idx < shared.length ? shared[idx] : '';
          } else if (type === 'inlineStr') {
            value = collectXmlText(inner);
          } else if (type === 'b') {
            value = raw === '1' ? 'TRUE' : raw === '0' ? 'FALSE' : raw;
          } else if (type === 'e') {
            value = '';
          } else {
            value = raw;
          }
        }
        row[col] = cleanCellText(value);
      }
      if (row.some((v) => String(v == null ? '' : v).trim() !== '')) rows.push(row);
    }
    return rows;
  }

  function normalizeZipPath(target) {
    let t = String(target || '').replace(/\\/g, '/');
    if (t.startsWith('/')) return t.replace(/^\/+/, '');
    const parts = ('xl/' + t).split('/');
    const out = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') out.pop();
      else out.push(part);
    }
    return out.join('/');
  }

  async function parseXlsx(bytes) {
    const files = await unzip(bytes);
    const decoder = new TextDecoder('utf-8');
    const textOf = (name) => (files.has(name) ? decoder.decode(files.get(name)) : '');
    const shared = parseSharedStrings(textOf('xl/sharedStrings.xml'));
    const rels = new Map();
    const relsXml = textOf('xl/_rels/workbook.xml.rels');
    if (relsXml) {
      const relRe = /<(?:[A-Za-z0-9]+:)?Relationship\b([^>]*?)\/?>/g;
      let m;
      while ((m = relRe.exec(relsXml))) {
        const id = getAttr(m[1], 'Id');
        const target = getAttr(m[1], 'Target');
        if (id && target) rels.set(id, target);
      }
    }
    const sheetDefs = [];
    const wbXml = textOf('xl/workbook.xml');
    if (wbXml) {
      const sheetRe = /<(?:[A-Za-z0-9]+:)?sheet\b([^>]*?)\/?>/g;
      let m;
      let n = 0;
      while ((m = sheetRe.exec(wbXml))) {
        n++;
        const state = getAttr(m[1], 'state');
        if (state && state !== 'visible') continue;
        const name = getAttr(m[1], 'name') || ('Hoja ' + n);
        const rid = getAttr(m[1], 'r:id');
        const target = rid && rels.has(rid) ? normalizeZipPath(rels.get(rid)) : '';
        sheetDefs.push({ name, path: target });
      }
    }
    let defs = sheetDefs.filter((d) => d.path && files.has(d.path));
    if (!defs.length) {
      const paths = [...files.keys()].filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
        .sort((a, b) => Number((a.match(/(\d+)\.xml$/i) || [])[1] || 0) - Number((b.match(/(\d+)\.xml$/i) || [])[1] || 0));
      defs = paths.map((p, i) => ({ name: 'Hoja ' + (i + 1), path: p }));
    }
    if (!defs.length) throw new Error('El Excel no contiene ninguna hoja de cálculo legible.');
    const sheets = [];
    for (const def of defs) {
      const rows = parseWorksheet(textOf(def.path), shared);
      if (rows.length) sheets.push({ name: def.name, rows });
    }
    return sheets;
  }

  /* ---------------------------------------------------------------- */
  /* XLSX: escritura                                                   */
  /* ---------------------------------------------------------------- */
  function sanitizeSheetName(name, used) {
    let base = String(name || 'Hoja').replace(/[\[\]:*?\/\\]/g, ' ').trim().slice(0, 31) || 'Hoja';
    let candidate = base;
    let i = 2;
    while (used.has(candidate.toLowerCase())) {
      const suffix = ' ' + i++;
      candidate = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  }

  function sheetXml(rows) {
    const maxCols = (rows || []).reduce((n, r) => Math.max(n, (r || []).length), 0);
    const width = Math.max(1, maxCols);
    const body = (rows || []).map((row, r) => {
      const cells = (row || []).map((value, c) => {
        const text = value == null ? '' : String(value);
        if (!text) return '';
        const ref = indexToCol(c) + (r + 1);
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`;
      }).join('');
      return `<row r="${r + 1}">${cells}</row>`;
    }).join('');
    const columns = maxCols > 0
      ? `<cols>${Array.from({ length: maxCols }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${i === 0 ? 28 : 20}" customWidth="1"/>`).join('')}</cols>`
      : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${columns}<sheetData>${body}</sheetData></worksheet>`;
  }

  function buildXlsx(inputSheets) {
    const used = new Set();
    const sheets = (Array.isArray(inputSheets) ? inputSheets : []).map((s) => ({
      name: sanitizeSheetName(s && s.name, used),
      rows: s && Array.isArray(s.rows) ? s.rows : [],
    }));
    if (!sheets.length) sheets.push({ name: 'Hoja 1', rows: [] });
    const enc = new TextEncoder();
    const entries = [];
    const add = (name, xml) => entries.push({ name, data: enc.encode(xml) });
    const overrides = sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
    add('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides}</Types>`);
    add('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
    add('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
    const relStyles = `rId${sheets.length + 1}`;
    add('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="${relStyles}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
    add('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
    sheets.forEach((s, i) => add(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows)));
    return zipStore(entries);
  }

  /* ---------------------------------------------------------------- */
  /* Mapeo de celdas a elementos de AsyncVault                         */
  /* ---------------------------------------------------------------- */
  function txt(value) {
    return cleanCellText(value).trim();
  }

  function truthy(value) {
    const s = txt(value).toLowerCase();
    return s === '1' || s === 'true' || s === 'yes' || s === 'si' || s === 'sí' || s === 'y' || s === 'star' || s === 'favorito';
  }

  function excelSerialToDate(serial) {
    const n = Number(serial);
    if (!Number.isFinite(n) || n < 1 || n > 2958465) return null;
    const ms = Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? { month: String(d.getUTCMonth() + 1).padStart(2, '0'), year: String(d.getUTCFullYear()) } : null;
  }

  function parseExpiry(value) {
    const raw = txt(value);
    if (!raw) return { month: '', year: '' };
    if (/^\d+(\.\d+)?$/.test(raw)) {
      const n = Number(raw);
      if (n >= 20000 && n <= 80000) {
        const d = excelSerialToDate(n);
        if (d) return d;
      }
      if (/^\d{4}$/.test(raw) && n >= 1900 && n <= 2200) return { month: '', year: raw };
      return { month: '', year: '' };
    }
    const s = raw.replace(/[./]/g, '/').replace(/-/g, '/').replace(/\s+/g, ' ').trim();
    // YYYY/MM o YYYY/MM/DD
    let m = /^(\d{4})\/(\d{1,2})(?:\/\d{1,2})?$/.exec(s);
    if (m) return { month: String(Number(m[2])).padStart(2, '0'), year: m[1] };
    // MM/YYYY, MM/YY o MM/DD/YYYY
    m = /^(\d{1,2})\/(\d{2}|\d{4})(?:\/\d{1,2})?$/.exec(s);
    if (m) {
      const month = String(Number(m[1])).padStart(2, '0');
      let year = m[2];
      if (year.length === 2) year = String(Number(year) < 70 ? 2000 + Number(year) : 1900 + Number(year));
      if (Number(month) >= 1 && Number(month) <= 12) return { month, year };
    }
    // MM/DD/YYYY (formato de Excel en inglés)
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return { month: String(Number(m[1])).padStart(2, '0'), year: m[3] };
    return { month: '', year: '' };
  }

  function explicitType(value) {
    const s = normHeader(value);
    if (!s) return '';
    if (/^(password|login|web|website|credential|credencial|contrasena|pass|login_password)$/.test(s)) return 'password';
    if (/(^|_)(note|notes|secure_note|securenote|nota|nota_segura)($|_)/.test(s)) return 'note';
    if (/(card|credit_card|creditcard|payment|tarjeta)/.test(s)) return 'card';
    if (/(contact|identity|identidad|contacto)/.test(s)) return 'contact';
    if (/(passkey|llave_acceso)/.test(s)) return 'passkey';
    if (/(document|documento)/.test(s)) return 'document';
    if (/ssh/.test(s)) return 'note';
    return '';
  }

  function appendLines(base, lines) {
    const head = txt(base);
    const extra = (lines || []).map(txt).filter(Boolean).join('\n');
    return [head, extra].filter(Boolean).join(head && extra ? '\n\n' : '');
  }

  const CONTACT_ADDRESS_KEYS = ['address', 'address2', 'city', 'state', 'zipcode', 'country'];

  function rowToEntry(row, map) {
    const get = (key) => {
      const index = map.get(key);
      return index == null ? '' : txt(row[index]);
    };
    const getRawPassword = () => {
      const index = map.get('password');
      return index == null ? '' : cleanCellText(row[index]);
    };
    let title = get('title');
    let url = get('url');
    let username = get('username');
    let password = getRawPassword();
    let notes = get('notes');
    let folder = get('folder') || get('shared_folder');
    let favorite = truthy(get('favorite'));
    const customFields = get('custom_fields');
    const totp = get('totp');
    if (totp) notes = appendLines(notes, ['TOTP: ' + totp]);
    if (customFields) notes = appendLines(notes, [customFields]);
    if (!notes && !password && !url && !username && !title && !get('cardnumber') && !get('contact_name') && !get('email')) return null;

    // LastPass exporta las notas seguras con url "http://sn".
    const isLastPassNote = /^(https?:\/\/)?(www\.)?sn\/?$/i.test(url);
    let type = explicitType(get('type'));
    if (isLastPassNote && !type) type = 'note';
    if (isLastPassNote) { url = ''; username = ''; password = ''; }

    const cardNumber = get('cardnumber');
    const cardholder = get('cardholder');
    const cvc = get('cvc');
    const expiryRaw = get('expirydate');
    const expMonthRaw = get('expmonth');
    const expYearRaw = get('expyear');
    const contactName = get('contact_name');
    const email = get('email');
    const phone = get('phone');
    const addressParts = CONTACT_ADDRESS_KEYS.map(get).filter(Boolean);
    const company = get('company');
    const credentialId = get('credential_id');
    const documentNumber = get('document_number');
    const documentType = get('document_type');

    if (!type) {
      if (cardNumber || cardholder || cvc || expiryRaw || expMonthRaw || expYearRaw) type = 'card';
      else if (password) type = 'password';
      else if (contactName || phone || addressParts.length || (email && !username)) type = 'contact';
      else if (notes) type = 'note';
      else if (url || username) type = 'password';
      else return null;
    }

    if (type === 'password') {
      if (!password) return null;
      return {
        type, title, url, username, password, notes, folder, favorite,
        host: root.VP && typeof root.VP.hostFromUrl === 'function' ? (root.VP.hostFromUrl(url) || '') : '',
      };
    }
    if (type === 'note') {
      const content = notes || password || username || '';
      if (!txt(content)) return null;
      return { type, title: title || 'Nota segura', notes: content, folder, favorite };
    }
    if (type === 'card') {
      const digits = String(cardNumber || '').replace(/\D/g, '');
      if (digits.length < 12 || digits.length > 19) return null;
      const parsedExp = parseExpiry(expiryRaw);
      let expMonth = String(expMonthRaw || '').replace(/\D/g, '');
      let expYear = String(expYearRaw || '').replace(/\D/g, '');
      if (!expMonth && parsedExp.month) expMonth = parsedExp.month;
      if (!expYear && parsedExp.year) expYear = parsedExp.year;
      if (expMonth.length === 1) expMonth = '0' + expMonth;
      if (expYear.length === 2) expYear = String(Number(expYear) < 70 ? 2000 + Number(expYear) : 1900 + Number(expYear));
      return {
        type, title, cardholder, cardNumber: digits, cvc,
        expMonth: expMonth.slice(0, 2), expYear: expYear.slice(0, 4),
        notes, folder, favorite,
      };
    }
    if (type === 'contact') {
      const name = contactName || title;
      if (!name && !email && !phone) return null;
      return {
        type, title: title || name || email || phone, contactName: name,
        email, phone, address: addressParts.join(', '), company,
        notes, folder, favorite,
      };
    }
    if (type === 'passkey') {
      if (!credentialId) return null;
      return {
        type, title, url, username, rpId: get('rp_id'), credentialId,
        publicKey: get('public_key'), privateKey: get('private_key'),
        notes, folder, favorite,
      };
    }
    if (type === 'document') {
      const fileName = get('file_name');
      if (!title && !documentNumber && !fileName) return null;
      return {
        type, title, documentType, documentNumber, documentHolder: get('document_holder'),
        documentExpiry: get('document_expiry'), documentIssuer: get('document_issuer'),
        fileName, notes, folder, favorite,
      };
    }
    return null;
  }

  function entriesFromRows(rows) {
    const list = Array.isArray(rows) ? rows : [];
    if (list.length > MAX_IMPORT_ROWS) return { ok: false, error: 'El archivo tiene demasiadas filas (máximo ' + MAX_IMPORT_ROWS + ').' };
    const header = findHeaderRow(list);
    if (!header) return { ok: false, error: 'No se reconoció la fila de encabezados. Descarga la plantilla e incluye columnas como name, url, username, password, note o folder.' };
    const headers = (list[header.index] || []).map((h) => txt(h)).filter(Boolean);
    const entries = [];
    let skipped = 0;
    let totalRows = 0;
    for (let i = header.index + 1; i < list.length; i++) {
      const row = list[i] || [];
      if (!row.some((c) => String(c == null ? '' : c).trim() !== '')) continue;
      totalRows++;
      if (entries.length >= MAX_IMPORT_ENTRIES) return { ok: false, error: 'El archivo tiene demasiados elementos (máximo ' + MAX_IMPORT_ENTRIES + ').' };
      const entry = rowToEntry(row, header.map);
      if (!entry) { skipped++; continue; }
      entries.push(entry);
    }
    return { ok: true, headers, entries, skipped, totalRows, format: 'csv' };
  }

  function entriesFromSheets(sheets) {
    let entries = [];
    let skipped = 0;
    let totalRows = 0;
    let headers = [];
    let recognizedSheets = 0;
    const warnings = [];
    for (const sheet of sheets || []) {
      const r = entriesFromRows(sheet.rows || []);
      if (!r.ok) continue;
      recognizedSheets++;
      if (!headers.length) headers = r.headers;
      entries = entries.concat(r.entries);
      skipped += r.skipped;
      totalRows += r.totalRows;
      if (entries.length > MAX_IMPORT_ENTRIES) return { ok: false, error: 'El archivo tiene demasiados elementos (máximo ' + MAX_IMPORT_ENTRIES + ').' };
    }
    if (!recognizedSheets) return { ok: false, error: 'No se reconoció la fila de encabezados. Descarga la plantilla e incluye columnas como name, url, username, password, note o folder.' };
    if (recognizedSheets < (sheets || []).length) warnings.push('Se omitieron las hojas sin encabezados reconocibles.');
    return { ok: true, headers, entries, skipped, totalRows, warnings, format: 'xlsx' };
  }

  /* ---------------------------------------------------------------- */
  /* Plantilla y exportación                                           */
  /* ---------------------------------------------------------------- */
  const FORMAT_SHEET_ROWS = [
    ['Columna / Column', 'Qué escribir / What to write', 'Ejemplo / Example'],
    ['name', 'Nombre del elemento / Item name', 'GitHub'],
    ['url', 'Sitio web / Website', 'https://github.com'],
    ['username', 'Usuario o correo / Username or email', 'ada@example.com'],
    ['password', 'Contraseña / Password', 'S3creta-2026!'],
    ['note', 'Nota o contenido de nota segura / Note or secure note content', 'Códigos de recuperación…'],
    ['cardholdername', 'Titular de la tarjeta / Cardholder (cards)', 'ADA LOVELACE'],
    ['cardnumber', 'Número de tarjeta como texto / Card number as text', '4111111111111111'],
    ['cvc', 'Código CVC/CVV / Security code', '123'],
    ['expirydate', 'Caducidad MM/AAAA o MM/AA / Expiry MM/YYYY or MM/YY', '12/2028'],
    ['zipcode', 'Código postal del contacto / Contact postal code', '28001'],
    ['folder', 'Carpeta / Folder', 'Trabajo'],
    ['full_name', 'Nombre completo (contacto o identidad) / Full name (contact or identity)', 'Ada Lovelace'],
    ['phone_number', 'Teléfono / Phone', '+56 9 1234 5678'],
    ['email', 'Correo del contacto / Contact email', 'ada@example.com'],
    ['address1', 'Dirección / Address line 1', 'Calle 1'],
    ['address2', 'Dirección 2 / Address line 2', 'Depto 2'],
    ['city', 'Ciudad / City', 'Santiago'],
    ['country', 'País / Country', 'Chile'],
    ['state', 'Región o estado / State or region', 'Metropolitana'],
    ['totp', 'Secreto TOTP (se conserva en la nota) / TOTP secret (kept in the note)', '—'],
    ['shared_folder', 'Carpeta compartida (se usa si folder está vacío) / Shared folder (used if folder is empty)', 'Equipo'],
    [],
    ['Notas / Notes', 'Una fila por elemento. El tipo se deduce por las columnas: con password es contraseña; con cardnumber es tarjeta; con full_name, email o teléfono es contacto; con note es nota segura. También se aceptan encabezados en español y formatos de NordPass, Chrome, Bitwarden, LastPass, 1Password y KeePass.', ''],
  ];

  function buildTemplateCsv() {
    return buildCsv([TEMPLATE_HEADERS]);
  }

  function buildTemplateXlsx() {
    return buildXlsx([
      { name: 'Elementos', rows: [TEMPLATE_HEADERS] },
      { name: 'Formato', rows: FORMAT_SHEET_ROWS },
    ]);
  }

  function formatExpiry(month, year) {
    const m = String(month == null ? '' : month).replace(/\D/g, '');
    const y = String(year == null ? '' : year).replace(/\D/g, '');
    if (!m || !y) return '';
    return String(Number(m)).padStart(2, '0') + '/' + y;
  }

  function entryToRow(entry) {
    const e = entry || {};
    const type = e.type || 'password';
    const out = {
      name: e.title || '',
      url: '',
      username: '',
      password: '',
      note: e.notes || '',
      folder: e.folder || '',
    };
    if (type === 'password') {
      out.url = e.url || '';
      out.username = e.username || '';
      out.password = e.password || '';
    } else if (type === 'card') {
      out.cardholdername = e.cardholder || '';
      out.cardnumber = e.cardNumber || '';
      out.cvc = e.cvv || '';
      out.expirydate = formatExpiry(e.expMonth, e.expYear);
    } else if (type === 'contact') {
      out.name = e.title || e.contactName || '';
      out.full_name = e.contactName || e.title || '';
      out.email = e.email || '';
      out.phone_number = e.phone || '';
      out.address1 = e.address || '';
      out.note = appendLines(e.notes, [e.company ? 'Empresa: ' + e.company : '']);
    } else if (type === 'note') {
      out.note = e.notes || '';
    } else if (type === 'document') {
      out.note = appendLines(e.notes, [
        e.documentType ? 'Tipo: ' + e.documentType : '',
        e.documentNumber ? 'Número: ' + e.documentNumber : '',
        e.documentHolder ? 'Titular: ' + e.documentHolder : '',
        e.documentExpiry ? 'Caducidad: ' + e.documentExpiry : '',
        e.documentIssuer ? 'Emisor: ' + e.documentIssuer : '',
        e.fileName ? 'Archivo: ' + e.fileName : '',
      ]);
    } else if (type === 'passkey') {
      out.url = e.url || '';
      out.username = e.username || '';
      out.note = appendLines(e.notes, [
        'Passkey (RP: ' + (e.rpId || e.host || '') + ')',
        e.credentialId ? 'ID: ' + e.credentialId : '',
      ]);
    } else {
      out.url = e.url || '';
      out.username = e.username || '';
      out.password = e.password || '';
    }
    return TEMPLATE_HEADERS.map((h) => (out[h] == null ? '' : String(out[h])));
  }

  function exportRows(entries) {
    return [TEMPLATE_HEADERS].concat((entries || []).map(entryToRow));
  }

  function buildExportCsv(entries) {
    return buildCsv(exportRows(entries));
  }

  function buildExportXlsx(entries) {
    return buildXlsx([{ name: 'Elementos', rows: exportRows(entries) }]);
  }

  /* ---------------------------------------------------------------- */
  /* Entrada de archivo                                                */
  /* ---------------------------------------------------------------- */
  function isZipBytes(bytes) {
    return bytes && bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B;
  }

  function isOldXls(bytes) {
    return bytes && bytes.length >= 4 && bytes[0] === 0xD0 && bytes[1] === 0xCF && bytes[2] === 0x11 && bytes[3] === 0xE0;
  }

  async function parseXlsxBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (u8.length > MAX_IMPORT_BYTES) return { ok: false, error: 'El archivo supera el tamaño máximo de 15 MB.' };
    if (isOldXls(u8)) return { ok: false, error: 'El formato .xls antiguo no es compatible. Guarda el archivo como Excel .xlsx o CSV.' };
    if (!isZipBytes(u8)) return { ok: false, error: 'El archivo no es un Excel .xlsx válido.' };
    try {
      const sheets = await parseXlsx(u8);
      const res = entriesFromSheets(sheets);
      return Object.assign({ sheets: sheets.map((s) => s.name) }, res);
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'No se pudo leer el Excel.' };
    }
  }

  function parseCsvText(text) {
    if (String(text == null ? '' : text).length > MAX_IMPORT_BYTES) return { ok: false, error: 'El archivo supera el tamaño máximo de 15 MB.' };
    const rows = parseCsv(text);
    const res = entriesFromRows(rows);
    return Object.assign({ format: 'csv' }, res);
  }

  /* ---------------------------------------------------------------- */
  /* API pública                                                       */
  /* ---------------------------------------------------------------- */
  const api = {
    TEMPLATE_HEADERS, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, MAX_IMPORT_ENTRIES,
    parseCsv, buildCsv, parseXlsx, buildXlsx, unzip, zipStore, crc32,
    parseCsvText, parseXlsxBytes, entriesFromRows, entriesFromSheets,
    buildTemplateCsv, buildTemplateXlsx, buildExportCsv, buildExportXlsx,
    exportRows, entryToRow, parseExpiry, normHeader, decodeXml,
  };
  root.VPImport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
