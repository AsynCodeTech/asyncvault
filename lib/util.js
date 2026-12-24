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
