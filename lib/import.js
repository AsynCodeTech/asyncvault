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
    const firstRaw = new Map();
    const duplicates = new Map();
    const unknownColumns = [];
    let recognized = 0;
    (row || []).forEach((cell, index) => {
      const raw = txt(cell);
      const canonical = ALIAS_MAP.get(normHeader(raw));
      if (!canonical) {
        if (raw) unknownColumns.push({ name: raw, index });
        return;
      }
      if (!map.has(canonical)) {
        map.set(canonical, index);
        firstRaw.set(canonical, raw || canonical);
        recognized++;
      } else {
        const dup = duplicates.get(canonical) || { canonical, names: [firstRaw.get(canonical) || canonical], columns: [map.get(canonical)] };
        dup.names.push(raw || canonical);
        dup.columns.push(index);
        duplicates.set(canonical, dup);
      }
    });
    return { map, recognized, duplicates: [...duplicates.values()], unknownColumns };
  }

  function findHeaderRow(rows) {
    let best = null;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const info = buildHeaderMap(rows[i]);
      const hasIdentity = IDENTITY_KEYS.some((k) => info.map.has(k));
      if (info.recognized >= 2 && hasIdentity) return { index: i, map: info.map, recognized: info.recognized, duplicates: info.duplicates, unknownColumns: info.unknownColumns, headerRaw: rows[i] || [] };
      if (!best && info.recognized > 0) best = { index: i, map: info.map, recognized: info.recognized, duplicates: info.duplicates, unknownColumns: info.unknownColumns, headerRaw: rows[i] || [] };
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
    if (inQuotes) throw new Error('El CSV tiene comillas sin cerrar.');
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
    if (!raw) return { month: '', year: '', ok: true };
    if (/^\d+(\.\d+)?$/.test(raw)) {
      const n = Number(raw);
      if (n >= 20000 && n <= 80000) {
        const d = excelSerialToDate(n);
        return d ? { month: d.month, year: d.year, ok: true } : { month: '', year: '', ok: false };
      }
      if (/^\d{4}$/.test(raw) && n >= 1900 && n <= 2200) return { month: '', year: raw, ok: true };
      return { month: '', year: '', ok: false };
    }
    const s = raw.replace(/[./]/g, '/').replace(/-/g, '/').replace(/\s+/g, ' ').trim();
    let m;
    // YYYY/MM o YYYY/MM/DD
    m = /^(\d{4})\/(\d{1,2})(?:\/(\d{1,2}))?$/.exec(s);
    if (m) {
      const month = Number(m[2]);
      const day = m[3] ? Number(m[3]) : 1;
      const year = Number(m[1]);
      if (year >= 1900 && year <= 2200 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return { month: String(month).padStart(2, '0'), year: m[1], ok: true };
      }
      return { month: '', year: '', ok: false };
    }
    // MM/YYYY o MM/YY
    m = /^(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
    if (m) {
      const month = Number(m[1]);
      let year = m[2];
      if (year.length === 2) year = String(Number(year) < 70 ? 2000 + Number(year) : 1900 + Number(year));
      if (month >= 1 && month <= 12 && Number(year) >= 1900 && Number(year) <= 2200) {
        return { month: String(month).padStart(2, '0'), year, ok: true };
      }
      return { month: '', year: '', ok: false };
    }
    // MM/DD/YYYY (formato de Excel en inglés); si el primer número > 12 se interpreta DD/MM/YYYY.
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
    if (m) {
      let month = Number(m[1]);
      let day = Number(m[2]);
      if (month > 12 && day <= 12) { const tmp = month; month = day; day = tmp; }
      let year = m[3];
      if (year.length === 2) year = String(Number(year) < 70 ? 2000 + Number(year) : 1900 + Number(year));
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && Number(year) >= 1900 && Number(year) <= 2200) {
        return { month: String(month).padStart(2, '0'), year, ok: true };
      }
      return { month: '', year: '', ok: false };
    }
    return { month: '', year: '', ok: false };
  }

  /* ---------------------------------------------------------------- */
  /* Validación de campos y filas                                      */
  /* ---------------------------------------------------------------- */
  /*
   * Contrato de validación (para que ningún dato válido se pierda o se
   * trunque en silencio):
   * - Una fila solo es válida si TODOS sus campos caben en el modelo de
   *   AsyncVault sin recortes y el tipo deduce/declara incluye cada columna
   *   con datos (si no, se bloquea con `conflicting_fields`).
   * - Las colisiones de encabezados (dos columnas que mapean a lo mismo),
   *   celdas sin encabezado y celdas bajo columnas desconocidas son errores.
   * - Los errores se listan con hoja/fila/campo; cualquier error bloquea la
   *   importación completa.
   */
  const ALLOWED_FAVORITE = new Set(['', '0', '1', 'true', 'false', 'yes', 'no', 'si', 'sí', 'y', 'n', 'star', 'favorito']);

  function validExpiryPart(expMonth, expYear) {
    const m = String(expMonth == null ? '' : expMonth);
    const y = String(expYear == null ? '' : expYear);
    if (m && !/^(0?[1-9]|1[0-2])$/.test(m)) return false;
    if (y && !/^\d{4}$/.test(y)) return false;
    if (y && (Number(y) < 1900 || Number(y) > 2200)) return false;
    return true;
  }

  function isValidTime(value) {
    const s = txt(value);
    if (!s) return true;
    const n = Number(s);
    return Number.isFinite(n) && n >= 1 && n <= 8640000000000000 && !/[^\d.\-]/.test(s);
  }

  function hasUnsafeFavoriteChars(value) {
    return /[<>&"'`=;]/.test(String(value || ''));
  }

  const ENTRY_TYPES = ['password', 'passkey', 'note', 'card', 'contact', 'document'];
  const DOC_MAX_DATA_URL = 1500000;
  const LIMITS = {
    title: 120, folder: 40, url: 500, username: 200, password: 4096, notes: 4000, noteContent: 20000,
    cardholder: 120, contactName: 120, email: 200, phone: 60, address: 300, company: 120,
    rpId: 253, credentialId: 2048, publicKey: 8192, privateKey: 16384,
    documentType: 40, documentNumber: 100, documentHolder: 120, documentExpiry: 20, documentIssuer: 120, fileName: 200,
    totp: 1000, customFields: 4000,
  };

  // Campos que se pueden asignar manualmente en el asistente de mapeo.
  // Cada uno indica los tipos a los que pertenece y el máximo de caracteres
  // que admite el modelo de AsyncVault (mismo límite que `cleanEntry`).
  const MAP_FIELDS = [
    { key: 'title', label: 'Nombre', labelEn: 'Name', types: ['password', 'note', 'card', 'contact', 'passkey', 'document'], max: LIMITS.title },
    { key: 'url', label: 'Sitio web (URL)', labelEn: 'Website (URL)', types: ['password', 'passkey'], max: LIMITS.url },
    { key: 'username', label: 'Usuario o correo', labelEn: 'Username or email', types: ['password', 'passkey'], max: LIMITS.username },
    { key: 'password', label: 'Contraseña', labelEn: 'Password', types: ['password'], max: LIMITS.password },
    { key: 'notes', label: 'Nota', labelEn: 'Note', types: ['password', 'note', 'card', 'contact', 'passkey', 'document'], max: LIMITS.notes, maxFor: { note: LIMITS.noteContent } },
    { key: 'folder', label: 'Carpeta', labelEn: 'Folder', types: ['password', 'note', 'card', 'contact', 'passkey', 'document'], max: LIMITS.folder },
    { key: 'shared_folder', label: 'Carpeta compartida (si no hay carpeta)', labelEn: 'Shared folder (if no folder)', types: ['password', 'note', 'card', 'contact', 'passkey', 'document'], max: LIMITS.folder },
    { key: 'favorite', label: 'Favorito', labelEn: 'Favorite', types: ['password', 'note', 'card', 'contact', 'passkey', 'document'], max: 20 },
    { key: 'cardholder', label: 'Titular de la tarjeta', labelEn: 'Cardholder', types: ['card'], max: LIMITS.cardholder },
    { key: 'cardnumber', label: 'Número de tarjeta', labelEn: 'Card number', types: ['card'], max: 40 },
    { key: 'cvc', label: 'CVC / CVV', labelEn: 'CVC / CVV', types: ['card'], max: 8 },
    { key: 'expirydate', label: 'Caducidad (MM/AAAA)', labelEn: 'Expiry (MM/YYYY)', types: ['card'], max: 20 },
    { key: 'expmonth', label: 'Mes de caducidad (01–12)', labelEn: 'Expiry month (01–12)', types: ['card'], max: 10 },
    { key: 'expyear', label: 'Año de caducidad', labelEn: 'Expiry year', types: ['card'], max: 10 },
    { key: 'contact_name', label: 'Nombre completo (contacto)', labelEn: 'Full name (contact)', types: ['contact'], max: LIMITS.contactName },
    { key: 'email', label: 'Correo del contacto', labelEn: 'Contact email', types: ['contact'], max: LIMITS.email },
    { key: 'phone', label: 'Teléfono', labelEn: 'Phone', types: ['contact'], max: LIMITS.phone },
    { key: 'company', label: 'Empresa', labelEn: 'Company', types: ['contact'], max: LIMITS.company },
    { key: 'address', label: 'Dirección', labelEn: 'Address', types: ['contact'], max: LIMITS.address },
    { key: 'address2', label: 'Dirección 2', labelEn: 'Address line 2', types: ['contact'], max: 300 },
    { key: 'city', label: 'Ciudad', labelEn: 'City', types: ['contact'], max: 300 },
    { key: 'zipcode', label: 'Código postal', labelEn: 'Postal code', types: ['contact'], max: 300 },
    { key: 'country', label: 'País', labelEn: 'Country', types: ['contact'], max: 300 },
    { key: 'state', label: 'Región o estado', labelEn: 'State or region', types: ['contact'], max: 300 },
    { key: 'totp', label: 'Secreto TOTP (se guarda en la nota)', labelEn: 'TOTP secret (kept in the note)', types: ['password', 'note', 'card', 'contact', 'passkey', 'document'], max: LIMITS.totp },
    { key: 'custom_fields', label: 'Campos extra (se guardan en la nota)', labelEn: 'Extra fields (kept in the note)', types: ['password', 'note', 'card', 'contact', 'passkey', 'document'], max: LIMITS.customFields },
    { key: 'credential_id', label: 'ID de passkey', labelEn: 'Passkey ID', types: ['passkey'], max: LIMITS.credentialId },
    { key: 'public_key', label: 'Clave pública', labelEn: 'Public key', types: ['passkey'], max: LIMITS.publicKey },
    { key: 'private_key', label: 'Clave privada', labelEn: 'Private key', types: ['passkey'], max: LIMITS.privateKey },
    { key: 'rp_id', label: 'RP ID', labelEn: 'RP ID', types: ['passkey'], max: LIMITS.rpId },
    { key: 'document_type', label: 'Tipo de documento', labelEn: 'Document type', types: ['document'], max: LIMITS.documentType },
    { key: 'document_number', label: 'Número de documento', labelEn: 'Document number', types: ['document'], max: LIMITS.documentNumber },
    { key: 'document_holder', label: 'Titular del documento', labelEn: 'Document holder', types: ['document'], max: LIMITS.documentHolder },
    { key: 'document_expiry', label: 'Caducidad del documento', labelEn: 'Document expiry', types: ['document'], max: LIMITS.documentExpiry },
    { key: 'document_issuer', label: 'Organismo emisor', labelEn: 'Issuing authority', types: ['document'], max: LIMITS.documentIssuer },
    { key: 'file_name', label: 'Nombre del archivo', labelEn: 'File name', types: ['document'], max: LIMITS.fileName },
  ];

  // Etiquetas fijas que el asistente muestra como campos que AsyncVault necesita.
  const MAP_FIELD_LABELS = {
    title: ['Nombre del elemento', 'Item name'],
    url: ['Sitio web (URL)', 'Website (URL)'],
    username: ['Usuario o correo', 'Username or email'],
    password: ['Contraseña', 'Password'],
    notes: ['Nota', 'Note'],
    folder: ['Carpeta', 'Folder'],
    shared_folder: ['Carpeta compartida (si no hay carpeta)', 'Shared folder (if no folder)'],
    favorite: ['Favorito', 'Favorite'],
    cardholder: ['Titular de la tarjeta', 'Cardholder'],
    cardnumber: ['Número de tarjeta', 'Card number'],
    cvc: ['CVC / CVV', 'CVC / CVV'],
    expirydate: ['Caducidad (MM/AAAA)', 'Expiry (MM/YYYY)'],
    expmonth: ['Mes de caducidad (01–12)', 'Expiry month (01–12)'],
    expyear: ['Año de caducidad', 'Expiry year'],
    contact_name: ['Nombre completo (contacto)', 'Full name (contact)'],
    email: ['Correo del contacto', 'Contact email'],
    phone: ['Teléfono', 'Phone'],
    company: ['Empresa', 'Company'],
    address: ['Dirección', 'Address'],
    address2: ['Dirección 2', 'Address line 2'],
    city: ['Ciudad', 'City'],
    zipcode: ['Código postal', 'Postal code'],
    country: ['País', 'Country'],
    state: ['Región o estado', 'State or region'],
    totp: ['Secreto TOTP (se guarda en la nota)', 'TOTP secret (kept in the note)'],
    custom_fields: ['Campos extra (se guardan en la nota)', 'Extra fields (kept in the note)'],
    credential_id: ['ID de passkey', 'Passkey ID'],
    public_key: ['Clave pública', 'Public key'],
    private_key: ['Clave privada', 'Private key'],
    rp_id: ['RP ID', 'RP ID'],
    document_type: ['Tipo de documento', 'Document type'],
    document_number: ['Número de documento', 'Document number'],
    document_holder: ['Titular del documento', 'Document holder'],
    document_expiry: ['Caducidad del documento', 'Document expiry'],
    document_issuer: ['Organismo emisor', 'Issuing authority'],
    file_name: ['Nombre del archivo', 'File name'],
  };

  const MAP_FIELD_BY_KEY = new Map(MAP_FIELDS.map((f) => [f.key, f]));

  const ISSUE_TEXT = {
    duplicate_column: {
      es: (p) => `La columna "${p.canonical}" aparece más de una vez (${p.names}). Deja solo una para evitar datos ambiguos.`,
      en: (p) => `The "${p.canonical}" column appears more than once (${p.names}). Keep only one column to avoid ambiguous data.`,
    },
    unknown_columns: {
      es: (p) => `Columnas no reconocidas (sin datos en las filas): ${p.names}.`,
      en: (p) => `Unrecognized columns (no data in the rows): ${p.names}.`,
    },
    ignored_columns: {
      es: (p) => `Columnas con datos que elegiste no importar: ${p.names}.`,
      en: (p) => `Columns with data that you chose not to import: ${p.names}.`,
    },
    unknown_column_data: {
      es: (p) => `La fila tiene datos en columnas no reconocidas: ${p.names}. Asigna esas columnas a un campo válido o retíralas.`,
      en: (p) => `The row has data in unrecognized columns: ${p.names}. Map those columns to a valid field or remove them.`,
    },
    row_only_unrecognized: {
      es: (p) => `La fila solo contiene datos en columnas no reconocidas: ${p.names}.`,
      en: (p) => `The row only contains data in unrecognized columns: ${p.names}.`,
    },
    extra_cells: {
      es: (p) => `La fila tiene datos en columnas sin encabezado (columna ${p.columns}).`,
      en: (p) => `The row has data in columns without a header (column ${p.columns}).`,
    },
    empty_row: {
      es: 'La fila no contiene datos de un elemento válido.',
      en: 'The row does not contain valid item data.',
    },
    invalid_type: {
      es: (p) => `Tipo "${p.value}" no reconocido. Usa password, passkey, note, card, contact o document.`,
      en: (p) => `Unrecognized type "${p.value}". Use password, passkey, note, card, contact or document.`,
    },
    unknown_type: {
      es: (p) => `Tipo de elemento no reconocido: "${p.value}". Usa password, passkey, note, card, contact o document.`,
      en: (p) => `Unrecognized item type: "${p.value}". Use password, passkey, note, card, contact or document.`,
    },
    missing_password: {
      es: 'Falta la contraseña (password) del elemento.',
      en: 'The item is missing its password (password).',
    },
    control_chars: {
      es: (p) => `El campo "${p.field}" contiene caracteres de control no permitidos.`,
      en: (p) => `The "${p.field}" field contains disallowed control characters.`,
    },
    too_long: {
      es: (p) => `El campo "${p.field}" supera el máximo de ${p.max} caracteres.`,
      en: (p) => `The "${p.field}" field exceeds the maximum of ${p.max} characters.`,
    },
    invalid_url: {
      es: (p) => `La URL "${p.value}" no es válida. Usa una dirección http(s)://… o un dominio como ejemplo.com.`,
      en: (p) => `The URL "${p.value}" is not valid. Use an http(s)://… address or a domain such as example.com.`,
    },
    invalid_email: {
      es: (p) => `El correo "${p.value}" no es válido.`,
      en: (p) => `The email "${p.value}" is not valid.`,
    },
    invalid_phone: {
      es: (p) => `El teléfono "${p.value}" no es válido (debe tener entre 6 y 15 dígitos y solo signos permitidos).`,
      en: (p) => `The phone "${p.value}" is not valid (it must have 6 to 15 digits and only allowed symbols).`,
    },
    missing_card_number: {
      es: 'Falta el número de tarjeta (cardnumber).',
      en: 'The card number (cardnumber) is missing.',
    },
    invalid_card_number: {
      es: 'El número de tarjeta no es válido: debe tener entre 12 y 19 dígitos (solo números, espacios o guiones).',
      en: 'The card number is not valid: it must have 12 to 19 digits (only numbers, spaces or hyphens).',
    },
    invalid_luhn: {
      es: 'El número de tarjeta no pasa la verificación Luhn; revisa que no tenga errores de tipeo.',
      en: 'The card number fails the Luhn check; check it for typos.',
    },
    invalid_cvc: {
      es: 'El código CVC/CVV debe tener 3 o 4 dígitos.',
      en: 'The CVC/CVV code must have 3 or 4 digits.',
    },
    invalid_expiry: {
      es: (p) => `La caducidad "${p.value}" no es válida. Usa MM/AAAA, MM/AA o AAAA-MM.`,
      en: (p) => `The expiry "${p.value}" is not valid. Use MM/YYYY, MM/YY or YYYY-MM.`,
    },
    invalid_expiry_month: {
      es: (p) => `El mes de caducidad "${p.value}" no es válido; debe estar entre 01 y 12.`,
      en: (p) => `The expiry month "${p.value}" is not valid; it must be between 01 and 12.`,
    },
    invalid_expiry_year: {
      es: (p) => `El año de caducidad "${p.value}" no es válido.`,
      en: (p) => `The expiry year "${p.value}" is not valid.`,
    },
    expiry_mismatch: {
      es: 'La caducidad de expirydate no coincide con exp_month/exp_year.',
      en: 'The expirydate expiry does not match exp_month/exp_year.',
    },
    missing_contact: {
      es: 'El contacto necesita al menos un nombre, correo o teléfono.',
      en: 'The contact needs at least a name, email or phone.',
    },
    empty_note: {
      es: 'La nota segura no tiene contenido.',
      en: 'The secure note has no content.',
    },
    missing_passkey: {
      es: 'La passkey necesita credential_id.',
      en: 'The passkey needs credential_id.',
    },
    missing_document: {
      es: 'El documento necesita al menos un título, número o nombre de archivo.',
      en: 'The document needs at least a title, number or file name.',
    },
    invalid_document_file: {
      es: 'El archivo adjunto del documento no es válido o supera 1 MB.',
      en: 'The document attachment is not valid or exceeds 1 MB.',
    },
    invalid_entry_object: {
      es: 'La entrada no es un objeto válido.',
      en: 'The item is not a valid object.',
    },
    invalid_field_type: {
      es: (p) => `El campo "${p.field}" tiene un tipo de dato no válido.`,
      en: (p) => `The "${p.field}" field has an invalid data type.`,
    },
    invalid_trash: {
      es: 'La papelera del JSON no es una lista válida.',
      en: 'The JSON trash is not a valid list.',
    },
    invalid_folders: {
      es: 'Las carpetas del JSON no son una lista válida.',
      en: 'The JSON folders are not a valid list.',
    },
    omitted_sheet: {
      es: (p) => `Se omitió la hoja "${p.sheet}" porque no se reconoció su fila de encabezados.`,
      en: (p) => `Sheet "${p.sheet}" was skipped because its header row was not recognized.`,
    },
    conflicting_fields: {
      es: (p) => `La fila contiene columnas con datos que no corresponden al tipo "${p.type}" y que se omitirían de forma silenciosa: ${p.fields}. Cambia type o deja esas columnas vacías.`,
      en: (p) => `The row contains columns with data that do not match type "${p.type}" and would be silently dropped: ${p.fields}. Change type or clear those columns.`,
    },
    invalid_favorite: {
      es: (p) => `El valor "${p.value}" de favorite no es válido. Usa 1/0, true/false, yes/no o sí/no.`,
      en: (p) => `The favorite value "${p.value}" is not valid. Use 1/0, true/false, yes/no or si/no.`,
    },
    invalid_expiry_pair: {
      es: (p) => `La caducidad exp_month/exp_year (${p.month || '??'}/${p.year || '????'}) no es válida. Usa un mes 01–12 y un año de 4 dígitos.`,
      en: (p) => `The exp_month/exp_year expiry (${p.month || '??'}/${p.year || '????'}) is not valid. Use a month 01–12 and a 4-digit year.`,
    },
    invalid_amount: {
      es: (p) => `El campo "${p.field}" debe ser un número válido dentro del rango permitido.`,
      en: (p) => `The "${p.field}" field must be a valid number within the allowed range.`,
    },
    invalid_id: {
      es: (p) => `El identificador "${p.id}" no es válido.`,
      en: (p) => `The identifier "${p.id}" is not valid.`,
    },
  };

  function issueText(code, params, lang) {
    const t = ISSUE_TEXT[code];
    if (!t) return code;
    const v = lang === 'en' && t.en ? t.en : t.es;
    return typeof v === 'function' ? v(params || {}) : v;
  }

  function makeIssue(severity, code, params, extra) {
    const p = params || {};
    return Object.assign({ severity, code, params: p, message: issueText(code, p, 'es') }, extra || {});
  }

  function formatIssue(issue, lang) {
    const en = lang === 'en';
    const message = issueText(issue.code, issue.params || {}, en ? 'en' : 'es') || issue.message || '';
    const parts = [];
    if (issue.row != null) {
      if (issue.context === 'trash') parts.push(en ? `Trash item ${issue.row}` : `Papelera, elemento ${issue.row}`);
      else if (issue.sheet) parts.push(en ? `Sheet "${issue.sheet}", row ${issue.row}` : `Hoja "${issue.sheet}", fila ${issue.row}`);
      else if (issue.context === 'json') parts.push(en ? `Item ${issue.row}` : `Elemento ${issue.row}`);
      else parts.push(en ? `Row ${issue.row}` : `Fila ${issue.row}`);
    }
    if (issue.field) parts.push(issue.field);
    return parts.length ? `${parts.join(' · ')}: ${message}` : message;
  }

  function shortValue(value, max = 80) {
    const s = txt(value);
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  function joinNames(list, max = 12) {
    const names = (list || []).filter(Boolean);
    if (names.length <= max) return names.join(', ');
    return names.slice(0, max).join(', ') + ` … (+${names.length - max})`;
  }

  function hasControlChars(value, allowMultiline) {
    return allowMultiline
      ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(String(value))
      : /[\u0000-\u001F\u007F]/.test(String(value));
  }

  function isValidEmail(value) {
    const s = txt(value);
    return s.length <= LIMITS.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
  }

  function isValidPhone(value) {
    const s = txt(value);
    if (!/^[0-9+().\-\s]+$/.test(s)) return false;
    const digits = s.replace(/\D/g, '');
    return digits.length >= 6 && digits.length <= 15;
  }

  function isValidHttpishUrl(value) {
    const s = txt(value);
    if (!s || s.length > LIMITS.url) return false;
    if (/[\s\u0000-\u001F\u007F]/.test(s)) return false;
    const named = /^([a-z][a-z0-9+.-]*):(.*)$/i.exec(s);
    const dangerous = /^(javascript|vbscript|data|blob|file):/i;
    if (named && dangerous.test(s)) return false;
    // localhost:8080 o host:8080 se tratan como URL sin esquema, no como esquema.
    const hostPort = /^[^:/]+:\d+(?:[/?#]|$)/.test(s);
    if (named && !hostPort) {
      const scheme = named[1].toLowerCase();
      const rest = named[2];
      const hasSlashes = rest.startsWith('//');
      if (!hasSlashes && !['mailto', 'tel', 'otpauth'].includes(scheme)) return false;
      try {
        const u = new URL(s);
        if ((scheme === 'http' || scheme === 'https' || scheme === 'ftp' || scheme === 'ftps') && !u.hostname) return false;
        if (scheme === 'mailto' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rest)) return false;
      } catch { return false; }
      return true;
    }
    try {
      const u = new URL(s.startsWith('//') ? 'https:' + s : 'https://' + s);
      return !!u.hostname && !/[\\<>"']/.test(s);
    } catch { return false; }
  }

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

  function isDataUrl(value) {
    return /^data:[\w.+-]+\/[\w.+-]+(?:;[^,;]+)*;base64,[A-Za-z0-9+/=]+$/.test(String(value || ''));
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
    const errors = [];
    const warnings = [];
    const get = (key) => {
      const index = map.get(key);
      return index == null ? '' : txt(row[index]);
    };
    const getRaw = (key) => {
      const index = map.get(key);
      return index == null ? '' : cleanCellText(row[index]);
    };
    const addError = (field, code, params) => {
      errors.push(makeIssue('error', code, params || {}, { field }));
    };
    const checkControl = (field, value, multiline) => {
      if (value && hasControlChars(value, !!multiline)) addError(field, 'control_chars', { field });
    };
    const checkMax = (field, value, max) => {
      if (String(value == null ? '' : value).length > max) addError(field, 'too_long', { field, max });
    };
    const fieldValue = (field, key, max, opts = {}) => {
      const value = opts.raw ? getRaw(key) : get(key);
      checkControl(field, value, opts.multiline);
      if (max) checkMax(field, value, max);
      return value;
    };

    const touched = (key) => {
      const index = map.get(key);
      return index != null && txt(row[index]) !== '';
    };
    let title = fieldValue('name', 'title', LIMITS.title);
    let url = fieldValue('url', 'url', LIMITS.url);
    let username = fieldValue('username', 'username', LIMITS.username);
    let password = getRaw('password');
    checkMax('password', password, LIMITS.password);
    const notesInput = get('notes');
    checkControl('note', notesInput, true);
    const folderMain = fieldValue('folder', 'folder', LIMITS.folder);
    const sharedFolder = fieldValue('shared_folder', 'shared_folder', LIMITS.folder);
    let folder = folderMain || sharedFolder;
    const rawFavorite = get('favorite');
    if (rawFavorite && !ALLOWED_FAVORITE.has(rawFavorite.toLowerCase())) addError('favorite', 'invalid_favorite', { value: shortValue(rawFavorite) });
    const favorite = truthy(rawFavorite);
    const rawType = get('type');
    if (folderMain && sharedFolder && folderMain !== sharedFolder) addError('folder', 'conflicting_fields', { type: rawType || 'password', fields: 'folder, shared_folder' });
    const totp = fieldValue('totp', 'totp', LIMITS.totp);
    const customFields = fieldValue('custom_fields', 'custom_fields', LIMITS.customFields);

    const cardholder = fieldValue('cardholdername', 'cardholder', LIMITS.cardholder);
    const cardNumberRaw = get('cardnumber');
    checkControl('cardnumber', cardNumberRaw, false);
    checkMax('cardnumber', cardNumberRaw, 40);
    const cvcRaw = get('cvc');
    checkControl('cvc', cvcRaw, false);
    checkMax('cvc', cvcRaw, 8);
    const expiryRaw = get('expirydate');
    checkControl('expirydate', expiryRaw, false);
    checkMax('expirydate', expiryRaw, 20);
    const expMonthRaw = get('expmonth');
    checkControl('exp_month', expMonthRaw, false);
    checkMax('exp_month', expMonthRaw, 10);
    const expYearRaw = get('expyear');
    checkControl('exp_year', expYearRaw, false);
    checkMax('exp_year', expYearRaw, 10);

    const contactName = fieldValue('full_name', 'contact_name', LIMITS.contactName);
    const email = fieldValue('email', 'email', LIMITS.email);
    const phone = fieldValue('phone_number', 'phone', LIMITS.phone);
    const company = fieldValue('company', 'company', LIMITS.company);
    const addressParts = [];
    for (const key of CONTACT_ADDRESS_KEYS) {
      const v = get(key);
      checkControl(key, v, false);
      if (v) addressParts.push(v);
    }
    const address = addressParts.join(', ');
    if (address) checkMax('address1', address, LIMITS.address);

    const credentialId = get('credential_id');
    checkControl('credential_id', credentialId, false);
    checkMax('credential_id', credentialId, LIMITS.credentialId);
    const publicKey = get('public_key');
    checkControl('public_key', publicKey, true);
    checkMax('public_key', publicKey, LIMITS.publicKey);
    const privateKey = get('private_key');
    checkControl('private_key', privateKey, true);
    checkMax('private_key', privateKey, LIMITS.privateKey);
    const rpId = fieldValue('rp_id', 'rp_id', LIMITS.rpId);

    const documentType = fieldValue('document_type', 'document_type', LIMITS.documentType);
    const documentNumber = fieldValue('document_number', 'document_number', LIMITS.documentNumber);
    const documentHolder = fieldValue('document_holder', 'document_holder', LIMITS.documentHolder);
    const documentExpiry = fieldValue('document_expiry', 'document_expiry', LIMITS.documentExpiry);
    const documentIssuer = fieldValue('document_issuer', 'document_issuer', LIMITS.documentIssuer);
    const fileName = fieldValue('file_name', 'file_name', LIMITS.fileName);

    let notes = notesInput;
    if (totp) notes = appendLines(notes, ['TOTP: ' + totp]);
    if (customFields) notes = appendLines(notes, [customFields]);

    const isLastPassNote = /^(https?:\/\/)?(www\.)?sn\/?$/i.test(url);
    let type = '';
    if (rawType) {
      type = explicitType(rawType);
      if (!type) {
        addError('type', 'invalid_type', { value: shortValue(rawType) });
        return { entry: null, errors, warnings };
      }
    }
    if (isLastPassNote && !type) type = 'note';
    if (isLastPassNote) { url = ''; username = ''; password = ''; }

    if (!type) {
      if (cardNumberRaw || cardholder || cvcRaw || expiryRaw || expMonthRaw || expYearRaw) type = 'card';
      else if (password.trim()) type = 'password';
      else if (contactName || phone || address || (email && !username)) type = 'contact';
      else if (notes) type = 'note';
      else if (url || username) type = 'password';
      else {
        addError('row', 'empty_row', {});
        return { entry: null, errors, warnings };
      }
    }

    if (url && !isValidHttpishUrl(url)) addError('url', 'invalid_url', { value: shortValue(url) });
    if (touched('email') && !isValidEmail(email)) addError('email', 'invalid_email', { value: shortValue(email) });

    // Detecta columnas con datos que el tipo elegido ignoraría (pérdida de datos silenciosa).
    const conflictFields = [];
    const hasVal = (v) => !!String(v == null ? '' : v).trim();
    const addConflicts = (names, values) => {
      names.forEach((name, i) => { if (hasVal(values[i])) conflictFields.push(name); });
    };
    if (type !== 'card') addConflicts(['cardholdername', 'cardnumber', 'cvc', 'expirydate', 'exp_month', 'exp_year'], [cardholder, cardNumberRaw, cvcRaw, expiryRaw, expMonthRaw, expYearRaw]);
    if (type !== 'contact') addConflicts(['full_name', 'phone_number', 'address1', 'address2', 'city', 'country', 'state', 'zipcode', 'company'], [contactName, phone, ...CONTACT_ADDRESS_KEYS.map(get), company]);
    if (type !== 'passkey') addConflicts(['credential_id', 'public_key', 'private_key', 'rp_id'], [credentialId, publicKey, privateKey, rpId]);
    if (type !== 'document') addConflicts(['document_type', 'document_number', 'document_holder', 'document_expiry', 'document_issuer', 'file_name'], [documentType, documentNumber, documentHolder, documentExpiry, documentIssuer, fileName]);
    if (type !== 'password' && type !== 'note') addConflicts(['password'], [password]);
    if (type === 'card' || type === 'contact' || type === 'document') addConflicts(['url', 'username'], [url, username]);
    if (type === 'note') addConflicts(['url', 'username'], [url, username]);
    if ((type === 'passkey' || type === 'document') && email && !username) addConflicts(['email'], [email]);
    if (type === 'card' && email) addConflicts(['email'], [email]);
    if (type === 'contact' && (url || username)) addConflicts(['url', 'username'], [url, username]);
    if (type === 'note' && password) addConflicts(['password'], [password]);
    if (type === 'password' && email && username && email !== username) addConflicts(['email'], [email]);
    if (conflictFields.length) {
      const unique = [...new Set(conflictFields)];
      addError(unique[0], 'conflicting_fields', { type, fields: joinNames(unique) });
    }

    if (type === 'password') {
      if (!password.trim()) addError('password', 'missing_password', {});
      if (!username && email) username = email;
      checkMax('note', notes, LIMITS.notes);
      if (errors.length) return { entry: null, errors, warnings };
      return {
        entry: {
          type, title, url, username, password, notes, folder, favorite,
          host: root.VP && typeof root.VP.hostFromUrl === 'function' ? (root.VP.hostFromUrl(url) || '') : '',
        },
        errors, warnings,
      };
    }

    if (type === 'note') {
      const content = notes || password || username || '';
      if (!txt(content)) addError('note', 'empty_note', {});
      checkMax('note', content, LIMITS.noteContent);
      if (errors.length) return { entry: null, errors, warnings };
      return { entry: { type, title: title || 'Nota segura', notes: content, folder, favorite }, errors, warnings };
    }

    if (type === 'card') {
      let digits = '';
      if (!cardNumberRaw) addError('cardnumber', 'missing_card_number', {});
      else {
        const compact = cardNumberRaw.replace(/[\s-]/g, '');
        if (!/^[\d\s-]+$/.test(cardNumberRaw) || !/^\d{12,19}$/.test(compact)) {
          addError('cardnumber', 'invalid_card_number', {});
        } else {
          digits = compact;
          if (!luhnValid(compact)) addError('cardnumber', 'invalid_luhn', {});
        }
      }
      if (cvcRaw && !/^\d{3,4}$/.test(cvcRaw)) addError('cvc', 'invalid_cvc', {});

      let parsedExp = { month: '', year: '', ok: true };
      if (expiryRaw) {
        parsedExp = parseExpiry(expiryRaw);
        if (!parsedExp.ok) addError('expirydate', 'invalid_expiry', { value: shortValue(expiryRaw) });
      }
      let explicitMonth = '';
      if (expMonthRaw) {
        if (!/^\d{1,2}$/.test(expMonthRaw) || Number(expMonthRaw) < 1 || Number(expMonthRaw) > 12) {
          addError('exp_month', 'invalid_expiry_month', { value: shortValue(expMonthRaw) });
        } else {
          explicitMonth = String(Number(expMonthRaw)).padStart(2, '0');
        }
      }
      let explicitYear = '';
      if (expYearRaw) {
        if (/^\d{4}$/.test(expYearRaw)) {
          const y = Number(expYearRaw);
          if (y < 1900 || y > 2200) addError('exp_year', 'invalid_expiry_year', { value: shortValue(expYearRaw) });
          else explicitYear = expYearRaw;
        } else if (/^\d{2}$/.test(expYearRaw)) {
          const y = Number(expYearRaw);
          explicitYear = String(y < 70 ? 2000 + y : 1900 + y);
        } else {
          addError('exp_year', 'invalid_expiry_year', { value: shortValue(expYearRaw) });
        }
      }
      if (parsedExp.ok && expiryRaw) {
        if (explicitMonth && parsedExp.month && explicitMonth !== parsedExp.month) addError('expirydate', 'expiry_mismatch', {});
        if (explicitYear && parsedExp.year && explicitYear !== parsedExp.year) addError('expirydate', 'expiry_mismatch', {});
      }
      const expMonth = explicitMonth || (parsedExp.ok ? parsedExp.month : '');
      const expYear = explicitYear || (parsedExp.ok ? parsedExp.year : '');
      if ((expMonthRaw || expYearRaw) && !validExpiryPart(expMonth, expYear)) {
        addError('exp_month', 'invalid_expiry_pair', { month: expMonthRaw, year: expYearRaw });
      }
      checkMax('note', notes, LIMITS.notes);
      if (errors.length) return { entry: null, errors, warnings };
      return {
        entry: {
          type, title, cardholder, cardNumber: digits, cvc: cvcRaw,
          expMonth, expYear, notes, folder, favorite,
        },
        errors, warnings,
      };
    }

    if (type === 'contact') {
      const name = contactName || title;
      if (!name && !email && !phone) addError('full_name', 'missing_contact', {});
      if (phone && !isValidPhone(phone)) addError('phone_number', 'invalid_phone', { value: shortValue(phone) });
      checkMax('note', notes, LIMITS.notes);
      if (errors.length) return { entry: null, errors, warnings };
      return {
        entry: {
          type, title: title || name || email || phone, contactName: name,
          email, phone, address, company, notes, folder, favorite,
        },
        errors, warnings,
      };
    }

    if (type === 'passkey') {
      if (!credentialId) addError('credential_id', 'missing_passkey', {});
      checkMax('note', notes, LIMITS.notes);
      if (errors.length) return { entry: null, errors, warnings };
      return {
        entry: {
          type, title, url, username, rpId, credentialId, publicKey, privateKey,
          notes, folder, favorite,
        },
        errors, warnings,
      };
    }

    if (type === 'document') {
      if (!title && !documentNumber && !fileName && !documentHolder) addError('name', 'missing_document', {});
      checkMax('note', notes, LIMITS.notes);
      if (errors.length) return { entry: null, errors, warnings };
      return {
        entry: {
          type, title, documentType, documentNumber, documentHolder,
          documentExpiry, documentIssuer, fileName, notes, folder, favorite,
        },
        errors, warnings,
      };
    }

    addError('row', 'empty_row', {});
    return { entry: null, errors, warnings };
  }

  function entriesFromRows(rows, opts = {}) {
    const list = Array.isArray(rows) ? rows : [];
    if (list.length > MAX_IMPORT_ROWS) return { ok: false, error: 'El archivo tiene demasiadas filas (máximo ' + MAX_IMPORT_ROWS + ').' };
    const custom = opts && opts.customMap ? opts.customMap : null;
    const hasCustomMap = !!(custom && Object.keys(custom).length);
    const ignoredCols = [];
    let header = hasCustomMap ? null : findHeaderRow(list);
    if (hasCustomMap) {
      // Mapeo manual del asistente: cada columna del archivo se asigna al
      // campo elegido por la persona, "type", "ignore" (no se carga) o "omit".
      // No se exige que el encabezado sea reconocido: la persona lo decide.
      let hi = Math.max(0, Number(opts.headerIndex) || 0);
      if (!(list[hi] || []).some((c) => txt(c))) {
        hi = list.findIndex((r) => (r || []).some((c) => txt(c)));
        if (hi < 0) return { ok: false, code: 'no_header', error: 'No se reconoció la fila de encabezados. Descarga la plantilla e incluye columnas como name, url, username, password, note o folder.' };
      }
      const headerRow = list[hi] || [];
      const width = headerRow.length;
      const map = new Map();
      const unknownColumns = [];
      for (let c = 0; c < width; c++) {
        const colName = txt(headerRow[c]);
        const key = custom[c] != null ? String(custom[c]) : 'omit';
        if (key === 'ignore') { ignoredCols.push(c); continue; }
        if (key === 'omit' || key === '') { unknownColumns.push({ name: colName || `columna ${c + 1}`, index: c }); continue; }
        if (key !== 'type' && !MAP_FIELD_BY_KEY.has(key)) { unknownColumns.push({ name: colName || `columna ${c + 1}`, index: c }); continue; }
        if (!map.has(key)) map.set(key, c);
        else unknownColumns.push({ name: colName || `columna ${c + 1}`, index: c });
      }
      header = { index: hi, map, recognized: map.size, duplicates: [], unknownColumns, headerRaw: headerRow };
    }
    if (!header) return { ok: false, code: 'no_header', error: 'No se reconoció la fila de encabezados. Descarga la plantilla e incluye columnas como name, url, username, password, note o folder.' };
    if (header.duplicates.length) {
      // Con columnas duplicadas no se puede saber qué valor corresponde; se bloquea
      // antes de leer filas para no producir errores en cascada.
      const errors = header.duplicates.map((dup) => Object.assign(
        makeIssue('error', 'duplicate_column', { canonical: dup.canonical, names: dup.names.join(', ') }, { row: header.index + 1, field: dup.canonical }),
        opts.sheet ? { sheet: opts.sheet } : {},
      ));
      return { ok: true, headers: (list[header.index] || []).map((h) => txt(h)).filter(Boolean), entries: [], skipped: 0, errorRows: 0, totalRows: 0, errors, warnings: [], format: 'csv' };
    }
    const sheet = opts.sheet || '';
    const errors = [];
    const warnings = [];
    const withMeta = (issue, extra) => Object.assign(issue, extra, sheet ? { sheet } : {});
    const addError = (code, params, extra) => errors.push(withMeta(makeIssue('error', code, params || {}, extra || {}), {}));
    const addWarning = (code, params, extra) => warnings.push(withMeta(makeIssue('warning', code, params || {}, extra || {}), {}));

    for (const dup of header.duplicates) {
      addError('duplicate_column', { canonical: dup.canonical, names: dup.names.join(', ') }, { row: header.index + 1, field: dup.canonical });
    }
    if (header.unknownColumns.length) {
      addWarning('unknown_columns', { names: joinNames(header.unknownColumns.map((c) => c.name)) }, { row: header.index + 1 });
    }

    const headers = (list[header.index] || []).map((h) => txt(h)).filter(Boolean);
    const mappedSet = new Set(header.map.values());
    const unknownSet = new Set(hasCustomMap ? [] : header.unknownColumns.map((c) => c.index));
    const ignoredWithData = new Set();
    const headerWidth = (header.headerRaw || []).length;
    const entries = [];
    let skipped = 0;
    let errorRows = 0;
    let totalRows = 0;
    for (let i = header.index + 1; i < list.length; i++) {
      const row = list[i] || [];
      if (!row.some((c) => String(c == null ? '' : c).trim() !== '')) continue;
      totalRows++;
      if (entries.length >= MAX_IMPORT_ENTRIES) return { ok: false, error: 'El archivo tiene demasiados elementos (máximo ' + MAX_IMPORT_ENTRIES + ').' };
      const mappedNonEmpty = [...header.map.values()].some((idx) => txt(row[idx]) !== '');
      if (!mappedNonEmpty) {
        skipped++;
        errorRows++;
        addError('empty_row', {}, { row: i + 1 });
        continue;
      }
      const blankHeaderData = [];
      const unknownData = [];
      for (let c = 0; c < row.length; c++) {
        if (txt(row[c]) === '') continue;
        const headerName = txt((header.headerRaw || [])[c]);
        if (mappedSet.has(c)) continue;
        if (hasCustomMap) {
          if (ignoredCols.includes(c)) { ignoredWithData.add(c); continue; }
          const u = header.unknownColumns.find((x) => x.index === c);
          if (u) unknownData.push(u.name || c + 1);
          else if (c >= headerWidth) blankHeaderData.push(c + 1);
          else unknownData.push(headerName || c + 1);
          continue;
        }
        if (unknownSet.has(c)) unknownData.push(unknownSet.has(c) ? (header.unknownColumns.find((u) => u.index === c) || {}).name || c + 1 : c + 1);
        else if (!headerName) blankHeaderData.push(c + 1);
        else blankHeaderData.push(c + 1);
      }
      let rowBlocked = false;
      if (blankHeaderData.length) {
        addError('extra_cells', { columns: blankHeaderData.join(', ') }, { row: i + 1 });
        rowBlocked = true;
      }
      if (unknownData.length) {
        addError('unknown_column_data', { names: joinNames(unknownData) }, { row: i + 1 });
        rowBlocked = true;
      }
      if (rowBlocked) {
        skipped++;
        errorRows++;
        continue;
      }
      const r = rowToEntry(row, header.map);
      if (r.errors.length) {
        skipped++;
        errorRows++;
        for (const e of r.errors) errors.push(withMeta(e, { row: i + 1 }));
        continue;
      }
      if (!r.entry) {
        skipped++;
        errorRows++;
        addError('empty_row', {}, { row: i + 1 });
        continue;
      }
      for (const w of r.warnings) warnings.push(withMeta(w, { row: i + 1 }));
      entries.push(r.entry);
    }
    if (ignoredWithData.size) {
      const names = [...ignoredWithData].map((c) => txt((header.headerRaw || [])[c]) || `columna ${c + 1}`);
      addWarning('ignored_columns', { names: joinNames(names) }, { row: header.index + 1 });
    }
    return { ok: true, headers, entries, skipped, errorRows, totalRows, errors, warnings, format: 'csv' };
  }

  // Campos obligatorios por tipo (grupos "al menos uno de"). Se usan en el
  // asistente de mapeo para explicar qué falta antes de importar.
  const REQUIRED_ANY = {
    password: [['password']],
    note: [['notes']],
    card: [['cardnumber']],
    contact: [['contact_name', 'email', 'phone']],
    passkey: [['credential_id']],
    document: [['title', 'document_number', 'document_holder', 'file_name']],
  };
  const REQUIRED_FIELDS = Object.fromEntries(Object.entries(REQUIRED_ANY).map(([t, groups]) => [t, groups.flat()]));

  // Campos recomendados (no obligatorios) por tipo, para el paso 2 del asistente.
  const SUGGESTED_FIELDS = {
    password: ['title', 'url', 'username', 'password', 'notes', 'folder'],
    note: ['title', 'notes', 'folder'],
    card: ['title', 'cardholder', 'cardnumber', 'cvc', 'expirydate', 'notes', 'folder'],
    contact: ['title', 'contact_name', 'email', 'phone', 'company', 'address', 'notes', 'folder'],
    passkey: ['title', 'url', 'username', 'credential_id', 'public_key', 'private_key', 'rp_id', 'folder'],
    document: ['title', 'document_type', 'document_number', 'document_holder', 'document_expiry', 'document_issuer', 'file_name', 'notes', 'folder'],
  };

  function entriesFromSheets(sheets, opts) {
    let entries = [];
    let skipped = 0;
    let errorRows = 0;
    let totalRows = 0;
    let headers = [];
    let recognizedSheets = 0;
    const errors = [];
    const warnings = [];
    const sheetOpts = (opts && opts.sheets) || {};
    for (const sheet of sheets || []) {
      const name = (sheet && sheet.name) || '';
      const cfg = sheetOpts[name] || {};
      if (cfg.skip) continue;
      const custom = cfg.map && Object.keys(cfg.map).length ? cfg.map : null;
      const r = entriesFromRows((sheet && sheet.rows) || [], { sheet: name, customMap: custom, headerIndex: cfg.headerIndex || 0 });
      if (!r.ok) {
        if (r.code === 'no_header') {
          const rows = (sheet && sheet.rows) || [];
          const first = (rows[0] || []).map((c) => txt(c)).join(' ').toLowerCase();
          const instructionLike = /formato|instruc|ayuda|help|readme|léeme|leeme|guía|guia|notes?$/.test(String(name).toLowerCase())
            || /columna\s*\/\s*column|what to write|qué escribir/.test(first);
          if (!instructionLike && rows.length) {
            warnings.push(makeIssue('warning', 'omitted_sheet', { sheet: name }, { sheet: name }));
          }
          continue;
        }
        return r;
      }
      recognizedSheets++;
      if (!headers.length) headers = r.headers;
      entries = entries.concat(r.entries);
      skipped += r.skipped;
      errorRows += r.errorRows || 0;
      totalRows += r.totalRows;
      errors.push(...(r.errors || []));
      warnings.push(...(r.warnings || []));
      if (entries.length > MAX_IMPORT_ENTRIES) return { ok: false, error: 'El archivo tiene demasiados elementos (máximo ' + MAX_IMPORT_ENTRIES + ').' };
    }
    if (!recognizedSheets) return { ok: false, code: 'no_header', error: 'No se reconoció la fila de encabezados. Descarga la plantilla e incluye columnas como name, url, username, password, note o folder.' };
    return { ok: true, headers, entries, skipped, errorRows, totalRows, errors, warnings, format: 'xlsx' };
  }

  /* ---------------------------------------------------------------- */
  /* Validación de JSON y de entradas ya normalizadas                  */
  /* ---------------------------------------------------------------- */
  const DERIVED_JSON_KEYS = new Set(['id', 'createdAt', 'updatedAt', 'lastUsedAt', 'copyCount', 'useCount', 'deletedAt', 'favicon', 'cardBrand', 'mimeType', 'fileSize', 'host', 'hostname', 'domain']);
  const COMMON_JSON_KEYS = new Set(['id', 'type', 'title', 'name', 'notes', 'note', 'folder', 'group', 'shared_folder', 'favorite', 'createdAt', 'updatedAt', 'lastUsedAt', 'copyCount', 'useCount', 'deletedAt', 'favicon']);
  const TYPE_JSON_KEYS = {
    password: ['url', 'username', 'user', 'password', 'host', 'hostname', 'domain', 'email', 'email_address'],
    note: [],
    card: ['cardholder', 'cardholder_name', 'card_holder', 'cardholdername', 'cardNumber', 'cardnumber', 'card_number', 'cvv', 'cvc', 'card_cvc', 'expMonth', 'exp_month', 'expiry_month', 'expiration_month', 'expYear', 'exp_year', 'expiry_year', 'expiration_year', 'expirydate', 'expiry_date', 'expiry', 'cardBrand'],
    contact: ['contactName', 'contact_name', 'full_name', 'email', 'email_address', 'phone', 'phone_number', 'address', 'address1', 'company'],
    passkey: ['url', 'username', 'user', 'rpId', 'rp_id', 'credentialId', 'credential_id', 'publicKey', 'public_key', 'privateKey', 'private_key', 'host', 'hostname', 'domain'],
    document: ['documentType', 'document_type', 'documentNumber', 'document_number', 'documentHolder', 'document_holder', 'documentExpiry', 'document_expiry', 'documentIssuer', 'document_issuer', 'fileName', 'file_name', 'fileData', 'mimeType', 'mime_type', 'fileSize'],
  };
  const WRAPPER_JSON_KEYS = new Set(['app', 'version', 'exportedAt', 'vaultName', 'folders', 'entries', 'trash']);

  const FIELD_ALIASES = {
    title: ['title', 'name'],
    url: ['url'],
    username: ['username', 'user'],
    password: ['password'],
    notes: ['notes', 'note'],
    folder: ['folder', 'group', 'shared_folder'],
    contactName: ['contactName', 'contact_name', 'full_name', 'name'],
    email: ['email', 'email_address'],
    phone: ['phone', 'phone_number'],
    address: ['address', 'address1'],
    company: ['company'],
    cardholder: ['cardholder', 'cardholder_name', 'card_holder', 'cardholdername'],
    cardNumber: ['cardNumber', 'cardnumber', 'card_number'],
    cvc: ['cvv', 'cvc', 'card_cvc'],
    expMonth: ['expMonth', 'exp_month', 'expiry_month', 'expiration_month'],
    expYear: ['expYear', 'exp_year', 'expiry_year', 'expiration_year'],
    expiry: ['expirydate', 'expiry_date', 'expiry'],
    rpId: ['rpId', 'rp_id'],
    credentialId: ['credentialId', 'credential_id'],
    publicKey: ['publicKey', 'public_key'],
    privateKey: ['privateKey', 'private_key'],
    documentType: ['documentType', 'document_type'],
    documentNumber: ['documentNumber', 'document_number'],
    documentHolder: ['documentHolder', 'document_holder'],
    documentExpiry: ['documentExpiry', 'document_expiry'],
    documentIssuer: ['documentIssuer', 'document_issuer'],
    fileName: ['fileName', 'file_name'],
    fileData: ['fileData'],
    mimeType: ['mimeType', 'mime_type'],
  };

  function validateStructuredEntry(raw, context, row, sheet) {
    const errors = [];
    const warnings = [];
    const meta = { context, row };
    if (sheet) meta.sheet = sheet;
    const addError = (field, code, params) => errors.push(makeIssue('error', code, params || {}, Object.assign({ field }, meta)));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      addError(null, 'invalid_entry_object', {});
      return { entry: null, errors, warnings };
    }
    const read = (field, ...keys) => {
      let value;
      for (const key of keys) {
        if (raw[key] !== undefined && raw[key] !== null) { value = raw[key]; break; }
      }
      if (value == null) return '';
      if (typeof value === 'object') {
        addError(field, 'invalid_field_type', { field });
        return '';
      }
      return String(value);
    };
    const readText = (field, keys, max, multiline) => {
      const value = read(field, ...keys).trim();
      if (value && hasControlChars(value, !!multiline)) addError(field, 'control_chars', { field });
      if (value && value.length > max) addError(field, 'too_long', { field, max });
      return value;
    };
    const readRaw = (field, keys, max) => {
      const value = read(field, ...keys);
      if (value.length > max) addError(field, 'too_long', { field, max });
      return value;
    };
    const present = (keys) => keys.filter((k) => raw[k] !== undefined && raw[k] !== null);
    const readKeys = (field, keys, max, multiline) => {
      const found = present(keys);
      if (found.length > 1) {
        // Dos alias equivalentes con valores distintos serían ambiguos.
        const values = new Set(found.map((k) => String(raw[k] == null ? '' : raw[k]).trim()));
        if (values.size > 1) addError(field, 'conflicting_fields', { type: raw.type || 'password', fields: found.join(', ') });
      }
      return readText(field, keys, max, multiline);
    };
    const readRawKeys = (field, keys, max) => {
      const found = present(keys);
      if (found.length > 1) {
        const values = new Set(found.map((k) => String(raw[k] == null ? '' : raw[k])));
        if (values.size > 1) addError(field, 'conflicting_fields', { type: raw.type || 'password', fields: found.join(', ') });
      }
      return readRaw(field, keys, max);
    };
    const addAliases = (raw) => Object.assign({}, raw);

    const typeRaw = read('type', 'type').trim();
    const type = (typeRaw || 'password').toLowerCase();
    if (!ENTRY_TYPES.includes(type)) {
      addError('type', 'unknown_type', { value: shortValue(typeRaw) });
      return { entry: null, errors, warnings };
    }

    const title = type === 'contact' ? readText('name', ['title'], LIMITS.title, false) : readKeys('name', ['title', 'name'], LIMITS.title, false);
    const folderKeys = ['folder', 'group', 'shared_folder'];
    const folder = readKeys('folder', folderKeys, LIMITS.folder, false);
    const notesRaw = readRaw('note', ['note', 'notes'], type === 'note' ? LIMITS.noteContent : LIMITS.notes);
    if (notesRaw && hasControlChars(notesRaw, true)) addError('note', 'control_chars', { field: 'note' });
    const notes = notesRaw.trim();
    const rawFavorite = raw.favorite;
    let favorite = false;
    if (rawFavorite !== undefined && rawFavorite !== null) {
      if (typeof rawFavorite === 'boolean') favorite = rawFavorite;
      else {
        const fv = String(rawFavorite).trim().toLowerCase();
        if (!ALLOWED_FAVORITE.has(fv)) addError('favorite', 'invalid_favorite', { value: shortValue(rawFavorite) });
        favorite = truthy(fv);
      }
    }
    if (raw.id !== undefined) {
      const idStr = String(raw.id == null ? '' : raw.id).trim();
      if (idStr && (idStr.length > 100 || hasControlChars(idStr, false))) {
        addError('id', 'invalid_id', { id: shortValue(idStr) });
      }
    }
    for (const key of ['createdAt', 'updatedAt', 'lastUsedAt', 'deletedAt', 'copyCount', 'useCount', 'fileSize']) {
      if (raw[key] !== undefined && raw[key] !== null && raw[key] !== '') {
        const v = String(raw[key]);
        if (!/^\d+(\.\d+)?$/.test(v) || !Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 8640000000000000) {
          addError(key, 'invalid_amount', { field: key });
        }
      }
    }

    // Propiedad desconocida con datos => no se puede garantizar que se conserve.
    const allowed = new Set([...COMMON_JSON_KEYS, ...(TYPE_JSON_KEYS[type] || [])]);
    const unknownWithData = Object.keys(raw).filter((k) => !allowed.has(k) && raw[k] !== undefined && raw[k] !== null && String(typeof raw[k] === 'object' ? JSON.stringify(raw[k]) : raw[k]).trim() !== '');
    if (unknownWithData.length) {
      addError(unknownWithData[0], 'conflicting_fields', { type, fields: joinNames(unknownWithData) });
    }
    // Un campo de otro tipo con datos también se perdería en silencio.
    const allTypeKeys = Object.keys(TYPE_JSON_KEYS).flatMap((k) => TYPE_JSON_KEYS[k]);
    const wrongTypeData = [...new Set(allTypeKeys)].filter((k) => !allowed.has(k) && raw[k] !== undefined && raw[k] !== null && String(typeof raw[k] === 'object' ? JSON.stringify(raw[k]) : raw[k]).trim() !== '');
    if (!unknownWithData.length && wrongTypeData.length) {
      addError(wrongTypeData[0], 'conflicting_fields', { type, fields: joinNames(wrongTypeData) });
    }

    if (type === 'password') {
      const password = readRawKeys('password', ['password'], LIMITS.password);
      const url = readKeys('url', ['url'], LIMITS.url, false);
      const foundU = present(['username', 'user']);
      const usernameDirect = readKeys('username', ['username', 'user'], LIMITS.username, false);
      const emailRaw = present(['email', 'email_address']).length ? readKeys('email', ['email', 'email_address'], LIMITS.email, false) : '';
      const username = usernameDirect || (foundU.length ? '' : emailRaw);
      if (emailRaw && emailRaw.trim() && !isValidEmail(emailRaw)) addError('email', 'invalid_email', { value: shortValue(emailRaw) });
      if (emailRaw && usernameDirect && emailRaw !== usernameDirect && isValidEmail(emailRaw)) addError('email', 'conflicting_fields', { type, fields: 'email, username' });
      if (!password.trim()) addError('password', 'missing_password', {});
      if (url && !isValidHttpishUrl(url)) addError('url', 'invalid_url', { value: shortValue(url) });
      if (errors.length) return { entry: null, errors, warnings };
      return { entry: { type, title, url, username, password, notes, folder, favorite }, errors, warnings };
    }

    if (type === 'note') {
      const content = notes;
      if (!content) addError('note', 'empty_note', {});
      if (content.length > LIMITS.noteContent) addError('note', 'too_long', { field: 'note', max: LIMITS.noteContent });
      if (errors.length) return { entry: null, errors, warnings };
      return { entry: { type, title, notes: content, folder, favorite }, errors, warnings };
    }

    if (type === 'card') {
      const cardholder = readKeys('cardholdername', ['cardholder', 'cardholder_name', 'card_holder', 'cardholdername'], LIMITS.cardholder, false);
      const cardNumberRaw = readKeys('cardnumber', ['cardNumber', 'cardnumber', 'card_number'], 40, false);
      const cvc = readKeys('cvc', ['cvv', 'cvc', 'card_cvc'], 8, false);
      const expiryRaw = readKeys('expirydate', ['expirydate', 'expiry_date', 'expiry'], 20, false);
      const expMonthRaw = readKeys('exp_month', ['expMonth', 'exp_month', 'expiry_month', 'expiration_month'], 10, false);
      const expYearRaw = readKeys('exp_year', ['expYear', 'exp_year', 'expiry_year', 'expiration_year'], 10, false);
      let digits = '';
      if (!cardNumberRaw) addError('cardnumber', 'missing_card_number', {});
      else {
        const compact = cardNumberRaw.replace(/[\s-]/g, '');
        if (!/^[\d\s-]+$/.test(cardNumberRaw) || !/^\d{12,19}$/.test(compact)) addError('cardnumber', 'invalid_card_number', {});
        else {
          digits = compact;
          if (!luhnValid(compact)) addError('cardnumber', 'invalid_luhn', {});
        }
      }
      if (cvc && !/^\d{3,4}$/.test(cvc)) addError('cvc', 'invalid_cvc', {});
      let parsedExp = { month: '', year: '', ok: true };
      if (expiryRaw) {
        parsedExp = parseExpiry(expiryRaw);
        if (!parsedExp.ok) addError('expirydate', 'invalid_expiry', { value: shortValue(expiryRaw) });
      }
      let explicitMonth = '';
      if (expMonthRaw) {
        if (!/^\d{1,2}$/.test(expMonthRaw) || Number(expMonthRaw) < 1 || Number(expMonthRaw) > 12) addError('exp_month', 'invalid_expiry_month', { value: shortValue(expMonthRaw) });
        else explicitMonth = String(Number(expMonthRaw)).padStart(2, '0');
      }
      let explicitYear = '';
      if (expYearRaw) {
        if (/^\d{4}$/.test(expYearRaw)) {
          const y = Number(expYearRaw);
          if (y < 1900 || y > 2200) addError('exp_year', 'invalid_expiry_year', { value: shortValue(expYearRaw) });
          else explicitYear = expYearRaw;
        } else if (/^\d{2}$/.test(expYearRaw)) {
          const y = Number(expYearRaw);
          explicitYear = String(y < 70 ? 2000 + y : 1900 + y);
        } else addError('exp_year', 'invalid_expiry_year', { value: shortValue(expYearRaw) });
      }
      if (parsedExp.ok && expiryRaw) {
        if (explicitMonth && parsedExp.month && explicitMonth !== parsedExp.month) addError('expirydate', 'expiry_mismatch', {});
        if (explicitYear && parsedExp.year && explicitYear !== parsedExp.year) addError('expirydate', 'expiry_mismatch', {});
      }
      const expMonth = explicitMonth || (parsedExp.ok ? parsedExp.month : '');
      const expYear = explicitYear || (parsedExp.ok ? parsedExp.year : '');
      if ((expMonthRaw || expYearRaw) && !validExpiryPart(expMonth, expYear)) addError('exp_month', 'invalid_expiry_pair', { month: expMonthRaw, year: expYearRaw });
      if (errors.length) return { entry: null, errors, warnings };
      return { entry: { type, title, cardholder, cardNumber: digits, cvv: cvc, expMonth, expYear, notes, folder, favorite }, errors, warnings };
    }

    if (type === 'contact') {
      const contactName = readKeys('full_name', ['contactName', 'contact_name', 'full_name', 'name'], LIMITS.contactName, false);
      const email = readKeys('email', ['email', 'email_address'], LIMITS.email, false);
      const phone = readKeys('phone_number', ['phone', 'phone_number'], LIMITS.phone, false);
      const address = readKeys('address', ['address', 'address1'], LIMITS.address, false);
      const company = readKeys('company', ['company'], LIMITS.company, false);
      if (!contactName && !title && !email && !phone) addError('full_name', 'missing_contact', {});
      if (email && !isValidEmail(email)) addError('email', 'invalid_email', { value: shortValue(email) });
      if (phone && !isValidPhone(phone)) addError('phone_number', 'invalid_phone', { value: shortValue(phone) });
      if (errors.length) return { entry: null, errors, warnings };
      return { entry: { type, title: title || contactName || email || phone, contactName, email, phone, address, company, notes, folder, favorite }, errors, warnings };
    }

    if (type === 'passkey') {
      const credentialId = readKeys('credential_id', ['credentialId', 'credential_id'], LIMITS.credentialId, false);
      const publicKey = readKeys('public_key', ['publicKey', 'public_key'], LIMITS.publicKey, true);
      const privateKey = readKeys('private_key', ['privateKey', 'private_key'], LIMITS.privateKey, true);
      const rpId = readKeys('rp_id', ['rpId', 'rp_id'], LIMITS.rpId, false);
      const url = readKeys('url', ['url'], LIMITS.url, false);
      const username = readKeys('username', ['username', 'user'], LIMITS.username, false);
      if (!credentialId) addError('credential_id', 'missing_passkey', {});
      if (url && !isValidHttpishUrl(url)) addError('url', 'invalid_url', { value: shortValue(url) });
      if (errors.length) return { entry: null, errors, warnings };
      return { entry: { type, title, url, username, rpId, credentialId, publicKey, privateKey, notes, folder, favorite }, errors, warnings };
    }

    // document
    const documentType = readKeys('document_type', ['documentType', 'document_type'], LIMITS.documentType, false);
    const documentNumber = readKeys('document_number', ['documentNumber', 'document_number'], LIMITS.documentNumber, false);
    const documentHolder = readKeys('document_holder', ['documentHolder', 'document_holder'], LIMITS.documentHolder, false);
    const documentExpiry = readKeys('document_expiry', ['documentExpiry', 'document_expiry'], LIMITS.documentExpiry, false);
    const documentIssuer = readKeys('document_issuer', ['documentIssuer', 'document_issuer'], LIMITS.documentIssuer, false);
    const fileName = readKeys('file_name', ['fileName', 'file_name'], LIMITS.fileName, false);
    const mimeType = readKeys('mime_type', ['mimeType', 'mime_type'], 120, false);
    let fileData = '';
    if (raw.fileData !== undefined && raw.fileData !== null) {
      if (typeof raw.fileData !== 'string') addError('fileData', 'invalid_field_type', { field: 'fileData' });
      else {
        fileData = raw.fileData.trim();
        if (fileData && (!isDataUrl(fileData) || fileData.length > DOC_MAX_DATA_URL)) addError('fileData', 'invalid_document_file', {});
      }
    }
    if (!fileData && !fileName && !documentNumber && !documentHolder && (!title || title === 'Documento')) {
      addError('name', 'missing_document', {});
    }
    if (errors.length) return { entry: null, errors, warnings };
    return { entry: { type, title, documentType, documentNumber, documentHolder, documentExpiry, documentIssuer, fileName, fileData, mimeType, notes, folder, favorite }, errors, warnings };
  }

  function validateEntries(entries) {
    if (!Array.isArray(entries)) return { ok: false, error: 'Formato no reconocido: se esperaba una lista de entradas.', errors: [] };
    if (entries.length > MAX_IMPORT_ENTRIES) return { ok: false, error: 'El archivo tiene demasiados elementos (máximo ' + MAX_IMPORT_ENTRIES + ').', errors: [] };
    const errors = [];
    const warnings = [];
    const valid = [];
    entries.forEach((raw, i) => {
      const r = validateStructuredEntry(raw, 'json', i + 1);
      if (r.errors.length) errors.push(...r.errors);
      else if (r.entry) valid.push(r.entry);
      for (const w of r.warnings) warnings.push(w);
    });
    return { ok: true, entries: valid, errors, warnings, totalRows: entries.length, skipped: entries.length - valid.length };
  }

  function parseJsonText(text) {
    const raw = String(text == null ? '' : text);
    if (raw.length > MAX_IMPORT_BYTES) return { ok: false, error: 'El archivo supera el tamaño máximo de 15 MB.' };
    let data;
    try { data = JSON.parse(raw); } catch { return { ok: false, error: 'El archivo no es un JSON válido.' }; }
    const isArray = Array.isArray(data);
    const incoming = isArray ? data : (data && typeof data === 'object' && Array.isArray(data.entries) ? data.entries : null);
    if (!incoming) return { ok: false, error: 'Formato no reconocido: se esperaba una lista de entradas o { "entries": [...] }.' };
    if (incoming.length > MAX_IMPORT_ENTRIES) return { ok: false, error: 'El archivo tiene demasiados elementos (máximo ' + MAX_IMPORT_ENTRIES + ').' };
    const errors = [];
    const warnings = [];
    const entries = [];
    if (data && !isArray) {
      if (data.trash !== undefined && !Array.isArray(data.trash)) errors.push(makeIssue('error', 'invalid_trash', {}, { context: 'json' }));
      if (data.folders !== undefined && !Array.isArray(data.folders)) errors.push(makeIssue('error', 'invalid_folders', {}, { context: 'json' }));
      else if (Array.isArray(data.folders)) {
        data.folders.forEach((f, i) => {
          if (typeof f !== 'string' || !String(f).trim() || String(f).length > LIMITS.folder || hasControlChars(f, false)) {
            errors.push(makeIssue('error', 'invalid_folders', {}, { context: 'json', row: i + 1 }));
          }
        });
      }
    }
    incoming.forEach((item, i) => {
      const r = validateStructuredEntry(item, 'json', i + 1);
      if (r.errors.length) errors.push(...r.errors);
      else if (r.entry) entries.push(r.entry);
      for (const w of r.warnings) warnings.push(w);
    });
    let trashCount = 0;
    if (data && !isArray && Array.isArray(data.trash)) {
      trashCount = data.trash.length;
      if (incoming.length + trashCount > MAX_IMPORT_ENTRIES + 5000) {
        errors.push(makeIssue('error', 'invalid_trash', {}, { context: 'json' }));
      } else {
        data.trash.forEach((item, i) => {
          const r = validateStructuredEntry(item, 'trash', i + 1);
          if (r.errors.length) errors.push(...r.errors);
          for (const w of r.warnings) warnings.push(w);
        });
      }
    }
    return {
      ok: true, data, entries, incomingCount: incoming.length, trashCount,
      errors, warnings, skipped: incoming.length - entries.length, totalRows: incoming.length, format: 'json',
    };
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

  async function parseXlsxBytes(bytes, opts) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (u8.length > MAX_IMPORT_BYTES) return { ok: false, error: 'El archivo supera el tamaño máximo de 15 MB.' };
    if (isOldXls(u8)) return { ok: false, error: 'El formato .xls antiguo no es compatible. Guarda el archivo como Excel .xlsx o CSV.' };
    if (!isZipBytes(u8)) return { ok: false, error: 'El archivo no es un Excel .xlsx válido.' };
    try {
      const sheets = await parseXlsx(u8);
      const res = entriesFromSheets(sheets, opts);
      return Object.assign({ sheets: sheets.map((s) => s.name) }, res);
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'No se pudo leer el Excel.' };
    }
  }

  function parseCsvText(text, opts) {
    if (String(text == null ? '' : text).length > MAX_IMPORT_BYTES) return { ok: false, error: 'El archivo supera el tamaño máximo de 15 MB.' };
    try {
      const rows = parseCsv(text);
      const res = entriesFromRows(rows, opts);
      return Object.assign({ format: 'csv' }, res);
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'No se pudo leer el CSV.' };
    }
  }

  /* ---------------------------------------------------------------- */
  /* Asistente de mapeo (paso 1: tipo por columna; paso 2: campos)     */
  /* ---------------------------------------------------------------- */
  const TYPE_INFERENCE_KEYS = {
    password: ['password'],
    note: ['password'],
    card: ['cardnumber', 'cardholder', 'cvc', 'expirydate', 'expmonth', 'expyear'],
    contact: ['contact_name', 'email', 'phone', 'address', 'company', 'city', 'country', 'state', 'zipcode'],
    passkey: ['credential_id', 'public_key', 'private_key', 'rp_id'],
    document: ['document_type', 'document_number', 'document_holder', 'document_expiry', 'document_issuer', 'file_name'],
  };

  function cellPreview(value, max = 44) {
    const s = txt(value).replace(/\s+/g, ' ');
    if (!s) return '';
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  /** Normaliza un análisis de hoja para la UI: columnas no vacías, muestra de valores y sugerencias. */
  function analyzeMatrix(rows, sheetName) {
    const list = Array.isArray(rows) ? rows : [];
    let headerIdx = findHeaderRow(list);
    if (!headerIdx) {
      // Sin encabezados reconocidos, el asistente igualmente debe poder mostrar
      // el archivo: se supone que la primera fila con más celdas es la cabecera.
      let best = -1;
      let bestCells = 0;
      for (let i = 0; i < Math.min(list.length, 10); i++) {
        const cells = (list[i] || []).filter((c) => txt(c) !== '').length;
        if (cells > bestCells) { bestCells = cells; best = i; }
      }
      if (best < 0) return null;
      headerIdx = { index: best };
    }
    const headerRow = list[headerIdx.index] || [];
    const width = headerRow.length;
    const columns = [];
    for (let c = 0; c < width; c++) {
      const name = txt(headerRow[c]);
      const key = ALIAS_MAP.get(normHeader(name)) || '';
      const samples = [];
      let nonEmpty = 0;
      for (let i = headerIdx.index + 1; i < list.length; i++) {
        const v = txt((list[i] || [])[c]);
        if (!v) continue;
        nonEmpty++;
        if (samples.length < 3) samples.push(cellPreview(v));
      }
      if (!name && nonEmpty === 0) continue;
      columns.push({ index: c, name: name || '', suggested: key, samples, nonEmpty });
    }
    const mappedKeys = new Set(columns.map((c) => c.suggested).filter(Boolean));
    // Tipo inferido con la misma regla que usa la importación, sobre una hoja
    // de muestra para saber qué bloque es de contraseñas, tarjetas, etc.
    const guessed = {};
    for (const t of ENTRY_TYPES) guessed[t] = false;
    // Cada columna reconocida «vota» por los tipos a los que pertenece.
    const votes = {};
    for (const t of ENTRY_TYPES) votes[t] = 0;
    for (const col of columns) {
      if (!col.suggested) continue;
      for (const t of ENTRY_TYPES) {
        if ((TYPE_INFERENCE_KEYS[t] || []).includes(col.suggested)) votes[t]++;
      }
    }
    for (const t of ENTRY_TYPES) guessed[t] = votes[t] > 0;
    return {
      name: sheetName || '', headerIndex: headerIdx.index, header: columns.map((c) => c.name),
      columns, recognized: headerIdx.recognized || 0, guessed,
      assumedHeader: headerIdx.recognized == null,
    };
  }

  async function analyzeXlsx(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (u8.length > MAX_IMPORT_BYTES) return { ok: false, error: 'El archivo supera el tamaño máximo de 15 MB.' };
    if (isOldXls(u8)) return { ok: false, error: 'El formato .xls antiguo no es compatible. Guarda el archivo como Excel .xlsx o CSV.' };
    if (!isZipBytes(u8)) return { ok: false, error: 'El archivo no es un Excel .xlsx válido.' };
    try {
      const sheets = await parseXlsx(u8);
      const out = [];
      for (const sheet of sheets) {
        const a = analyzeMatrix(sheet.rows, sheet.name);
        if (a) out.push(a);
      }
      if (!out.length) return { ok: false, code: 'no_header', error: 'No se reconoció la fila de encabezados. Descarga la plantilla e incluye columnas como name, url, username, password, note o folder.' };
      return { ok: true, sheets: out };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'No se pudo leer el Excel.' };
    }
  }

  function analyzeCsv(text) {
    if (String(text == null ? '' : text).length > MAX_IMPORT_BYTES) return { ok: false, error: 'El archivo supera el tamaño máximo de 15 MB.' };
    try {
      const rows = parseCsv(text);
      const a = analyzeMatrix(rows, '');
      if (!a) return { ok: false, code: 'no_header', error: 'No se reconoció la fila de encabezados. Descarga la plantilla e incluye columnas como name, url, username, password, note o folder.' };
      return { ok: true, format: 'csv', sheets: [a] };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'No se pudo leer el CSV.' };
    }
  }

  /** Paso 1 → paso 2: dado un tipo por columna ("omit", "type" o un campo), propone columnas y campos que faltan. */
  function mapForType(columns, role, type) {
    const colMap = {};
    const filled = new Set();
    const applicable = MAP_FIELDS.filter((f) => f.types.includes(type));
    const applicableKeys = new Set(applicable.map((f) => f.key));
    const isOmit = (r) => r === 'omit' || r === '';
    const roleVals = Object.values(role || {}).filter((r) => !isOmit(r));
    const untouched = roleVals.length === 0;
    let assigned = 0;
    for (const col of columns || []) {
      const r = (role || {})[col.index];
      // Columna sin tocar: si el encabezado se reconoce y el campo aplica a
      // este tipo, se propone; si no, queda como "no se carga".
      const eff = r === undefined || r === '' ? (col.suggested || 'omit') : r;
      if (isOmit(eff)) continue;
      if (eff === 'type') { colMap[col.index] = 'type'; continue; }
      if (eff === 'ignore') continue;
      if (!applicableKeys.has(eff)) continue;
      if (filled.has(eff)) continue;
      colMap[col.index] = eff;
      filled.add(eff);
      assigned++;
    }
    const required = (REQUIRED_FIELDS[type] || []).filter((k) => applicableKeys.has(k));
    const suggested = (SUGGESTED_FIELDS[type] || []).filter((k) => applicableKeys.has(k));
    // Columnas del tipo que quedaron sin asignar (se muestran como "no se carga").
    const omitted = {};
    for (const col of columns || []) {
      const r = (role || {})[col.index];
      if (r === 'omit' || r === 'ignore') omitted[col.index] = true;
    }
    const missingRequired = [];
    for (const group of REQUIRED_ANY[type] || []) {
      if (!group.some((k) => filled.has(k))) missingRequired.push(group[0]);
    }
    return {
      type, colMap, filled: [...filled], required, suggested, omitted,
      missingRequired,
      missingSuggested: suggested.filter((k) => !filled.has(k)),
      untouched,
    };
  }

  /* ---------------------------------------------------------------- */
  /* API pública                                                       */
  /* ---------------------------------------------------------------- */
  const api = {
    TEMPLATE_HEADERS, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, MAX_IMPORT_ENTRIES, ENTRY_TYPES,
    MAP_FIELDS, MAP_FIELD_LABELS, MAP_FIELD_BY_KEY, REQUIRED_FIELDS, REQUIRED_ANY, SUGGESTED_FIELDS,
    parseCsv, buildCsv, parseXlsx, buildXlsx, unzip, zipStore, crc32,
    parseCsvText, parseXlsxBytes, parseJsonText, entriesFromRows, entriesFromSheets,
    analyzeMatrix, analyzeCsv, analyzeXlsx, mapForType,
    validateEntries, validateStructuredEntry, formatIssue, luhnValid, isValidHttpishUrl,
    buildTemplateCsv, buildTemplateXlsx, buildExportCsv, buildExportXlsx,
    exportRows, entryToRow, parseExpiry, normHeader, decodeXml,
  };
  root.VPImport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
