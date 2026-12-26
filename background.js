/* AsyncVault · service worker autocontenido.
 * GENERADO por scripts/build-background.mjs: no editar a mano; editar
 * background.core.js o lib/*.js y volver a ejecutar el script.
 * Se concatena todo en un solo archivo para que Chrome registre el service
 * worker sin depender de importScripts ni de módulos ES.
 */

/* ---- lib/util.js ---- */
'use strict';

/** Utilidades sin dependencias, compartidas por todas las vistas. */
(function () {
  const enc = new TextEncoder();
  const rootGlobal = typeof window !== 'undefined' ? window : globalThis;
  const i18n = () => (rootGlobal.VPI18N && typeof rootGlobal.VPI18N.t === 'function' ? rootGlobal.VPI18N : null);
  const tr = (key) => { const i = i18n(); return i ? i.t(key) : key; };
  const locale = () => { const i = i18n(); return i && typeof i.locale === 'function' ? i.locale() : 'es'; };

  /** sha256(hex) de una cadena. */
  async function sha256Hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', enc.encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function bytesToB64(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }

  function b64ToBytes(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function bytesToHex(bytes) {
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function hexToBytes(hex) {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }

  /** Formato de fecha relativo según el idioma activo. */
  function timeAgo(ts) {
    const en = locale() === 'en';
    if (!ts) return en ? 'never' : 'nunca';
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 45) return en ? 'just now' : 'hace un momento';
    const m = Math.round(s / 60);
    if (m < 60) return en ? `${m} min ago` : `hace ${m} min`;
    const h = Math.round(m / 60);
    if (h < 24) return en ? `${h} h ago` : `hace ${h} h`;
    const d = Math.round(h / 24);
    if (d === 1) return en ? 'yesterday' : 'ayer';
    if (d < 30) return en ? `${d} days ago` : `hace ${d} días`;
    return new Date(ts).toLocaleDateString(en ? 'en' : 'es', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function fmtDate(ts) {
    if (!ts) return '—';
    return new Date(ts).toLocaleDateString(locale() === 'en' ? 'en' : 'es', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function fmtDateTime(ts) {
    if (!ts) return '—';
    return new Date(ts).toLocaleString(locale() === 'en' ? 'en' : 'es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  /**
   * Sitio legible a partir de una URL o dominio.
   * "https://www.accounts.google.com/x" -> "google.com"
   */
  function hostnameOf(input) {
    if (!input) return '';
    let s = String(input).trim();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      // Un texto sin esquema: solo lo tratamos como dominio si lo parece.
      if (!/^[\w-]+(\.[\w-]+)+/.test(s) && !/^localhost(:\d+)?/i.test(s)) return '';
      s = 'https://' + s;
    }
    try {
      return new URL(s).hostname.replace(/^www\./i, '').toLowerCase();
    } catch {
      return '';
    }
  }

  /**
   * Host que usa la bóveda para agrupar credenciales. Igual que hostnameOf,
   * pero los hosts "locales" (IP, localhost, *.local, *.test, sin punto)
   * conservan el puerto: así varios servidores en 127.0.0.1:PUERTO no chocan.
   */
  function hostFromUrl(input) {
    if (!input) return '';
    let s = String(input).trim();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      if (!/^[\w-]+(\.[\w-]+)+/.test(s) && !/^localhost(:\d+)?/i.test(s)) return '';
      s = 'https://' + s;
    }
    try {
      const u = new URL(s);
      if (!/^https?:$/.test(u.protocol)) return '';
      const h = u.hostname.replace(/^www\./i, '').toLowerCase();
      const local = /^(\d{1,3}\.){3}\d{1,3}$/.test(h) || h === 'localhost' || /\.(local|test|localhost)$/.test(h) || !h.includes('.');
      return local && u.port ? `${h}:${u.port}` : h;
    } catch {
      return '';
    }
  }

  function isValidHttpUrl(input) {
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : 'https://' + input);
      return /^https?:$/.test(u.protocol) && !!u.hostname;
    } catch {
      return false;
    }
  }

  function normalizeUrl(input) {
    const s = String(input || '').trim();
    if (!s) return '';
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s;
  }

  /** "https://www.google.com/accounts" -> "google.com/accounts" */
  function shortUrl(input) {
    try {
      const u = new URL(normalizeUrl(input));
      const host = u.hostname.replace(/^www\./i, '');
      const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
      return host + path;
    } catch {
      return String(input || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
    }
  }

  /** Paleta estable para avatares por hash de texto. */
  const TONES = ['#2C68F6', '#7C5CFC', '#0E9E8E', '#D9730D', '#C2417A', '#3B82F6', '#16A085', '#B45309', '#6D28D9', '#2563EB', '#DB2777', '#0D9488'];
  const SPECIAL_TONES = {
    google: ['#4285F4', 'G'], github: ['#24292F', 'G'], apple: ['#1D1D1F', 'A'], microsoft: ['#0078D4', 'M'],
    facebook: ['#1877F2', 'F'], instagram: ['#C13584', 'I'], x: ['#111', 'X'], twitter: ['#1D9BF0', 'T'],
    amazon: ['#FF9900', 'A'], netflix: ['#E50914', 'N'], spotify: ['#1DB954', 'S'], linkedin: ['#0A66C2', 'L'],
    telegram: ['#229ED9', 'T'], whatsapp: ['#25D366', 'W'], steam: ['#1B2838', 'S'], discord: ['#5865F2', 'D'],
    reddit: ['#FF4500', 'R'], paypal: ['#003087', 'P'], dropbox: ['#0061FF', 'D'], notion: ['#111', 'N'],
    figma: ['#A259FF', 'F'], slack: ['#4A154B', 'S'], gitlab: ['#FC6D26', 'G'], bitbucket: ['#0052CC', 'B'],
    cloudflare: ['#F38020', 'C'], openai: ['#10A37F', 'O'], anthropic: ['#D97757', 'A'],
  };

  function hashHue(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function siteTone(text) {
    return TONES[hashHue(String(text || '?')) % TONES.length];
  }

  /** Nombre base del dominio: "accounts.google.com" -> "google". */
  function baseName(host) {
    // Un host local con puerto (127.0.0.1:8080, localhost:3000) es su propio nombre.
    const h = String(host || '').toLowerCase().replace(/^www\./, '');
    if (/^[^:]+:\d+$/.test(h) && (/^(\d{1,3}\.){3}\d{1,3}$/.test(h.split(':')[0]) || h.startsWith('localhost:') || !h.split(':')[0].includes('.'))) return h;
    const parts = h.split('.').filter(Boolean);
    if (!parts.length) return '';
    if (parts.length === 1) return parts[0];
    const two = ['co', 'com', 'org', 'net', 'gov', 'edu', 'gob', 'ac'];
    if (parts.length >= 3 && two.includes(parts[parts.length - 2])) return parts[parts.length - 3];
    return parts[parts.length - 2];
  }

  function siteLetter(name) {
    const base = String(name || '?').replace(/^www\./i, '').trim();
    const ch = base.charAt(0).toUpperCase();
    return /[A-ZÁÉÍÓÚÑ0-9]/.test(ch) ? ch : '#';
  }

  function initialOf(name) {
    const s = String(name || '').trim();
    if (!s) return '?';
    return s.replace(/^www\./i, '').charAt(0).toUpperCase();
  }

  function fileToDataUrl(file, maxBytes = 64 * 1024) {
    return new Promise((resolve, reject) => {
      if (file.size > maxBytes) {
        reject(new Error(tr('La imagen es demasiado grande (máx. 48 KB).')));
        return;
      }
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error(tr('No se pudo leer la imagen.')));
      r.readAsDataURL(file);
    });
  }

  function debounce(fn, ms = 120) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  function uid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + bytesToHex(crypto.getRandomValues(new Uint8Array(8)));
  }

  /* ------------------------------------------------------------------ */
  /* Contraseñas sugeridas según las reglas que pide la página            */
  /* ------------------------------------------------------------------ */
  const PW_LOWER = 'abcdefghijkmnopqrstuvwxyz';
  const PW_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const PW_DIGITS = '23456789';
  const PW_SYMBOLS = '!@#$%&*?-_=+.:';

  function pwRandomIndex(max) {
    if (!(max > 0)) return 0;
    const limit = Math.floor(0x100000000 / max) * max;
    const buf = new Uint32Array(1);
    let v;
    do { crypto.getRandomValues(buf); v = buf[0]; } while (v >= limit);
    return v % max;
  }

  function expandRegexClass(body) {
    const set = new Set();
    for (let i = 0; i < body.length; i++) {
      let ch = body[i];
      if (ch === '\\' && i + 1 < body.length) {
        const nx = body[++i];
        if (nx === 'd') { for (let c = 48; c <= 57; c++) set.add(String.fromCharCode(c)); continue; }
        if (nx === 'w') { for (const c of 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_') set.add(c); continue; }
        if (nx === 's') continue;
        ch = nx;
      }
      if (body[i + 1] === '-' && i + 2 < body.length) {
        let end = body[i + 2];
        if (end === '\\' && i + 3 < body.length) end = body[i + 3];
        const a = ch.charCodeAt(0), b = end.charCodeAt(0);
        if (a > 0 && b >= a && b - a < 128) {
          for (let c = a; c <= b; c++) set.add(String.fromCharCode(c));
          i = body[i + 2] === '\\' ? i + 3 : i + 2;
          continue;
        }
      }
      set.add(ch);
    }
    return set;
  }

  /**
   * Interpreta las reglas de contraseña declaradas en un campo (minlength,
   * maxlength, pattern) y en el texto de ayuda del formulario.
   * Devuelve una política normalizada con `length` (longitud sugerida:
   * el mínimo pedido por la página; 16 por defecto) y las clases de caracteres.
   */
  function parsePasswordPolicy(attrs = {}, rawText = '') {
    const raw = String(rawText || '');
    const text = raw.toLowerCase();
    const pattern = String((attrs && attrs.pattern) || '');
    const policy = {
      minLength: 0, maxLength: 0, length: 0,
      lower: true, upper: true, digits: true, symbols: true,
      symbolChars: PW_SYMBOLS, noSpaces: true, pattern,
    };
    const readNum = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
    const minAttr = readNum(attrs && (attrs.minLength ?? attrs.minlength));
    const maxAttr = readNum(attrs && (attrs.maxLength ?? attrs.maxlength));
    if (minAttr && minAttr <= 256) policy.minLength = Math.max(policy.minLength, minAttr);
    if (maxAttr && maxAttr <= 1024) policy.maxLength = maxAttr;

    const afterIsClass = (idx) => /^\s*(?:may[uú]scul|min[uú]scul|n[uú]mero|d[ií]gitos?|s[ií]mbolos?|simbolos?|signos?|letras?(?:\s+y\s+(?:n[uú]meros?|d[ií]gitos?))?|uppercase|lowercase|digits?|symbols?|special|especial|car[aá]cter\s+especial)/i.test(raw.slice(idx, idx + 28));
    const applyMin = (idx, value) => {
      if (!value || value < 1 || value > 256) return;
      if (afterIsClass(idx)) return;
      policy.minLength = Math.max(policy.minLength, value);
    };
    const tryRange = (m) => {
      if (!m || m[2] === undefined) return false;
      const a = Number(m[1]), b = Number(m[2]);
      if (!(a > 0 && b >= a && b <= 1024)) return false;
      applyMin(m.index + m[0].length, a);
      if (!policy.maxLength || b < policy.maxLength) policy.maxLength = b;
      return true;
    };
    let m;
    // "mínimo 8", "al menos 8", "at least 8", "min. 8", ">= 8"
    for (const re of [
      /(?:m[ií]n(?:imo)?|m[ií]n\.|al menos|minimum|at least|\bmin\b)\s*:?\s*(?:de\s*)?(\d{1,3})/gi,
      /(?:>=?)\s*(\d{1,3})/g,
    ]) {
      while ((m = re.exec(raw))) applyMin(m.index + m[0].length, Number(m[1]));
    }
    // rangos: "entre 8 y 20", "de 8 a 20", "8-20 caracteres"
    for (const re of [
      /(?:entre|between)\s+(\d{1,3})\s+(?:y|and|a|to|-|–)\s+(\d{1,3})/gi,
      /\bde\s+(\d{1,3})\s+a\s+(\d{1,3})\b/gi,
      /(\d{1,3})\s*(?:a|-|–)\s*(\d{1,3})\s*(?:caracteres|characters|chars|letras|d[ií]gitos)/gi,
    ]) {
      while ((m = re.exec(raw))) {
        const a = Number(m[1]), b = Number(m[2]);
        if (!(a > 0 && b >= a && b <= 1024)) continue;
        const before = raw.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
        const after = raw.slice(m.index + m[0].length, m.index + m[0].length + 24).toLowerCase();
        // "de 6 a 8 letras" no es una longitud: exige contexto de caracteres/contraseña.
        const hasCharsWord = /(?:caracteres|characters|chars|letras|d[ií]gitos)/i.test(m[0]);
        const ctxOk = hasCharsWord
          || /(?:entre|between)\s*$/.test(before)
          || /(?:contrase[nñ]a|password|clave|m[ií]nimo|al menos|m[aá]ximo|car[aá]cter)/.test(before)
          || /^\s*(?:caracteres|characters|chars)/.test(after);
        if (!ctxOk) continue;
        applyMin(m.index + m[0].length, a);
        if (!policy.maxLength || b < policy.maxLength) policy.maxLength = b;
      }
    }
    for (const re of [
      /(\d{1,3})\s*(?:caracteres|characters|chars|letras|d[ií]digitos)\s*(?:como\s+)?(?:m[ií]n(?:imo)?|minimum)/gi,
    ]) {
      while ((m = re.exec(raw))) applyMin(m.index + m[0].length, Number(m[1]));
    }
    // "8 o más caracteres", "8+", "8 caracteres"
    for (const re of [
      /(\d{1,3})\s*(?:o\s+m[aá]s|or\s+more|\+)\s*(?:caracteres|characters|chars)?/gi,
      /(\d{1,3})\s+caracteres\b/gi,
      /(\d{1,3})\s+(?:characters|chars)\b/gi,
      /(\d{1,3})\s*(?:caracteres|characters|chars|letras|d[ií]digitos)\s*(?:como\s+)?(?:m[ií]n(?:imo)?|minimum)/gi,
    ]) {
      while ((m = re.exec(raw))) {
        const idx = m.index;
        const before = raw.slice(Math.max(0, idx - 40), idx).toLowerCase();
        if (/(?:m[aá]x(?:imo)?|m[aá]x\.|hasta|maximum|at most|\bmax\b|no\s+m[aá]s\s+de|up\s+to)\s*:?\s*(?:de\s*)?$/.test(before)) continue;
        // Segunda cota de un rango ("entre 8 y 20 caracteres", "de 8 a 16 caracteres"): es el máximo, no el mínimo.
        if (/(?:entre|between)\s+\d{1,3}\s+(?:y|and|a|to|-|–)\s*$/.test(before)) continue;
        if (/(?:de\s+)?\d{1,3}\s*(?:a|-|–)\s*$/.test(before)) continue;
        applyMin(idx + m[0].length, Number(m[1]));
      }
    }
    // máximo
    for (const re of [
      /(?:m[aá]x(?:imo)?|m[aá]x\.|como\s+m[aá]ximo|maximum|at most|\bmax\b|hasta)\s*:?\s*(?:de\s*)?(\d{1,3})/gi,
      /(\d{1,3})\s*(?:caracteres|characters|chars)\s*(?:como\s+)?m[aá]x(?:imo)?/gi,
      /(?:no\s+m[aá]s\s+de|up\s+to)\s+(\d{1,3})/gi,
    ]) {
      while ((m = re.exec(raw))) {
        const v = Number(m[1]);
        if (v > 0 && (!policy.maxLength || v < policy.maxLength)) policy.maxLength = v;
      }
    }

    const mentionsUpper = /may[uú]scul|uppercase|upper[-\s]?case/.test(text);
    const mentionsLower = /min[uú]scul|lowercase|lower[-\s]?case/.test(text);
    const mentionsDigit = /n[uú]mero|d[ií]gito|\bdigit|0-9/.test(text);
    const mentionsSymbol = /s[ií]mbolo|simbolo|special|especial|signo|puntuaci[oó]n|no\s+alfanum|car[aá]cter(?:es)?\s+especial/.test(text);
    const mentionsAlnum = /alfanum[eé]ric|alphanumeric|letras?\s+y\s+n[uú]meros?|letters?\s+and\s+(?:numbers|digits)/.test(text);
    const onlyNumbers = /solo\s+(?:n[uú]meros|d[ií]gitos)|only\s+(?:numbers|digits)|numer(?:ic|ica)\s+only/.test(text);
    const onlyLetters = /solo\s+letras(?!\s+y\s+(?:n[uú]meros?|d[ií]gitos?|signos?|s[ií]mbolos?))|letters?\s+only|solo\s+caracteres\s+alfab/.test(text);
    const noSymbols = /(?:sin|no\s+(?:uses?|usar|incluir|se\s+permiten?)|without)\s+(?:los\s+)?(?:s[ií]mbolos?|simbolos?|signos?|caracteres\s+especiales|special\s+characters)/.test(text)
      || /solo\s+(?:alfanum[eé]ric|letras|n[uú]meros)|only\s+(?:alphanumeric|letters|numbers)/.test(text);

    if (onlyNumbers) {
      policy.lower = false; policy.upper = false; policy.digits = true; policy.symbols = false;
    } else if (onlyLetters) {
      policy.lower = true; policy.upper = true; policy.digits = false; policy.symbols = false;
    } else {
      if (mentionsAlnum && !mentionsSymbol) policy.symbols = false;
      if (mentionsUpper) policy.upper = true;
      if (mentionsLower) policy.lower = true;
      if (mentionsDigit) policy.digits = true;
      if (mentionsSymbol) policy.symbols = true;
      if (noSymbols) policy.symbols = false;
    }

    if (pattern) {
      const classRe = /\[(\^?)((?:\\.|[^\]])*)\]/g;
      const allowed = new Set();
      let hasAllowedClass = false;
      let symPool = '';
      let cm;
      while ((cm = classRe.exec(pattern))) {
        const neg = cm[1] === '^';
        const body = cm[2];
        if (neg) {
          if (/A-Z|a-z|0-9|\\d|\\w/.test(body)) policy.symbols = true;
          continue;
        }
        const chars = expandRegexClass(body);
        let hasL = false, hasU = false, hasD = false;
        for (const ch of chars) {
          if (/[a-z]/.test(ch)) hasL = true;
          else if (/[A-Z]/.test(ch)) hasU = true;
          else if (/[0-9]/.test(ch)) hasD = true;
          else if (!/\s/.test(ch)) symPool += ch;
        }
        const before = pattern.slice(0, cm.index);
        const inLook = /\(\?[=!][^)]*$/.test(before);
        if (inLook) {
          if (hasL) policy.lower = true;
          if (hasU) policy.upper = true;
          if (hasD) policy.digits = true;
          if (symPool) policy.symbols = true;
        } else {
          hasAllowedClass = true;
          for (const ch of chars) allowed.add(ch);
        }
      }
      if (hasAllowedClass && allowed.size) {
        let l = false, u = false, d = false, syms = '';
        for (const ch of allowed) {
          if (/[a-z]/.test(ch)) l = true;
          else if (/[A-Z]/.test(ch)) u = true;
          else if (/[0-9]/.test(ch)) d = true;
          else if (!/\s/.test(ch)) syms += ch;
        }
        policy.lower = l; policy.upper = u; policy.digits = d; policy.symbols = !!syms;
        if (syms) policy.symbolChars = syms;
      } else {
        if (/\\d/.test(pattern)) policy.digits = true;
        if (/\\W|\\S/.test(pattern)) policy.symbols = true;
      }
      if (policy.symbols && symPool && !hasAllowedClass) {
        const uniq = [...new Set(symPool)].join('');
        if (uniq) policy.symbolChars = uniq;
      }
      const exact = /\{(\d+)\}/.exec(pattern);
      if (exact) {
        const n = Number(exact[1]);
        if (n > 0 && n <= 256) { policy.minLength = Math.max(policy.minLength, n); policy.maxLength = n; }
      } else if ((m = /\{(\d+),(\d*)\}/.exec(pattern))) {
        const a = Number(m[1]);
        if (a > 0 && a <= 256) policy.minLength = Math.max(policy.minLength, a);
        if (m[2] !== '') {
          const b = Number(m[2]);
          if (b > 0 && b <= 1024 && (!policy.maxLength || b < policy.maxLength)) policy.maxLength = b;
        }
      }
    }

    if (policy.symbolChars) policy.symbolChars = [...new Set(String(policy.symbolChars).replace(/[A-Za-z0-9\s]/g, ''))].join('') || PW_SYMBOLS;
    const classCount = [policy.lower, policy.upper, policy.digits, policy.symbols].filter(Boolean).length;
    let len = policy.minLength > 0 ? policy.minLength : 16;
    if (policy.maxLength > 0 && len > policy.maxLength) len = policy.maxLength;
    if (len < classCount && policy.maxLength > 0) len = Math.min(classCount, policy.maxLength);
    else if (len < classCount) len = classCount;
    if (len < 1) len = 1;
    if (len > 256) len = 256;
    policy.length = len;
    return policy;
  }

  /** Genera una contraseña aleatoria que cumple la política indicada. */
  function generatePasswordFromPolicy(policy) {
    const p = policy || {};
    const sets = [];
    if (p.lower !== false) sets.push(PW_LOWER);
    if (p.upper !== false) sets.push(PW_UPPER);
    if (p.digits !== false) sets.push(PW_DIGITS);
    if (p.symbols !== false) {
      const syms = String(p.symbolChars || PW_SYMBOLS).replace(/[A-Za-z0-9\s]/g, '');
      sets.push(syms || PW_SYMBOLS);
    }
    if (!sets.length) sets.push(PW_LOWER);
    let length = Math.min(256, Math.max(1, Number(p.length) || Number(p.minLength) || 16));
    if (Number(p.maxLength) > 0 && length > Number(p.maxLength)) length = Number(p.maxLength);
    if (sets.length > length) sets.length = length;
    let patternRe = null;
    if (p.pattern) { try { patternRe = new RegExp('^(?:' + p.pattern + ')$'); } catch { patternRe = null; } }
    let last = '';
    for (let attempt = 0; attempt < 500; attempt++) {
      const alphabet = sets.join('');
      const chars = sets.map((set) => set[pwRandomIndex(set.length)]);
      while (chars.length < length) chars.push(alphabet[pwRandomIndex(alphabet.length)]);
      for (let i = chars.length - 1; i > 0; i--) {
        const j = pwRandomIndex(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
      }
      const pw = chars.slice(0, length).join('');
      last = pw;
      if (!patternRe || patternRe.test(pw)) return pw;
    }
    return last;
  }

  /** Metadatos de los tipos de elemento de la bóveda (compartidos por panel y popup). */
  const ENTRY_TYPE_INFO = {
    password: { get label() { return tr('Contraseña'); }, get plural() { return tr('Contraseñas'); }, icon: 'keyRound' },
    passkey: { get label() { return tr('Passkey'); }, get plural() { return tr('Passkeys'); }, icon: 'fingerprint' },
    note: { get label() { return tr('Nota segura'); }, get plural() { return tr('Notas seguras'); }, icon: 'fileText' },
    card: { get label() { return tr('Tarjeta'); }, get plural() { return tr('Tarjetas'); }, icon: 'creditCard' },
    contact: { get label() { return tr('Contacto'); }, get plural() { return tr('Contactos'); }, icon: 'userRound' },
    document: { get label() { return tr('Documento'); }, get plural() { return tr('Documentos'); }, icon: 'fileText' },
  };
  function entryTypeInfo(type) {
    return ENTRY_TYPE_INFO[type] || ENTRY_TYPE_INFO.password;
  }
  function formatBytes(n) {
    const v = Number(n) || 0;
    if (v < 1024) return `${v} B`;
    if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
    return `${(v / (1024 * 1024)).toFixed(1)} MB`;
  }
  function maskCardNumber(num) {
    const d = String(num || '').replace(/\D/g, '');
    if (!d) return '';
    const last = d.slice(-4);
    return d.length > 4 ? `•••• •••• •••• ${last}` : last;
  }
  function maskDocument(num) {
    const s = String(num || '');
    if (s.length <= 4) return s;
    return '••••' + s.slice(-4);
  }

  /* ---------- sugerencias de dominio para correos ---------- */
  // Dominios más habituales; se ofrecen al escribir «@» (o parte del dominio)
  // en las pantallas de inicio de sesión y registro.
  const EMAIL_DOMAINS = [
    'gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com',
    'icloud.com', 'live.com', 'protonmail.com', 'gmx.com',
  ];

  /** Devuelve los correos completos sugeridos para lo escrito (p. ej. «ana» o «ana@g»). */
  function emailSuggestions(value) {
    const raw = String(value == null ? '' : value);
    if (!raw || /\s/.test(raw)) return [];
    const at = raw.indexOf('@');
    if (at === -1) {
      // Aún sin «@»: se proponen los dominios para lo que lleva escrito.
      return EMAIL_DOMAINS.map((domain) => raw + '@' + domain);
    }
    if (at <= 0) return [];
    if (raw.indexOf('@', at + 1) !== -1) return [];
    const local = raw.slice(0, at);
    const typed = raw.slice(at + 1).toLowerCase();
    const out = [];
    for (const domain of EMAIL_DOMAINS) {
      if (domain !== typed && domain.startsWith(typed)) out.push(local + '@' + domain);
    }
    return out;
  }

  let emailSuggestSeq = 0;
  /**
   * Conecta un <input type="email"> con un desplegable de dominios sugeridos.
   * Teclado: ↑/↓ para elegir, Enter/Tab para completar, Esc para cerrar.
   */
  function attachEmailSuggest(input) {
    if (!input || input.dataset.emailSuggest === '1') return null;
    if (!input.parentNode) return null;
    input.dataset.emailSuggest = '1';
    if (!input.getAttribute('autocomplete')) input.setAttribute('autocomplete', 'email');
    input.setAttribute('spellcheck', 'false');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');

    const host = document.createElement('span');
    host.className = 'email-suggest-host';
    input.parentNode.insertBefore(host, input);
    host.appendChild(input);

    const list = document.createElement('span');
    list.className = 'email-suggest';
    list.id = `email-suggest-${++emailSuggestSeq}`;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', tr('Dominios sugeridos'));
    list.hidden = true;
    host.appendChild(list);
    input.setAttribute('aria-controls', list.id);

    let items = [];
    let active = -1;

    function close() {
      if (list.hidden && !list.children.length) return;
      list.hidden = true;
      list.textContent = '';
      items = [];
      active = -1;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function markActive() {
      const opts = [...list.children];
      opts.forEach((el, i) => {
        el.classList.toggle('is-active', i === active);
        el.setAttribute('aria-selected', i === active ? 'true' : 'false');
      });
      if (active >= 0 && opts[active]) {
        input.setAttribute('aria-activedescendant', opts[active].id);
        opts[active].scrollIntoView?.({ block: 'nearest' });
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    }

    function paint() {
      const next = emailSuggestions(input.value);
      if (!next.length) { close(); return; }
      items = next;
      if (active >= items.length) active = -1;
      list.textContent = '';
      items.forEach((email, i) => {
        const opt = document.createElement('span');
        opt.className = 'email-suggest-item';
        opt.id = `${list.id}-${i}`;
        opt.dataset.value = email;
        opt.title = email;
        opt.setAttribute('role', 'option');
        opt.setAttribute('aria-selected', i === active ? 'true' : 'false');
        opt.textContent = email;
        list.appendChild(opt);
      });
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      // Siempre hacia abajo, pero acotada al espacio visible bajo el campo para
      // que no la recorte el borde inferior del popup (con scroll interno).
      const rect = input.getBoundingClientRect();
      const room = Math.floor(window.innerHeight - rect.bottom - 14);
      list.style.maxHeight = Math.max(96, Math.min(236, room)) + 'px';
      markActive();
    }

    function select(value) {
      if (!value) return;
      input.value = value;
      close();
      input.dispatchEvent(new Event('input', { bubbles: true }));
      try { input.setSelectionRange(value.length, value.length); } catch { /* noop */ }
    }

    input.addEventListener('input', () => { active = -1; paint(); });
    input.addEventListener('focus', () => { if (emailSuggestions(input.value).length) paint(); });
    input.addEventListener('blur', () => close());
    input.addEventListener('keydown', (e) => {
      const open = !list.hidden && items.length > 0;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!open) {
          if (!emailSuggestions(input.value).length) return;
          e.preventDefault();
          paint();
          active = e.key === 'ArrowDown' ? 0 : items.length - 1;
          markActive();
          return;
        }
        e.preventDefault();
        if (e.key === 'ArrowDown') active = active < 0 ? 0 : (active + 1) % items.length;
        else active = active <= 0 ? items.length - 1 : active - 1;
        markActive();
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        if (!open) return;
        e.preventDefault();
        if (e.key === 'Enter') e.stopPropagation();
        select(items[active >= 0 ? active : 0]);
      } else if (e.key === 'Escape' && open) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });

    // Selección por puntero (ratón, táctil o lápiz) en `pointerdown`: así se
    // completa antes de que el campo pierda el foco y se cierre la lista.
    const pick = (e) => {
      const opt = e.target.closest('.email-suggest-item');
      if (!opt || list.hidden) return;
      e.preventDefault();
      select(opt.dataset.value);
    };
    list.addEventListener('pointerdown', pick);
    list.addEventListener('mousedown', pick);
    // mousemove (no mouseover): si el puntero está quieto al abrirse la lista,
    // no debe robar la selección que el usuario mueve con el teclado.
    list.addEventListener('mousemove', (e) => {
      const opt = e.target.closest('.email-suggest-item');
      if (!opt) return;
      const idx = [...list.children].indexOf(opt);
      if (idx >= 0 && idx !== active) { active = idx; markActive(); }
    });
    list.addEventListener('click', pick);
    return list;
  }

  const root = typeof window !== 'undefined' ? window : globalThis;
  root.VP = root.VP || {};
  Object.assign(root.VP, {
    sha256Hex, bytesToB64, b64ToBytes, bytesToHex, hexToBytes,
    timeAgo, fmtDate, fmtDateTime, hostnameOf, hostFromUrl, isValidHttpUrl, normalizeUrl, shortUrl,
    siteTone, baseName, siteLetter, initialOf, SPECIAL_TONES, fileToDataUrl, debounce, uid,
    parsePasswordPolicy, generatePasswordFromPolicy,
    ENTRY_TYPE_INFO, ENTRY_TYPES: ['password', 'passkey', 'note', 'card', 'contact', 'document'],
    entryTypeInfo, formatBytes, maskCardNumber, maskDocument,
    EMAIL_DOMAINS, emailSuggestions, attachEmailSuggest,
  });
})();

/* ---- lib/crypto.js ---- */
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

/* ---- lib/import.js ---- */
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

/* ---- lib/vault.js ---- */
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

/* ---- lib/cloud.js ---- */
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

/* ---- background.core.js ---- */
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
