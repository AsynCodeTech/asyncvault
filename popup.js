/* AsyncVault · popup (380 × 560, estilo app Contraseñas iOS 18) */
(() => {
  'use strict';
  const { icon, hydrateIcons, esc, MARK_SVG, toast, hostnameOf, hostFromUrl, timeAgo, fmtDate, shortUrl, siteTone, baseName, siteLetter, SPECIAL_TONES, debounce, entryTypeInfo, formatBytes, maskCardNumber, maskDocument } = window.VP;
  const ENTRY_TYPES = window.VP.ENTRY_TYPES || ['password', 'passkey', 'note', 'card', 'contact', 'document'];
  const DOC_MAX_BYTES = 1024 * 1024;
  const scorePassword = window.VP.scorePassword;
  const scoreLabel = ['', 'Débil', 'Aceptable', 'Buena', 'Fuerte'];
  const fakeGen = { length: 18, digits: true, symbols: true };

  const app = document.getElementById('app');
  let setupVerify = null;
  const S = {
    screen: 'loading', // loading | setup | lock | vault | generator
    setup: { mode: 'choose', step: 1, name: '', email: '', password: '', hint: '', error: '', notice: '', cloud: { name: '', email: '', password: '', master: '', verify: null } },
    lock: { busy: false, error: '', cooldownUntil: 0, failed: 0, notice: '' },
    nav: 'root', // root | push | pop (router mínimo de pantallas)
    vault: {
      entries: [], site: null, query: '', category: 'all', folder: null,
      expanded: null, revealed: null, hadSession: false, favTabs: [], stats: null, health: { weak: 0, reused: 0, total: 0 },
      menuOpen: false, deleteConfirm: false,
    },
    gen: { length: 18, digits: true, symbols: true, upper: true, lower: true, value: '', score: 0, saved: false },
    settings: { autoLockMin: 15, deleteAfterCopySec: 0, keepSignedIn: false },
    dialog: null, // entry en edición
  };

  /* ---------------------------------------------------------------- */
  /* API                                                               */
  /* ---------------------------------------------------------------- */
  const api = (message) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (res) => {
        if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
        else resolve(res || { ok: false });
      });
    } catch (err) {
      resolve({ ok: false, error: (err && err.message) || 'Sin conexión con la extensión.' });
    }
  });

  let lockTimer = null;
  function armLockTimer() {
    clearInterval(lockTimer);
    // Solo cuando hay sesión abierta: comprobamos de vez en cuando si se bloqueó.
    lockTimer = setInterval(async () => {
      if (!['vault', 'generator'].includes(S.screen)) return;
      const st = await api({ type: 'vp:status' });
      if (st && st.configured && !st.unlocked) forceLock();
    }, 5000);
  }
  function forceLock() {
    clearRevealTimer();
    S.vault.entries = []; S.vault.expanded = null; S.vault.revealed = null; S.vault.site = null; S.vault.hadSession = false;
    S.vault.query = ''; S.vault.category = 'all'; S.vault.menuOpen = false; S.vault.deleteConfirm = false;
    if (S.screen !== 'setup') { S.lock = { busy: false, error: '', cooldownUntil: 0, failed: 0, notice: '' }; S.screen = 'lock'; S.nav = 'root'; render(); }
  }
  // Avisos del service worker (bóveda bloqueada por inactividad, credencial rellenada…).
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'vp:locked' && ['vault', 'generator'].includes(S.screen)) forceLock();
    if (msg.type === 'vp:filled' && S.screen === 'vault' && !document.querySelector('dialog.dlg[open]')) refreshVault().then(() => { if (S.screen === 'vault' && !S.vault.expanded) showScreen(); });
  });

  /* ---------------------------------------------------------------- */
  /* Fortaleza de contraseña (scorePassword vive en lib/vault.js)      */
  /* ---------------------------------------------------------------- */
  function strengthHtml(score, id = true) {
    return `<div class="strength" data-score="${score}"${id ? ' id="pw-strength"' : ''}>
      <div class="strength-bars"><i></i><i></i><i></i><i></i></div>
      <span class="strength-label">${score ? scoreLabel[score] : 'Muy corta'}</span>
    </div>`;
  }

  /* ---------------------------------------------------------------- */
  /* Carga inicial                                                     */
  /* ---------------------------------------------------------------- */
  async function boot() {
    if (window.VPI18N) {
      const info = await window.VPI18N.ready;
      if (info && info.needsChoice) { window.VPI18N.showChooser(); return; }
    }
    const [st, settings] = await Promise.all([api({ type: 'vp:status' }), api({ type: 'vp:settings' })]);
    Object.assign(S.settings, settings || {});
    if (st.cloud && st.cloud.signedIn && st.cloud.configured && !st.unlocked) {
      try { await api({ type: 'vp:cloud-pull' }); } catch { /* sin red: seguimos con la sesión en memoria */ }
      const st2 = await api({ type: 'vp:status' });
      if (st2 && st2.ok) Object.assign(st, st2);
      try {
        const settings2 = await api({ type: 'vp:settings' });
        if (settings2 && settings2.ok) Object.assign(S.settings, settings2.settings || {});
      } catch { /* opcional */ }
    }
    if (!st.configured) {
      S.screen = 'setup';
      S.setup = { mode: 'choose', step: 1, name: '', email: '', password: '', hint: '', error: '', notice: '', cloud: { name: '', email: '', password: '', master: '', verify: null } };
    } else if (st.unlocked) {
      S.screen = 'vault';
      await refreshVault();
    } else {
      S.screen = 'lock';
      S.lock = { busy: false, error: '', cooldownUntil: st.cooldownUntil || 0, failed: 0, notice: '' };
    }
    render();
    armLockTimer();
  }

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */
  function render() {
    stopLockTicker();
    let html = '';
    switch (S.screen) {
      case 'loading': html = `<div style="height:100%;display:grid;place-items:center">${MARK_SVG}</div>`; break;
      case 'setup': html = renderSetup(); break;
      case 'lock': html = renderLock(); break;
      case 'vault': html = renderVault(); break;
      case 'generator': html = renderGenerator(); break;
    }
    if (setupVerify) { setupVerify.destroy(); setupVerify = null; }
    app.innerHTML = html;
    S.nav = '';
    hydrateIcons(app);
    wire();
  }

  /* -------------------------- configuración ------------------------ */
  function renderSetup() {
    const s = S.setup;
    if (s.mode === 'choose') {
      return `<section class="screen">
        <div class="setup-wrap content">
          <div class="brand" style="margin-bottom:18px">${MARK_SVG}<span class="brand-name">AsyncVault</span></div>
          <h1>¿Ya tienes cuenta?</h1>
          <p class="lead">Si ya usabas AsyncVault, inicia sesión y recupera tu bóveda cifrada desde tu cuenta AsyncVault. Si empiezas de cero, crea una cuenta nueva.</p>
          <div class="setup-choice">
            <button class="setup-option" type="button" data-act="setup-choose-signin">
              <span class="setup-option-icon">${AppIcon('cloud', { size: 'nav' })}</span>
              <span class="setup-option-text"><strong>Ya tengo cuenta</strong><small>Inicia sesión y accede desde cualquier dispositivo</small></span>
              ${AppIcon('chevronRight', { size: 'action' })}
            </button>
            <button class="setup-option" type="button" data-act="setup-choose-create">
              <span class="setup-option-icon">${AppIcon('plus', { size: 'nav' })}</span>
              <span class="setup-option-text"><strong>Crear cuenta nueva</strong><small>Te enviaremos un código de 6 dígitos al correo</small></span>
              ${AppIcon('chevronRight', { size: 'action' })}
            </button>
          </div>
          <div class="lock-foot"><div class="lock-tip">${AppIcon('shield', { size: 'action' })}<span>Todo se cifra con AES-256-GCM en tu dispositivo antes de enviarse a tu cuenta: ni el servidor ni el desarrollador pueden leer tus claves o tarjetas.</span></div></div>
        </div>
      </section>`;
    }
    if (s.mode === 'signin' || s.mode === 'signup' || s.mode === 'recover') {
      const c = s.cloud || {};
      if (c.verify) {
        const v = c.verify;
        return `<section class="screen">
          <div class="setup-wrap content">
            <div class="brand" style="margin-bottom:18px">${MARK_SVG}<span class="brand-name">AsyncVault</span></div>
            <h1>Verifica tu correo</h1>
            <p class="lead">Enviamos un código de 6 dígitos a <strong>${esc(v.email)}</strong>. Escríbelo para ${v.purpose === 'register' ? 'activar tu cuenta' : 'terminar de iniciar sesión'}.</p>
            ${v.devCode ? `<div class="setup-notice" role="status">${AppIcon('circleCheck', { size: 'action' })}<span>Modo desarrollo: tu código es <strong>${esc(v.devCode)}</strong></span></div>` : ''}
            <form class="setup-form" id="setup-form" novalidate>
              <div class="field">
                <span class="field-label">Código de verificación</span>
                <div id="setup-code"></div>
              </div>
              <div class="field-error" id="setup-error" role="alert">${esc(s.error)}</div>
            </form>
            <div class="setup-actions">
              <button class="btn btn-ghost" type="button" data-act="setup-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button>
              <button class="btn btn-primary" form="setup-form" type="submit">${AppIcon('shieldCheck', { size: 'action' })} Verificar</button>
            </div>
            <button class="btn btn-ghost btn-sm" type="button" data-act="setup-resend-code" style="margin-top:10px">Reenviar código</button>
          </div>
        </section>`;
      }
      if (s.mode === 'recover') {
        const sent = !!c.recoverMsg;
        return `<section class="screen">
          <div class="setup-wrap content">
            <div class="brand" style="margin-bottom:18px">${MARK_SVG}<span class="brand-name">AsyncVault</span></div>
            <h1>Recupera tu cuenta</h1>
            <p class="lead">Escribe el correo de tu cuenta y te enviaremos una clave provisoria para entrar. Tu contraseña maestra de la bóveda no cambia.</p>
            ${sent ? `<div class="setup-notice" role="status">${AppIcon('circleCheck', { size: 'action' })}<span>${esc(c.recoverMsg)} Revisa tu correo, inicia sesión con esa clave y cámbiala por una propia.</span></div>` : ''}
            ${c.recoverDev ? `<div class="setup-notice" role="status">${AppIcon('info', { size: 'action' })}<span>Modo desarrollo: tu clave provisoria es <strong>${esc(c.recoverDev)}</strong></span></div>` : ''}
            <form class="setup-form" id="setup-form" novalidate>
              <label class="field">
                <span class="field-label">Correo de tu cuenta</span>
                <input class="input" name="cloud-email" type="email" autocomplete="email" placeholder="tu@correo.com" value="${esc(c.email || '')}" ${sent ? 'disabled' : 'autofocus'} maxlength="255">
              </label>
              <div class="field-error" id="setup-error" role="alert">${esc(s.error)}</div>
            </form>
            <div class="setup-actions">
              <button class="btn btn-ghost" type="button" data-act="setup-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button>
              ${sent
                ? `<button class="btn btn-primary" type="button" data-act="setup-back">${AppIcon('cloud', { size: 'action' })} Iniciar sesión</button>`
                : `<button class="btn btn-primary" form="setup-form" type="submit">${AppIcon('cloud', { size: 'action' })} Enviar clave</button>`}
            </div>
          </div>
        </section>`;
      }
      if (s.mode === 'signup') {
        return `<section class="screen">
          <div class="setup-wrap content">
            <div class="setup-steps" aria-hidden="true"><span class="on"></span><span></span><span></span></div>
            <div class="brand" style="margin-bottom:18px">${MARK_SVG}<span class="brand-name">AsyncVault</span></div>
            <h1>Crea tu cuenta</h1>
            <p class="lead">Te enviaremos un código de 6 dígitos al correo para verificarlo. La contraseña de la cuenta es distinta de la contraseña maestra que abrirá tu bóveda.</p>
            <form class="setup-form" id="setup-form" novalidate>
              <label class="field">
                <span class="field-label">Tu nombre <span style="color:var(--faint);font-weight:600">(opcional)</span></span>
                <input class="input" name="name" autocomplete="name" placeholder="Ada Lovelace" value="${esc(c.name || '')}" maxlength="60" autofocus>
              </label>
              <label class="field">
                <span class="field-label">Correo</span>
                <input class="input" name="cloud-email" type="email" autocomplete="email" placeholder="tu@correo.com" value="${esc(c.email || '')}" maxlength="120">
              </label>
              <div class="field">
                <span class="field-label">Contraseña de la cuenta</span>
                <div class="input-wrap">
                  <input class="input" name="cloud-password" type="password" autocomplete="new-password" placeholder="Mínimo 8 caracteres">
                  <button class="icon-btn input-reveal" type="button" data-act="toggle-setup-pw" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
                </div>
                <span class="field-hint">No es la contraseña maestra de la bóveda; esa se elige en el siguiente paso.</span>
              </div>
              <div class="field-error" id="setup-error" role="alert">${esc(s.error)}</div>
            </form>
            <div class="setup-actions">
              <button class="btn btn-ghost" type="button" data-act="setup-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button>
              <button class="btn btn-primary" form="setup-form" type="submit">${AppIcon('cloud', { size: 'action' })} Crear cuenta</button>
            </div>
          </div>
        </section>`;
      }
      return `<section class="screen">
        <div class="setup-wrap content">
          <div class="brand" style="margin-bottom:18px">${MARK_SVG}<span class="brand-name">AsyncVault</span></div>
          <h1>Inicia sesión</h1>
          <p class="lead">Accede a tu bóveda cifrada desde cualquier dispositivo. Te enviaremos un código de 6 dígitos al correo para confirmar el acceso; la contraseña maestra se usa solo aquí y nunca se envía al servidor.</p>
          <form class="setup-form" id="setup-form" novalidate>
            <label class="field">
              <span class="field-label">Correo de tu cuenta</span>
              <input class="input" name="cloud-email" type="email" autocomplete="username" placeholder="tu@correo.com" value="${esc(c.email || '')}" autofocus>
            </label>
            <div class="field">
              <span class="field-label">Contraseña de la cuenta</span>
              <div class="input-wrap">
                <input class="input" name="cloud-password" type="password" autocomplete="current-password" placeholder="No es la contraseña maestra">
                <button class="icon-btn input-reveal" type="button" data-act="toggle-setup-pw" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
              </div>
            </div>
            <div class="field">
              <span class="field-label">Contraseña maestra de la bóveda</span>
              <div class="input-wrap">
                <input class="input" name="cloud-master" type="password" autocomplete="current-password" placeholder="Tu contraseña maestra">
                <button class="icon-btn input-reveal" type="button" data-act="toggle-setup-pw" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
              </div>
              <span class="field-hint">Se usa solo aquí para derivar la clave; nunca se envía ni se guarda en el servidor.</span>
            </div>
            <div class="field-error" id="setup-error" role="alert">${esc(s.error)}</div>
          </form>
          <div class="setup-actions">
            <button class="btn btn-ghost" type="button" data-act="setup-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button>
            <button class="btn btn-primary" form="setup-form" type="submit">${AppIcon('cloud', { size: 'action' })} Entrar</button>
          </div>
          <button class="btn btn-ghost btn-sm" type="button" data-act="setup-forgot" style="margin-top:10px">¿Olvidaste tu contraseña de la cuenta?</button>
          <div class="lock-tip" style="margin-top:14px">${AppIcon('info', { size: 'action' })}<span>Usa la contraseña de tu cuenta (no la maestra). Si aún no tienes cuenta, vuelve y elige «Crear cuenta nueva».</span></div>
        </div>
      </section>`;
    }
    if (s.step === 1) {
      return `<section class="screen">
        <div class="setup-wrap content">
          <div class="setup-steps" aria-hidden="true"><span class="on"></span><span></span><span></span></div>
          <div class="brand" style="margin-bottom:18px">${MARK_SVG}<span class="brand-name">AsyncVault</span></div>
          <h1>Crea tu bóveda</h1>
          <p class="lead">Tus contraseñas se cifran en tu dispositivo y se guardan únicamente en tu cuenta AsyncVault a través de su API. La contraseña maestra nunca sale de aquí ni se puede recuperar.</p>
          ${s.notice ? `<div class="setup-notice" role="status">${AppIcon('circleCheck', { size: 'action' })}<span>${esc(s.notice)}</span></div>` : ''}
          <form class="setup-form" id="setup-form" novalidate>
            <label class="field">
              <span class="field-label">Tu nombre <span style="color:var(--faint);font-weight:600">(opcional)</span></span>
              <input class="input" name="name" autocomplete="name" placeholder="Ada Lovelace" value="${esc(s.name)}" maxlength="60">
            </label>
            <label class="field">
              <span class="field-label">Correo <span style="color:var(--faint);font-weight:600">(opcional)</span></span>
              <input class="input" name="email" type="email" autocomplete="email" placeholder="tu@correo.com" value="${esc(s.email)}" maxlength="120">
            </label>
            <div class="field-error" id="setup-error" role="alert">${esc(s.error)}</div>
          </form>
          <div class="setup-actions">
            <button class="btn btn-ghost" type="button" data-act="setup-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button>
            <button class="btn btn-primary" form="setup-form" type="submit">Continuar ${AppIcon('arrowRight', { size: 'action' })}</button>
          </div>
          <div class="lock-foot"><div class="lock-tip">${AppIcon('shield', { size: 'action' })}<span>Todo se cifra con AES-256-GCM en tu dispositivo antes de enviarse a tu cuenta: ni el servidor ni el desarrollador pueden leer tus claves o tarjetas.</span></div></div>
        </div>
      </section>`;
    }
    if (s.step === 2) {
      return `<section class="screen">
        <div class="setup-wrap content">
          <div class="setup-steps" aria-hidden="true"><span class="on"></span><span class="on"></span><span></span></div>
          <h1>Elige una contraseña maestra</h1>
          <p class="lead">Es la llave de todas las demás. Elígela larga y que solo tú conozcas.</p>
          <form class="setup-form" id="setup-form" novalidate>
            <div class="field">
              <span class="field-label">Contraseña maestra</span>
              <div class="input-wrap">
                <input class="input" name="password" id="setup-password" type="password" autocomplete="new-password" placeholder="Mínimo 10 caracteres" autofocus>
                <button class="icon-btn input-reveal" type="button" data-act="toggle-setup-pw" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
              </div>
              ${strengthHtml(0)}
            </div>
            <label class="field">
              <span class="field-label">Pista <span style="color:var(--faint);font-weight:600">(opcional)</span></span>
              <input class="input" name="hint" placeholder="Algo que solo tú entiendas" value="${esc(s.hint)}" maxlength="80">
              <span class="field-hint">Se guarda sin cifrar y se muestra si olvidas la contraseña.</span>
            </label>
            <div class="field-error" id="setup-error" role="alert">${esc(s.error)}</div>
          </form>
          <div class="setup-actions">
            <button class="btn btn-ghost" type="button" data-act="setup-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button>
            <button class="btn btn-primary" form="setup-form" type="submit">Crear bóveda ${AppIcon('arrowRight', { size: 'action' })}</button>
          </div>
        </div>
      </section>`;
    }
    // paso 3: confirmar
    return `<section class="screen">
      <div class="setup-wrap content">
        <div class="setup-steps" aria-hidden="true"><span class="on"></span><span class="on"></span><span class="on"></span></div>
        <h1>Repite la contraseña maestra</h1>
        <p class="lead">Una última vez para asegurarnos de que no hay erratas. Si la olvidas, no podremos recuperar tu bóveda.</p>
        <form class="setup-form" id="setup-form" novalidate>
          <div class="field">
            <span class="field-label">Contraseña maestra</span>
            <div class="input-wrap">
              <input class="input" name="password2" id="setup-password2" type="password" autocomplete="new-password" placeholder="Escríbela de nuevo" autofocus>
              <button class="icon-btn input-reveal" type="button" data-act="toggle-setup-pw2" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
            </div>
          </div>
          <div class="lock-tip">${AppIcon('info', { size: 'action' })}<span>La contraseña maestra no se guarda ni se envía a ningún servidor. Ni el desarrollador puede abrir tu bóveda sin ella.</span></div>
          <div class="field-error" id="setup-error" role="alert">${esc(s.error)}</div>
        </form>
        <div class="setup-actions">
          <button class="btn btn-ghost" type="button" data-act="setup-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button>
          <button class="btn btn-primary" form="setup-form" type="submit">${AppIcon('shieldCheck', { size: 'action' })} Crear bóveda</button>
        </div>
      </div>
    </section>`;
  }

  /* ------------------------------- bloqueo (pantalla 0) ------------- */
  function renderLock() {
    const l = S.lock;
    const cooldownLeft = Math.ceil((l.cooldownUntil - Date.now()) / 1000);
    return `<section class="screen lock-screen" data-screen="lock">
      <div class="lock-center">
        <div class="lock-badge" aria-hidden="true">${AppIcon('lockKeyhole', { size: 44, stroke: 1.6 })}</div>
        <h1 class="lock-title">AsyncVault</h1>
        <form class="lock-form" id="lock-form" novalidate>
          <div class="input-wrap lock-input-wrap">
            <input class="input" id="lock-password" name="password" type="password" autocomplete="current-password" placeholder="Contraseña maestra" autofocus aria-label="Contraseña maestra">
            <button class="icon-btn input-reveal" type="button" data-act="toggle-lock-pw" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
          </div>
          <div class="lock-error" role="alert">${l.error ? esc(l.error) : ''}</div>
          <button class="btn btn-primary btn-lg btn-block lock-submit" type="submit" ${l.busy || cooldownLeft > 0 ? 'disabled' : ''}>${l.busy ? 'Descifrando…' : cooldownLeft > 0 ? `Espera ${cooldownLeft} s` : 'Desbloquear'}</button>
          <label class="toggle-row lock-keep" title="No bloquear la bóveda por inactividad ni al reabrir el navegador"><span>Mantener sesión iniciada</span><input class="toggle" id="lock-keep-session" type="checkbox" ${S.settings.keepSignedIn ? 'checked' : ''}></label>
        </form>
        <button class="lock-forgot" type="button" data-act="open-panel">¿Olvidaste tu contraseña maestra?</button>
        <p class="lock-tip" id="lock-tip-text">${esc(l.notice || (l.failed ? '¿No la recuerdas? En el panel de la bóveda puedes ver tu pista de recuperación.' : 'Solo tú puedes leer tus datos: tu contraseña maestra no se envía y la bóveda viaja cifrada.'))}</p>
      </div>
    </section>`;
  }
  let lockTicker = null;
  function stopLockTicker() { if (lockTicker) { clearInterval(lockTicker); lockTicker = null; } }
  function startLockTicker() {
    stopLockTicker();
    lockTicker = setInterval(() => {
      if (S.screen !== 'lock') { stopLockTicker(); return; }
      const left = Math.ceil((S.lock.cooldownUntil - Date.now()) / 1000);
      if (left <= 0) { stopLockTicker(); S.lock.cooldownUntil = 0; S.lock.error = ''; render(); return; }
      const btn = app.querySelector('#lock-form button[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = `Demasiados intentos · espera ${left} s`; }
    }, 500);
  }

  /* -------------------------------- bóveda -------------------------- */
  function filteredEntries() {
    const v = S.vault;
    const q = v.query.trim().toLowerCase();
    return v.entries.filter((e) => {
      if (v.category === 'favorites' && !e.favorite) return false;
      if (v.category === 'weak' && !e.weak) return false;
      if (v.category === 'reused' && !e.reused) return false;
      if (v.category === 'issues' && !(e.weak || e.reused)) return false;
      if (String(v.category).startsWith('type:') && (e.type || 'password') !== v.category.slice(5)) return false;
      if (v.folder !== null && e.folder !== v.folder) return false;
      if (!q) return true;
      const hay = [e.title, e.username, e.host, e.notes, e.folder, e.email, e.phone, e.contactName, e.company, e.cardholder, e.cardBrand, String(e.cardNumber || '').slice(-4), e.documentNumber, e.documentHolder, e.fileName, e.documentType, e.rpId, e.credentialId].join('\n').toLowerCase();
      return hay.includes(q);
    });
  }

  function iconHtml(e) {
    const type = e.type || 'password';
    if (type === 'password') return siteIconHtml(e);
    const info = entryTypeInfo(type);
    return `<span class="site-icon type-icon type-${esc(type)}" aria-hidden="true">${AppIcon(info.icon, { size: 'nav' })}</span>`;
  }
  function popSummary(e) {
    const type = e.type || 'password';
    if (type === 'password') return [e.username, e.title && e.title.toLowerCase() !== baseName(e.host || '') ? e.title : ''].filter(Boolean).join(' · ') || baseName(e.host || '');
    if (type === 'passkey') return [e.username, e.rpId || e.host].filter(Boolean).join(' · ') || 'Passkey';
    if (type === 'note') return String(e.notes || '').replace(/\s+/g, ' ').trim().slice(0, 64) || 'Nota vacía';
    if (type === 'card') return [e.cardholder, e.cardBrand, String(e.cardNumber || '').slice(-4) ? '•••• ' + String(e.cardNumber || '').slice(-4) : ''].filter(Boolean).join(' · ') || 'Tarjeta';
    if (type === 'contact') return [e.contactName, e.email, e.phone].filter(Boolean).join(' · ') || 'Contacto';
    if (type === 'document') return [e.documentType, e.documentNumber ? maskDocument(e.documentNumber) : '', e.fileName].filter(Boolean).join(' · ') || 'Documento';
    return '';
  }

  function siteIconHtml(entry) {
    const base = baseName(entry.host) || entry.title || '?';
    const tone = (SPECIAL_TONES[base] && SPECIAL_TONES[base][0]) || siteTone(entry.host || entry.title || '?');
    const letter = (SPECIAL_TONES[base] && SPECIAL_TONES[base][1]) || siteLetter(entry.host || entry.title);
    const fav = entry.favicon && /^data:image\//.test(entry.favicon) ? entry.favicon : '';
    return `<span class="site-icon" style="--tone:${esc(tone)}">${fav ? `<img src="${esc(fav)}" alt="" data-fallback="${esc(letter)}">` : esc(letter)}</span>`;
  }

  /* Nombres visibles: dominio como nombre y usuario como línea secundaria. */
  function entryName(e) {
    const type = e.type || 'password';
    if (type === 'password') {
      const host = String(e.host || '').replace(/^www\./i, '');
      const name = /^(\d{1,3}\.){3}\d{1,3}$/.test(host) ? host : baseName(host);
      return name || e.title || 'Contraseña';
    }
    return e.title || entryTypeInfo(type).label;
  }
  function entryUser(e) {
    const type = e.type || 'password';
    if (type === 'password') return e.username || e.title || '';
    return popSummary(e);
  }
  function letterOf(name) {
    const ch = String(name || '?').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().charAt(0).toUpperCase();
    return /[A-Z0-9]/.test(ch) ? ch : '#';
  }
  /* Orden de la lista: todas las claves por uso reciente. */
  function orderedEntries(entries) {
    return entries.slice().sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0) || (b.updatedAt || 0) - (a.updatedAt || 0) || entryName(a).localeCompare(entryName(b), 'es', { sensitivity: 'base' }));
  }
  /* Entrada del sitio de la pestaña activa (se marca y se coloca arriba). */
  function isSiteEntry(e) {
    const site = S.vault.site;
    return !!(site && site.host && (e.type || 'password') === 'password' && e.host === site.host);
  }
  function prioritizedEntries(entries) {
    const ordered = orderedEntries(entries);
    const pinned = ordered.filter(isSiteEntry);
    return pinned.length ? pinned.concat(ordered.filter((e) => !isSiteEntry(e))) : ordered;
  }
  /* Grupos por letra inicial (solo cuando hay más de 8 elementos). */
  function letterGroups(entries) {
    const rest = entries.filter((e) => !isSiteEntry(e)).sort((a, b) => {
      const la = letterOf(entryName(a)), lb = letterOf(entryName(b));
      if (la !== lb) { if (la === '#') return 1; if (lb === '#') return -1; return la.localeCompare(lb); }
      return entryName(a).localeCompare(entryName(b), 'es', { sensitivity: 'base' });
    });
    const groups = [];
    for (const e of rest) {
      const letter = letterOf(entryName(e));
      const last = groups[groups.length - 1];
      if (last && last.letter === letter) last.items.push(e);
      else groups.push({ letter, items: [e] });
    }
    return groups;
  }

  /* Chip del sitio actual: solo si la pestaña activa tiene credenciales guardadas. */
  function siteChipHtml() {
    const site = S.vault.site;
    const entries = (site && site.entries) || [];
    if (!site || !site.host || !entries.length) return '';
    const first = orderedEntries(entries)[0];
    if (!first) return '';
    const user = first.username || first.title || 'Sin usuario';
    return `<div class="site-chip" role="group" aria-label="Credencial para ${esc(site.host)}">
      <span class="site-chip-dot" aria-hidden="true"></span>
      <span class="site-chip-text" title="${esc(user)} · ${esc(site.host)}" data-i18n-skip>${esc(user)} · ${esc(site.host)}</span>
      <button class="site-chip-fill" type="button" data-act="fill" data-id="${esc(first.id)}">Rellenar</button>
    </div>`;
  }

  function itemHtml(e) {
    const type = e.type || 'password';
    const isPass = type === 'password';
    const info = entryTypeInfo(type);
    const name = entryName(e);
    const sub = entryUser(e) || info.label;
    const id = esc(e.id);
    const onSite = isSiteEntry(e);
    const flag = e.weak || e.reused
      ? `<span class="item-flag" title="${e.weak ? 'Contraseña débil' : 'Contraseña reutilizada'}">${AppIcon('triangleAlert', { size: 'action' })}</span>`
      : '';
    return `<div class="item${onSite ? ' is-site' : ''}" role="button" tabindex="0" data-act="toggle-item" data-id="${id}" aria-label="${esc(name)}">
        ${iconHtml(e)}
        <span class="item-main">
          <span class="item-title" data-i18n-skip>${esc(name)}</span>
          <span class="item-sub" data-i18n-skip>${esc(sub)}</span>
        </span>
        ${flag}
        ${!isPass ? `<span class="type-badge t-${esc(type)}">${esc(info.label)}</span>` : ''}
        <span class="item-chev">${AppIcon('chevronRight', { size: 'action' })}</span>
        <span class="row-acts">
          <button class="row-act" type="button" data-act="copy-user" data-id="${id}" title="Copiar usuario" aria-label="Copiar usuario">${AppIcon('userRound', { size: 15, stroke: 1.5 })}</button>
          <button class="row-act" type="button" data-act="copy-pass" data-id="${id}" title="Copiar contraseña" aria-label="Copiar contraseña">${AppIcon('keyRound', { size: 15, stroke: 1.5 })}</button>
          <button class="row-act row-act-fill" type="button" data-act="fill" data-id="${id}" title="Rellenar" aria-label="Rellenar">${AppIcon('textCursorInput', { size: 15, stroke: 1.5 })}</button>
        </span>
      </div>`;
  }

  /* Fila fantasma para guardar una contraseña del sitio actual si aún no tiene. */
  function ghostRowHtml() {
    const site = S.vault.site;
    if (!site || !site.host || (site.entries && site.entries.length) || S.vault.query.trim()) return '';
    return `<button class="ghost-row" type="button" data-act="add-for-site">
      ${AppIcon('plus', { size: 15, stroke: 1.6 })}
      <span>Guardar contraseña para ${esc(site.host)}</span>
    </button>`;
  }

  /* Lista: agrupada por letra si hay más de 8 elementos; sitio actual fijado arriba. */
  function listHtmlFor(entries) {
    const v = S.vault;
    const q = v.query.trim();
    if (!entries.length) {
      if (q) {
        return `<div class="empty list-empty">
          <div class="empty-art">${AppIcon('search', { size: 44, stroke: 1.6 })}</div>
          <h3>Sin resultados para «${esc(q)}»</h3>
          <p>Prueba con otro dominio, usuario o nota.</p>
        </div>`;
      }
      if (!v.entries.length) {
        return `<div class="list-body"><div class="empty list-empty">
          <div class="empty-art">${AppIcon('keyRound', { size: 44, stroke: 1.6 })}</div>
          <h3>Tu bóveda está vacía</h3>
          <p>Añade tu primera contraseña para tenerla siempre a mano.</p>
          <button class="btn btn-primary empty-add" type="button" data-act="add">Añadir contraseña</button>
        </div></div>` + ghostRowHtml();
      }
      return `<div class="list-body"><div class="empty list-empty">
        <div class="empty-art">${AppIcon('search', { size: 44, stroke: 1.6 })}</div>
        <h3>Sin resultados</h3>
        <p>No hay elementos que coincidan con este filtro.</p>
      </div></div>`;
    }
    let html = '';
    if (entries.length > 8) {
      const pinned = orderedEntries(entries).filter(isSiteEntry);
      if (pinned.length) html += `<div class="list-group list-pinned">${pinned.map(itemHtml).join('')}</div>`;
      for (const g of letterGroups(entries)) {
        html += `<div class="list-section">
          <div class="list-letter" data-letter="${esc(g.letter)}" aria-hidden="true">${esc(g.letter)}</div>
          <div class="list-group">${g.items.map(itemHtml).join('')}</div>
        </div>`;
      }
    } else {
      html = `<div class="list-group">${prioritizedEntries(entries).map(itemHtml).join('')}</div>`;
    }
    return `<div class="list-body">${html}</div>` + ghostRowHtml();
  }

  function detailKv(label, value, raw) {
    if (value === null || value === undefined || value === '') return '';
    return `<div class="detail-field"><div class="df-main"><span class="df-label">${esc(label)}</span><span class="df-value" data-i18n-skip>${raw ? value : esc(value)}</span></div></div>`;
  }

  /* ------------------------- lista principal ----------------------- */
  function renderVaultList() {
    const v = S.vault;
    const entries = filteredEntries();
    const letters = entries.length > 8 ? letterGroups(entries).map((g) => g.letter) : [];
    const showIndex = entries.length > 15 && !v.query && letters.length > 1;
    return `<section class="screen vault-main-screen${showIndex ? ' has-index' : ''}" data-screen="list" data-nav="${esc(S.nav)}">
      <header class="home-head">
        <div class="brand">${MARK_SVG}<span class="brand-name">AsyncVault</span></div>
        <div class="home-actions">
          <button class="add-circle" type="button" data-act="add" title="Añadir contraseña" aria-label="Añadir contraseña">${AppIcon('plus', { size: 'nav', stroke: 1.6 })}</button>
          <button class="menu-dots" type="button" data-act="menu-toggle" aria-label="Más opciones" aria-haspopup="menu" aria-expanded="${v.menuOpen ? 'true' : 'false'}">···</button>
        </div>
      </header>
      ${v.menuOpen ? `<button class="menu-scrim" type="button" data-act="menu-close" aria-label="Cerrar menú" tabindex="-1"></button>
      <div class="home-menu" role="menu" aria-label="Opciones de AsyncVault">
        <button type="button" role="menuitem" data-act="sync">${AppIcon('cloud', { size: 'action' })} Sincronizar</button>
        <button type="button" role="menuitem" data-act="open-panel">${AppIcon('arrowUpRight', { size: 'action' })} Abrir en pestaña</button>
        <button type="button" role="menuitem" data-act="cloud-logout">${AppIcon('logOut', { size: 'action' })} Cerrar sesión</button>
        <button type="button" role="menuitem" class="danger" data-act="lock">${AppIcon('lockKeyhole', { size: 'action' })} Bloquear</button>
      </div>` : ''}
      <div class="content">
        <div class="list-top">
          <div class="search list-search">
            ${AppIcon('search', { size: 'action' })}
            <input id="search-input" type="search" placeholder="Buscar" value="${esc(v.query)}" autocomplete="off" spellcheck="false" aria-label="Buscar">
            ${v.query ? `<button class="icon-btn sm clear" type="button" data-act="clear-search" title="Limpiar búsqueda" aria-label="Limpiar búsqueda">${AppIcon('x', { size: 'action' })}</button>` : ''}
            <kbd class="kbd search-kbd" aria-hidden="true"${v.query ? ' hidden' : ''}>/</kbd>
          </div>
          <h1 class="list-title">Contraseñas</h1>
          ${siteChipHtml()}
        </div>
        <div class="vault-list" id="vault-list">${listHtmlFor(entries)}</div>
        ${showIndex ? `<nav class="alpha-index" aria-label="Índice alfabético">${letters.map((l) => `<button type="button" data-act="letter-jump" data-letter="${esc(l)}" aria-label="Ir a ${esc(l)}">${esc(l)}</button>`).join('')}</nav>` : ''}
      </div>
      <footer class="vault-foot home-foot">
        <span class="foot-secure">${AppIcon('lockKeyhole', { size: 'action' })}<span>Solo tú puedes leerlo</span></span>
        <button class="foot-manage" type="button" data-act="open-panel">Gestionar</button>
      </footer>
    </section>`;
  }

  /* ------------------------- pantalla 3: detalle ------------------- */
  function renderDetail(entry) {
    const type = entry.type || 'password';
    const isPass = type === 'password';
    const info = entryTypeInfo(type);
    const revealed = S.vault.revealed === entry.id;
    const name = entryName(entry);
    const statusLabel = isPass ? (entry.weak ? 'Débil' : entry.reused ? 'Reutilizada' : 'Segura') : info.label;
    const statusClass = isPass ? (entry.weak ? 'weak' : entry.reused ? 'reused' : 'safe') : 'neutral';
    const score = isPass ? scorePassword(entry.password || '') : 0;

    let fields = '';
    let primary = '';
    let extra = '';
    if (isPass) {
      fields = `<div class="detail-group">
        <div class="detail-field">
          <button class="df-copy" type="button" data-act="copy-field" data-field="username" data-id="${esc(entry.id)}" aria-label="Copiar usuario">
            <span class="df-label">Usuario</span>
            <span class="df-value" id="df-user-${esc(entry.id)}"${(entry.username || entry.title) ? ' data-i18n-skip' : ''}>${esc(entry.username || 'Sin usuario')}</span>
          </button>
        </div>
        <div class="detail-field">
          <button class="df-copy" type="button" data-act="copy-field" data-field="password" data-id="${esc(entry.id)}" aria-label="Copiar contraseña">
            <span class="df-label">Contraseña</span>
            <span class="df-value pv-pass ${revealed ? '' : 'masked'}" id="pv-pass-${esc(entry.id)}"${revealed ? ' data-i18n-skip' : ''}>${revealed ? esc(entry.password || '') : '••••••••••••'}</span>
          </button>
          <button class="icon-btn df-btn" type="button" data-act="toggle-reveal" data-id="${esc(entry.id)}" title="${revealed ? 'Ocultar contraseña' : 'Mostrar contraseña'}" aria-label="${revealed ? 'Ocultar contraseña' : 'Mostrar contraseña'}">${AppIcon(revealed ? 'eyeOff' : 'eye', { size: 'action' })}</button>
        </div>
        ${entry.url || entry.host ? `<div class="detail-field">
          <button class="df-copy" type="button" data-act="copy-field" data-field="url" data-id="${esc(entry.id)}" aria-label="Copiar sitio web">
            <span class="df-label">Sitio web</span>
            <span class="df-value" data-i18n-skip>${esc(shortUrl(entry.url || entry.host || ''))}</span>
          </button>
        </div>` : ''}
      </div>`;
      primary = `<button class="detail-primary" type="button" data-act="fill" data-id="${esc(entry.id)}">Rellenar en la web</button>`;
      extra = `<div class="detail-meter">${strengthHtml(score, false)}</div>
        <p class="detail-updated">Modificada el ${esc(fmtDate(entry.updatedAt || entry.createdAt))}</p>`;
    } else if (type === 'note') {
      fields = `<div class="detail-group"><div class="detail-field detail-field-block"><div class="df-main"><span class="df-label">Contenido</span><div class="df-value detail-note"${entry.notes ? ' data-i18n-skip' : ''}>${esc(entry.notes || 'Nota vacía')}</div></div></div></div>`;
      primary = `<button class="detail-primary" type="button" data-act="copy-pass" data-id="${esc(entry.id)}">${AppIcon('copy', { size: 'action' })} Copiar nota</button>`;
    } else if (type === 'card') {
      const num = revealed ? String(entry.cardNumber || '').replace(/(\d{4})(?=\d)/g, '$1 ') : maskCardNumber(entry.cardNumber);
      const exp = [entry.expMonth, entry.expYear].filter(Boolean).join('/');
      fields = `<div class="detail-group">
        ${detailKv('Titular', entry.cardholder)}
        ${detailKv('Número', esc(num), true)}
        ${detailKv('Caducidad', exp)}
        ${revealed ? detailKv('CVV', entry.cvv) : ''}
      </div>`;
      primary = `<button class="detail-primary" type="button" data-act="copy-pass" data-id="${esc(entry.id)}">${AppIcon('copy', { size: 'action' })} ${revealed ? 'Copiar número' : 'Mostrar y copiar'}</button>`;
    } else if (type === 'contact') {
      fields = `<div class="detail-group">
        ${detailKv('Nombre', entry.contactName)}
        ${detailKv('Correo', entry.email)}
        ${detailKv('Teléfono', entry.phone)}
        ${detailKv('Empresa', entry.company)}
        ${detailKv('Dirección', entry.address)}
      </div>`;
      if (entry.email) primary = `<button class="detail-primary" type="button" data-act="copy-pass" data-id="${esc(entry.id)}">${AppIcon('copy', { size: 'action' })} Copiar correo</button>`;
    } else if (type === 'passkey') {
      fields = `<div class="detail-group">
        ${detailKv('Dominio', entry.rpId || entry.host)}
        ${detailKv('Usuario', entry.username)}
        ${detailKv('Credencial', entry.credentialId ? String(entry.credentialId).slice(0, 28) + (entry.credentialId.length > 28 ? '…' : '') : '')}
      </div>`;
      if (entry.credentialId) primary = `<button class="detail-primary" type="button" data-act="copy-pass" data-id="${esc(entry.id)}">${AppIcon('copy', { size: 'action' })} Copiar credencial</button>`;
    } else if (type === 'document') {
      fields = `<div class="detail-group">
        ${detailKv('Tipo', entry.documentType)}
        ${detailKv('Número', entry.documentNumber)}
        ${detailKv('Titular', entry.documentHolder)}
        ${detailKv('Caducidad', entry.documentExpiry)}
        ${detailKv('Archivo', entry.fileName ? `${entry.fileName} · ${formatBytes(entry.fileSize || 0)}` : '')}
      </div>`;
    }

    const deleteBlock = S.vault.deleteConfirm
      ? `<div class="delete-confirm" role="alertdialog" aria-label="Confirmar eliminación">
          <p>${isPass ? '¿Eliminar esta contraseña?' : '¿Eliminar este elemento?'}</p>
          <span>Se moverá a la papelera durante 30 días.</span>
          <div class="delete-confirm-actions">
            <button class="btn btn-ghost" type="button" data-act="delete-cancel">Cancelar</button>
            <button class="btn btn-danger" type="button" data-act="delete-confirm" data-id="${esc(entry.id)}">Eliminar</button>
          </div>
        </div>`
      : `<button class="detail-delete" type="button" data-act="delete-entry" data-id="${esc(entry.id)}">${isPass ? 'Eliminar contraseña' : 'Eliminar elemento'}</button>`;

    return `<section class="screen push vault-detail" data-screen="detail" data-nav="${esc(S.nav)}">
      <header class="detail-head">
        <button class="detail-back" type="button" data-act="detail-back">‹ Atrás</button>
        <button class="detail-edit-btn" type="button" data-act="edit-entry" data-id="${esc(entry.id)}">Editar</button>
      </header>
      <div class="detail-scroll content" id="detail-scroll">
        <div class="detail-hero">
          <div class="detail-avatar">${iconHtml(entry)}</div>
          <h1 class="detail-domain" data-i18n-skip>${esc(name)}</h1>
          <div class="detail-status ${statusClass}"><span class="status-dot"></span><span>${esc(statusLabel)}</span></div>
        </div>
        ${fields}
        ${primary}
        ${extra}
        ${deleteBlock}
      </div>
    </section>`;
  }

  function renderVault() {
    const v = S.vault;
    if (v.expanded) {
      const entry = v.entries.find((e) => e.id === v.expanded);
      if (entry) return renderDetail(entry);
      v.expanded = null; v.revealed = null;
    }
    return renderVaultList();
  }

  /* ----------------------------- generador -------------------------- */
  const SETS = { lower: 'abcdefghijkmnopqrstuvwxyz', upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ', digits: '23456789', symbols: '!@#$%&*?-_=+.:' };
  function secureIndex(max) {
    const limit = Math.floor(0x100000000 / max) * max;
    const buf = new Uint32Array(1);
    do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
    return buf[0] % max;
  }
  function generatePassword(o) {
    let alphabet = '';
    const required = [];
    if (o.lower) { alphabet += SETS.lower; required.push(SETS.lower); }
    if (o.upper) { alphabet += SETS.upper; required.push(SETS.upper); }
    if (o.digits) { alphabet += SETS.digits; required.push(SETS.digits); }
    if (o.symbols) { alphabet += SETS.symbols; required.push(SETS.symbols); }
    if (!alphabet) return '';
    const chars = required.map((set) => set[secureIndex(set.length)]);
    for (let i = chars.length; i < o.length; i++) chars.push(alphabet[secureIndex(alphabet.length)]);
    for (let i = chars.length - 1; i > 0; i--) {
      const j = secureIndex(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.slice(0, o.length).join('');
  }
  function regen() {
    const g = S.gen;
    g.value = generatePassword(g);
    g.score = scorePassword(g.value);
    g.saved = false;
  }

  function renderGenerator() {
    const g = S.gen;
    const colored = g.value.split('').map((ch) => /[0-9]/.test(ch) ? `<span class="d">${esc(ch)}</span>` : /[^a-zA-Z0-9]/.test(ch) ? `<span class="s">${esc(ch)}</span>` : esc(ch)).join('');
    return `<section class="screen">
      <header class="pop-head">
        <button class="btn btn-ghost btn-sm" data-act="back-vault" style="margin-left:-8px">${AppIcon('arrowLeft', { size: 'action' })} Volver</button>
        <div class="pop-head-actions">
          <button class="icon-btn" data-act="open-panel" title="Abrir bóveda completa" aria-label="Abrir bóveda completa">${AppIcon('arrowUpRight', { size: 'nav' })}</button>
        </div>
      </header>
      <div class="gen-wrap content">
        <h1 class="gen-title">Generador de contraseñas</h1>
        ${g.value ? `
        <div class="gen-out">
          <div class="gen-value" id="gen-value" aria-label="Contraseña generada">${colored}</div>
          <div class="gen-out-foot">
            ${strengthHtml(g.score, false)}
            <button class="icon-btn" data-act="gen-copy" title="Copiar contraseña" aria-label="Copiar contraseña">${AppIcon('copy', { size: 'action' })}</button>
          </div>
        </div>` : `
        <div class="gen-out"><div class="gen-value" style="color:var(--label-2)">Elige al menos un tipo de carácter</div></div>`}
        <div class="gen-controls">
          <div class="gen-len">
            <label for="gen-length" class="field-label" style="min-width:52px">Longitud</label>
            <input id="gen-length" type="range" min="8" max="64" value="${g.length}" step="1">
            <output for="gen-length">${g.length}</output>
          </div>
          <div class="gen-opts" role="group" aria-label="Tipos de carácter">
            <label class="toggle-row"><span>Mayúsculas A-Z</span><input class="toggle" id="gen-upper" type="checkbox" ${g.upper ? 'checked' : ''}></label>
            <label class="toggle-row"><span>Minúsculas a-z</span><input class="toggle" id="gen-lower" type="checkbox" ${g.lower ? 'checked' : ''}></label>
            <label class="toggle-row"><span>Números 0-9</span><input class="toggle" id="gen-digits" type="checkbox" ${g.digits ? 'checked' : ''}></label>
            <label class="toggle-row"><span>Símbolos !@#$</span><input class="toggle" id="gen-symbols" type="checkbox" ${g.symbols ? 'checked' : ''}></label>
          </div>
          <p class="gen-note">Se genera en tu dispositivo con el generador criptográfico del navegador y nunca se envía a un servidor.</p>
        </div>
        <div class="row" style="margin-top:auto;gap:8px">
          <button class="btn btn-outline btn-lg grow" data-act="gen-regen">${AppIcon('refreshCw', { size: 'action' })} Generar otra</button>
          <button class="btn btn-primary btn-lg grow" data-act="gen-save">${AppIcon('plus', { size: 'action' })} Guardar</button>
        </div>
      </div>
    </section>`;
  }

  /* ---------------------------------------------------------------- */
  /* Eventos                                                           */
  /* ---------------------------------------------------------------- */
  function wire() {
    if (S.screen === 'setup') wireSetup();
    else if (S.screen === 'lock') wireLock();
    else if (S.screen === 'vault') wireVault();
    else if (S.screen === 'generator') wireGenerator();
    // «+» circular: hoja con el editor de contraseña precargada con el sitio actual.
    const addCircle = app.querySelector('.add-circle');
    if (addCircle) addCircle.addEventListener('click', (e) => { e.stopPropagation(); openAddEditor(); });
    const menuBtn = app.querySelector('.menu-dots');
    if (menuBtn) {
      menuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        S.vault.menuOpen = !S.vault.menuOpen;
        showScreen();
        app.querySelector('.menu-dots')?.focus({ preventScroll: true });
      });
    }
    // iconos de sitios con fallback
    app.querySelectorAll('.site-icon img[data-fallback]').forEach((img) => {
      img.addEventListener('error', () => { const p = img.parentElement; if (p) p.textContent = img.dataset.fallback || '?'; }, { once: true });
    });
  }

  function wireSetup() {
    if (S.setup.mode === 'choose') {
      const signin = app.querySelector('[data-act="setup-choose-signin"]');
      if (signin) signin.addEventListener('click', () => { S.setup.mode = 'signin'; S.setup.error = ''; render(); });
      const create = app.querySelector('[data-act="setup-choose-create"]');
      if (create) create.addEventListener('click', () => { S.setup.mode = 'signup'; S.setup.step = 1; S.setup.error = ''; render(); });
      return;
    }
    const forgotBtn = app.querySelector('[data-act="setup-forgot"]');
    if (forgotBtn) forgotBtn.addEventListener('click', () => {
      const em = app.querySelector('[name="cloud-email"]');
      S.setup.cloud.email = em ? String(em.value || '').trim() : (S.setup.cloud.email || '');
      S.setup.mode = 'recover'; S.setup.error = ''; S.setup.cloud.recoverMsg = ''; S.setup.cloud.recoverDev = '';
      render();
    });
    const form = app.querySelector('#setup-form');
    const errEl = app.querySelector('#setup-error');
    const showErr = (msg) => { if (errEl) errEl.textContent = msg; S.setup.error = msg; };
    const submitBtn = () => app.querySelector('.setup-actions button[type="submit"]');
    const finishSignin = async (email, label) => {
      const cloud = S.setup.cloud;
      const master = cloud.master || '';
      const link = await api({ type: 'vp:cloud-link' });
      if (!link || !link.ok) {
        const btn = submitBtn();
        if (btn) { btn.disabled = false; btn.innerHTML = `${AppIcon('cloud', { size: 'action' })} ${label || 'Entrar'}`; }
        showErr((link && link.error) || 'No se pudo acceder a tu bóveda.');
        return;
      }
      try {
        const acc = await api({ type: 'vp:cloud-account' });
        if (acc && acc.passwordProvisional) toast('Clave provisoria: cámbiala en Ajustes del panel', 'err', 5000);
      } catch { /* opcional */ }
      if (link.empty) {
        cloud.verify = null; cloud.password = ''; cloud.master = '';
        S.setup.mode = 'create';
        S.setup.step = 1;
        S.setup.email = email;
        S.setup.error = '';
        S.setup.notice = 'Sesión iniciada. Crea tu bóveda para sincronizarla con tu cuenta.';
        render();
        return;
      }
      cloud.password = '';
      cloud.master = '';
      S.setup.password = '';
      // La bóveda ya está sincronizada automáticamente; abrimos con la
      // contraseña maestra indicada en el inicio de sesión, sin pasos extra.
      if (master) {
        const res = await api({ type: 'vp:unlock', passphrase: master });
        if (res && res.ok) {
          S.lock = { busy: false, error: '', cooldownUntil: 0, failed: 0, notice: '' };
          S.screen = 'vault';
          S.vault.expanded = null; S.vault.revealed = null;
          S.nav = 'root';
          await refreshVault();
          render();
          return;
        }
        S.lock = {
          busy: false, error: (res && res.error) || 'Contraseña maestra incorrecta.',
          cooldownUntil: (res && res.cooldownUntil) || 0, failed: 0, notice: '',
        };
        S.screen = 'lock';
        S.nav = 'root';
        render();
        if (S.lock.cooldownUntil > Date.now()) startLockTicker();
        return;
      }
      S.screen = 'lock';
      S.lock = { busy: false, error: '', cooldownUntil: 0, failed: 0, notice: '' };
      S.nav = 'root';
      render();
    };
    const codeMount = app.querySelector('#setup-code');
    if (codeMount && S.setup.cloud && S.setup.cloud.verify) {
      const v = S.setup.cloud.verify;
      const verifyBtn = app.querySelector('.setup-actions button[type="submit"]');
      const resendBtn = app.querySelector('[data-act="setup-resend-code"]');
      setupVerify = window.VP.createCodeVerify(codeMount, {
        autofocus: true,
        ariaLabel: 'Código de verificación de 6 dígitos',
        onValidate: async (code) => {
          showErr('');
          const r = await api({ type: v.purpose === 'register' ? 'vp:cloud-register-verify' : 'vp:cloud-login-verify', email: v.email, code });
          if (r && r.ok) return { status: 'ok' };
          return window.VP.classifyVerifyError(r);
        },
        onSuccess: async () => {
          if (v.purpose === 'register') {
            S.setup.cloud.verify = null;
            S.setup.cloud.password = '';
            S.setup.mode = 'create';
            S.setup.step = 2;
            S.setup.name = v.name || S.setup.name || '';
            S.setup.email = v.email || S.setup.email || '';
            S.setup.error = '';
            toast('Cuenta verificada. Elige tu contraseña maestra');
            render();
            return;
          }
          S.setup.cloud.verify = null;
          S.setup.cloud.email = v.email;
          await finishSignin(v.email, 'Entrar');
        },
        onStateChange: (state) => {
          const busy = state === 'validating' || state === 'success' || state === 'error';
          if (verifyBtn) {
            verifyBtn.disabled = busy;
            verifyBtn.innerHTML = state === 'validating' ? 'Verificando…' : `${AppIcon('shieldCheck', { size: 'action' })} Verificar`;
          }
          if (resendBtn) resendBtn.disabled = busy;
        },
      });
    }
    const resendCode = app.querySelector('[data-act="setup-resend-code"]');
    if (resendCode) resendCode.addEventListener('click', async () => {
      const v = S.setup.cloud && S.setup.cloud.verify;
      if (!v || (setupVerify && setupVerify.isBusy())) return;
      const label = resendCode.textContent;
      resendCode.disabled = true; resendCode.textContent = 'Reenviando…';
      const r = v.purpose === 'register'
        ? await api({ type: 'vp:cloud-register', email: v.email, password: v.password, name: v.name || '' })
        : await api({ type: 'vp:cloud-login', email: v.email, password: v.password });
      resendCode.disabled = false; resendCode.textContent = label;
      if (!r || !r.ok) { showErr((r && r.error) || 'No se pudo reenviar el código.'); return; }
      v.devCode = r.devCode || '';
      showErr('');
      toast('Te reenviamos el código');
      render();
    });
    form.querySelectorAll('input[type="email"]').forEach((el) => window.VP.attachEmailSuggest(el));
    const pw = app.querySelector('#setup-password');
    if (pw) {
      pw.addEventListener('input', () => {
        const sc = scorePassword(pw.value);
        const st = app.querySelector('#pw-strength');
        if (st) { st.dataset.score = String(pw.value ? sc : 0); st.querySelector('.strength-label').textContent = pw.value ? scoreLabel[sc] : 'Muy corta'; }
        showErr('');
      });
    }
    const pw2 = app.querySelector('#setup-password2');
    if (pw2) pw2.addEventListener('input', () => showErr(''));
    app.querySelectorAll('[data-act="toggle-setup-pw"],[data-act="toggle-setup-pw2"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = btn.previousElementSibling;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.innerHTML = AppIcon(show ? 'eyeOff' : 'eye', { size: 'action' });
        btn.title = show ? 'Ocultar contraseña' : 'Mostrar contraseña';
        btn.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
      });
    });
    const back = app.querySelector('[data-act="setup-back"]');
    if (back) back.addEventListener('click', () => {
      if (S.screen !== 'setup') return;
      if (S.setup.mode === 'recover') {
        S.setup.mode = 'signin'; S.setup.error = ''; S.setup.cloud.recoverMsg = ''; S.setup.cloud.recoverDev = '';
        render(); return;
      }
      if (S.setup.mode === 'signin' || S.setup.mode === 'signup') {
        const v = S.setup.cloud && S.setup.cloud.verify;
        if (v) {
          S.setup.cloud.verify = null;
          S.setup.cloud.password = '';
          S.setup.error = '';
          if (v.purpose === 'register') {
            S.setup.cloud.email = v.email;
            S.setup.cloud.name = v.name || S.setup.cloud.name || '';
            S.setup.mode = 'signup';
          }
          render(); return;
        }
        S.setup.mode = 'choose'; S.setup.error = ''; render(); return;
      }
      if (S.setup.step === 1) { S.setup.mode = 'choose'; S.setup.error = ''; render(); return; }
      const fd = new FormData(form);
      if (S.setup.step === 1) { S.setup.name = fd.get('name') || ''; S.setup.email = fd.get('email') || ''; }
      if (S.setup.step === 2) { S.setup.password = fd.get('password') || ''; S.setup.hint = fd.get('hint') || ''; }
      S.setup.step -= 1; S.setup.error = ''; render();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (S.setup.cloud && S.setup.cloud.verify) {
        if (setupVerify) setupVerify.submit();
        return;
      }
      const fd = new FormData(form);
      if (S.setup.mode === 'recover') {
        const email = String(fd.get('cloud-email') || '').trim();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showErr('Escribe un correo válido.'); return; }
        const btn = submitBtn();
        S.setup.cloud.email = email;
        showErr('');
        if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
        const r = await api({ type: 'vp:cloud-recover', email });
        if (!r || !r.ok) {
          if (btn) { btn.disabled = false; btn.innerHTML = `${AppIcon('cloud', { size: 'action' })} Enviar clave`; }
          showErr((r && r.error) || 'No se pudo enviar la clave provisoria.');
          return;
        }
        S.setup.cloud.recoverMsg = r.message || 'Si el correo tiene una cuenta, enviamos una clave provisoria.';
        S.setup.cloud.recoverDev = r.devPassword || '';
        render();
        return;
      }
      if (S.setup.mode === 'signin') {
        const btn = submitBtn();
        const cloud = S.setup.cloud;
        const email = String(fd.get('cloud-email') || '').trim();
        const password = String(fd.get('cloud-password') || '');
        const master = String(fd.get('cloud-master') || '');
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showErr('Escribe un correo válido.'); return; }
        if (!password) { showErr('Escribe la contraseña de tu cuenta.'); return; }
        if (!master) { showErr('Escribe tu contraseña maestra para abrir tu bóveda.'); return; }
        cloud.email = email;
        cloud.master = master;
        showErr('');
        if (btn) { btn.disabled = true; btn.textContent = 'Conectando…'; }
        const r = await api({ type: 'vp:cloud-login', email, password });
        if (!r.ok) {
          if (btn) { btn.disabled = false; btn.innerHTML = `${AppIcon('cloud', { size: 'action' })} Entrar`; }
          cloud.master = '';
          showErr(r.error || 'No se pudo iniciar sesión.');
          return;
        }
        if (r.verificationRequired) {
          cloud.verify = { purpose: 'login', email: r.email || email, password, devCode: r.devCode || '' };
          cloud.password = '';
          S.setup.error = '';
          render();
          return;
        }
        await finishSignin(email, 'Entrar');
        return;
      }
      if (S.setup.mode === 'signup') {
        const btn = submitBtn();
        const cloud = S.setup.cloud;
        const name = String(fd.get('name') || '').trim();
        const email = String(fd.get('cloud-email') || '').trim();
        const password = String(fd.get('cloud-password') || '');
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showErr('Escribe un correo válido.'); return; }
        if (password.length < 8) { showErr('La contraseña de la cuenta debe tener al menos 8 caracteres.'); return; }
        cloud.name = name; cloud.email = email;
        showErr('');
        if (btn) { btn.disabled = true; btn.textContent = 'Enviando código…'; }
        const r = await api({ type: 'vp:cloud-register', email, password, name });
        if (!r || !r.ok) {
          if (btn) { btn.disabled = false; btn.innerHTML = `${AppIcon('cloud', { size: 'action' })} Crear cuenta`; }
          showErr((r && r.error) || 'No se pudo crear la cuenta.');
          return;
        }
        cloud.name = name; cloud.email = email;
        if (r.verificationRequired) {
          cloud.verify = { purpose: 'register', email: r.email || email, password, name, devCode: r.devCode || '' };
          cloud.password = '';
          S.setup.error = '';
          render();
          return;
        }
        S.setup.mode = 'create'; S.setup.step = 2;
        S.setup.name = name; S.setup.email = email;
        S.setup.error = '';
        render();
        return;
      }
      if (S.setup.step === 1) {
        const email = String(fd.get('email') || '').trim();
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showErr('Ese correo no parece válido.'); return; }
        S.setup.name = String(fd.get('name') || '').trim();
        S.setup.email = email;
        S.setup.step = 2; S.setup.error = ''; render(); return;
      }
      if (S.setup.step === 2) {
        const pass = String(fd.get('password') || '');
        if (pass.length < 10) { showErr('Usa al menos 10 caracteres.'); return; }
        if (scorePassword(pass) < 2) { showErr('Esa contraseña es demasiado fácil de adivinar. Prueba con varias palabras o una frase larga.'); return; }
        S.setup.password = pass;
        S.setup.hint = String(fd.get('hint') || '').trim();
        S.setup.step = 3; S.setup.error = ''; render(); return;
      }
      // paso 3
      const pass2 = String(fd.get('password2') || '');
      if (pass2 !== S.setup.password) { showErr('Las contraseñas no coinciden.'); return; }
      const btn = app.querySelector('#setup-form ~ .setup-actions button[type="submit"], .setup-actions button[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = 'Creando bóveda…'; }
      const res = await api({ type: 'vp:setup', name: S.setup.name, email: S.setup.email, passphrase: S.setup.password, hint: S.setup.hint });
      if (!res.ok) { showErr(res.error || 'No se pudo crear la bóveda.'); if (btn) { btn.disabled = false; btn.textContent = 'Crear bóveda'; } return; }
      S.setup.password = '';
      S.screen = 'vault';
      S.vault.query = '';
      S.vault.expanded = null; S.vault.revealed = null;
      S.nav = 'root';
      toast(res.cloud && res.cloud.synced ? 'Bóveda creada y sincronizada' : 'Bóveda creada y desbloqueada');
      await refreshVault();
      render();
    });
  }

  function wireLock() {
    const form = app.querySelector('#lock-form');
    const input = app.querySelector('#lock-password');
    if (!form || !input) return;
    const errEl = app.querySelector('.lock-error');
    const keepLock = app.querySelector('#lock-keep-session');
    if (keepLock) keepLock.addEventListener('change', async () => {
      const wanted = keepLock.checked;
      const r = await api({ type: 'vp:save-settings', patch: { keepSignedIn: wanted } });
      if (r && r.ok) S.settings = r.settings;
      else { keepLock.checked = !wanted; toast((r && r.error) || 'No se pudo guardar el ajuste', 'err'); }
    });
    const toggle = app.querySelector('[data-act="toggle-lock-pw"]');
    if (toggle) toggle.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.innerHTML = AppIcon(show ? 'eyeOff' : 'eye', { size: 'action' });
      toggle.title = show ? 'Ocultar contraseña' : 'Mostrar contraseña';
      toggle.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    });
    const setErr = (msg) => { if (errEl) errEl.textContent = msg || ''; };
    if (S.lock.cooldownUntil > Date.now()) startLockTicker();
    input.addEventListener('input', () => setErr(''));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (S.lock.busy || S.lock.cooldownUntil > Date.now()) return;
      const pw = input.value;
      if (!pw) { setErr('Escribe tu contraseña maestra.'); input.focus(); return; }
      S.lock.busy = true;
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true; btn.textContent = 'Descifrando…';
      const res = await api({ type: 'vp:unlock', passphrase: pw });
      S.lock.busy = false;
      if (res.ok) {
        S.lock = { busy: false, error: '', cooldownUntil: 0, failed: 0, notice: '' };
        S.screen = 'vault';
        S.vault.expanded = null; S.vault.revealed = null;
        S.nav = 'root';
        await refreshVault();
        render();
        return;
      }
      if (res.cooldownUntil) {
        S.lock.cooldownUntil = res.cooldownUntil;
        S.lock.error = res.error || 'Demasiados intentos. Espera un momento.';
        render();
        startLockTicker();
        return;
      }
      S.lock.failed += 1;
      S.lock.error = res.error || 'Contraseña maestra incorrecta.';
      setErr(S.lock.error);
      input.value = '';
      input.focus();
      btn.disabled = false;
      btn.textContent = 'Desbloquear';
      // sacudida horizontal corta
      const center = app.querySelector('.lock-center');
      if (center) {
        center.classList.remove('shake');
        void center.offsetWidth;
        center.classList.add('shake');
        setTimeout(() => center.classList.remove('shake'), 360);
      }
      const tip = app.querySelector('#lock-tip-text');
      if (tip && S.lock.failed >= 1) tip.textContent = '¿No la recuerdas? En el panel de la bóveda puedes ver tu pista de recuperación.';
    });
  }

  /**
   * Marca contraseñas débiles y reutilizadas solo a partir de lo que ya
   * devuelve `vp:list` (no hay descifrado extra ni cambios en el service worker).
   */
  function markIssues(fresh) {
    const list = S.vault.entries;
    for (const e of list) {
      if ((e.type || 'password') !== 'password') { e.weak = false; e.reused = false; continue; }
      if (e.password !== undefined) {
        markPasswordGroups(list, fresh);
        return;
      }
    }
    // Sin contraseñas en claro: usamos los recuentos agregados de health.
    const health = S.vault.health || { weak: 0, reused: 0 };
    const passwords = list.filter((e) => (e.type || 'password') === 'password').sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
    const weakCount = Math.min(Number(health.weak) || 0, passwords.length);
    const reusedCount = Math.min(Number(health.reused) || 0, passwords.length - weakCount);
    passwords.forEach((e, i) => {
      e.weak = i < weakCount;
      e.reused = !e.weak && i < weakCount + reusedCount;
    });
  }
  function markPasswordGroups(list, fresh) {
    const buckets = new Map();
    for (const e of list) {
      if ((e.type || 'password') !== 'password') { e.weak = false; e.reused = false; continue; }
      if (e.password !== undefined) e.weak = scorePassword(e.password) <= 2;
      if (e.password === undefined) continue;
      buckets.set(e.password, (buckets.get(e.password) || 0) + 1);
    }
    for (const e of list) {
      if ((e.type || 'password') !== 'password') continue;
      if (e.password === undefined) e.reused = !!fresh || !!e.reused;
      else e.reused = (buckets.get(e.password) || 0) > 1;
    }
  }

  async function refreshVault() {
    const [list, tabs] = await Promise.all([api({ type: 'vp:list', query: '', category: 'all' }), api({ type: 'vp:fav-tabs' })]);
    if (list && list.ok) {
      S.vault.entries = (list.entries || []).map((e) => Object.assign({}, e, { weak: (e.type || 'password') === 'password' && scorePassword(e.password) <= 2 }));
      S.vault.stats = list.stats || { folders: [] };
      S.vault.health = list.health || { weak: 0, reused: 0, total: 0 };
      markIssues(true);
    } else if (list && list.locked) {
      forceLock();
      return;
    }
    const tab = tabs && tabs.ok ? tabs.tab : null;
    S.vault.favTabs = tabs && tabs.ok ? tabs.tabs || [] : [];
    if (tab && tab.url && /^https?:/i.test(tab.url)) {
      const host = hostFromUrl(tab.url);
      const entries = S.vault.entries.filter((e) => (e.type || 'password') === 'password' && e.host === host);
      S.vault.site = { host, href: tab.url, title: tab.title || host, entries };
    } else {
      S.vault.site = null;
    }
  }

  /* Hoja «nueva contraseña»: precarga dominio/URL de la pestaña actual si la hay. */
  function openAddEditor() {
    const site = S.vault.site;
    if (site && site.host) openEditor({ type: 'password', folder: '', host: site.host, url: site.href, title: baseName(site.host) }, { focus: 'username', sheet: true });
    else openEditor({ type: 'password', folder: '' }, { focus: 'title', sheet: true });
  }

  function wireVault() {
    const search = app.querySelector('#search-input');
    if (search) {
      search.addEventListener('input', () => syncSearchControls());
      search.addEventListener('input', debounce(() => {
        S.vault.query = search.value;
        S.vault.expanded = null; S.vault.revealed = null;
        syncSearchControls();
        paintList();
      }, 90));
      search.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && search.value) { e.preventDefault(); clearSearch(); return; }
        if (e.key === 'ArrowDown') { e.preventDefault(); focusItemAt(0); }
        if (e.key === 'ArrowUp') { e.preventDefault(); focusItemAt(-1); }
      });
    }
    wireList();
    const listScroller = app.querySelector('#vault-list');
    const listScreen = app.querySelector('.vault-main-screen');
    if (listScroller) {
      listScroller.addEventListener('scroll', () => {
        listScroller.classList.add('scrolling');
        if (listScreen) listScreen.classList.toggle('scrolled', listScroller.scrollTop > 12);
        clearTimeout(listScroller._hideScroll);
        listScroller._hideScroll = setTimeout(() => listScroller.classList.remove('scrolling'), 700);
      }, { passive: true });
    }
    syncAlphaIndex();
    // Enfocar el buscador al abrir el popup (sin robar foco a hojas, menú ni detalle).
    if (search && listScreen && !S.vault.menuOpen && !document.querySelector('dialog.dlg[open]')
      && (!document.activeElement || document.activeElement === document.body)) {
      search.focus({ preventScroll: true });
    }
    const detailScroller = app.querySelector('#detail-scroll');
    if (detailScroller) {
      detailScroller.addEventListener('scroll', () => {
        detailScroller.classList.add('scrolling');
        clearTimeout(detailScroller._hideScroll);
        detailScroller._hideScroll = setTimeout(() => detailScroller.classList.remove('scrolling'), 700);
      }, { passive: true });
    }
    const detail = app.querySelector('.vault-detail');
    if (detail) detail.onclick = vaultActHandler;
  }

  /** Sincroniza el botón de limpiar y el atajo «/» con el valor del buscador. */
  function syncSearchControls() {
    const search = app.querySelector('#search-input');
    if (!search) return;
    const box = search.closest('.search');
    if (!box) return;
    const has = !!box.querySelector('[data-act="clear-search"]');
    if (search.value && !has) {
      const b = document.createElement('button');
      b.className = 'icon-btn sm clear'; b.type = 'button';
      b.dataset.act = 'clear-search'; b.title = 'Limpiar búsqueda'; b.setAttribute('aria-label', 'Limpiar búsqueda');
      b.innerHTML = AppIcon('x', { size: 'action' });
      box.appendChild(b);
    } else if (!search.value && has) {
      box.querySelector('[data-act="clear-search"]')?.remove();
    }
    const kbd = box.querySelector('.search-kbd');
    if (kbd) kbd.hidden = !!search.value;
  }

  /** Limpia el filtro en vivo y devuelve el foco al buscador. */
  function clearSearch() {
    S.vault.query = '';
    const search = app.querySelector('#search-input');
    if (search) { search.value = ''; search.focus({ preventScroll: true }); }
    syncSearchControls();
    paintList();
  }

  function listItems() {
    return [...app.querySelectorAll('#vault-list .item')];
  }
  function focusItemAt(index) {
    const items = listItems();
    if (!items.length) return;
    const i = index < 0 ? items.length - 1 : Math.min(index, items.length - 1);
    items[i].focus({ preventScroll: true });
    items[i].scrollIntoView({ block: 'nearest' });
  }

  /** Re-render de la lista dentro ya renderizado (conserva el foco del buscador). */
  function paintList() {
    const list = app.querySelector('#vault-list');
    if (!list || S.screen !== 'vault') return;
    list.innerHTML = listHtmlFor(filteredEntries());
    list.scrollTop = 0;
    app.querySelector('.vault-main-screen')?.classList.remove('scrolled');
    hydrateIcons(list);
    wireList();
    wireSiteIcons();
    syncAlphaIndex();
  }

  function syncAlphaIndex() {
    const screen = app.querySelector('.vault-main-screen');
    if (!screen) return;
    screen.querySelector('.alpha-index')?.remove();
    const entries = filteredEntries();
    const letters = entries.length > 8 ? letterGroups(entries).map((g) => g.letter) : [];
    if (S.vault.query || entries.length <= 15 || letters.length <= 1) { screen.classList.remove('has-index'); return; }
    const nav = document.createElement('nav');
    nav.className = 'alpha-index';
    nav.setAttribute('aria-label', 'Índice alfabético');
    nav.innerHTML = letters.map((l) => `<button type="button" data-act="letter-jump" data-letter="${esc(l)}" aria-label="Ir a ${esc(l)}">${esc(l)}</button>`).join('');
    screen.appendChild(nav);
    screen.classList.add('has-index');
    const top = app.querySelector('.list-top');
    const foot = app.querySelector('.vault-foot');
    if (top && foot) {
      const sRect = screen.getBoundingClientRect();
      const tRect = top.getBoundingClientRect();
      const fRect = foot.getBoundingClientRect();
      nav.style.top = Math.max(8, Math.round(tRect.bottom - sRect.top + 8)) + 'px';
      nav.style.bottom = Math.max(8, Math.round(sRect.bottom - fRect.top + 8)) + 'px';
    }
  }

  function wireSiteIcons() {
    app.querySelectorAll('.site-icon img[data-fallback]').forEach((img) => {
      img.addEventListener('error', () => { const p = img.parentElement; if (p) p.textContent = img.dataset.fallback || '?'; }, { once: true });
    });
  }

  function wireList() {
    const list = app.querySelector('#vault-list');
    if (list) {
      list.onclick = vaultActHandler;
      list.onkeydown = vaultListKeyHandler;
    }
  }

  /** Teclado en filas: ↑/↓ navegan, Enter abre el detalle y Cmd/Ctrl+Enter rellena. */
  function vaultListKeyHandler(e) {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest('.row-act') || target.closest('button')) return;
    const item = target.closest('.item');
    if (!item) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      const items = listItems();
      const idx = items.indexOf(item);
      if (e.key === 'ArrowUp' && idx <= 0) { app.querySelector('#search-input')?.focus({ preventScroll: true }); return; }
      const next = items[idx + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) { next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' }); }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.metaKey || e.ctrlKey) fillOnSite(item.dataset.id);
      else toggleItem(item.dataset.id);
      return;
    }
    if (e.key === ' ') { e.preventDefault(); toggleItem(item.dataset.id); }
  }

  function vaultActHandler(e) {
    // El botón "limpiar búsqueda" vive fuera de la lista; lo gestiona el listener de app.
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'clear-search') return;
    if (act === 'toggle-item' && e.target.closest('.row-acts')) return;
    const handled = ['toggle-item', 'toggle-reveal', 'copy-field', 'copy-pass', 'copy-user', 'fill', 'open-entry', 'edit-entry', 'detail-back', 'delete-entry', 'delete-cancel', 'delete-confirm', 'add-for-site'];
    if (!handled.includes(act)) return;
    e.stopPropagation();
    const id = btn.dataset.id;
    if (act === 'toggle-item') toggleItem(id);
    else if (act === 'toggle-reveal') toggleReveal(id, btn);
    else if (act === 'copy-field') copyField(id, btn.dataset.field, btn);
    else if (act === 'copy-pass') copyPass(id, btn);
    else if (act === 'copy-user') copyUser(id, btn);
    else if (act === 'fill') fillOnSite(id);
    else if (act === 'open-entry') { api({ type: 'vp:open-panel', editId: id }); window.close(); }
    else if (act === 'edit-entry') { const entry = S.vault.entries.find((x) => x.id === id); if (entry) openEditor(entry); }
    else if (act === 'detail-back') goBack();
    else if (act === 'delete-entry') { S.vault.deleteConfirm = true; showScreen(); }
    else if (act === 'delete-cancel') { S.vault.deleteConfirm = false; showScreen(); }
    else if (act === 'delete-confirm') deleteEntry(id);
    else if (act === 'add-for-site') openAddEditor();
  }

  async function deleteEntry(id) {
    const res = await api({ type: 'vp:delete', id });
    if (res && res.locked) { forceLock(); return; }
    if (!res || !res.ok) { toast((res && res.error) || 'No se pudo eliminar', 'err'); return; }
    S.vault.deleteConfirm = false;
    clearRevealTimer();
    S.vault.expanded = null; S.vault.revealed = null;
    toast('Movida a la papelera');
    await refreshVault();
    if (S.screen === 'vault') { S.nav = 'back'; render(); }
  }

  async function toggleItem(id) {
    const v = S.vault;
    if (v.expanded === id) { v.expanded = null; v.revealed = null; rerenderList(); return; }
    v.expanded = id; v.revealed = null; v.deleteConfirm = false; v.menuOpen = false;
    clearRevealTimer();
    v.nav = 'push';
    // Pedimos la contraseña o el detalle descifrado al SW solo al abrir la entrada.
    const res = await api({ type: 'vp:detail', id });
    if (res && res.locked) { forceLock(); return; }
    const entry = v.entries.find((e) => e.id === id);
    if (entry && res && res.ok && res.entry) {
      Object.assign(entry, res.entry);
      markPasswordGroups(v.entries, false);
    }
    if (S.vault.expanded !== id) return;
    if (!entry) { S.vault.expanded = null; S.vault.revealed = null; render(); return; }
    showScreen();
  }
  let revealTimer = null;
  function clearRevealTimer() { if (revealTimer) { clearTimeout(revealTimer); revealTimer = null; } }
  function toggleReveal(id, btn) {
    const v = S.vault;
    v.revealed = v.revealed === id ? null : id;
    clearRevealTimer();
    const entry = v.entries.find((e) => e.id === id);
    const box = document.getElementById('pv-pass-' + id);
    if (entry && box) {
      box.classList.toggle('masked', v.revealed !== id);
      box.textContent = v.revealed === id ? (entry.password || '') : '••••••••••••';
      btn.innerHTML = AppIcon(v.revealed === id ? 'eyeOff' : 'eye', { size: 'action' });
      btn.title = v.revealed === id ? 'Ocultar contraseña' : 'Mostrar contraseña';
      btn.setAttribute('aria-label', btn.title);
      if (v.revealed === id) revealTimer = setTimeout(() => { if (S.vault.revealed === id) toggleReveal(id, btn); }, 10000);
    }
  }
  let clipboardClearTimer = null;
  let lastCopiedText = '';
  function scheduleClipboardClear(text) {
    lastCopiedText = text;
    clearTimeout(clipboardClearTimer);
    clipboardClearTimer = setTimeout(async () => {
      try {
        const current = await navigator.clipboard.readText();
        if (current === lastCopiedText) { await navigator.clipboard.writeText(''); lastCopiedText = ''; }
      } catch { /* sin permiso de lectura: no tocamos el portapapeles */ }
    }, 30000);
  }
  async function writeClipboard(text) {
    await navigator.clipboard.writeText(text);
    scheduleClipboardClear(text);
  }
  function copyFeedback(message = 'Copiado') {
    let host = document.querySelector('.copy-toast');
    if (!host) { host = document.createElement('div'); host.className = 'copy-toast'; host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite'); document.body.appendChild(host); }
    host.textContent = message;
    host.classList.remove('show');
    void host.offsetWidth;
    host.classList.add('show');
    clearTimeout(host._t);
    host._t = setTimeout(() => host.classList.remove('show'), 1400);
  }
  async function copyField(id, field, target) {
    const entry = S.vault.entries.find((e) => e.id === id);
    if (!entry) return;
    let text = '';
    if (field === 'username') text = entry.username || '';
    else if (field === 'url') text = entry.url || (entry.host ? 'https://' + entry.host : '');
    else { await copyPass(id, null, target); return; }
    if (!text) { toast('No hay nada que copiar', 'err'); return; }
    try {
      await writeClipboard(text);
      copyFeedback(field === 'username' ? 'Usuario copiado' : field === 'url' ? 'Sitio copiado' : 'Copiado');
      flashCopied(target, true);
    } catch { toast('No se pudo copiar al portapapeles', 'err'); }
  }
  function flashCopied(btn, fillOnly) {
    if (!btn) return;
    btn.classList.remove('copied', 'flash');
    void btn.offsetWidth;
    btn.classList.add('flash');
    setTimeout(() => btn.classList.remove('flash'), 420);
    if (fillOnly) return;
    const isIcon = btn.classList.contains('icon-btn');
    const target = isIcon ? btn : btn.querySelector('.app-icon');
    if (!target) return;
    const orig = isIcon ? btn.innerHTML : target.outerHTML;
    if (isIcon) btn.innerHTML = AppIcon('check', { size: 'action' });
    else target.outerHTML = AppIcon('check', { size: 'action' });
    btn.classList.add('copied');
    setTimeout(() => {
      if (!btn.isConnected) return;
      if (isIcon) btn.innerHTML = orig;
      else { const cur = btn.querySelector('.app-icon'); if (cur) cur.outerHTML = orig; }
      btn.classList.remove('copied');
    }, 1200);
  }
  async function copyUser(id, btn) {
    const entry = S.vault.entries.find((e) => e.id === id);
    if (!entry) return;
    if (!entry.username) { toast('No hay usuario que copiar', 'err'); return; }
    try {
      await writeClipboard(entry.username);
      copyFeedback('Usuario copiado');
      flashCopied(btn);
    } catch { toast('No se pudo copiar al portapapeles', 'err'); }
  }
  async function copyPass(id, btn, fieldTarget) {
    let entry = S.vault.entries.find((e) => e.id === id);
    const type = entry ? (entry.type || 'password') : 'password';
    const needFull = !entry || (type === 'password' && entry.password === undefined) || (type === 'card' && entry.cardNumber === undefined);
    if (needFull) {
      const res = await api({ type: 'vp:detail', id });
      if (!res.ok) { if (res.locked) forceLock(); else toast(res.error || 'No se pudo leer', 'err'); return; }
      const full = res.entry;
      if (!full) { toast('No se pudo leer el elemento', 'err'); return; }
      if (entry) Object.assign(entry, full);
      else entry = full;
    }
    let text = '';
    let label = 'Copiado';
    if (type === 'password') { text = entry.password || ''; label = 'Contraseña copiada'; }
    else if (type === 'note') { text = entry.notes || ''; label = 'Nota copiada'; }
    else if (type === 'card') {
      if (S.vault.revealed !== id) { S.vault.revealed = id; entry._revealedCard = true; rerenderList(); }
      text = String(entry.cardNumber || ''); label = 'Número de tarjeta copiado';
    }
    else if (type === 'contact') { text = entry.email || entry.phone || entry.contactName || ''; label = 'Contacto copiado'; }
    else if (type === 'passkey') { text = entry.credentialId || ''; label = 'Credencial copiada'; }
    else { toast('Este elemento no tiene nada que copiar', 'err'); return; }
    try {
      await writeClipboard(text);
      if (fieldTarget) holdReveal(id);
      if (type === 'password') {
        copyFeedback('Contraseña copiada');
        if (fieldTarget && fieldTarget.isConnected) flashCopied(fieldTarget, true);
        else if (btn && btn.isConnected) flashCopied(btn);
      } else {
        toast(label);
        if (btn && btn.isConnected) flashCopied(btn);
      }
      if (type === 'password' || type === 'card') api({ type: 'vp:mark-copied', id });
    } catch { toast('No se pudo copiar al portapapeles', 'err'); }
  }
  function holdReveal(id) {
    clearRevealTimer();
    if (S.vault.revealed === id) revealTimer = setTimeout(() => {
      const btn = app.querySelector('[data-act="toggle-reveal"]');
      if (S.vault.revealed === id && btn && btn.isConnected) toggleReveal(id, btn);
    }, 10000);
  }
  async function fillOnSite(id) {
    const res = await api({ type: 'vp:fill', id });
    if (res && res.ok) { toast('Contraseña enviada a la web'); window.close(); }
    else if (res && res.locked) forceLock();
    else toast(res.error || 'No se pudo rellenar', 'err', 3200);
  }
  function rerenderList() {
    if (S.screen === 'vault' && S.vault.expanded) showScreen();
    else paintList();
  }

  /* --------------------- router mínimo de pantallas ---------------- */
  /** Pinta la pantalla activa dentro de #app sin reconstruir lo que no ha cambiado. */
  function showScreen() {
    if (S.screen !== 'vault') { render(); return; }
    const html = renderVault();
    const wrap = document.createElement('div');
    wrap.innerHTML = html.trim();
    const next = wrap.firstElementChild;
    if (!next) return;
    // Conserva el foco de la lista al volver desde el detalle (Tab/teclado).
    const active = document.activeElement;
    const focusId = active && app.contains(active) && active.dataset && active.dataset.id ? active.dataset.id : null;
    const focusAct = active && app.contains(active) && active.dataset && active.dataset.act ? active.dataset.act : null;
    app.replaceChildren(next);
    hydrateIcons(app);
    wire();
    if (focusId && focusAct) {
      const again = app.querySelector(`[data-act="${focusAct}"][data-id="${CSS.escape(focusId)}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }
  function goBack() {
    clearRevealTimer();
    S.vault.expanded = null; S.vault.revealed = null; S.vault.deleteConfirm = false;
    S.nav = 'pop';
    showScreen();
    const first = app.querySelector('#vault-list .item');
    if (first) first.focus({ preventScroll: true });
  }

  function wireGenerator() {
    const g = S.gen;
    if (!g.value) regen();
    paintGenerator();
    const len = app.querySelector('#gen-length');
    if (len) len.addEventListener('input', () => {
      g.length = Number(len.value);
      const out = app.querySelector('.gen-len output');
      if (out) out.textContent = String(g.length);
      regen(); paintGenerator();
    });
    [['gen-upper', 'upper'], ['gen-lower', 'lower'], ['gen-digits', 'digits'], ['gen-symbols', 'symbols']].forEach(([id, key]) => {
      const cb = app.querySelector('#' + id);
      if (cb) cb.addEventListener('change', () => {
        g[key] = cb.checked;
        if (!g.upper && !g.lower && !g.digits && !g.symbols) {
          // Siempre debe quedar algún conjunto activo.
          g[key] = true; cb.checked = true;
          toast('Debe haber al menos un tipo de carácter', 'err', 1800);
        }
        regen(); paintGenerator();
      });
    });
  }
  function paintGenerator() {
    const g = S.gen;
    const val = app.querySelector('#gen-value');
    if (val) {
      val.innerHTML = g.value.split('').map((ch) => /[0-9]/.test(ch) ? `<span class="d">${esc(ch)}</span>` : /[^a-zA-Z0-9]/.test(ch) ? `<span class="s">${esc(ch)}</span>` : esc(ch)).join('');
      const st = app.querySelector('.gen-out .strength');
      if (st) { st.dataset.score = String(g.score); st.querySelector('.strength-label').textContent = scoreLabel[g.score]; }
    }
    // Si la pantalla se pintó sin valor (primer acceso), la repintamos ya con la contraseña generada.
    if (g.value && !val) render();
  }

  /* ---------------------------------------------------------------- */
  /* Editor de entrada (diálogo)                                       */
  /* ---------------------------------------------------------------- */
  function openNewChooser(initialType = 'password', preset = {}) {
    const desc = {
      password: 'Usuario, contraseña y web. Se rellena sola.',
      passkey: 'Sitio, usuario e ID de la credencial.',
      note: 'Texto libre cifrado: notas, PIN, claves…',
      card: 'Número, titular, caducidad y CVV.',
      contact: 'Nombre, correo, teléfono, empresa…',
      document: 'Número de documento y archivo (máx. 1 MB).',
    };
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg dlg-wide';
    dlg.innerHTML = `<div class="dlg-body content">
      <div class="dlg-head">
        <div><div class="dlg-title">¿Qué quieres guardar?</div><p class="dlg-text" style="margin-top:3px">Elige el tipo de elemento.</p></div>
        <button class="icon-btn dlg-close" type="button" data-act="close" title="Cerrar" aria-label="Cerrar">${AppIcon('x', { size: 'action' })}</button>
      </div>
      <div class="type-grid">
        ${ENTRY_TYPES.map((t) => {
          const info = entryTypeInfo(t);
          return `<button type="button" class="type-opt ${t === initialType ? 'on' : ''}" data-act="pick-type" data-type="${t}">
            <span class="site-icon type-icon type-${t}">${AppIcon(info.icon, { size: 'nav' })}</span>
            <span class="type-opt-main"><strong>${esc(info.label)}</strong><small>${esc(desc[t] || '')}</small></span>
          </button>`;
        }).join('')}
      </div>
    </div>`;
    document.body.appendChild(dlg);
    hydrateIcons(dlg);
    const close = () => { try { dlg.close(); } catch { /* noop */ } dlg.remove(); };
    dlg.querySelector('[data-act="close"]').addEventListener('click', close);
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) close(); });
    dlg.addEventListener('cancel', () => dlg.remove());
    dlg.querySelectorAll('[data-act="pick-type"]').forEach((b) => b.addEventListener('click', () => {
      const t = b.dataset.type; close();
      openEditor(Object.assign({}, preset, { type: t, id: null }), { focus: t === 'password' ? 'title' : 'title' });
    }));
    dlg.showModal();
  }

  function openEditor(initial, opts = {}) {
    const folders = (S.vault.stats && S.vault.stats.folders) || [];
    const e = Object.assign({
      id: null, type: 'password', title: '', url: '', username: '', password: '', notes: '', folder: '', favorite: false, host: '',
      rpId: '', credentialId: '', publicKey: '', privateKey: '',
      cardholder: '', cardNumber: '', cardBrand: '', expMonth: '', expYear: '', cvv: '',
      contactName: '', email: '', phone: '', address: '', company: '',
      documentType: '', documentNumber: '', documentHolder: '', documentExpiry: '', documentIssuer: '', fileName: '', mimeType: '', fileData: '', fileSize: 0,
    }, initial || {});
    if (!ENTRY_TYPES.includes(e.type)) e.type = 'password';
    if (e.url && !e.host) e.host = hostFromUrl(e.url);
    if (!e.title && e.host && e.type === 'password') e.title = baseName(e.host);
    const type = e.type;
    const info = entryTypeInfo(type);
    const isEdit = !!e.id;
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg dlg-wide sheet';
    dlg.dataset.sheet = 'entry';
    const typeStrip = type === 'password'
      ? `<div class="sheet-types" role="group" aria-label="Tipo de elemento">${ENTRY_TYPES.map((t) => { const ti = entryTypeInfo(t); return `<button type="button" class="sheet-type ${t === 'password' ? 'on' : ''}" data-act="pick-type" data-type="${t}" title="${esc(ti.label)}" aria-label="${esc(ti.label)}">${AppIcon(ti.icon, { size: 'action' })}</button>`; }).join('')}</div>`
      : '';
    const folderList = `<datalist id="vp-folders">${folders.map((f) => `<option value="${esc(f)}">`).join('')}</datalist>`;
    const inp = (label, name, value, ph = '', extra = '') => `<label class="field"><span class="field-label">${esc(label)}</span><input class="input" name="${name}" placeholder="${esc(ph)}" value="${esc(value || '')}" autocomplete="off" ${extra}></label>`;
    const folderField = `<label class="field"><span class="field-label">Carpeta</span><input class="input" name="folder" list="vp-folders" placeholder="Sin carpeta" value="${esc(e.folder || '')}" maxlength="40" autocomplete="off"></label>`;
    let body = '';
    if (type === 'password') {
      body = `<div class="sheet-group">
          <label class="sheet-field"><span class="field-label">Sitio</span><input class="input" name="title" placeholder="Google, Banco, Netflix…" value="${esc(e.title)}" maxlength="80" autocomplete="off" ${opts.focus && opts.focus !== 'title' ? '' : 'autofocus'}></label>
          <label class="sheet-field"><span class="field-label">Sitio web</span><input class="input" name="url" placeholder="google.com" value="${esc(e.url || e.host)}" spellcheck="false" autocomplete="off"></label>
          <label class="sheet-field"><span class="field-label">Usuario</span><input class="input" name="username" placeholder="tu@correo.com" value="${esc(e.username)}" autocomplete="off" spellcheck="false" ${opts.focus === 'username' ? 'autofocus' : ''}></label>
          <div class="sheet-field">
            <span class="field-label">Contraseña</span>
            <div class="input-wrap">
              <input class="input mono" name="password" id="entry-password" type="password" placeholder="Contraseña" value="${esc(e.password || '')}" autocomplete="new-password" spellcheck="false">
              <button class="icon-btn input-reveal" type="button" data-act="toggle-pw" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
            </div>
            <div class="sheet-pw-row">
              <div class="sheet-strength">${strengthHtml(scorePassword(e.password || ''), false)}</div>
              <button class="btn btn-soft btn-sm" type="button" data-act="gen">${AppIcon('refreshCw', { size: 'action' })} Generar</button>
            </div>
            <div class="mini-gen" id="mini-gen" hidden>
              <div class="mini-gen-out"><span id="mini-gen-value" class="mono"></span><button class="icon-btn" type="button" data-act="mini-regen" title="Generar otra" aria-label="Generar otra">${AppIcon('refreshCw', { size: 'action' })}</button></div>
              <label class="mini-gen-len"><span>Longitud</span><input id="mini-gen-length" type="range" min="8" max="64" step="1" value="${esc(fakeGen.length)}"><output for="mini-gen-length">${esc(fakeGen.length)}</output></label>
              <div class="mini-gen-opts">
                <label class="toggle-row"><span>Símbolos</span><input class="toggle" id="mini-gen-symbols" type="checkbox" ${fakeGen.symbols ? 'checked' : ''}></label>
                <label class="toggle-row"><span>Números</span><input class="toggle" id="mini-gen-digits" type="checkbox" ${fakeGen.digits ? 'checked' : ''}></label>
              </div>
              <button class="btn btn-primary btn-sm mini-gen-use" type="button" data-act="mini-use">Usar esta contraseña</button>
            </div>
          </div>
          <label class="sheet-field"><span class="field-label">Nota <span class="field-hint-inline">(opcional)</span></span><textarea class="textarea" name="notes" placeholder="Preguntas de seguridad, PIN, observaciones…" maxlength="4000" rows="2">${esc(e.notes || '')}</textarea></label>
          <label class="sheet-field"><span class="field-label">Carpeta</span><input class="input" name="folder" list="vp-folders" placeholder="Sin carpeta" value="${esc(e.folder || '')}" maxlength="40" autocomplete="off"></label>
        </div>`;
    } else if (type === 'passkey') {
      body = `${inp('Nombre', 'title', e.title, 'Passkey de google.com', 'maxlength="80" autofocus')}
        <div class="field-row-2">${inp('Sitio / dominio (RP)', 'rpId', e.rpId || e.host || '', 'google.com', 'spellcheck="false"')}${folderField}</div>
        ${inp('Usuario o correo', 'username', e.username, 'tu@correo.com')}
        <label class="field"><span class="field-label">ID de la credencial</span><input class="input mono" name="credentialId" value="${esc(e.credentialId || '')}" placeholder="Obligatorio" spellcheck="false" autocomplete="off" required></label>
        <label class="field"><span class="field-label">Clave pública <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea mono" name="publicKey" rows="2" maxlength="8192" placeholder="Base64/JSON">${esc(e.publicKey || '')}</textarea></label>
        <label class="field"><span class="field-label">Clave privada <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea mono" name="privateKey" rows="2" maxlength="16384" placeholder="Se guarda cifrada">${esc(e.privateKey || '')}</textarea></label>
        <label class="field"><span class="field-label">Nota <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea" name="notes" maxlength="4000" rows="2">${esc(e.notes || '')}</textarea></label>`;
    } else if (type === 'note') {
      body = `${inp('Título', 'title', e.title, 'Claves de recuperación, PIN…', 'maxlength="80" autofocus')}
        ${folderField}
        <label class="field"><span class="field-label">Contenido</span><textarea class="textarea" name="notes" rows="6" maxlength="20000" required>${esc(e.notes || '')}</textarea></label>`;
    } else if (type === 'card') {
      body = `${inp('Nombre', 'title', e.title, 'Tarjeta del banco', 'maxlength="80" autofocus')}
        <div class="field-row-2">${inp('Titular', 'cardholder', e.cardholder, 'Como aparece en la tarjeta')}${folderField}</div>
        ${inp('Número de tarjeta', 'cardNumber', e.cardNumber, '1234 5678 9012 3456', 'inputmode="numeric" spellcheck="false"')}
        <div class="field-row-3">${inp('Mes (MM)', 'expMonth', e.expMonth, '12', 'inputmode="numeric" maxlength="2"')}${inp('Año (AAAA)', 'expYear', e.expYear, '2028', 'inputmode="numeric" maxlength="4"')}${inp('CVV', 'cvv', e.cvv, '123', 'inputmode="numeric" maxlength="4"')}</div>
        <label class="field"><span class="field-label">Nota <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea" name="notes" maxlength="4000" rows="2">${esc(e.notes || '')}</textarea></label>`;
    } else if (type === 'contact') {
      body = `${inp('Nombre visible', 'title', e.title, 'Juan Pérez', 'maxlength="80" autofocus')}
        <div class="field-row-2">${inp('Nombre completo', 'contactName', e.contactName, 'Juan Pérez')}${folderField}</div>
        <div class="field-row-2">${inp('Correo', 'email', e.email, 'juan@correo.com', 'type="email" spellcheck="false"')}${inp('Teléfono', 'phone', e.phone, '+34 600 000 000', 'type="tel"')}</div>
        <div class="field-row-2">${inp('Empresa (opcional)', 'company', e.company, 'Acme S.L.')}${inp('Dirección (opcional)', 'address', e.address, 'Calle, ciudad…')}</div>
        <label class="field"><span class="field-label">Nota <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea" name="notes" maxlength="4000" rows="2">${esc(e.notes || '')}</textarea></label>`;
    } else if (type === 'document') {
      body = `${inp('Nombre', 'title', e.title, 'DNI, Pasaporte, Seguro…', 'maxlength="80" autofocus')}
        <div class="field-row-2">${inp('Tipo de documento', 'documentType', e.documentType, 'DNI, Pasaporte…')}${folderField}</div>
        <div class="field-row-2">${inp('Número de documento', 'documentNumber', e.documentNumber, '12345678A', 'spellcheck="false"')}${inp('Titular', 'documentHolder', e.documentHolder, 'Nombre del titular')}</div>
        <div class="field-row-2">${inp('Caducidad (opcional)', 'documentExpiry', e.documentExpiry, '', 'type="date"')}${inp('Organismo emisor (opcional)', 'documentIssuer', e.documentIssuer, 'DGP, Ministerio…')}</div>
        <div class="field"><span class="field-label">Archivo adjunto <span style="color:var(--faint);font-weight:600">(opcional, máx. 1 MB)</span></span>
          <input class="input" id="entry-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.json,.doc,.docx">
          <div class="file-info" id="entry-file-info">${e.fileData ? `${AppIcon('fileText', { size: 'action' })} <span data-i18n-skip>${esc(e.fileName || 'Archivo')}</span> · ${formatBytes(e.fileSize || 0)} <button class="link-btn" type="button" data-act="remove-file">Quitar</button>` : 'Sin archivo adjunto.'}</div>
        </div>
        <label class="field"><span class="field-label">Nota <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea" name="notes" maxlength="4000" rows="2">${esc(e.notes || '')}</textarea></label>`;
    }
    const sheetTitle = type === 'password' ? (isEdit ? 'Editar contraseña' : 'Nueva contraseña') : (isEdit ? 'Editar' : 'Nuevo') + ' ' + info.label.toLowerCase();
    dlg.innerHTML = `
      <form class="dlg-body sheet-body" id="entry-form" novalidate>
        <div class="sheet-head">
          <button class="sheet-cancel" type="button" data-act="close">Cancelar</button>
          <div class="sheet-title">${esc(sheetTitle)}</div>
          <button class="sheet-save" type="submit" disabled>Guardar</button>
        </div>
        <div class="sheet-scroll content">
          ${typeStrip}
          <p class="sheet-hint">${isEdit ? 'Los cambios se guardan cifrados al instante.' : 'Se cifra con tu contraseña maestra en tu dispositivo antes de enviarla a tu cuenta.'}</p>
          ${folderList}
          ${body}
          <div class="sheet-group sheet-fav">
            <label class="sheet-toggle"><input class="toggle" type="checkbox" name="favorite" ${e.favorite ? 'checked' : ''}><span>Marcar como favorito</span></label>
          </div>
          <div class="field-error" id="entry-error" role="alert"></div>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    hydrateIcons(dlg);
    const form = dlg.querySelector('#entry-form');
    form.querySelectorAll('input[type="email"]').forEach((el) => window.VP.attachEmailSuggest(el));
    const errEl = dlg.querySelector('#entry-error');
    const saveBtn = form.querySelector('.sheet-save');
    const closeDlg = () => { try { dlg.close(); } catch { /* noop */ } dlg.remove(); };
    // «Guardar» deshabilitado hasta que el formulario sea válido (mismo criterio que el envío).
    const formValid = () => {
      const fd = new FormData(form);
      const g = (k) => String(fd.get(k) || '').trim();
      if (type === 'password') {
        const title = g('title'), url = g('url'), pass = String(fd.get('password') || '');
        if ((!title && !url) || !pass) return false;
        if (url && !window.VP.isValidHttpUrl(url)) return false;
        return true;
      }
      if (type === 'passkey') {
        if (!g('credentialId')) return false;
        if (!g('rpId') && !g('title')) return false;
        if (g('rpId') && !/^[a-z0-9.-]+(?::\d+)?$/i.test(g('rpId'))) return false;
        return true;
      }
      if (type === 'note') return !!String(fd.get('notes') || '').trim();
      if (type === 'card') {
        const num = g('cardNumber').replace(/\D/g, '');
        if (!/^\d{12,19}$/.test(num)) return false;
        if (g('expMonth') && (Number(g('expMonth')) < 1 || Number(g('expMonth')) > 12)) return false;
        if (g('expYear') && (g('expYear').length !== 4 || Number(g('expYear')) < 1900)) return false;
        if (g('cvv') && !/^\d{3,4}$/.test(g('cvv'))) return false;
        return true;
      }
      if (type === 'contact') {
        if (!g('contactName') && !g('email') && !g('phone')) return false;
        if (g('email') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(g('email'))) return false;
        return true;
      }
      if (type === 'document') return !!(g('title') || g('documentNumber') || pickedFile.name);
      return false;
    };
    const paintSave = () => { saveBtn.disabled = !formValid(); };
    form.addEventListener('input', () => { paintSave(); errEl.textContent = ''; });
    form.addEventListener('change', paintSave);
    let pickedFile = { name: e.fileName || '', data: e.fileData || '', size: e.fileSize || 0, mime: e.mimeType || '' };
    let fileRemoved = false;

    if (type === 'password') {
      const pwInput = dlg.querySelector('#entry-password');
      const st = dlg.querySelector('.strength');
      const paintStrength = () => { const s = scorePassword(pwInput.value); st.dataset.score = String(pwInput.value ? s : 0); st.querySelector('.strength-label').textContent = pwInput.value ? scoreLabel[s] : 'Sin contraseña'; };
      paintStrength();
      pwInput.addEventListener('input', () => { paintStrength(); errEl.textContent = ''; });
      dlg.querySelector('[data-act="toggle-pw"]').addEventListener('click', (ev) => {
        const b = ev.currentTarget; const show = pwInput.type === 'password';
        pwInput.type = show ? 'text' : 'password';
        b.innerHTML = AppIcon(show ? 'eyeOff' : 'eye', { size: 'action' });
        b.title = show ? 'Ocultar contraseña' : 'Mostrar contraseña';
        b.setAttribute('aria-label', b.title);
      });
      // Mini generador dentro de la hoja: longitud, símbolos/números y resultado monoespaciado.
      const mini = dlg.querySelector('#mini-gen');
      const miniVal = dlg.querySelector('#mini-gen-value');
      const miniLen = dlg.querySelector('#mini-gen-length');
      const miniOut = dlg.querySelector('.mini-gen-len output');
      const miniSymbols = dlg.querySelector('#mini-gen-symbols');
      const miniDigits = dlg.querySelector('#mini-gen-digits');
      const miniGen = () => {
        if (!fakeGen.symbols && !fakeGen.digits) { fakeGen.digits = true; if (miniDigits) miniDigits.checked = true; }
        const val = generatePassword({ length: fakeGen.length, lower: true, upper: true, digits: fakeGen.digits, symbols: fakeGen.symbols });
        if (miniVal) miniVal.textContent = val;
        return val;
      };
      dlg.querySelector('[data-act="gen"]').addEventListener('click', () => {
        const open = mini.hidden;
        mini.hidden = !open;
        if (open) { miniGen(); miniLen?.focus(); } else { dlg.querySelector('[data-act="gen"]')?.focus(); }
      });
      if (miniLen) miniLen.addEventListener('input', () => { fakeGen.length = Number(miniLen.value); if (miniOut) miniOut.textContent = String(fakeGen.length); miniGen(); });
      if (miniSymbols) miniSymbols.addEventListener('change', () => { fakeGen.symbols = miniSymbols.checked; miniGen(); });
      if (miniDigits) miniDigits.addEventListener('change', () => { fakeGen.digits = miniDigits.checked; miniGen(); });
      dlg.querySelector('[data-act="mini-regen"]')?.addEventListener('click', () => miniGen());
      dlg.querySelector('[data-act="mini-use"]')?.addEventListener('click', () => {
        pwInput.value = miniVal.textContent; pwInput.type = 'password';
        paintStrength(); paintSave(); errEl.textContent = '';
        const eye = dlg.querySelector('[data-act="toggle-pw"]');
        eye.innerHTML = AppIcon('eye', { size: 'action' });
        eye.title = 'Mostrar contraseña';
        eye.setAttribute('aria-label', 'Mostrar contraseña');
        mini.hidden = true;
        if (saveBtn) saveBtn.disabled = !formValid();
        pwInput.focus();
      });
    }
    if (type === 'document') {
      const fi = dlg.querySelector('#entry-file');
      const infoEl = dlg.querySelector('#entry-file-info');
      const paintFile = () => { infoEl.innerHTML = pickedFile.data ? `${AppIcon('fileText', { size: 'action' })} <span data-i18n-skip>${esc(pickedFile.name || 'Archivo')}</span> · ${formatBytes(pickedFile.size || 0)} <button class="link-btn" type="button" data-act="remove-file">Quitar</button>` : 'Sin archivo adjunto.'; };
      fi.addEventListener('change', () => {
        const f = fi.files && fi.files[0]; if (!f) return;
        if (f.size > DOC_MAX_BYTES) { errEl.textContent = 'El archivo es demasiado grande (máximo 1 MB).'; fi.value = ''; return; }
        const reader = new FileReader();
        reader.onload = () => { pickedFile = { name: f.name, data: String(reader.result || ''), size: f.size, mime: f.type || '' }; fileRemoved = false; paintFile(); errEl.textContent = ''; };
        reader.onerror = () => { errEl.textContent = 'No se pudo leer el archivo.'; };
        reader.readAsDataURL(f);
      });
      infoEl.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-act="remove-file"]'); if (!b) return;
        pickedFile = { name: '', data: '', size: 0, mime: '' }; fileRemoved = true; fi.value = ''; paintFile();
      });
    }
    dlg.querySelectorAll('[data-act="close"]').forEach((b) => b.addEventListener('click', closeDlg));
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) closeDlg(); });
    dlg.addEventListener('cancel', () => dlg.remove());
    // Atajos de la hoja: Enter en un campo (no textarea) guarda si es válido; Cmd/Ctrl+Enter también.
    form.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || ev.isComposing) return;
      const inTextarea = ev.target && ev.target.tagName === 'TEXTAREA';
      if (inTextarea && !(ev.metaKey || ev.ctrlKey)) return;
      if (ev.target && ev.target.tagName === 'BUTTON') return;
      if (formValid()) { ev.preventDefault(); form.requestSubmit(); }
    });
    // Cambiar de tipo desde la hoja: cierra y abre el tipo elegido conservando lo escrito.
    dlg.querySelectorAll('[data-act="pick-type"]').forEach((b) => b.addEventListener('click', () => {
      const fd = new FormData(form);
      const preset = { folder: String(fd.get('folder') || ''), title: String(fd.get('title') || '') };
      if (type === 'password') { preset.username = String(fd.get('username') || ''); preset.url = String(fd.get('url') || ''); }
      closeDlg();
      openEditor(Object.assign({}, preset, { type: b.dataset.type, id: null }), { focus: 'title', sheet: true });
    }));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const g = (k) => String(fd.get(k) || '').trim();
      const payload = { id: e.id || undefined, type, title: g('title'), notes: String(fd.get('notes') || ''), folder: g('folder'), favorite: fd.get('favorite') === 'on' };
      if (type === 'password') {
        Object.assign(payload, { url: g('url'), username: g('username'), password: String(fd.get('password') || '') });
        if (!payload.title && !payload.url) { errEl.textContent = 'Pon al menos un nombre o un sitio web.'; form.elements.title.focus(); return; }
        if (payload.url && !window.VP.isValidHttpUrl(payload.url)) { errEl.textContent = 'El sitio web no parece una URL válida.'; form.elements.url.focus(); return; }
        if (!payload.password) { errEl.textContent = 'La contraseña no puede estar vacía.'; dlg.querySelector('#entry-password').focus(); return; }
        if (!payload.title) payload.title = baseName(hostFromUrl(payload.url)) || shortUrl(payload.url);
      } else if (type === 'passkey') {
        Object.assign(payload, { rpId: g('rpId'), username: g('username'), credentialId: g('credentialId'), publicKey: g('publicKey'), privateKey: g('privateKey') });
        if (!payload.credentialId) { errEl.textContent = 'Indica el ID de la credencial de la passkey.'; form.elements.credentialId.focus(); return; }
        if (!payload.rpId && !payload.title) { errEl.textContent = 'Indica el sitio o dominio de la passkey.'; form.elements.rpId.focus(); return; }
        if (payload.rpId && !/^[a-z0-9.-]+(?::\d+)?$/i.test(payload.rpId)) { errEl.textContent = 'El dominio no parece válido (p. ej. google.com).'; form.elements.rpId.focus(); return; }
      } else if (type === 'note') {
        payload.notes = String(fd.get('notes') || '');
        if (!payload.notes.trim()) { errEl.textContent = 'Escribe el contenido de la nota segura.'; form.elements.notes.focus(); return; }
        if (!payload.title) payload.title = 'Nota segura';
      } else if (type === 'card') {
        Object.assign(payload, { cardholder: g('cardholder'), cardNumber: g('cardNumber'), expMonth: g('expMonth'), expYear: g('expYear'), cvv: g('cvv') });
        if (!/^\d{12,19}$/.test(payload.cardNumber.replace(/\D/g, ''))) { errEl.textContent = 'El número de tarjeta debe tener entre 12 y 19 dígitos.'; form.elements.cardNumber.focus(); return; }
        if (payload.expMonth && (Number(payload.expMonth) < 1 || Number(payload.expMonth) > 12)) { errEl.textContent = 'El mes de caducidad debe estar entre 01 y 12.'; form.elements.expMonth.focus(); return; }
        if (payload.expYear && (payload.expYear.length !== 4 || Number(payload.expYear) < 1900)) { errEl.textContent = 'El año de caducidad debe tener 4 cifras (p. ej. 2028).'; form.elements.expYear.focus(); return; }
        if (payload.cvv && !/^\d{3,4}$/.test(payload.cvv)) { errEl.textContent = 'El CVV debe tener 3 o 4 dígitos.'; form.elements.cvv.focus(); return; }
        if (!payload.title) payload.title = 'Tarjeta';
      } else if (type === 'contact') {
        Object.assign(payload, { contactName: g('contactName'), email: g('email'), phone: g('phone'), company: g('company'), address: g('address') });
        if (!payload.contactName && !payload.email && !payload.phone) { errEl.textContent = 'Indica al menos un nombre, correo o teléfono del contacto.'; form.elements.contactName.focus(); return; }
        if (payload.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) { errEl.textContent = 'El correo no parece válido.'; form.elements.email.focus(); return; }
        if (!payload.title) payload.title = payload.contactName || payload.email || payload.phone;
      } else if (type === 'document') {
        Object.assign(payload, { documentType: g('documentType'), documentNumber: g('documentNumber'), documentHolder: g('documentHolder'), documentExpiry: g('documentExpiry'), documentIssuer: g('documentIssuer') });
        payload.fileName = pickedFile.name || '';
        if (fileRemoved) { payload.fileData = ''; payload.mimeType = ''; payload.fileSize = 0; }
        else if (pickedFile.data) { payload.fileData = pickedFile.data; payload.mimeType = pickedFile.mime || ''; payload.fileSize = pickedFile.size || 0; }
        if (!payload.title && !payload.documentNumber && !payload.fileName) { errEl.textContent = 'Añade al menos un nombre, un número de documento o un archivo.'; form.elements.title.focus(); return; }
        if (!payload.title) payload.title = payload.documentNumber || payload.fileName || 'Documento';
      }
      const res = await api({ type: 'vp:save-entry', payload });
      if (!res.ok) {
        if (res.locked) { closeDlg(); forceLock(); return; }
        errEl.textContent = res.error || 'No se pudo guardar.';
        return;
      }
      closeDlg();
      toast(e.id ? 'Cambios guardados' : `${info.label} guardad${info.label.endsWith('a') ? 'a' : 'o'}`);
      await refreshVault();
      if (S.screen === 'vault') {
        const stillOpen = S.vault.expanded && S.vault.entries.some((x) => x.id === S.vault.expanded);
        if (stillOpen) S.vault.revealed = null;
        if (stillOpen) S.vault.expanded = S.vault.expanded;
        else { S.vault.expanded = null; S.vault.nav = 'back'; }
        showScreen();
      }
    });
    paintSave();
    dlg.showModal();
    const auto = dlg.querySelector('[autofocus]'); if (auto) auto.focus();
  }

  /* ---------------------------------------------------------------- */
  /* Acciones globales                                                 */
  /* ---------------------------------------------------------------- */
  const LOCAL_ACTS = ['toggle-item', 'toggle-reveal', 'copy-field', 'copy-pass', 'copy-user', 'fill', 'open-entry', 'edit-entry', 'detail-back', 'delete-entry', 'delete-cancel', 'delete-confirm', 'add-for-site'];
  app.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (LOCAL_ACTS.includes(act)) { vaultActHandler(e); return; } // también tarjeta hero y recientes de Inicio
    switch (act) {
      case 'menu-toggle':
        S.vault.menuOpen = !S.vault.menuOpen;
        showScreen();
        app.querySelector('.menu-dots')?.focus({ preventScroll: true });
        break;
      case 'menu-close':
        S.vault.menuOpen = false;
        showScreen();
        break;
      case 'sync': {
        S.vault.menuOpen = false;
        showScreen();
        toast('Sincronizando…', 'ok', 1400);
        const res = await api({ type: 'vp:sync' });
        if (res && res.locked) { forceLock(); return; }
        if (res && res.ok) {
          await refreshVault();
          if (S.screen === 'vault') showScreen();
          toast(res.locked ? (res.message || 'Vuelve a introducir tu contraseña maestra') : (res.message || (res.synced ? 'Sincronizado' : 'Al día')));
        } else if (res && res.noAuth) {
          toast('Inicia sesión en la bóveda para sincronizar', 'err', 2600);
          api({ type: 'vp:open-panel' });
          window.close();
        } else toast((res && res.error) || 'No se pudo sincronizar', 'err', 3000);
        break;
      }
      case 'letter-jump': {
        const scroller = app.querySelector('#vault-list');
        const letter = btn.dataset.letter || '';
        const items = scroller ? [...scroller.querySelectorAll('.item')] : [];
        const heading = scroller ? [...scroller.querySelectorAll('.list-letter')].find((el) => el.dataset.letter === letter) : null;
        const target = heading || (letter === '#' ? items.find((el) => !/^[A-Z0-9]/i.test((el.querySelector('.item-title')?.textContent || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim())) : items.find((el) => (el.querySelector('.item-title')?.textContent || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().startsWith(letter)));
        if (scroller && target) {
          const top = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
          scroller.scrollTo({ top: Math.max(0, top - 8), behavior: 'smooth' });
        }
        break;
      }
      case 'go-generator':
        S.screen = 'generator';
        render();
        break;
      case 'back-vault': {
        const st = await api({ type: 'vp:status' });
        if (st.unlocked) { S.screen = 'vault'; S.nav = 'back'; await refreshVault(); render(); }
        else { S.screen = 'lock'; S.nav = 'root'; render(); }
        break;
      }
      case 'open-panel':
        api({ type: 'vp:open-panel' });
        window.close();
        break;
      case 'lock':
        await api({ type: 'vp:lock' });
        forceLock();
        break;
      case 'cloud-logout': {
        S.vault.menuOpen = false;
        await api({ type: 'vp:cloud-logout' });
        S.screen = 'setup';
        S.setup = { mode: 'choose', step: 1, name: '', email: '', password: '', hint: '', error: '', notice: '', cloud: { name: '', email: '', password: '', master: '', verify: null } };
        render();
        toast('Sesión cerrada');
        break;
      }
      case 'refresh':
        await refreshVault();
        if (S.screen === 'vault') { showScreen(); toast('Actualizado'); }
        break;
      case 'add':
        openAddEditor();
        break;
      case 'clear-search':
        clearSearch();
        break;
      case 'gen-copy':
        try {
          await writeClipboard(S.gen.value);
          copyFeedback('Contraseña copiada');
        } catch { toast('No se pudo copiar', 'err'); }
        break;
      case 'gen-regen':
        regen();
        app.querySelector('.screen') && render();
        break;
      case 'gen-save':
        if (!S.gen.value) { toast('Genera una contraseña primero', 'err'); return; }
        openEditor({ type: 'password', password: S.gen.value, folder: '' }, { focus: 'title', sheet: true });
        break;
    }
  });

  // Teclado: «/» enfoca el buscador; Esc cierra el menú, la confirmación o vuelve atrás.
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (document.querySelector('dialog.dlg[open]')) return;
    if (e.key === 'Escape' && S.screen === 'vault') {
      if (S.vault.menuOpen) { e.preventDefault(); S.vault.menuOpen = false; showScreen(); app.querySelector('.menu-dots')?.focus({ preventScroll: true }); return; }
      if (S.vault.deleteConfirm) { e.preventDefault(); S.vault.deleteConfirm = false; showScreen(); return; }
      if (S.vault.expanded) { e.preventDefault(); goBack(); return; }
      if (!S.vault.expanded && (S.vault.query || app.querySelector('#search-input')?.value)) { e.preventDefault(); clearSearch(); return; }
    }
    if (S.screen === 'vault' && e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && !S.vault.expanded) {
      e.preventDefault();
      app.querySelector('#search-input')?.focus();
    }
  });

  /* cambiar de idioma desde otra vista: re-render para refrescar fechas y etiquetas */
  if (window.VPI18N) window.VPI18N.onChange(() => { if (S.screen !== 'loading') render(); });

  /* iniciar */
  boot().catch((err) => {
    // Nunca dejar el popup en blanco: si algo falla, mostrar el error.
    app.innerHTML = `<div style="padding:24px;font:14px/1.5 system-ui,sans-serif;color:#3c3a46"><strong>AsyncVault no pudo iniciar.</strong><p style="color:#777">${esc((err && err.message) || 'Error desconocido')}</p></div>`;
  });
})();
