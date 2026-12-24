/* AsyncVault · content script
 * Se inyecta en todas las páginas:
 *  - Detecta formularios de acceso (nunca lee campos de contraseña por su cuenta).
 *  - Cuando el foco entra en el usuario o la contraseña de un login, muestra la
 *    tarjeta con las credenciales guardadas para este sitio y las rellena al pulsar.
 *  - Si el navegador autocompleta una contraseña nueva, avisa y ofrece guardarla.
 *  - Ejecuta el "rellenar" que le pide el popup.
 */
(() => {
  'use strict';
  // En iframes de anuncios o sandbox no hacemos nada; en el marco principal es donde vive el login.
  if (window.top !== window.self || window.__vaultpass) return;
  if (!/^https?:$/i.test(location.protocol)) return;
  window.__vaultpass = true;

  const { icon, MARK_SVG, esc, hostnameOf, hostFromUrl, shortUrl, siteTone, baseName, siteLetter, SPECIAL_TONES, parsePasswordPolicy, generatePasswordFromPolicy } = window.VP;

  // Host del sitio tal y como lo guarda la bóveda (locales con puerto).
  const HOST = hostFromUrl(location.href) || 'sitio';
  const state = {
    unlocked: false,
    host: HOST,
    tldrs: [], // resumen de entradas del host actual
    card: null, // { el, frame, site, userField, passField, form, anchor }
    save: null,
    saveDismissedAt: 0,
    saveCandidate: null,
    submitIntent: false,
    lastCardAt: 0,
    passwordTouchedAt: 0,
    justFilled: null, // { passField, until }
    listenedPasswordAt: 0,
    // Sugerencias en formularios de alta: correos guardados y contraseñas propuestas.
    mode: 'login', // login | signup | email
    emails: [], // [{ email, host, count }] correos únicos de la bóveda
    emailCard: null, // { el, frame, anchor, form }
    pw: null, // generador de contraseña para el formulario de alta
  };

  /* ------------------------------------------------------------------ */
  /* Árbol de shadow DOM mínimo: el host #vp-root vive en el shadow root  */
  /* para no heredar estilos de la página.                                */
  /* ------------------------------------------------------------------ */
  const rootHost = document.createElement('div');
  rootHost.id = 'vp-root';
  const shadow = rootHost.attachShadow({ mode: 'open' });
  for (const file of ['styles/common.css', 'styles/content.css']) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = chrome.runtime.getURL(file);
    shadow.appendChild(link);
  }
  // La capa interna fija el sistema de coordenadas de la tarjeta al viewport
  // (un elemento position:fixed crea el bloque contenedor de sus descendientes
  // absolutos) y se ancla arriba a la izquierda aunque la página estilice
  // cualquier div (p. ej. `div { position: static !important }` o `margin:auto`).
  const layer = document.createElement('div');
  layer.id = 'vp-layer';
  layer.style.cssText = 'all: initial; position: fixed; inset: 0; width: 0; height: 0; overflow: visible; display: block; margin: 0; padding: 0; border: 0; pointer-events: none; z-index: 2147483646;';
  shadow.appendChild(layer);
  // Traducción automática de la tarjeta incrustada (shadow DOM) cuando el idioma es inglés.
  const I18N = window.VPI18N || null;
  if (I18N) {
    I18N.observe(layer);
    I18N.onChange(() => {
      if (state.card && state.card.kind === 'card') { renderCard(); positionCard(); I18N.localize(layer); }
    });
  }
  // Estilos en línea del host: algunas páginas aplican reglas globales a `div`
  // (p. ej. `div { display: block !important; position: static !important }`)
  // que romperían la capa `fixed` de la tarjeta. Los tokens del tema
  // (--ink, --surface…) viven en common.css como `:host { … }` para que
  // resuelvan dentro del shadow root.
  rootHost.style.cssText = 'all: initial; position: static; display: block; width: 0; height: 0; overflow: visible; pointer-events: none;';
  const mountRoot = () => {
    if (!rootHost.isConnected) (document.documentElement || document.body).appendChild(rootHost);
  };

  /* ------------------------------------------------------------------ */
  /* Detección de campos                                                  */
  /* ------------------------------------------------------------------ */
  const USER_SEL = [
    'input[autocomplete="username"]',
    'input[autocomplete="email"]',
    'input[autocomplete="tel"]',
    'input[name="username"]', 'input[name="user"]', 'input[name="login"]', 'input[name="email"]',
    'input[name="identifier"]', 'input[name="userid"]', 'input[name="user_name"]', 'input[name="login_field"]',
    'input[id="username"]', 'input[id="user"]', 'input[id="login"]', 'input[id="email"]', 'input[id="identifier"]',
    'input[id="login_field"]', 'input[id="username_or_email"]',
    'input[type="email"]',
    'input[type="text"][name*="user" i]', 'input[type="text"][name*="email" i]', 'input[type="text"][name*="login" i]',
    'input[type="text"][id*="user" i]', 'input[type="text"][id*="email" i]', 'input[name*="identifier" i]',
    'input[type="text"][autocomplete*="username" i]', 'input[type="text"][autocomplete*="email" i]',
  ].join(',');

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
    return true;
  }

  function isFillablePass(el) {
    return el && el.tagName === 'INPUT' && el.type === 'password' && !el.disabled && !el.readOnly && isVisible(el);
  }

  function isNewPasswordField(el) {
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac.includes('new-password')) return true;
    const idn = `${el.id} ${el.name}`.toLowerCase();
    return /new|crear|registr|signup|register|confirm|repite/.test(idn);
  }

  function findUserField(passField) {
    if (!passField) return null;
    const scope = passField.form || document;

    // 1) mismo formulario, campos que aparecen antes que la contraseña
    const inputs = [...scope.querySelectorAll('input')].filter((i) => !i.disabled && !i.readOnly && isVisible(i));
    const pIdx = inputs.indexOf(passField);
    const before = (pIdx >= 0 ? inputs.slice(0, pIdx) : inputs)
      .filter((i) => !['hidden', 'submit', 'button', 'checkbox', 'radio', 'password', 'file', 'image', 'reset'].includes(i.type));
    for (let i = before.length - 1; i >= 0; i--) {
      const c = before[i];
      if (c.matches(USER_SEL)) return c;
    }
    for (let i = before.length - 1; i >= 0; i--) {
      const c = before[i];
      const ac = (c.getAttribute('autocomplete') || '').toLowerCase();
      if (c.type === 'text' || c.type === 'email' || c.type === 'tel' || !c.type) {
        if (ac.includes('name') || c.type === 'email') return c;
      }
    }
    // 2) página: primer campo de usuario visible cerca del formulario
    if (!passField.form) {
      const nearby = [...document.querySelectorAll(USER_SEL)].filter((i) => isVisible(i) && !i.disabled && !i.readOnly)[0];
      if (nearby) return nearby;
    }
    return null;
  }

  /** ¿El formulario del campo de contraseña es de registro? */
  function isSignupForm(passField) {
    const form = passField.form;
    const here = passField;
    const scope = form || document;
    const passes = [...scope.querySelectorAll('input[type="password"]')].filter((p) => p === here || (isVisible(p) && p.form === form));
    if (passes.length >= 2) return true;
    if (isNewPasswordField(here)) return true;
    const text = ((form && (form.id + ' ' + form.className + ' ' + form.action)) || '') + ' ' + location.pathname + ' ' + document.title;
    if (/\b(sign[-_ ]?up|register|registro|crear[-_ ]?cuenta|create[-_ ]account|join)\b/i.test(text)) return true;
    // Campos nuevos visibles del mismo formulario sin campo de usuario "actual"
    return false;
  }

  function hasLoginForm() {
    const passes = [...document.querySelectorAll('input[type="password"]')].filter(isFillablePass);
    return passes.some((p) => !isSignupForm(p));
  }

  /* ------------------------------------------------------------------ */
  /* Reglas de contraseña de la página y sugerencias (alta y correos)      */
  /* ------------------------------------------------------------------ */
  const PASSWORD_HINT_SEL = '[id*="pass" i], [name*="pass" i], [class*="pass" i], [class*="requis" i], [class*="requir" i], [class*="condicion" i], [class*="policy" i], [class*="politica" i], [class*="polic" i]';
  const PASSWORD_HINT_RE = /(contrase[nñ]a|password|car[aá]cter|caracteres|may[uú]scul|min[uú]scul|n[uú]mero|d[ií]gito|s[ií]mbolo|especial|letras?|require|must|debe|m[ií]nimo|al menos|password|segura|strong|weak|length|longitud)/i;

  /** ¿El texto visible es una pista de reglas de contraseña y no un mensaje de error de envío? */
  function looksLikePasswordPolicy(t) {
    const s = String(t || '').trim();
    if (!s || s.length < 4 || s.length > 400) return false;
    if (!PASSWORD_HINT_RE.test(s)) return false;
    // Mensajes del propio AsyncVault o de campos genéricos: fuera.
    if (/AsyncVault|guardar|rellenar|iniciar sesi[oó]n con/i.test(s)) return false;
    const hasRule = /(?:^|[^\d])(?:[1-9]|\d{2})\s*(?:caracteres|characters|chars|letras|d[ií]gitos)/i.test(s)
      || /(?:m[ií]nimo|al menos|m[aá]ximo|minimum|at least|max(?:imum)?|entre|de\s+\d+\s+a\s+\d+|may[uú]scul|min[uú]scul|n[uú]mero|d[ií]gito|s[ií]mbolo|especial|uppercase|lowercase|digit|symbol|special|require|debe|must|no puede|no debe)/i.test(s);
    return hasRule;
  }

  /** ¿El campo pertenece a un formulario de registro (alta de cuenta)? */
  function isSignupField(el) {
    if (!el) return false;
    const f = el.form || (el.closest && el.closest('form'));
    if (f) return isSignupForm(el);
    // Formularios controlados por JS sin <form> nativo: dos contraseñas visibles juntas es un alta.
    const passes = [...document.querySelectorAll('input[type="password"]')].filter((p) => isVisible(p) && !p.disabled && !p.readOnly);
    return passes.length >= 2;
  }

  /** ¿Es un campo de correo (sirve para sugerir los correos guardados)? */
  function isEmailField(el) {
    if (!el || el.tagName !== 'INPUT' || el.disabled || el.readOnly || !isVisible(el)) return false;
    if (el.type === 'email') return true;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    const hint = `${el.name || ''} ${el.id || ''} ${el.getAttribute('aria-label') || ''} ${el.placeholder || ''}`;
    if (ac.split(/\s+/).includes('email')) return true;
    return /e-?mail|correo|mail/i.test(hint) && (el.type === 'text' || el.type === 'email' || !el.type);
  }

  /** Texto de ayuda del formulario/campo: requisitos, mensajes de error y atributos. */
  function collectPolicyText(passField) {
    const parts = [];
    const add = (v) => { const t = String(v || '').trim(); if (t) parts.push(t); };
    const scope = passField.form || (passField.closest && passField.closest('form')) || document;
    const parent = passField.parentElement || document;
    const testid = passField.getAttribute('data-testid') || '';
    add(passField.minLength > 0 ? passField.minLength : '');
    for (const attr of ['title', 'placeholder', 'aria-label', 'aria-description', 'aria-describedby', 'data-pattern', 'pattern']) {
      const v = passField.getAttribute(attr);
      if (!v) continue;
      if (attr === 'aria-describedby') {
        for (const id of v.split(/\s+/)) { const n = document.getElementById(id); if (n) add(n.textContent); }
      } else if (attr !== 'data-pattern' && attr !== 'pattern') add(v);
    }
    const fieldBox = passField.closest('label') || parent;
    for (const n of fieldBox.querySelectorAll('[id*="error" i], [id*="err" i], [class*="error" i], [class*="invalid" i], [class*="hint" i], [class*="help" i], [role="alert"], [aria-live]')) {
      if (!n.isConnected || n === passField || n.contains(passField)) continue;
      const t = (n.textContent || '').trim();
      const isStrength = /strength|fortaleza|medidor|meter/i.test(`${n.id || ''} ${n.className || ''}`);
      if (isStrength) continue;
      if (looksLikePasswordPolicy(t)) add(t);
    }
    const boxes = new Set([scope, parent]);
    if (scope.querySelectorAll) for (const n of scope.querySelectorAll(PASSWORD_HINT_SEL)) boxes.add(n);
    for (const n of boxes) {
      if (!n || !n.querySelectorAll) continue;
      for (const sel of PASSWORD_HINT_SEL.split(',')) {
        let nodes = [];
        try { nodes = [...n.querySelectorAll(sel)]; } catch { nodes = []; }
        for (const el of nodes) {
          if (el === passField || el.closest && el.closest('input, textarea')) continue;
          if (el.contains(passField)) continue;
          const t = el.textContent || '';
          if (t.length > 600) continue;
          const subLen = el.querySelectorAll('*').length;
          if (subLen > 60) continue;
          if (looksLikePasswordPolicy(t)) add(t);
        }
      }
    }
    if (scope !== document && scope.querySelectorAll) {
      // Textos visibles junto al campo (caja de requisitos sin clase reconocible).
      const f = passField.form;
      for (const el of scope.querySelectorAll('div, p, ul, ol, span, small')) {
        if (!el.isConnected || el.contains(passField) || el.closest('input, textarea, button')) continue;
        if (el.querySelector('input, button, textarea, select')) continue;
        const t = (el.textContent || '').trim();
        if (!looksLikePasswordPolicy(t)) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (f && el.closest('form') !== f) continue;
        add(t);
      }
    }
    const uniq = [...new Set(parts)];
    const joined = uniq.join(' \n ');
    return joined.length > 2000 ? joined.slice(0, 2000) : joined;
  }

  /** Política de contraseña que pide la página para `passField`. */
  function getPasswordPolicy(passField) {
    const txt = collectPolicyText(passField);
    const attrs = {
      minLength: passField.minLength > 0 ? passField.minLength : 0,
      maxLength: passField.maxLength > 0 ? passField.maxLength : 0,
      pattern: passField.getAttribute('pattern') || passField.getAttribute('data-pattern') || '',
    };
    return parsePasswordPolicy(attrs, txt);
  }

  function policySummary(pol) {
    const I = window.VPI18N;
    const tr = (s) => (I ? I.t(s) : s);
    const bits = [pol.lower && tr('minúscula'), pol.upper && tr('mayúscula'), pol.digits && tr('número'), pol.symbols && tr('símbolo')].filter(Boolean);
    return bits.length ? `${pol.length} ${tr('caracteres')}, ${bits.join(', ')}` : `${pol.length} ${tr('caracteres')}`;
  }

  /** Campos de contraseña del mismo formulario que `passField` (principal y repetición). */
  function linkedPassFields(passField) {
    const form = passField.form || (passField.closest && passField.closest('form'));
    const scope = form || document;
    const all = [...scope.querySelectorAll('input[type="password"]')].filter((p) => isFillablePass(p) || p === passField);
    if (form) return all.filter((p) => (p.form || p.closest && p.closest('form')) === form);
    // Sin <form>: los campos de contraseña visibles de la página suelen ser la pareja del alta.
    return all.filter((p) => p === passField || isVisible(p));
  }

  function passwordFilledConflicts(passField, value) {
    const linked = linkedPassFields(passField);
    return linked.filter((p) => p !== passField && p.value && p.value !== value);
  }

  async function loadKnownEmails(force) {
    if (!force && state.emails.length) return state.emails;
    const res = await send({ type: 'vp:known-emails' });
    if (res && res.ok) state.emails = res.emails || [];
    return state.emails;
  }

  function fillText(el, value) {
    el.focus({ preventScroll: true });
    setNativeValue(el, value);
  }

  function fillLinkedPasswords(passField, value) {
    const linked = linkedPassFields(passField);
    const now = Date.now();
    const targets = linked.filter((p) => p === passField || (isFillablePass(p) && p.value !== value));
    for (const p of targets) {
      state.justFilled = { passField: p, until: now + 2500 };
      state.fillingUntil = now + 400;
      fillText(p, value);
      p.dispatchEvent(new Event('blur', { bubbles: true }));
      try { p.setSelectionRange(p.value.length, p.value.length); } catch { /* noop */ }
    }
    passField.focus({ preventScroll: true });
  }

  function newSuggestedPassword(passField) {
    const policy = getPasswordPolicy(passField);
    let pw = generatePasswordFromPolicy(policy) || '';
    if (state.pw) state.pw.value = pw;
    return pw;
  }

  /** Aplica una contraseña generada/seleccionada al campo y a su campo de repetición. */
  function useSuggestedPassword(passField, value) {
    if (!passField || !passField.isConnected || !isFillablePass(passField)) return;
    fillLinkedPasswords(passField, value || '');
    state.fillingUntil = Date.now() + 600;
    refreshCard();
  }

  function openGenerated(password) {
    if (!state.card || !state.card.passField) return;
    useSuggestedPassword(state.card.passField, password || newSuggestedPassword(state.card.passField));
  }

  /* ------------------------------------------------------------------ */
  /* Comunicación con el service worker                                   */
  /* ------------------------------------------------------------------ */
  function send(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(res || { ok: false });
        });
      } catch {
        resolve({ ok: false });
      }
    });
  }

  async function hasActiveSession() {
    const res = await send({ type: 'vp:status' });
    return !!(res && res.unlocked);
  }

  const MAX_AUTOLOCK_MS = 15 * 60 * 1000;
  let lastActivityAt = Date.now();

  function markActivity() {
    const now = Date.now();
    if (now - lastActivityAt > 2000) {
      lastActivityAt = now;
      send({ type: 'vp:activity' });
    }
  }

  /* ------------------------------------------------------------------ */
  /* Logo del sitio                                                      */
  /* ------------------------------------------------------------------ */
  const FAVICON_RE = /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon)[;,]/i;

  function siteIconHtml(site) {
    const host = (site && site.host) || HOST;
    const base = baseName(host) || host;
    const tone = (SPECIAL_TONES[base] && SPECIAL_TONES[base][0]) || siteTone(host);
    const letter = (SPECIAL_TONES[base] && SPECIAL_TONES[base][1]) || siteLetter(host);
    const fav = site && site.favicon && FAVICON_RE.test(site.favicon) ? site.favicon : '';
    return `<span class="site-icon" style="--tone:${esc(tone)}">${fav ? `<img src="${esc(fav)}" alt="" data-fallback="${esc(letter)}">` : esc(letter)}</span>`;
  }

  function wireSiteIcons(root) {
    root.querySelectorAll('.site-icon img[data-fallback]').forEach((img) => {
      img.addEventListener('error', () => {
        const span = img.parentElement;
        if (span) span.textContent = img.dataset.fallback || '?';
      }, { once: true });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Tarjeta de credenciales                                              */
  /* ------------------------------------------------------------------ */
  const CARD_W = 380;

  function cardHost() {
    return (state.card && state.card.el) || (state.emailCard && state.emailCard.el);
  }

  function computeCardPosition(anchor, cardEl) {
    const r = anchor.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const estH = (cardEl && cardEl.offsetHeight) || 240;
    const clampLeft = (l) => Math.max(12, Math.min(l, vw - CARD_W - 12));
    const clampTop = (t) => Math.max(12, Math.min(t, vh - estH - 12));
    const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    // Rectángulos de los campos/botones del mismo formulario: la tarjeta no debe taparlos.
    const obstacles = [];
    const scope = anchor.form || document;
    for (const el of scope.querySelectorAll('input, button, select')) {
      if (el === anchor || !isVisible(el)) continue;
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.height > 0) obstacles.push({ left: b.left, right: b.right, top: b.top, bottom: b.bottom });
    }
    // Candidatos en orden de preferencia: a la derecha, a la izquierda, debajo, encima.
    const candidates = [
      { left: r.right + 12, top: clampTop(r.top), up: false },
      { left: r.left - 12 - CARD_W, top: clampTop(r.top), up: false },
      { left: clampLeft(r.left), top: clampTop(r.bottom + 10), up: false },
      { left: clampLeft(r.left), top: clampTop(r.top - 10 - estH), up: true },
    ];
    const fits = (c) => c.left >= 12 && c.left + CARD_W <= vw - 12 && c.top >= 12 && c.top + estH <= vh - 12;
    let chosen = null;
    // 1) Cabe entera en la ventana y no tapa ningún campo.
    for (const c of candidates) {
      if (!fits(c)) continue;
      const box = { left: c.left, right: c.left + CARD_W, top: c.top, bottom: c.top + estH };
      if (!obstacles.some((o) => overlap(box, o))) { chosen = c; break; }
    }
    // 2) Cabe en la ventana (aunque tape algo, p. ej. formularios muy densos).
    if (!chosen) chosen = candidates.find(fits) || null;
    // 3) Último recurso: debajo del campo, recortada a la ventana.
    if (!chosen) chosen = { left: clampLeft(r.left), top: clampTop(r.bottom + 10), up: false };
    return { left: Math.round(chosen.left), top: Math.round(chosen.top), up: !!chosen.up, rect: r };
  }

  function suggestionHtml(t) {
    return `
          <button class="vp-item ${t && state.card && state.card.currentId === t.id ? 'is-current' : ''}" data-idx="${t ? '' : ''}" data-tid="${esc(t ? t.id : '')}" type="button" title="Usar esta contraseña guardada">
            ${siteIconHtml(t || {})}
            <span class="vp-item-main">
              <span class="vp-item-name"${(t && (t.username || t.title)) ? ' data-i18n-skip' : ''}>${esc((t && (t.username || t.title)) || 'Sin usuario')}</span>
              <span class="vp-item-sub">${t && t.username && t.title && t.title !== t.username ? `<span data-i18n-skip>${esc(t.title)}</span> · ` : ''}<span data-i18n-skip>${esc(t && t.host ? t.host : '')}</span>${t && t.count > 1 ? ` · <span>${t.count} contraseñas</span>` : ''}</span>
            </span>
            <span class="vp-fill">${AppIcon('textCursorInput', { size: 'action' })}Usar</span>
          </button>`;
  }

  function renderCard() {
    const c = state.card;
    if (!c) return;
    const tldrs = state.tldrs;
    const pw = state.pw;
    let title = '';
    let sub = '';
    let body = '';
    let foot = '';

    if (state.mode === 'email') {
      title = 'Correos guardados';
      sub = `<span data-i18n-skip>${esc(HOST)}</span> · ${tldrs.length} ${tldrs.length === 1 ? 'correo' : 'correos'}`;
      body = [...tldrs.map(suggestionHtml)].join('');
      foot = `<span>Selecciona el correo para rellenar el campo</span><button class="vp-link" data-act="open" type="button">Abrir bóveda</button>`;
    } else if (state.mode === 'signup') {
      title = 'Sugerencias para tu registro';
      sub = `<span data-i18n-skip>${esc(HOST)}</span>`;
      const policyLine = pw ? `Política de la página: <b>${esc(policySummary(pw.policy))}</b>.` : '';
      const confirmWarn = pw && pw.conflict ? `<p class="vp-warn">${AppIcon('triangleFill', { size: 'action' })}<span>La confirmación tiene otra contraseña: al usarla se reemplaza.</span></p>` : '';
      body = `
        <div class="vp-gen">
          <div class="vp-gen-top">
            <span class="vp-gen-label">Contraseña sugerida</span>
            <span class="vp-gen-meta">${pw ? `${esc(policySummary(pw.policy))}` : ''}</span>
          </div>
          <div class="vp-gen-row">
            <code class="vp-gen-value" data-gen-value>${pw ? esc(pw.value) : '—'}</code>
            <button class="icon-btn sm" data-act="gen-regen" type="button" title="Generar otra" aria-label="Generar otra">${AppIcon('refreshCw', { size: 'action' })}</button>
          </div>
          <div class="vp-gen-hint">${policyLine}${confirmWarn}
            <div class="vp-gen-actions">
              <button class="vp-btn vp-btn-primary vp-btn-sm" data-act="gen-use" type="button">${AppIcon('wandSparkles', { size: 'action' })} Usar esta contraseña</button>
            </div>
          </div>
        </div>
        <div class="vp-subhead"><span>O usa una contraseña guardada</span></div>
        ${tldrs.length ? tldrs.slice(0, 12).map(suggestionHtml).join('') : `<div class="vp-empty vp-empty-sm"><p>Aún no tienes contraseñas guardadas. Puedes usar la sugerida de arriba.</p></div>`}`;
      foot = `<span>Generada en tu dispositivo</span><button class="vp-link" data-act="open" type="button">Abrir bóveda</button>`;
    } else {
      const count = tldrs.length;
      title = count ? 'Credenciales guardadas' : 'AsyncVault';
      sub = `<span data-i18n-skip>${esc(HOST)}</span>${count ? ` · ${count} ${count === 1 ? 'guardada' : 'guardadas'}` : ''}`;
      body = count
        ? tldrs.map(suggestionHtml).join('')
        : `<div class="vp-empty">
           <span class="empty-art">${AppIcon('keyRound', { size: 'heading' })}</span>
           <strong>No hay credenciales para ${esc(baseName(HOST) || HOST)}</strong>
           <p>Guarda la que uses en este sitio y te la rellenaré la próxima vez.</p>
         </div>`;
      foot = `<span>${count ? 'Las contraseñas viajan cifradas' : 'Guardado cifrado en tu navegador'}</span><button class="vp-link" data-act="open" type="button">Abrir bóveda</button>`;
    }

    c.el.className = 'vp-card' + (state.mode === 'signup' ? ' vp-card-signup' : '') + (state.mode === 'email' ? ' vp-card-emails' : '');
    c.el.setAttribute('aria-label', state.mode === 'email' ? 'Correos guardados' : 'Sugerencias de AsyncVault');
    if (!c.el.isConnected) {
      c.el.innerHTML = '';
      layer.appendChild(c.el);
      layer.appendChild(c.frame);
    }
    c.el.innerHTML = `
      <div class="vp-card-top">
        ${MARK_SVG}
        <div class="vp-card-title">
          <strong>${title}</strong>
          <span>${sub}</span>
        </div>
        <button class="icon-btn sm" data-act="close" type="button" title="Cerrar" aria-label="Cerrar">${AppIcon('x', { size: 'action' })}</button>
      </div>
      <div class="vp-card-body">${body}</div>
      <div class="vp-card-foot">${foot}</div>`;
    c.el.querySelector('[data-act="close"]').addEventListener('click', () => closeCard(true));
    c.el.querySelector('[data-act="open"]').addEventListener('click', () => {
      send({ type: 'vp:open' });
      closeCard(true);
    });
    c.el.querySelectorAll('.vp-item').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        fillFromCard(btn.dataset.tid || '');
      });
    });
    const regenBtn = c.el.querySelector('[data-act="gen-regen"]');
    if (regenBtn) regenBtn.addEventListener('click', (e) => { e.preventDefault(); const v = newSuggestedPassword(c.passField); if (v) openGenerated(v); });
    const useBtn = c.el.querySelector('[data-act="gen-use"]');
    if (useBtn) useBtn.addEventListener('click', (e) => { e.preventDefault(); openGenerated(newSuggestedPassword(c.passField)); });
    wireSiteIcons(c.el);
  }

  function refreshCard() {
    const c = state.card;
    if (!c || c.kind !== 'card') return;
    const value = c.passField && c.passField.value ? c.passField.value : '';
    if (state.pw && state.mode === 'signup') {
      state.pw.conflict = !!(c.passField && value && passwordFilledConflicts(c.passField, value).length);
    }
    renderCard();
    positionCard();
  }

  /** Actualiza solo el aviso de confirmación distinta sin re-renderizar la tarjeta (no pisa el foco). */
  function paintPolicyWarn() {
    const c = state.card;
    if (!c || c.kind !== 'card' || state.mode !== 'signup') return;
    const hint = c.el.querySelector('.vp-gen-hint');
    if (!hint) return;
    const old = hint.querySelector('.vp-warn');
    if (old) old.remove();
    if (state.pw && state.pw.conflict) {
      hint.insertAdjacentHTML('afterbegin', `<p class="vp-warn">${AppIcon('triangleFill', { size: 'action' })}<span>La confirmación tiene otra contraseña: al usarla se reemplaza.</span></p>`);
      positionCard();
    }
  }

  function positionCard() {
    const c = state.card;
    if (!c) return;
    if (!c.anchor.isConnected) { closeCard(true); return; }
    const pos = computeCardPosition(c.anchor, c.el);
    c.el.style.left = pos.left + 'px';
    c.el.style.top = pos.top + 'px';
    c.el.classList.toggle('vp-up', pos.up);
    c.frame.style.left = pos.rect.left - 2 + 'px';
    c.frame.style.top = pos.rect.top - 2 + 'px';
    c.frame.style.width = pos.rect.width + 4 + 'px';
    c.frame.style.height = pos.rect.height + 4 + 'px';
    if (c.extraFrame && c.extraAnchor && c.extraAnchor.isConnected) {
      const er = c.extraAnchor.getBoundingClientRect();
      c.extraFrame.style.left = er.left - 2 + 'px';
      c.extraFrame.style.top = er.top - 2 + 'px';
      c.extraFrame.style.width = er.width + 4 + 'px';
      c.extraFrame.style.height = er.height + 4 + 'px';
    }
  }

  function positionEmailCard() {
    const c = state.emailCard;
    if (!c || !c.el) return;
    if (!c.anchor.isConnected) { closeEmailCard(); return; }
    const pos = computeCardPosition(c.anchor, c.el);
    c.el.style.left = pos.left + 'px';
    c.el.style.top = pos.top + 'px';
    c.el.classList.toggle('vp-up', pos.up);
    c.frame.style.left = pos.rect.left - 2 + 'px';
    c.frame.style.top = pos.rect.top - 2 + 'px';
    c.frame.style.width = pos.rect.width + 4 + 'px';
    c.frame.style.height = pos.rect.height + 4 + 'px';
  }

  /** Busca el campo de contraseña del mismo login que `field` (usuario o contraseña). */
  function passFieldFor(field) {
    if (!field) return null;
    if (field.type === 'password') return field;
    const scope = field.form || document;
    return [...scope.querySelectorAll('input[type="password"]')].filter(isFillablePass).find((p) => p.form === field.form) || null;
  }

  async function openCard(anchor, opts = {}) {
    if (Date.now() < (state.fillingUntil || 0)) return;
    if (!(await hasActiveSession())) return;
    if (state.card && state.card.anchor === anchor && state.mode === (opts.mode || 'login') && !opts.force) return;
    const passField = opts.passField || passFieldFor(anchor) || null;
    const userField = opts.userField || (anchor.type === 'password' ? findUserField(anchor) : anchor) || null;
    if (state.card) closeCard(true);
    closeEmailCard();
    const signup = opts.mode === 'signup' || (passField && isSignupField(passField));
    const [res, savedRes] = await Promise.all([
      send({ type: 'vp:find', host: HOST }),
      signup ? send({ type: 'vp:saved-credentials' }) : Promise.resolve(null),
    ]);
    if (!res || !res.ok) {
      if (res && res.locked) state.unlocked = false;
      return;
    }
    if (opts.seq !== undefined && opts.seq !== focusSeq) return;
    state.tldrs = signup ? ((savedRes && savedRes.ok && savedRes.entries) || []) : (res.tldrs || []);
    state.mode = signup ? 'signup' : 'login';
    state.pw = null;
    if (signup && passField) {
      state.pw = { value: '', policy: getPasswordPolicy(passField), conflict: false };
      state.pw.value = generatePasswordFromPolicy(state.pw.policy);
    }
    mountRoot();
    if (state.card) closeCard(true);
    const el = document.createElement('div');
    el.className = 'vp-card';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', signup ? 'Sugerencias para tu registro' : 'Credenciales guardadas para ' + HOST);
    const frame = document.createElement('div');
    frame.className = 'vp-frame';
    layer.appendChild(frame);
    layer.appendChild(el);
    state.card = { kind: 'card', el, frame, anchor, passField, userField, currentId: null };
    renderCard();
    positionCard();
    // El CSS (que llega async) cambia la altura de la tarjeta: recolocamos al
    // medirse y cuando terminan de cargar las hojas.
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => { if (state.card && state.card.el === el) positionCard(); });
      ro.observe(el);
      state.ro = ro;
    }
    for (const link of shadow.querySelectorAll('link[rel="stylesheet"]')) {
      link.addEventListener('load', () => { if (state.card && state.card.el === el) positionCard(); }, { once: true });
    }
    requestAnimationFrame(() => { if (state.card && state.card.el === el) positionCard(); });
    state.lastCardAt = Date.now();
  }

  function closeCard(removeFrame = true) {
    const c = state.card;
    if (!c) return;
    if (state.ro) { try { state.ro.disconnect(); } catch { /* nada */ } state.ro = null; }
    c.el.remove();
    if (removeFrame) c.frame.remove();
    state.card = null;
    state.pw = null;
  }

  /* ------------------------------------------------------------------ */
  /* Sugerencia de correos guardados en campos de correo                   */
  /* ------------------------------------------------------------------ */
  async function openEmailCard(anchor, seq) {
    if (Date.now() < (state.fillingUntil || 0)) return;
    if (!(await hasActiveSession())) return;
    if (state.emailCard && state.emailCard.anchor === anchor) return;
    const emails = await loadKnownEmails();
    if (!emails.length) return;
    if (seq !== undefined && seq !== focusSeq) return;
    if (state.emailCard) closeEmailCard();
    closeCard(true);
    mountRoot();
    const el = document.createElement('div');
    el.className = 'vp-card vp-card-emails';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Correos guardados');
    const frame = document.createElement('div');
    frame.className = 'vp-frame';
    layer.appendChild(frame);
    layer.appendChild(el);
    const tldrs = emails.slice(0, 12);
    el.innerHTML = `
      <div class="vp-card-top">
        ${MARK_SVG}
        <div class="vp-card-title">
          <strong>Correos guardados</strong>
          <span>Selecciona uno para rellenar el campo</span>
        </div>
        <button class="icon-btn sm" data-act="close" type="button" title="Cerrar" aria-label="Cerrar">${AppIcon('x', { size: 'action' })}</button>
      </div>
      <div class="vp-card-body">
        ${tldrs.map((m) => `
          <button class="vp-item vp-email-item" data-email="${esc(m.email)}" type="button" title="Usar ${esc(m.email)}">
            <span class="vp-email-avatar">${esc((m.email || '?').charAt(0).toUpperCase())}</span>
            <span class="vp-item-main">
              <span class="vp-item-name" data-i18n-skip>${esc(m.email)}</span>
              <span class="vp-item-sub">${m.host ? `<span data-i18n-skip>${esc(m.host)}</span>` : 'guardado en tu bóveda'}</span>
            </span>
            <span class="vp-fill">${AppIcon('check', { size: 'action' })}Usar</span>
          </button>`).join('')}
      </div>`;
    el.querySelector('[data-act="close"]').addEventListener('click', () => closeEmailCard());
    el.querySelectorAll('.vp-email-item').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        useSuggestedEmail(btn.dataset.email || '');
      });
    });
    state.emailCard = { el, frame, anchor };
    positionEmailCard();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => { if (state.emailCard && state.emailCard.el === el) positionEmailCard(); });
      ro.observe(el);
      state.emailRo = ro;
    }
    for (const link of shadow.querySelectorAll('link[rel="stylesheet"]')) {
      link.addEventListener('load', () => { if (state.emailCard && state.emailCard.el === el) positionEmailCard(); }, { once: true });
    }
    requestAnimationFrame(() => { if (state.emailCard && state.emailCard.el === el) positionEmailCard(); });
  }

  function closeEmailCard() {
    const c = state.emailCard;
    if (!c) return;
    if (state.emailRo) { try { state.emailRo.disconnect(); } catch { /* nada */ } state.emailRo = null; }
    c.el.remove();
    c.frame.remove();
    state.emailCard = null;
  }

  function useSuggestedEmail(email) {
    const c = state.emailCard;
    const anchor = c && c.anchor;
    closeEmailCard();
    if (!anchor || !anchor.isConnected || !email) return;
    state.fillingUntil = Date.now() + 120;
    fillText(anchor, email);
    anchor.dispatchEvent(new Event('blur', { bubbles: true }));
    anchor.focus({ preventScroll: true });
    try { anchor.setSelectionRange(anchor.value.length, anchor.value.length); } catch { /* noop */ }
  }

  /* ------------------------------------------------------------------ */
  /* Relleno de credenciales                                              */
  /* ------------------------------------------------------------------ */
  function setNativeValue(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function fillFromCard(tid) {
    const c = state.card;
    if (!c) return;
    const passField = (c.passField && c.passField.isConnected ? c.passField : null) || c.anchor;
    const userField = (passField && findUserField(passField)) || (c.userField && c.userField.isConnected ? c.userField : null);
    const t = state.tldrs.find((x) => x.id === tid);
    if (!t) return;
    const signup = state.mode === 'signup';
    const res = await send({ type: 'vp:reveal', id: t.id });
    if (!res || !res.ok) {
      if (res && res.locked) { state.unlocked = false; notifyLocked(); }
      return;
    }
    if (signup) {
      // En un alta solo rellenamos la contraseña (principal y repetición); no pisamos el correo elegido.
      useSuggestedPassword(passField, res.password || '');
      send({ type: 'vp:used', id: t.id });
      return;
    }
    closeCard(true);
    applyFill({ username: res.username, password: res.password, userField, passField });
    send({ type: 'vp:used', id: t.id });
  }

  function applyFill({ username, password, userField, passField }) {
    // Evita que los focusin provocados por el propio relleno vuelvan a abrir la tarjeta.
    state.fillingUntil = Date.now() + 600;
    if (userField) {
      userField.focus({ preventScroll: true });
      setNativeValue(userField, username || '');
    }
    if (passField && passField.isConnected && isFillablePass(passField)) {
      passField.focus({ preventScroll: true });
      setNativeValue(passField, password || '');
      state.justFilled = { passField, until: Date.now() + 2500 };
      try { passField.setSelectionRange(passField.value.length, passField.value.length); } catch { /* algunos tipos no lo permiten */ }
    }
  }

  function notifyLocked() {
    showSaveError('AsyncVault está bloqueado. Desbloquéalo para continuar.');
  }

  /* ------------------------------------------------------------------ */
  /* Eventos globales de foco / clic                                      */
  /* ------------------------------------------------------------------ */
  function isOwnNode(target) {
    const path = typeof target.composedPath === 'function' ? target.composedPath() : [target];
    return path.includes(rootHost);
  }

  let focusSeq = 0;
  async function onFocusIn(e) {
    const el = e.target;
    if (!el || el.tagName !== 'INPUT') return;
    if (Date.now() < (state.fillingUntil || 0)) return;
    const seq = ++focusSeq;
    if (el.type === 'password') {
      if (state.emailCard) closeEmailCard();
      if (!isFillablePass(el)) { if (state.card) closeCard(true); return; }
      if (isSignupField(el)) {
        // Alta de cuenta: sugerimos una contraseña generada según las reglas de la página
        // (o una ya guardada). No mostramos credenciales de login en un registro.
        openCard(el, { passField: el, userField: findUserField(el), mode: 'signup', force: true, seq });
        return;
      }
      openCard(el, { passField: el, userField: findUserField(el), mode: 'login', seq });
      return;
    }
    // Campo de correo (login o registro): sugerimos los correos guardados en la bóveda.
    if (isEmailField(el)) {
      const scope = el.form || document;
      const allPasses = [...scope.querySelectorAll('input[type="password"]')].filter(isFillablePass);
      const signupPass = allPasses.find((p) => isSignupField(p));
      if (signupPass) {
        // Formulario de alta: solo correos, nunca credenciales de login.
        if (state.card) closeCard(true);
        openEmailCard(el, seq);
        return;
      }
      const pass = allPasses.find((p) => !isSignupForm(p));
      if (pass) { openCard(el, { passField: pass, userField: el, mode: 'login', seq }); return; }
      if (state.card) closeCard(true);
      openEmailCard(el, seq);
      return;
    }
    if (el.matches(USER_SEL) || el.type === 'text') {
      // Solo en formularios de acceso (que tengan un campo de contraseña asociado)
      const scope = el.form || document;
      const pass = [...scope.querySelectorAll('input[type="password"]')].filter(isFillablePass).find((p) => !isSignupForm(p));
      if (pass) openCard(el, { passField: pass, userField: el, mode: 'login', seq });
      else if (state.card) closeCard(true);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Captura de credenciales y aviso de guardado (alta y acceso)          */
  /* ------------------------------------------------------------------ */
  /** Busca el campo de contraseña con valor dentro del formulario de `el`. */
  function findPassForScope(el) {
    const form = el && (el.form || (el.closest && el.closest('form')));
    const scope = form || document;
    return [...scope.querySelectorAll('input[type="password"]')].filter(isFillablePass).find((p) => p.value && p.value.length >= 3) || null;
  }

  /** Devuelve { host, url, username, password, favicon… } a partir del formulario. */
  function captureCandidate(passField) {
    if (!passField || passField.tagName !== 'INPUT' || passField.type !== 'password') return null;
    const form = passField.form || (passField.closest && passField.closest('form')) || null;
    const scope = form || document;
    const passes = [...scope.querySelectorAll('input[type="password"]')]
      .filter((p) => p === passField || (isVisible(p) && (p.form || (p.closest && p.closest('form'))) === form));
    const withValue = passes.filter((p) => p.value && p.value.length >= 3);
    if (!withValue.length) return null;
    const signup = isSignupForm(passField);
    // En un alta con "repite la contraseña", esperamos a que todos los campos
    // de contraseña visibles estén completos y coincidan.
    if (signup && passes.length > 1) {
      const vals = passes.map((p) => p.value);
      if (vals.some((v) => !v || v.length < 3) || vals.some((v) => v !== vals[0])) return null;
    }
    const primary = withValue[0];
    const userField = findUserField(primary);
    const username = userField ? userField.value.trim() : '';
    if (signup && !findUserField(primary) && !document.querySelector(USER_SEL)) return null;
    return {
      host: HOST,
      url: location.origin + location.pathname,
      pageUrl: location.href,
      title: baseName(HOST) || HOST,
      username,
      password: primary.value,
      favicon: faviconDataUrl(),
    };
  }

  let stageTimer = null;
  let presentTimer = null;

  /** Guarda el candidato en el service worker (memoria de sesión) sin mostrar aviso aún. */
  function queueStage(data) {
    if (!data) return;
    state.saveCandidate = data;
    if (stageTimer) clearTimeout(stageTimer);
    stageTimer = setTimeout(() => {
      stageTimer = null;
      if (state.saveCandidate) send({ type: 'vp:stage-save', ...state.saveCandidate, intent: state.submitIntent });
    }, 150);
  }

  /** Ha habido intento de enviar el formulario: guarda el candidato y muestra el aviso. */
  function stageAndPresent(data) {
    if (!data) return;
    state.saveCandidate = data;
    state.submitIntent = true;
    if (stageTimer) { clearTimeout(stageTimer); stageTimer = null; }
    // El service worker lo conserva por si el envío recarga o navega a otra página.
    send({ type: 'vp:stage-save', ...data, intent: true });
    if (presentTimer) clearTimeout(presentTimer);
    presentTimer = setTimeout(async () => {
      presentTimer = null;
      const out = await presentCandidate(data);
      // Solo descartamos el pendiente si la credencial ya estaba guardada.
      // Si el aviso se muestra y luego la página navega o recarga, el candidato
      // debe seguir en storage.session para reaparecer en la página destino.
      if (out === 'exists') send({ type: 'vp:clear-pending-save' });
    }, 450);
  }

  function onSubmitIntent(data) {
    if (data) stageAndPresent(data);
  }

  async function presentCandidate(data) {
    if (!data || !data.password || !data.host) return 'ignored';
    if (state.save && state.save.el && state.save.password === data.password && state.save.host === data.host) return 'shown';
    if (Date.now() - state.saveDismissedAt < 60000) return 'ignored';
    const active = await hasActiveSession();
    if (!active) { showSave(null, data); return 'shown'; }
    const res = await send({ type: 'vp:check-save', host: data.host, username: data.username, password: data.password });
    if (res && res.ok) {
      if (res.exists) return 'exists'; // ya está guardada (mismo host, usuario y contraseña)
      showSave(res.entry || null, data);
      return 'shown';
    }
    if (res && res.locked) { showSave(null, data); return 'shown'; }
    return 'ignored';
  }

  /** Al cargar una página tras enviar un formulario, recupera el candidato pendiente. */
  async function checkPendingSave() {
    const res = await send({ type: 'vp:peek-pending-save' });
    const p = res && res.ok ? res.pending : null;
    if (!p || !p.intent) return;
    if (Date.now() - (Number(p.ts) || 0) > 2 * 60 * 1000) { send({ type: 'vp:clear-pending-save' }); return; }
    if (p.host !== HOST) return;
    if (Date.now() - state.saveDismissedAt < 60000) return;
    const out = await presentCandidate(p);
    if (out === 'exists') send({ type: 'vp:clear-pending-save' });
  }

  function dismissSave(silent) {
    if (state.save) {
      state.save.el.remove();
      state.save = null;
    }
    if (!silent) {
      state.saveDismissedAt = Date.now();
      if (presentTimer) { clearTimeout(presentTimer); presentTimer = null; }
      send({ type: 'vp:clear-pending-save' });
    }
  }

  function showSaveError(message) {
    // Pequeño aviso flotante cuando algo falla (bóveda bloqueada).
    mountRoot();
    const el = document.createElement('div');
    el.className = 'vp-save';
    el.setAttribute('role', 'alert');
    el.innerHTML = `
      <div class="vp-save-head">${MARK_SVG}
        <div class="vp-save-text"><strong>AsyncVault está bloqueado</strong><p>${esc(message)}</p></div>
        <button class="icon-btn sm" data-act="x" title="Cerrar" aria-label="Cerrar">${AppIcon('x', { size: 'action' })}</button>
      </div>
      <div class="vp-save-actions"><button class="vp-btn vp-btn-primary" data-act="open">${AppIcon('lockKeyhole', { size: 'action' })} Desbloquear</button></div>`;
    el.querySelector('[data-act="x"]').addEventListener('click', () => el.remove());
    el.querySelector('[data-act="open"]').addEventListener('click', () => { el.remove(); send({ type: 'vp:open' }); });
    layer.appendChild(el);
    setTimeout(() => el.remove(), 8000);
  }

  async function refreshTldrs() {
    const res = await send({ type: 'vp:find', host: HOST });
    if (res && res.ok) state.tldrs = res.tldrs || [];
    return res;
  }

  function showSave(existing, data) {
    dismissSave(true);
    mountRoot();
    const saveHost = (data && data.host) || HOST;
    // Primero comprobamos la sesión para reflejar el estado real en la tarjeta.
    hasActiveSession().then((active) => {
      const el = document.createElement('div');
      el.className = 'vp-save';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', 'Guardar usuario y contraseña');
      el.innerHTML = `
        <div class="vp-save-head">${MARK_SVG}
          <div class="vp-save-text">
            <strong>${existing ? 'Actualizar contraseña' : '¿Guardar usuario y contraseña en AsyncVault?'}</strong>
            <p>${existing
              ? `Ya tienes una entrada para <b data-i18n-skip>${esc(saveHost)}</b>. ¿Quieres reemplazar la contraseña guardada?`
              : `Se guardará para <b data-i18n-skip>${esc(saveHost)}</b>${data.username ? ` como <b data-i18n-skip>${esc(data.username)}</b>` : ''}.`}</p>
          </div>
          <button class="icon-btn sm" data-act="x" type="button" title="Cerrar" aria-label="Cerrar">${AppIcon('x', { size: 'action' })}</button>
        </div>
        <div class="vp-save-actions">
          ${active ? '' : `<button class="vp-btn vp-btn-ghost" data-act="unlock" type="button">${AppIcon('lockKeyhole', { size: 'action' })} Desbloquear</button>`}
          <button class="vp-btn vp-btn-ghost" data-act="no" type="button">Ahora no</button>
          <button class="vp-btn vp-btn-primary" data-act="yes" type="button" ${active ? '' : 'disabled'}>${AppIcon('shieldCheck', { size: 'action' })} Guardar</button>
        </div>`;
      const prevExisting = existing || null;
      state.save = { el, ...data, host: saveHost, existing: prevExisting };

      el.querySelector('[data-act="x"]').addEventListener('click', () => dismissSave());
      el.querySelector('[data-act="no"]').addEventListener('click', () => dismissSave());
      const unlockBtn = el.querySelector('[data-act="unlock"]');
      if (unlockBtn) unlockBtn.addEventListener('click', async () => {
        await send({ type: 'vp:open' });
        // Reintenta tras un tiempo razonable por si el usuario desbloquea.
        let tries = 0;
        const iv = setInterval(async () => {
          tries++;
          if (!state.save || state.save.el !== el) { clearInterval(iv); return; }
          if (await hasActiveSession()) { clearInterval(iv); dismissSave(true); showSave(prevExisting, data); }
          else if (tries > 120) clearInterval(iv);
        }, 1500);
      });
      el.querySelector('[data-act="yes"]').addEventListener('click', doSave);
      layer.appendChild(el);
      wireSiteIcons(el);
    });

    async function doSave() {
      const s = state.save;
      if (!s) return;
      const host = s.host || HOST;
      const res = await send({ type: 'vp:save', payload: {
        title: s.title || baseName(host) || host,
        url: s.url || (location.origin + location.pathname),
        host,
        username: s.username,
        password: s.password,
        favicon: s.favicon !== undefined ? s.favicon : faviconDataUrl(),
        autosave: true,
        replaceId: s.existing ? s.existing.id : null,
      } });
      if (res && res.ok) {
        dismissSave(true);
        send({ type: 'vp:clear-pending-save' });
        await refreshTldrs();
      } else if (res && res.locked) {
        notifyLocked();
      } else if (res && res.error) {
        dismissSave(true);
        showSaveError(res.error);
      }
    }
  }

  function faviconDataUrl() {
    try {
      const links = [...document.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]')];
      for (const l of links) {
        if (!l.href) continue;
        if (l.href.startsWith('data:image/') && l.href.length < 60000 && FAVICON_RE.test(l.href)) return l.href;
      }
    } catch { /* nada */ }
    return '';
  }

  /* ------------------------------------------------------------------ */
  /* Listeners                                                            */
  /* ------------------------------------------------------------------ */
  function handleSubmitClick(e) {
    const t = e.target;
    const btn = t && t.closest ? t.closest('button, input[type="submit"], input[type="button"], [role="button"]') : null;
    if (!btn || isOwnNode(btn)) return;
    const pass = findPassForScope(btn);
    if (!pass) return;
    const type = (btn.getAttribute('type') || '').toLowerCase();
    // Si el botón pertenece a un formulario nativo, no avisamos si la propia
    // validación del navegador va a impedir el envío (campos obligatorios vacíos).
    const nativeForm = btn.form || (btn.closest && btn.closest('form'));
    if (nativeForm && typeof nativeForm.checkValidity === 'function' && !nativeForm.checkValidity()) return;
    const txt = ((btn.textContent || '') + ' ' + (btn.value || '') + ' ' + (btn.getAttribute('aria-label') || '')).trim().toLowerCase();
    const looksSubmit = type === 'submit'
      || (btn.tagName === 'BUTTON' && !btn.hasAttribute('type'))
      || /iniciar|entrar|acceder|ingresar|login|log in|sign in|registr|crear cuenta|sign up|continuar|continue|enviar|submit|guardar/.test(txt);
    if (!looksSubmit) return;
    const data = captureCandidate(pass);
    if (data) onSubmitIntent(data);
  }

  document.addEventListener('focusin', (e) => {
    if (isOwnNode(e.target)) return;
    onFocusIn(e);
  }, true);

  // Escritura en campos de usuario/contraseña (incluidos formularios de alta):
  // guardamos el candidato para poder avisar aunque la página recargue al enviar.
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!t || t.tagName !== 'INPUT' || isOwnNode(t)) return;
    if (t.type === 'password') {
      if (!isFillablePass(t)) return;
      if (state.justFilled && state.justFilled.passField === t && Date.now() < state.justFilled.until) return;
      if (isSignupField(t)) {
        if (state.card && state.mode === 'signup' && state.pw && state.card.passField && t.form === state.card.passField.form) {
          const v = state.card.passField.value || '';
          state.pw.conflict = !!(v && passwordFilledConflicts(state.card.passField, v).length);
          paintPolicyWarn();
        } else if (!state.card) {
          // Al teclear una contraseña en un alta, ofrecemos la sugerencia si no estaba abierta.
          openCard(t, { passField: t, userField: findUserField(t), mode: 'signup', force: true });
        }
      }
      if (!t.value) return;
      state.passwordTouchedAt = Date.now();
      const data = captureCandidate(t);
      if (data) queueStage(data);
      return;
    }
    if ((t.matches && (t.matches(USER_SEL) || t.type === 'email' || t.type === 'text'))) {
      const pass = findPassForScope(t);
      if (!pass) return;
      const data = captureCandidate(pass);
      if (data) queueStage(data);
    }
  }, true);

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!t || t.tagName !== 'INPUT' || isOwnNode(t)) return;
    const pass = t.type === 'password' ? t : findPassForScope(t);
    if (!pass || !isFillablePass(pass)) return;
    const data = captureCandidate(pass);
    if (data) {
      state.saveCandidate = data;
      if (!state.submitIntent) send({ type: 'vp:stage-save', ...data, intent: false });
    }
  }, true);

  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!form || !form.querySelectorAll) return;
    const pass = [...form.querySelectorAll('input[type="password"]')].filter(isFillablePass).find((p) => p.value && p.value.length >= 3);
    if (!pass) return;
    const data = captureCandidate(pass);
    if (data) onSubmitIntent(data);
  }, true);

  document.addEventListener('click', (e) => {
    if (isOwnNode(e.target)) return;
    handleSubmitClick(e);
    if (state.emailCard) {
      const a = state.emailCard.anchor;
      const t = e.target;
      if (!(t === a || (a.form && a.form.contains(t)))) closeEmailCard();
    }
    if (state.card) {
      const a = state.card.anchor;
      const t = e.target;
      if (t !== a && a.form && a.form.contains(t)) return; // clic dentro del mismo formulario: seguimos
      if (t.matches && t.matches(USER_SEL) && state.card.userField === t) return;
      closeCard(true);
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (state.card) closeCard(true); if (state.emailCard) closeEmailCard(); }
    if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT' && !isOwnNode(e.target)) {
      const form = e.target.form || (e.target.closest && e.target.closest('form'));
      if (form) {
        const pass = [...form.querySelectorAll('input[type="password"]')].filter(isFillablePass).find((p) => p.value && p.value.length >= 3);
        if (pass) { const data = captureCandidate(pass); if (data) onSubmitIntent(data); }
      }
    }
    markActivity();
  }, true);

  window.addEventListener('scroll', () => { if (state.card) positionCard(); if (state.emailCard) positionEmailCard(); }, true);
  window.addEventListener('resize', () => { if (state.card) positionCard(); if (state.emailCard) positionEmailCard(); });

  // Si cambia la URL (SPA) y había tarjeta abierta, se recalcula el host.
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      if (state.card) closeCard(true);
      if (state.emailCard) closeEmailCard();
    }
  }, 800);

  // Al perder visibilidad de la pestaña comprobamos el auto-bloqueo.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && (state.card || state.emailCard)) {
      if (!(await hasActiveSession())) { state.unlocked = false; closeCard(true); closeEmailCard(); }
    }
  });

  // Si venimos de enviar un formulario (login/registro que recargó la página),
  // recuperamos las credenciales pendientes y ofrecemos guardarlas.
  setTimeout(() => { checkPendingSave().catch(() => {}); }, 650);

  /* ------------------------------------------------------------------ */
  /* API para el service worker                                           */
  /* ------------------------------------------------------------------ */
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'vp:fill-site') {
      // Relleno iniciado desde el popup.
      (async () => {
        const pass = [...document.querySelectorAll('input[type="password"]')].filter(isFillablePass).find((p) => !isSignupForm(p))
          || [...document.querySelectorAll('input[type="password"]')].find((p) => isVisible(p) && !p.disabled);
        if (!pass) { sendResponse({ ok: false, error: 'No encuentro un formulario de acceso en esta página.' }); return; }
        const userField = findUserField(pass);
        if (msg.username !== undefined && userField && (userField.value !== msg.username)) {
          userField.focus({ preventScroll: true });
          setNativeValue(userField, msg.username);
        }
        if (msg.password !== undefined) {
          pass.focus({ preventScroll: true });
          setNativeValue(pass, msg.password);
          state.justFilled = { passField: pass, until: Date.now() + 2500 };
          try { pass.setSelectionRange(pass.value.length, pass.value.length); } catch { /* noop */ }
        }
        closeCard(true);
        sendResponse({ ok: true });
      })();
      return true;
    }
    if (msg.type === 'vp:refresh-site') {
      (async () => {
        if (state.card) {
          const a = state.card.anchor;
          await refreshTldrs();
          closeCard(true);
          openCard(a, { force: true });
        }
        sendResponse({ ok: true });
      })();
      return true;
    }
    if (msg.type === 'vp:login-fields') {
      const pass = [...document.querySelectorAll('input[type="password"]')].filter(isFillablePass).find((p) => !isSignupForm(p))
        || [...document.querySelectorAll('input[type="password"]')].find((p) => isVisible(p));
      const user = pass ? findUserField(pass) : [...document.querySelectorAll(USER_SEL)].find((i) => isVisible(i));
      sendResponse({ ok: true, hasLogin: !!pass, username: user ? user.value || '' : '', password: pass ? pass.value || '' : '' });
      return;
    }
    if (msg.type === 'vp:lock-ui') {
      state.unlocked = false;
      closeCard(true);
      closeEmailCard();
      dismissSave(true);
      sendResponse({ ok: true });
      return;
    }
  });
})();
