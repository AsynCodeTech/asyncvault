/* AsyncVault · componente reutilizable de verificación por código de 6 dígitos.
 *
 * Uso:
 *   const cv = VP.createCodeVerify(container, {
 *     onValidate: async (code) => ({ status: 'ok' }) // o wrong/expired/used/attempts/network/generic
 *     onSuccess: () => {},   // tras la animación de éxito (~1 s)
 *     onError: (result) => {},
 *     onStateChange: (state) => {}, // validating | success | error | idle | done
 *   });
 *
 * El servidor es la única fuente de verdad: el componente nunca compara el
 * código localmente. Solo CSS, SVG y Web Animations API; sin dependencias.
 */
(function (root) {
  'use strict';

  function tr(value) {
    try {
      return root.VPI18N ? root.VPI18N.translateTextValue(value) : value;
    } catch { return value; }
  }

  const DEFAULTS = {
    length: 6,
    autofocus: false,
    minValidateMs: 800,
    successMs: 1000,
    errorMs: 1140,
    reducedErrorMs: 700,
    ariaLabel: 'Código de verificación',
    focusAfterError: true,
    messages: {
      required: 'Escribe el código de 6 dígitos que llegó a tu correo.',
      wrong: 'Código incorrecto, inténtalo de nuevo.',
      expired: 'El código venció. Pide uno nuevo.',
      used: 'El código ya fue usado. Pide uno nuevo.',
      attempts: 'Demasiados intentos con este código. Pide uno nuevo.',
      network: 'No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.',
      generic: 'No se pudo verificar el código. Inténtalo de nuevo.',
    },
  };

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }

  function prefersReduced() {
    return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function iconSvg(name, size) {
    try {
      if (root.VP && typeof root.VP.icon === 'function') return root.VP.icon(name, { size: size || 'action' });
    } catch (err) { /* sin iconos disponibles */ }
    return '';
  }

  function normalizeResult(r) {
    if (r === true || r === 'ok' || r === 'success') return { status: 'ok' };
    if (r && typeof r === 'object') {
      if (r.ok === true) return { status: 'ok' };
      return {
        status: r.status || 'generic',
        message: r.message || '',
        error: r.error || '',
      };
    }
    return { status: 'generic' };
  }

  /** Clasifica una respuesta de error del Hub/servidor en un estado con mensaje propio.
   *  Solo un código realmente equivocado produce `wrong` ("Código incorrecto"). */
  function classifyVerifyError(r) {
    if (!r) return { status: 'network' };
    if (r.offline) return { status: 'network', message: r.error || '' };
    const msg = String(r.error || r.message || '');
    const lower = msg.toLowerCase();
    if (/demasiados intentos|too many attempts/.test(lower)) return { status: 'attempts', message: msg };
    if (/ya fue usado|already used/.test(lower)) return { status: 'used', message: msg };
    if (/venci[oó]|expir/.test(lower) || /no es v[aá]lido o venci[oó]/.test(lower)) return { status: 'expired', message: msg };
    if (/c[oó]digo incorrecto|invalid code|incorrect code/.test(lower)) return { status: 'wrong', message: msg };
    if (/conectar|conexi[oó]n|network|fetch|failed to fetch|sin conexi[oó]n|timeout|tard[oó]/.test(lower)) {
      return { status: 'network', message: msg };
    }
    if (!r.status && !r.errors) return { status: 'network', message: msg };
    return { status: 'generic', message: msg };
  }

  function createCodeVerify(container, options = {}) {
    if (!container) throw new Error('createCodeVerify: contenedor requerido');
    const opts = Object.assign({}, DEFAULTS, options);
    opts.messages = Object.assign({}, DEFAULTS.messages, options.messages || {});
    const length = Math.max(1, opts.length | 0);

    container.innerHTML = `
      <div class="cv" data-state="idle">
        <div class="cv-stage">
          <div class="cv-boxes" aria-hidden="true">
            ${Array.from({ length }, (_, i) => `<div class="cv-box" data-i="${i}"><span class="cv-digit"></span></div>`).join('')}
          </div>
          <svg class="cv-sparks" aria-hidden="true" focusable="false"></svg>
          <svg class="cv-merge" viewBox="0 0 56 56" aria-hidden="true" focusable="false">
            <circle cx="28" cy="28" r="28"></circle>
            <path class="cv-check-path" d="M15 29.2l8.6 8.4L41 19.5" pathLength="1"></path>
          </svg>
          <input class="cv-input" type="text" inputmode="numeric" pattern="[0-9]*"
            autocomplete="one-time-code" autocapitalize="off" spellcheck="false"
            aria-label="${String(tr(opts.ariaLabel)).replace(/"/g, '&quot;')}">
        </div>
        <div class="cv-msg" role="alert" aria-live="assertive"></div>
      </div>`;

    const rootEl = container.querySelector('.cv');
    const stage = container.querySelector('.cv-stage');
    const boxes = [...container.querySelectorAll('.cv-box')];
    const digits = boxes.map((b) => b.querySelector('.cv-digit'));
    const sparks = container.querySelector('.cv-sparks');
    const input = container.querySelector('.cv-input');
    const msgEl = container.querySelector('.cv-msg');

    let state = 'idle'; // idle | validating | success | error
    let value = '';
    let token = 0;
    let destroyed = false;
    let rippleAnims = [];
    let boxAnims = [];
    let digitAnims = new Map();

    const emit = (name, extra) => {
      if (typeof opts.onStateChange === 'function') {
        try { opts.onStateChange(name, Object.assign({ busy: isBusy(), value }, extra || {})); } catch (err) { /* noop */ }
      }
    };
    function isBusy() { return state === 'validating' || state === 'success' || state === 'error'; }

    /* ---------------- mensaje ---------------- */
    function clearMessage() {
      msgEl.textContent = '';
      msgEl.removeAttribute('data-tone');
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
    function setMessage(tone, text) {
      msgEl.textContent = '';
      const ic = iconSvg(tone === 'ok' ? 'circleCheck' : 'triangleAlert');
      if (ic) {
        const wrap = document.createElement('span');
        wrap.innerHTML = ic;
        if (wrap.firstChild) msgEl.appendChild(wrap.firstChild);
      }
      const span = document.createElement('span');
      span.textContent = tr(text || '');
      msgEl.appendChild(span);
      msgEl.setAttribute('data-tone', tone);
      if (tone === 'error' || tone === 'warn') input.setAttribute('aria-invalid', 'true');
    }

    /* ---------------- casillas ---------------- */
    function renderBoxes(prevValue, animate) {
      const prev = String(prevValue || '');
      const changed = [];
      for (let i = 0; i < length; i += 1) {
        const ch = value[i] || '';
        if (digits[i].textContent !== ch) digits[i].textContent = ch;
        boxes[i].classList.toggle('is-filled', !!ch);
        if (animate && ch && (prev[i] !== ch || prev.length !== value.length)) changed.push(i);
      }
      if (!animate || !changed.length || prefersReduced()) return;
      changed.forEach((i, order) => {
        const prevAnim = digitAnims.get(i);
        if (prevAnim) prevAnim.cancel();
        const delay = changed.length > 1 ? order * 38 : 0;
        const anim = digits[i].animate([
          { transform: 'translateY(-8px) scale(1.14)', opacity: 0.35 },
          { transform: 'translateY(2px) scale(0.96)', opacity: 1, offset: 0.66 },
          { transform: 'translateY(0) scale(1)', opacity: 1 },
        ], { duration: 260, delay, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
        digitAnims.set(i, anim);
        anim.onfinish = () => { if (digitAnims.get(i) === anim) digitAnims.delete(i); };
      });
    }

    function updateActive() {
      const focused = document.activeElement === input;
      rootEl.classList.toggle('is-focused', focused);
      const active = (state === 'idle' && focused && value.length < length) ? value.length : -1;
      boxes.forEach((b, i) => b.classList.toggle('is-active', i === active));
    }

    /* ---------------- geometría / animaciones ---------------- */
    function stopRipple() {
      rippleAnims.forEach((a) => { try { a.cancel(); } catch (err) { /* noop */ } });
      rippleAnims = [];
    }
    function stopBoxAnims() {
      boxAnims.forEach((a) => { try { a.cancel(); } catch (err) { /* noop */ } });
      boxAnims = [];
    }
    function clearSparks() {
      sparks.textContent = '';
      sparks.removeAttribute('viewBox');
    }
    function measure() {
      const sr = stage.getBoundingClientRect();
      return {
        w: sr.width,
        h: sr.height,
        centerX: sr.width / 2,
        centerY: sr.height / 2,
        boxes: boxes.map((b) => {
          const r = b.getBoundingClientRect();
          return {
            x: r.left - sr.left,
            y: r.top - sr.top,
            w: r.width,
            h: r.height,
            cx: r.left - sr.left + r.width / 2,
            cy: r.top - sr.top + r.height / 2,
          };
        }),
      };
    }

    function startRipple() {
      if (prefersReduced()) return;
      rippleAnims = boxes.map((box, i) => box.animate([
        { transform: 'translateY(0) scale(1)', opacity: 1 },
        { transform: 'translateY(-4px) scale(1.035)', opacity: 0.68, offset: 0.34 },
        { transform: 'translateY(0) scale(1)', opacity: 1 },
      ], {
        duration: 900,
        delay: i * 85,
        iterations: Infinity,
        easing: 'ease-in-out',
      }));
    }

    function drawSparks(geom, dxs, compactGap, approachMs) {
      const w = Math.max(1, geom.w);
      const h = Math.max(1, geom.h);
      const boxW = geom.boxes[0].w;
      const totalW = length * boxW + (length - 1) * compactGap;
      const startX = geom.centerX - totalW / 2;
      const cy = geom.centerY;
      const top = Math.max(4, cy - Math.min(17, geom.boxes[0].h * 0.34));
      const bottom = Math.min(h - 4, cy + Math.min(17, geom.boxes[0].h * 0.34));
      const mid = (top + bottom) / 2;
      const amp = bottom - top;
      sparks.setAttribute('viewBox', `0 0 ${w} ${h}`);
      const frag = [];
      for (let i = 0; i < length - 1; i += 1) {
        const gx = startX + (i + 1) * boxW + i * compactGap + compactGap / 2;
        const dir = i % 2 === 0 ? 1 : -1;
        const j = ((i * 7) % 5) - 2;
        const x1 = gx - 2.6 * dir;
        const x2 = gx + 2.6 * dir;
        const pts = [
          [x1 + j * 0.3, top],
          [x2, top + amp * 0.2],
          [x1, top + amp * 0.36],
          [x2, mid + amp * 0.08],
          [x1, top + amp * 0.68],
          [x2 - j * 0.3, bottom],
        ];
        const d = pts.map((p, k) => `${k === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
        frag.push(`<path class="cv-bolt" d="${d}" style="--cv-bolt-delay:${approachMs}ms"></path>`);
      }
      sparks.innerHTML = frag.join('');
    }

    /* ---------------- flujo ---------------- */
    function startValidation() {
      if (state !== 'idle' || destroyed) return;
      if (value.length !== length) {
        setMessage('warn', opts.messages.required);
        focus();
        return;
      }
      token += 1;
      const myToken = token;
      state = 'validating';
      input.readOnly = true;
      rootEl.classList.add('is-busy');
      rootEl.dataset.state = 'validating';
      clearMessage();
      clearSparks();
      updateActive();
      emit('validating');
      const started = (root.performance && performance.now) ? performance.now() : Date.now();
      startRipple();

      let validation;
      try {
        validation = Promise.resolve(opts.onValidate(value, { setValue }));
      } catch (err) {
        validation = Promise.resolve({ status: 'network' });
      }
      validation
        .then(normalizeResult, () => ({ status: 'network' }))
        .then(async (result) => {
          const now = (root.performance && performance.now) ? performance.now() : Date.now();
          const remaining = Math.max(0, opts.minValidateMs - (now - started));
          if (remaining > 0) await wait(remaining);
          if (token !== myToken || destroyed) return;
          stopRipple();
          if (result.status === 'ok') await runSuccess(myToken);
          else await runError(result, myToken);
        });
    }

    async function runSuccess(myToken) {
      state = 'success';
      rootEl.dataset.state = 'success';
      emit('success');
      if (!prefersReduced()) {
        const geom = measure();
        boxes.forEach((box, i) => {
          const dx = geom.centerX - geom.boxes[i].cx;
          const anim = box.animate([
            { transform: 'translateX(0) scale(1)', opacity: 1 },
            { transform: `translateX(${(dx * 0.82).toFixed(2)}px) scale(.84)`, opacity: 0.96, offset: 0.68 },
            { transform: `translateX(${dx.toFixed(2)}px) scale(.18)`, opacity: 0 },
          ], { duration: 420, easing: 'cubic-bezier(.45, 0, .2, 1)', fill: 'forwards' });
          boxAnims.push(anim);
        });
      }
      await wait(prefersReduced() ? 900 : opts.successMs);
      if (token !== myToken || destroyed) return;
      emit('done');
      if (typeof opts.onSuccess === 'function') opts.onSuccess();
    }

    async function runError(result, myToken) {
      state = 'error';
      rootEl.dataset.state = 'error';
      emit('error', { result });
      const reduced = prefersReduced();
      const message = opts.messages[result.status] || result.message || opts.messages.generic;

      if (reduced) {
        await wait(opts.reducedErrorMs);
      } else {
        const geom = measure();
        const compactGap = 3; // "unos pocos píxeles" entre casillas antes de las chispas
        const boxW = geom.boxes[0].w;
        const totalW = length * boxW + (length - 1) * compactGap;
        const startX = geom.centerX - totalW / 2;
        const dxs = geom.boxes.map((b, i) => (startX + boxW / 2 + i * (boxW + compactGap)) - b.cx);
        const approachMs = 180;
        const sparksMs = 720; // 3 destellos (0, ~330 y ~660 ms) => máx. 3 por segundo
        const returnMs = 240;

        boxes.forEach((box, i) => {
          const anim = box.animate([
            { transform: 'translateX(0) scale(1)' },
            { transform: `translateX(${dxs[i].toFixed(2)}px) scale(.97)` },
          ], { duration: approachMs, easing: 'cubic-bezier(.3, 0, .2, 1)', fill: 'forwards' });
          boxAnims.push(anim);
        });
        drawSparks(geom, dxs, compactGap, approachMs);
        await wait(approachMs);
        if (token !== myToken || destroyed) return;

        // Temblor/flicker en tres pulsos alineados con las chispas (sin estrobo).
        boxes.forEach((box, i) => {
          const dx = dxs[i];
          const wig = i % 2 === 0 ? 1.8 : -1.8;
          const rot = i % 2 === 0 ? 0.9 : -0.9;
          const base = `translateX(${dx.toFixed(2)}px) scale(.97)`;
          const hitA = `translateX(${(dx + wig).toFixed(2)}px) rotate(${rot}deg) scale(.97)`;
          const hitB = `translateX(${(dx - wig).toFixed(2)}px) rotate(${-rot}deg) scale(.97)`;
          const anim = box.animate([
            { transform: base, opacity: 1 },
            { transform: hitA, opacity: 0.7, offset: 0.05 },
            { transform: base, opacity: 1, offset: 0.14 },
            { transform: base, opacity: 1, offset: 0.38 },
            { transform: hitB, opacity: 0.7, offset: 0.43 },
            { transform: base, opacity: 1, offset: 0.52 },
            { transform: base, opacity: 1, offset: 0.76 },
            { transform: hitA, opacity: 0.7, offset: 0.81 },
            { transform: base, opacity: 1, offset: 0.9 },
            { transform: base, opacity: 1 },
          ], { duration: sparksMs, easing: 'linear', fill: 'forwards' });
          boxAnims.push(anim);
        });
        await wait(sparksMs);
        if (token !== myToken || destroyed) return;

        // Vuelven a su sitio sin fundirse.
        boxes.forEach((box, i) => {
          const anim = box.animate([
            { transform: `translateX(${dxs[i].toFixed(2)}px) scale(.97)`, opacity: 1 },
            { transform: 'translateX(0px) scale(1.04)', opacity: 1, offset: 0.72 },
            { transform: 'translateX(0px) scale(1)', opacity: 1 },
          ], { duration: returnMs, easing: 'cubic-bezier(.2, .9, .25, 1.05)', fill: 'forwards' });
          boxAnims.push(anim);
        });
        await wait(returnMs);
      }
      if (token !== myToken || destroyed) return;

      // Limpiar, volver a idle, mostrar el mensaje y devolver el foco a la primera casilla.
      stopBoxAnims();
      clearSparks();
      value = '';
      input.value = '';
      renderBoxes('', false);
      rootEl.dataset.state = 'idle';
      rootEl.classList.remove('is-busy');
      input.readOnly = false;
      state = 'idle';
      setMessage(result.status === 'ok' ? 'ok' : 'error', message);
      updateActive();
      emit('idle', { result });
      if (typeof opts.onError === 'function') opts.onError(result);
      if (opts.focusAfterError !== false) focus();
    }

    /* ---------------- eventos ---------------- */
    input.addEventListener('input', () => {
      if (destroyed) return;
      if (state !== 'idle') { input.value = value; return; }
      const clean = input.value.replace(/\D/g, '').slice(0, length);
      if (clean !== input.value) input.value = clean;
      const prev = value;
      value = clean;
      if (msgEl.textContent) clearMessage();
      renderBoxes(prev, true);
      updateActive();
      if (value.length === length) startValidation();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (state === 'idle') submit();
      }
    });
    input.addEventListener('paste', (e) => {
      if (state !== 'idle') { e.preventDefault(); }
    });
    input.addEventListener('focus', updateActive);
    input.addEventListener('blur', updateActive);
    stage.addEventListener('pointerdown', (e) => {
      // El input transparente ya cubre el escenario; esto ayuda si el navegador ignora el overlay.
      if (e.target !== input && state === 'idle') { e.preventDefault(); input.focus(); }
    });

    /* ---------------- API pública ---------------- */
    function focus() {
      try { input.focus({ preventScroll: true }); } catch (err) { input.focus(); }
      updateActive();
    }
    function getValue() { return value; }
    function setValue(code, o = {}) {
      if (destroyed || state !== 'idle') return;
      const prev = value;
      value = String(code == null ? '' : code).replace(/\D/g, '').slice(0, length);
      input.value = value;
      if (msgEl.textContent) clearMessage();
      renderBoxes(prev, o.animate !== false);
      updateActive();
      if (o.focus) focus();
      if (o.submit && value.length === length) startValidation();
    }
    function submit() {
      if (destroyed || state !== 'idle') return;
      startValidation();
    }
    function reset() {
      token += 1;
      stopRipple();
      stopBoxAnims();
      digitAnims.forEach((a) => { try { a.cancel(); } catch (err) { /* noop */ } });
      digitAnims.clear();
      clearSparks();
      value = '';
      input.value = '';
      input.readOnly = false;
      rootEl.classList.remove('is-busy', 'is-focused');
      rootEl.dataset.state = 'idle';
      renderBoxes('', false);
      clearMessage();
      state = 'idle';
      boxes.forEach((b) => b.classList.remove('is-active', 'is-filled'));
    }
    function destroy() {
      destroyed = true;
      token += 1;
      stopRipple();
      stopBoxAnims();
      digitAnims.forEach((a) => { try { a.cancel(); } catch (err) { /* noop */ } });
      digitAnims.clear();
      clearSparks();
      container.innerHTML = '';
    }
    function setEnabled(enabled) {
      input.disabled = !enabled;
      rootEl.classList.toggle('is-disabled', !enabled);
      if (!enabled) updateActive();
    }

    renderBoxes('', false);
    updateActive();
    if (opts.autofocus) focus();

    const api = {
      el: rootEl,
      input,
      focus, getValue, setValue, submit, reset, destroy, setEnabled,
      isBusy,
      getState: () => state,
      setMessage: (tone, text) => setMessage(tone, text || ''),
      clearMessage,
    };
    return api;
  }

  root.VP = root.VP || {};
  root.VP.createCodeVerify = createCodeVerify;
  root.VP.classifyVerifyError = classifyVerifyError;
})(typeof window !== 'undefined' ? window : globalThis);
