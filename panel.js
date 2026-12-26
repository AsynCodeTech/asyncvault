/* AsyncVault · panel de bóveda (pestaña completa) */
(() => {
  'use strict';
  const { icon, hydrateIcons, esc, MARK_SVG, toast, confirmDialog, hostnameOf, hostFromUrl, timeAgo, fmtDate, siteTone, baseName, siteLetter, SPECIAL_TONES, debounce, shortUrl, entryTypeInfo, formatBytes, maskCardNumber, maskDocument } = window.VP;
  const ENTRY_TYPES = window.VP.ENTRY_TYPES || ['password', 'passkey', 'note', 'card', 'contact', 'document'];
  const DOC_MAX_BYTES = 1024 * 1024;
  const scorePassword = window.VP.scorePassword;
  const scoreLabel = ['', 'Débil', 'Aceptable', 'Buena', 'Fuerte'];

  const app = document.getElementById('app');
  const S = {
    screen: 'loading', // loading | gate | app
    gate: { mode: 'lock', step: 1, busy: false, error: '', cooldownUntil: 0, hint: '', name: '', email: '', pass: '', hintInput: '', failed: 0, cloudEmail: '', cloudVerify: null, provisional: false },
    view: 'home', // home | passwords | generator | settings | history | import | folder | trash | security
    folder: null,
    meta: null,
    entries: [],
    trash: [],
    trashInfo: { retentionDays: 30 },
    stats: { total: 0, folders: [], favorites: 0, byType: {}, trash: 0 },
    health: { weak: 0, reused: 0, total: 0, empty: 0 },
    query: '',
    category: 'all',
    sort: 'recent',
    site: null, // { host, url, title, entries }
    tabHosts: null,
    revealed: new Set(),
    detail: null,
    lastFillId: null,
    confirmDelete: null,
    settings: { autoLockMin: 15, deleteAfterCopySec: 0, keepSignedIn: false },
    recent: [], // { type: 'used'|'saved'|'deleted', id?, title, host, username, at }
    gen: { length: 20, upper: true, lower: true, digits: true, symbols: true, value: '', score: 0 },
    cloud: { signedIn: false, configured: false, user: null, base: '', busy: false, message: '', verify: null },
    lockingLocal: false,
    seal: { pub: null, local: null, state: 'loading', busy: false, error: '', input: '', cmp: null },
  };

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

  // Avisos del service worker: bóveda bloqueada por inactividad y credencial rellenada.
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'vp:locked') {
      // Al bloquear la propia pestaña que lo pidió, el gate lo pinta quien llamó a lockNow().
      if (S.screen === 'app' && !S.lockingLocal) enterGate('lock', 'Tu bóveda se ha bloqueado. Vuelve a introducir la contraseña maestra.');
    }
    else if ((msg.type === 'vp:cloud' || msg.type === 'vp:synced') && S.screen === 'app') {
      // Mientras el componente de verificación anima la respuesta, él mismo
      // cierra el flujo (finishCloudLink) al terminar; no repintamos a mitad.
      if (settingsVerify && settingsVerify.isBusy()) return;
      loadCloud().then(() => { if (S.view === 'settings') paintApp(); });
    }
    else if (msg.type === 'vp:filled' && S.screen === 'app') {
      const e = S.entries.find((x) => x.id === msg.id);
      pushRecent({ type: 'used', id: msg.id, title: (e && (e.title || e.host)) || 'Web', username: e && e.username, text: `Rellenada en ${(e && e.host) || 'la pestaña activa'}` });
    }
  });

  let cooldownTimer = null;
  function stopCooldown() { if (cooldownTimer) { clearInterval(cooldownTimer); cooldownTimer = null; } }
  let gateVerify = null;
  let settingsVerify = null;
  function destroyVerifiers() {
    if (gateVerify) { try { gateVerify.destroy(); } catch { /* noop */ } gateVerify = null; }
    if (settingsVerify) { try { settingsVerify.destroy(); } catch { /* noop */ } settingsVerify = null; }
  }

  /* ---------------------------------------------------------------- */
  /* Arranque                                                          */
  /* ---------------------------------------------------------------- */
  async function loadCloud() {
    const acc = await api({ type: 'vp:cloud-account' });
    if (acc && acc.ok) {
      S.cloud = Object.assign({ busy: false, message: '' }, S.cloud, { signedIn: !!acc.signedIn, configured: !!acc.configured, user: acc.user || null, base: acc.base || '' });
      if (S.cloud.signedIn) S.cloud.verify = null;
    }
    return S.cloud;
  }

  async function finishCloudLink() {
    const link = await api({ type: 'vp:cloud-link' });
    await loadCloud();
    if (link && link.locked) { enterGate('lock', 'Abre tu bóveda con tu contraseña maestra.'); return; }
    if (link && !link.ok) toast(link.error || 'Sesión iniciada, pero no se pudo sincronizar la bóveda', 'err');
    else toast('Sesión iniciada y bóveda sincronizada');
    await refresh(); paintApp();
  }

  async function boot() {
    if (window.VPI18N) {
      const info = await window.VPI18N.ready;
      if (info && info.needsChoice) { window.VPI18N.showChooser(); return; }
    }
    const [st, settings] = await Promise.all([api({ type: 'vp:status' }), api({ type: 'vp:settings' }), loadCloud()]);
    if (settings && settings.ok) S.settings = settings.settings;
    // Si hay sesión de cuenta AsyncVault, la nube es la fuente principal: traemos
    // cambios antes de decidir si hay que crear o desbloquear la bóveda de la sesión.
    if (S.cloud.signedIn && S.cloud.configured && !st.unlocked) {
      try { await api({ type: 'vp:cloud-pull' }); } catch { /* sin red: seguimos con el estado en memoria */ }
      const st2 = await api({ type: 'vp:status' });
      if (st2 && st2.ok) Object.assign(st, st2);
      try {
        const settings2 = await api({ type: 'vp:settings' });
        if (settings2 && settings2.ok) S.settings = settings2.settings;
      } catch { /* opcional */ }
    }
    if (!st.configured) { enterGate('choose'); return; }
    if (!st.unlocked) { enterGate('lock'); return; }
    await enterApp();
  }

  function enterGate(mode, message) {
    stopCooldown();
    S.screen = 'gate';
    S.gate = Object.assign({}, S.gate, { mode, step: 1, error: message || '', cooldownUntil: 0, pass: '', name: '', email: '', hintInput: '', busy: false, notice: '', from: '', cloudVerify: null, provisional: false });
    if (mode === 'setup') S.gate.step = 1;
    if (mode === 'lock') loadHint();
    render();
  }
  async function loadHint() {
    const r = await api({ type: 'vp:recovery-hint' });
    if (r && r.ok) { S.gate.hint = r.hint || ''; const el = document.getElementById('gate-hint'); if (el) { el.classList.toggle('hidden', !r.hint); const t = el.querySelector('span'); if (t) t.textContent = r.hint; } }
  }

  async function enterApp() {
    stopCooldown();
    S.screen = 'app';
    const hash = parseHash();
    await Promise.all([refresh(), loadCloud()]);
    if (hash.entry) { S.view = 'passwords'; render(); openDetail(hash.entry); return; }
    if (hash.view === 'new') {
      S.view = 'passwords'; await refresh(); render();
      openNewChooser(hash.type || 'password');
      return;
    }
    if (hash.view && ['home', 'passwords', 'generator', 'settings', 'history', 'trash', 'folder', 'security'].includes(hash.view)) S.view = hash.view;
    if (hash.site) await setSiteFromUrl(hash.site);
    if (S.view === 'trash') await loadTrash();
    render();
  }

  function parseHash() {
    const h = location.hash.replace(/^#/, '');
    if (!h) return {};
    if (h.startsWith('entry=')) return { entry: decodeURIComponent(h.slice(6)) };
    if (h.startsWith('site=')) return { site: decodeURIComponent(h.slice(5)) };
    if (h.startsWith('new=')) return { view: 'new', type: decodeURIComponent(h.slice(4)) || 'password' };
    return { view: h };
  }

  async function setSiteFromUrl(url) {
    const host = hostForUrl(url);
    if (!host) return;
    S.site = { host, url, title: baseName(host), entries: [], fromTab: false };
  }

  /* ---------------------------------------------------------------- */
  /* Datos                                                             */
  /* ---------------------------------------------------------------- */
  /**
   * Última pestaña web (http/https) activa distinta de la del panel.
   * Las pestañas traen su `lastAccessed`: nos quedamos con la más reciente.
   */
  async function querySiteTab() {
    try {
      if (!chrome.tabs || !chrome.tabs.query) return null;
      const own = await chrome.tabs.getCurrent().catch(() => null);
      const tabs = (await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] })) || [];
      const web = tabs
        .filter((t) => t && t.id !== (own && own.id) && /^https?:/i.test(t.url || ''))
        .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
      return web[0] || null;
    } catch { return null; }
  }

  /** Sitio actual: última pestaña web activa distinta de la del panel (fallback al service worker). */
  async function siteTabInfo() {
    const direct = await querySiteTab();
    if (direct) return { tab: { id: direct.id, url: direct.url, title: direct.title || '' } };
    try {
      const tab = await api({ type: 'vp:active-tab' });
      if (tab && tab.ok && tab.tab && /^https?:/i.test(tab.tab.url || '')) return { tab: tab.tab };
    } catch { /* sin pestaña web */ }
    return { tab: null };
  }

  async function refresh() {
    const [list, site, settings, meta] = await Promise.all([
      api({ type: 'vp:list', query: '', category: 'all' }),
      siteTabInfo(),
      api({ type: 'vp:settings' }),
      api({ type: 'vp:meta' }),
    ]);
    if (list && list.locked) { enterGate('lock', 'Tu bóveda se ha bloqueado.'); return false; }
    if (list && list.ok) {
      S.entries = list.entries || [];
      S.stats = list.stats || S.stats;
      S.health = list.health || S.health;
      markIssues();
    }
    if (settings && settings.ok) S.settings = settings.settings;
    if (meta && meta.ok && meta.configured) S.meta = meta;
    // Sitio activo: lo fijamos desde la última pestaña web activa (http/https),
    // salvo que el usuario haya llegado con #site=... (fromTab === false).
    applySiteTab(site.tab);
    if (!site.tab && (!S.site || S.site.fromTab !== false)) {
      // No se ha podido resolver la pestaña web (p. ej. SW recién despertado): reintentamos al momento.
      if (!S._siteRetry) {
        S._siteRetry = true;
        setTimeout(async () => {
          S._siteRetry = false;
          await refreshSiteFromTab();
          if (S.screen === 'app') paintApp();
        }, 700);
      }
    }
    return true;
  }

  function applySiteTab(tab) {
    if (!tab || !/^https?:/i.test(tab.url || '')) return false;
    if (S.site && S.site.fromTab === false) return false;
    const host = hostForUrl(tab.url);
    if (S.site && S.site.fromTab !== false && S.site.host === host && S.site.url === tab.url) return false;
    S.site = { host, url: tab.url, title: tab.title || host, fromTab: true };
    return true;
  }

  /** Pide al service worker la última pestaña web activa (el panel está en su propia pestaña). */
  async function refreshSiteFromTab() {
    const { tab } = await siteTabInfo();
    return applySiteTab(tab);
  }

  /** Host de una URL igual que lo guarda la bóveda (locales con puerto). */
  const hostForUrl = hostFromUrl;

  function decorateSite() {
    if (!S.site || !S.site.host) return;
    S.site.entries = S.entries.filter((e) => (e.type || 'password') === 'password' && e.host === S.site.host);
  }

  /** Marca débiles/reutilizadas igual que el popup (a partir de lo que devuelve vp:list). */
  function markIssues() {
    const list = S.entries;
    const counts = new Map();
    for (const e of list) {
      if ((e.type || 'password') !== 'password') { e.weak = false; e.reused = false; continue; }
      if (e.password !== undefined) {
        e.weak = scorePassword(e.password) <= 2;
        counts.set(e.password, (counts.get(e.password) || 0) + 1);
      }
    }
    for (const e of list) {
      if ((e.type || 'password') !== 'password') continue;
      if (e.password !== undefined) e.reused = (counts.get(e.password) || 0) > 1;
    }
  }

  function siteIconHtml(entry) {
    const h = entry.host || entry.url || entry.title || '?';
    const base = baseName(h) || h;
    const tone = (SPECIAL_TONES[base] && SPECIAL_TONES[base][0]) || siteTone(h);
    const letter = (SPECIAL_TONES[base] && SPECIAL_TONES[base][1]) || siteLetter(h);
    const fav = entry.favicon && /^data:image\//.test(entry.favicon) ? entry.favicon : '';
    return `<span class="site-icon" style="--tone:${esc(tone)}">${fav ? `<img src="${esc(fav)}" alt="" data-fallback="${esc(letter)}">` : esc(letter)}</span>`;
  }
  function wireSiteIcons(root) {
    root.querySelectorAll('.site-icon img[data-fallback]').forEach((img) => {
      img.addEventListener('error', () => { const p = img.parentElement; if (p) p.textContent = img.dataset.fallback || '?'; }, { once: true });
    });
  }

  function typeIconHtml(e) {
    const type = e.type || 'password';
    if (type === 'password') return siteIconHtml(e);
    const info = entryTypeInfo(type);
    return `<span class="site-icon type-icon type-${esc(type)}" aria-hidden="true">${AppIcon(info.icon, { size: 'nav' })}</span>`;
  }
  function typeBadge(type) {
    const info = entryTypeInfo(type);
    return `<span class="type-badge t-${esc(type)}">${esc(info.label)}</span>`;
  }
  function cardExpiry(e) {
    if (!e.expMonth && !e.expYear) return '';
    return [e.expMonth ? String(e.expMonth).padStart(2, '0') : '??', e.expYear || '????'].join('/');
  }
  /** Resumen corto y sin secretos sensibles de un elemento (para filas y listas). */
  function entrySummary(e) {
    const type = e.type || 'password';
    if (type === 'password') return e.username || '';
    if (type === 'passkey') return [e.username, e.rpId || e.host].filter(Boolean).join(' · ') || 'Passkey';
    if (type === 'note') return String(e.notes || '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Nota vacía';
    if (type === 'card') {
      const last = String(e.cardNumber || e.cardLast4 || '').slice(-4);
      return [e.cardholder, [e.cardBrand, last ? '•••• ' + last : ''].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || 'Tarjeta';
    }
    if (type === 'contact') return [e.contactName, e.email, e.phone, e.company].filter(Boolean).join(' · ') || 'Contacto';
    if (type === 'document') return [e.documentType, e.documentNumber ? maskDocument(e.documentNumber) : '', e.documentHolder, e.fileName].filter(Boolean).join(' · ') || 'Documento';
    return '';
  }
  function entrySearchText(e) {
    return [e.title, e.username, e.host, e.notes, e.folder, e.url, e.email, e.phone, e.contactName, e.company, e.address,
      e.cardholder, String(e.cardNumber || '').slice(-4), e.cardBrand, e.documentType, e.documentNumber, e.documentHolder,
      e.documentIssuer, e.fileName, e.rpId, e.credentialId].map((v) => String(v == null ? '' : v).toLowerCase()).join('\n');
  }

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */
  function render() {
    destroyVerifiers();
    let html = '';
    if (S.screen === 'loading') html = `<div style="min-height:100vh;display:grid;place-items:center">${MARK_SVG}</div>`;
    else if (S.screen === 'gate') html = renderGate();
    else html = renderApp();
    app.innerHTML = html;
    hydrateIcons(app);
    if (S.screen === 'gate') wireGate(); else wireApp();
    wireSiteIcons(app);
    if (S.screen === 'app' && S.view === 'security') setTimeout(() => { verifyIntegrity(); }, 0);
  }

  /* ------------------------------ gate ----------------------------- */
  function renderGate() {
    const g = S.gate;
    let form = '';
    if (g.mode === 'choose') {
      form = `<h1>¿Ya tienes cuenta?</h1>
        <p class="lead">Si ya usabas AsyncVault, inicia sesión con tu correo y la contraseña de tu cuenta. Te enviaremos un código de 6 dígitos al correo y, cuando confirmes el acceso, te pediremos tu contraseña maestra para abrir tu bóveda cifrada. Si empiezas de cero, crea una cuenta nueva: te enviaremos un código de 6 dígitos al correo para verificarla.</p>
        <div class="gate-choice">
          <button class="btn btn-primary btn-lg" type="button" data-act="gate-choose-signin">${AppIcon('cloud', { size: 'action' })} Ya tengo cuenta</button>
          <button class="btn btn-outline btn-lg" type="button" data-act="gate-choose-create">${AppIcon('plus', { size: 'action' })} Crear cuenta nueva</button>
        </div>`;
    } else if (g.mode === 'setup') {
      if (g.step === 1) {
        form = `<button class="btn btn-ghost btn-sm back-link" type="button" data-act="gate-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button>
          <div class="gate-steps"><span class="on"></span><span></span><span></span></div>
          <h1>Tu bóveda empieza aquí</h1>
          <p class="lead">AsyncVault cifra tus contraseñas en tu dispositivo y las guarda en tu cuenta AsyncVault a través de su API. Cuéntanos cómo llamarte (puedes dejarlo en blanco).</p>
          ${g.notice ? `<div class="lock-tip" style="margin-bottom:14px">${AppIcon('circleCheck', { size: 'action' })}<span>${esc(g.notice)}</span></div>` : ''}
          <form id="gate-form">
            <input class="input" id="gate-name" name="name" autocomplete="name" placeholder="Tu nombre (opcional)" value="${esc(g.name)}" maxlength="60" autofocus>
            <input class="input" id="gate-email" name="email" type="email" autocomplete="email" placeholder="tu@correo.com (opcional)" value="${esc(g.email)}" maxlength="120">
            <div class="lock-error" id="gate-error" role="alert"></div>
            <button class="btn btn-primary btn-lg" type="submit">Continuar ${AppIcon('arrowRight', { size: 'action' })}</button>
          </form>`;
      } else if (g.step === 2) {
        form = `<div class="gate-steps"><span class="on"></span><span class="on"></span><span></span></div>
          <h1>Elige tu contraseña maestra</h1>
          <p class="lead">Es la llave de todas las demás. Elígela larga y que solo tú conozcas: no hay forma de recuperarla.</p>
          <form id="gate-form">
            <div class="input-wrap">
              <input class="input" id="gate-pass" type="password" autocomplete="new-password" placeholder="Mínimo 10 caracteres" autofocus>
              <button class="icon-btn input-reveal" type="button" data-act="gate-reveal" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
            </div>
            <div class="strength" id="gate-strength" data-score="0"><div class="strength-bars"><i></i><i></i><i></i><i></i></div><span class="strength-label">Muy corta</span></div>
            <input class="input" id="gate-hint" autocomplete="off" placeholder="Pista para ti (opcional)" value="${esc(g.hintInput)}" maxlength="80">
            <div class="lock-error" id="gate-error" role="alert"></div>
            <div class="row"><button class="btn btn-ghost" type="button" data-act="gate-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button><button class="btn btn-primary btn-lg grow" type="submit">Continuar ${AppIcon('arrowRight', { size: 'action' })}</button></div>
          </form>`;
      } else {
        form = `<div class="gate-steps"><span class="on"></span><span class="on"></span><span class="on"></span></div>
          <h1>Repite la contraseña maestra</h1>
          <p class="lead">Una última vez para asegurarnos de que no hay erratas. Tu contraseña maestra no se guarda ni se envía a ningún servidor.</p>
          <form id="gate-form">
            <div class="input-wrap">
              <input class="input" id="gate-pass2" type="password" autocomplete="new-password" placeholder="Escríbela de nuevo" autofocus>
              <button class="icon-btn input-reveal" type="button" data-act="gate-reveal" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
            </div>
            <div class="lock-error" id="gate-error" role="alert"></div>
            <div class="row"><button class="btn btn-ghost" type="button" data-act="gate-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button><button class="btn btn-primary btn-lg grow" type="submit">${AppIcon('shieldCheck', { size: 'action' })} Crear bóveda</button></div>
          </form>`;
      }
    } else if (g.mode === 'recover') {
      const sent = !!g.recoverMsg;
      form = `<h1>Recupera tu cuenta</h1>
        <p class="lead">Escribe el correo de tu cuenta y te enviaremos una clave provisoria para iniciar sesión. La contraseña maestra de tu bóveda no cambia: sigue siendo solo tuya y se pide después de entrar.</p>
        ${sent ? `<div class="setup-notice" role="status">${AppIcon('circleCheck', { size: 'action' })}<span>${esc(g.recoverMsg)} Revisa tu correo, vuelve a iniciar sesión con esa clave y cámbiala por una propia.</span></div>` : ''}
        ${g.recoverDev ? `<div class="setup-notice" role="status">${AppIcon('info', { size: 'action' })}<span>Modo desarrollo: tu clave provisoria es <strong>${esc(g.recoverDev)}</strong></span></div>` : ''}
        <form id="gate-form">
          <input class="input" id="gate-recover-email" type="email" placeholder="Correo de tu cuenta" value="${esc(g.recoverEmail || g.cloudEmail || '')}" autocomplete="email" maxlength="255" ${sent ? 'disabled' : 'autofocus'}>
          <div class="lock-error" id="gate-error" role="alert">${g.error ? `${AppIcon('triangleAlert', { size: 'action' })}<span>${esc(g.error)}</span>` : ''}</div>
          <div class="row"><button class="btn btn-ghost" type="button" data-act="gate-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button>${sent
            ? `<button class="btn btn-primary btn-lg grow" type="button" data-act="gate-recover-login">${AppIcon('cloud', { size: 'action' })} Iniciar sesión con la clave</button>`
            : `<button class="btn btn-primary btn-lg grow" type="submit">${AppIcon('cloud', { size: 'action' })} Enviar clave provisoria</button>`}</div>
        </form>`;
    } else if (g.cloudVerify) {
      const v = g.cloudVerify;
      form = `<h1>Verifica tu correo</h1>
        <p class="lead">Enviamos un código de 6 dígitos a <strong>${esc(v.email)}</strong>. Escríbelo para ${v.purpose === 'register' ? 'activar tu cuenta' : 'terminar de iniciar sesión'}.</p>
        ${v.devCode ? `<div class="setup-notice" role="status">${AppIcon('circleCheck', { size: 'action' })}<span>Modo desarrollo: tu código es <strong>${esc(v.devCode)}</strong></span></div>` : ''}
        <form id="gate-form">
          <div id="gate-cloud-code"></div>
          <div class="lock-error" id="gate-error" role="alert"></div>
          <div class="row"><button class="btn btn-ghost" type="button" data-act="gate-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button><button class="btn btn-primary btn-lg grow" type="submit">${AppIcon('shieldCheck', { size: 'action' })} Verificar</button></div>
        </form>
        <button class="btn btn-ghost btn-sm" type="button" data-act="gate-cloud-resend" style="margin-top:10px">Reenviar código</button>`;
    } else if (g.mode === 'signup') {
      form = `<h1>Crea tu cuenta</h1>
        <p class="lead">Te enviaremos un código de 6 dígitos al correo para verificarlo. Después eliges la contraseña maestra de tu bóveda.</p>
        <form id="gate-form">
          <input class="input" id="gate-signup-name" autocomplete="name" placeholder="Tu nombre (opcional)" value="${esc(g.name || '')}" maxlength="60" autofocus>
          <input class="input" id="gate-signup-email" type="email" autocomplete="email" placeholder="tu@correo.com" value="${esc(g.cloudEmail || '')}" maxlength="120">
          <div class="input-wrap">
            <input class="input" id="gate-signup-password" type="password" autocomplete="new-password" placeholder="Contraseña de la cuenta (mín. 8)">
            <button class="icon-btn input-reveal" type="button" data-act="gate-reveal" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
          </div>
          <div class="lock-error" id="gate-error" role="alert">${g.error ? `${AppIcon('triangleAlert', { size: 'action' })}<span>${esc(g.error)}</span>` : ''}</div>
          <div class="row"><button class="btn btn-ghost" type="button" data-act="gate-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button><button class="btn btn-primary btn-lg grow" type="submit">${AppIcon('cloud', { size: 'action' })} Crear cuenta</button></div>
        </form>`;
    } else if (g.mode === 'cloud') {
      {
        form = `<h1>Inicia sesión en AsyncVault</h1>
          <p class="lead">Accede a tu bóveda cifrada desde cualquier dispositivo. Te enviaremos un código de 6 dígitos al correo para confirmar el acceso. Cuando lo verifiques, te pediremos tu contraseña maestra para abrir la bóveda; nunca se envía al servidor.</p>
          <form id="gate-form">
            <input class="input" id="gate-cloud-email" type="email" placeholder="Correo de tu cuenta" value="${esc(g.cloudEmail || '')}" autocomplete="username" autofocus>
            <div class="input-wrap">
              <input class="input" id="gate-cloud-password" type="password" placeholder="Contraseña de la cuenta (no la maestra)" autocomplete="current-password">
              <button class="icon-btn input-reveal" type="button" data-act="gate-reveal" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
            </div>
            <div class="lock-error" id="gate-error" role="alert">${g.error ? `${AppIcon('triangleAlert', { size: 'action' })}<span>${esc(g.error)}</span>` : ''}</div>
            <div class="row"><button class="btn btn-ghost" type="button" data-act="gate-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button><button class="btn btn-primary btn-lg grow" type="submit">${AppIcon('cloud', { size: 'action' })} Entrar</button></div>
          </form>
          <button class="btn btn-ghost btn-sm" type="button" data-act="gate-forgot" style="margin-top:10px;align-self:flex-start">¿Olvidaste tu contraseña de la cuenta?</button>`;
      }
    } else if (g.mode === 'cloud-unlock') {
      form = `<h1>Desbloquea tu bóveda</h1>
        <p class="lead">Tu cuenta está confirmada. Escribe tu contraseña maestra para descifrar tu bóveda en este dispositivo.</p>
        <form id="gate-form">
          <div class="input-wrap">
            <input class="input" id="gate-master" type="password" autocomplete="current-password" placeholder="Contraseña maestra" autofocus>
            <button class="icon-btn input-reveal" type="button" data-act="gate-reveal" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
          </div>
          <div class="lock-error" id="gate-error" role="alert">${g.error ? `${AppIcon('triangleAlert', { size: 'action' })}<span>${esc(g.error)}</span>` : ''}</div>
          <div class="row"><button class="btn btn-ghost" type="button" data-act="gate-back">${AppIcon('arrowLeft', { size: 'action' })} Atrás</button><button class="btn btn-primary btn-lg grow" type="submit" id="gate-submit">${AppIcon('lockOpen', { size: 'action' })} Desbloquear</button></div>
        </form>
        <div class="lock-tip hidden" id="gate-hint">${AppIcon('info', { size: 'action' })}<span>${esc(g.hint)}</span></div>`;
    } else {
      form = `<h1>Desbloquea tu bóveda</h1>
        <p class="lead">Introduce tu contraseña maestra para ver y gestionar tus contraseñas.</p>
        <form id="gate-form">
          <div class="input-wrap">
            <input class="input" id="gate-pass" type="password" autocomplete="current-password" placeholder="Contraseña maestra" autofocus>
            <button class="icon-btn input-reveal" type="button" data-act="gate-reveal" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button>
          </div>
          <label class="toggle-row" style="width:100%" title="No bloquear la bóveda por inactividad ni al reabrir el navegador"><span>Mantener sesión iniciada</span><input class="toggle" id="gate-keep-session" type="checkbox" ${S.settings.keepSignedIn ? 'checked' : ''}></label>
          <button class="btn btn-primary btn-lg" type="submit" id="gate-submit">${AppIcon('lockOpen', { size: 'action' })} Desbloquear</button>
        </form>
        <div class="lock-error" id="gate-error" role="alert">${g.error ? `${AppIcon('triangleAlert', { size: 'action' })}<span>${esc(g.error)}</span>` : ''}</div>
        <div class="gate-foot">
          <div class="lock-tip hidden" id="gate-hint">${AppIcon('info', { size: 'action' })}<span>${esc(g.hint)}</span></div>
          <div class="lock-tip">${AppIcon('lockKeyhole', { size: 'action' })}<span>Ni el servidor ni el desarrollador pueden leer tu bóveda: tu contraseña maestra y la clave combinada se quedan en tu dispositivo.</span></div>
          <details class="gate-security">
            <summary>${AppIcon('shieldCheck', { size: 'action' })} ¿Quién puede ver mis claves y tarjetas?</summary>
            <div class="gate-security-body">
              <p><b>Solo tú.</b> Todo se cifra con AES-256-GCM en tu dispositivo antes de enviarse a tu cuenta AsyncVault. La contraseña maestra no se guarda ni se envía al servidor, y no hay analítica, anuncios ni rastreadores de terceros.</p>
              <p>AsyncVault guarda la bóveda cifrada a través de la API de tu cuenta. El servidor custodia también una segunda llave aleatoria por bóveda que se combina con la derivada de tu contraseña maestra en tu dispositivo; sin la maestra, ni el servidor ni el desarrollador pueden leer tus contraseñas, tarjetas o notas.</p>
              <p class="muted">Límites: si olvidas la contraseña maestra no hay recuperación; la pista se guarda sin cifrar; una copia exportada va en claro; y un dispositivo desbloqueado o comprometido puede ver lo que muestra. Más detalles en <b>Seguridad</b> dentro de la bóveda.</p>
            </div>
          </details>
          <button class="btn btn-ghost btn-sm" type="button" data-act="gate-cloud-mode">${AppIcon('cloud', { size: 'action' })} ¿Otro dispositivo? Inicia sesión en AsyncVault</button>
        </div>`;
    }
    return `<div class="gate">
      <aside class="gate-art" aria-hidden="true">
        <div class="brand">${MARK_SVG}<span class="brand-name">AsyncVault</span></div>
        <div class="ring"></div>
        <div class="big-key">${MARK_SVG}</div>
        <div class="gate-quote">
          <h2>Una contraseña distinta para cada web. Y todas bajo una sola llave.</h2>
          <p>Guarda tus credenciales, rellénalas con un clic y comprueba al instante qué contraseña usas en cada sitio.</p>
          <div class="gate-points">
            <span>${AppIcon('lockKeyhole', { size: 'action' })} AES-256</span>
            <span>${AppIcon('fingerprint', { size: 'action' })} PBKDF2 + HKDF · 2 llaves</span>
            <span>${AppIcon('shieldCheck', { size: 'action' })} Solo tú puedes leerla</span>
            <span>${AppIcon('eyeOff', { size: 'action' })} El servidor solo ve datos cifrados</span>
          </div>
        </div>
      </aside>
      <section class="gate-form">
        <div class="gate-card">
          <div class="brand">${MARK_SVG}<span class="brand-name">AsyncVault</span></div>
          ${form}
        </div>
      </section>
    </div>`;
  }

  function wireGate() {
    const g = S.gate;
    const chooseSignin = app.querySelector('[data-act="gate-choose-signin"]');
    if (chooseSignin) chooseSignin.addEventListener('click', () => { g.mode = 'cloud'; g.from = 'choose'; g.error = ''; loadCloud().then(() => render()); });
    const chooseCreate = app.querySelector('[data-act="gate-choose-create"]');
    if (chooseCreate) chooseCreate.addEventListener('click', () => { g.mode = 'signup'; g.error = ''; g.busy = false; render(); });
    if (g.mode === 'choose') return;
    const form = app.querySelector('#gate-form');
    if (form) form.querySelectorAll('input[type="email"]').forEach((el) => window.VP.attachEmailSuggest(el));
    const errEl = app.querySelector('#gate-error');
    const keepGate = app.querySelector('#gate-keep-session');
    if (keepGate) keepGate.addEventListener('change', async () => {
      const wanted = keepGate.checked;
      const r = await api({ type: 'vp:save-settings', patch: { keepSignedIn: wanted } });
      if (r && r.ok) S.settings = r.settings;
      else { keepGate.checked = !wanted; toast((r && r.error) || 'No se pudo guardar el ajuste', 'err'); }
    });
    const setErr = (msg) => { if (errEl) errEl.innerHTML = msg ? `${AppIcon('triangleAlert', { size: 'action' })}<span>${esc(msg)}</span>` : ''; };
    app.querySelectorAll('[data-act="gate-reveal"]').forEach((reveal) => reveal.addEventListener('click', () => {
      const input = reveal.previousElementSibling;
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      reveal.innerHTML = AppIcon(show ? 'eyeOff' : 'eye', { size: 'action' });
      reveal.title = show ? 'Ocultar contraseña' : 'Mostrar contraseña';
      reveal.setAttribute('aria-label', reveal.title);
    }));
    const forgot = app.querySelector('[data-act="gate-forgot"]');
    if (forgot) forgot.addEventListener('click', () => {
      g.recoverEmail = ((app.querySelector('#gate-cloud-email') || {}).value || g.cloudEmail || '').trim();
      g.pass = '';
      g.mode = 'recover'; g.error = ''; g.busy = false; g.recoverMsg = ''; g.recoverDev = '';
      render();
      setTimeout(() => { const el = document.getElementById('gate-recover-email'); if (el) el.focus(); }, 0);
    });
    const recoverLogin = app.querySelector('[data-act="gate-recover-login"]');
    if (recoverLogin) recoverLogin.addEventListener('click', () => {
      g.mode = 'cloud'; g.error = ''; g.recoverMsg = ''; g.recoverDev = ''; g.busy = false; g.pass = '';
      render();
    });
    const resendGate = app.querySelector('[data-act="gate-cloud-resend"]');
    const finishCloud = async (email) => {
      const pulled = await api({ type: 'vp:cloud-link' });
      await loadCloud();
      const provisional = !!(S.cloud.user && S.cloud.user.password_provisional);
      g.busy = false;
      if (!pulled || !pulled.ok) {
        g.error = (pulled && pulled.error) || 'No se pudo acceder a tu bóveda.';
        render();
        return;
      }
      if (pulled.empty) {
        g.mode = 'setup'; g.step = 1; g.email = email; g.busy = false; g.error = ''; g.pass = '';
        g.notice = 'Sesión iniciada. Crea tu bóveda para sincronizarla con tu cuenta.';
        render();
        return;
      }
      // La cuenta ya está validada (contraseña + código). Recién ahora pedimos
      // la contraseña maestra para descifrar la bóveda traída de la API.
      g.mode = 'cloud-unlock'; g.cloudEmail = email; g.provisional = provisional;
      g.error = ''; g.pass = ''; g.cooldownUntil = 0;
      render();
      setTimeout(() => loadHint(), 0);
    };
    const gateCodeMount = app.querySelector('#gate-cloud-code');
    if (gateCodeMount && g.cloudVerify) {
      const v = g.cloudVerify;
      const verifyBtn = form ? form.querySelector('button[type="submit"]') : null;
      gateVerify = window.VP.createCodeVerify(gateCodeMount, {
        autofocus: true,
        ariaLabel: 'Código de verificación de 6 dígitos',
        onValidate: async (code) => {
          g.error = ''; setErr('');
          const r = await api({ type: v.purpose === 'register' ? 'vp:cloud-register-verify' : 'vp:cloud-login-verify', email: v.email, code });
          if (r && r.ok) return { status: 'ok' };
          return window.VP.classifyVerifyError(r);
        },
        onSuccess: async () => {
          if (v.purpose === 'register') {
            g.cloudVerify = null;
            g.busy = false;
            g.mode = 'setup'; g.step = 2;
            g.name = v.name || g.name || '';
            g.email = v.email || g.email || '';
            g.pass = ''; g.hintInput = ''; g.error = ''; g.notice = '';
            toast('Cuenta verificada. Elige tu contraseña maestra');
            render();
            return;
          }
          g.cloudVerify = null;
          g.busy = false;
          await finishCloud(v.email || g.cloudEmail || '');
        },
        onStateChange: (state) => {
          const busy = state === 'validating' || state === 'success' || state === 'error';
          if (verifyBtn) {
            verifyBtn.disabled = busy;
            verifyBtn.innerHTML = state === 'validating' ? 'Verificando…' : `${AppIcon('shieldCheck', { size: 'action' })} Verificar`;
          }
          if (resendGate) resendGate.disabled = busy;
        },
      });
      if (gateVerify) gateVerify.input.id = 'gate-cloud-code-input';
    }
    if (resendGate) resendGate.addEventListener('click', async () => {
      const v = g.cloudVerify;
      if (!v || (gateVerify && gateVerify.isBusy())) return;
      resendGate.disabled = true; resendGate.textContent = 'Reenviando…';
      const r = await api({ type: v.purpose === 'register' ? 'vp:cloud-register' : 'vp:cloud-login', email: v.email, password: v.password, name: v.name || '' });
      resendGate.disabled = false; resendGate.textContent = 'Reenviar código';
      if (!r || !r.ok) { setErr((r && r.error) || 'No se pudo reenviar el código.'); return; }
      v.devCode = r.devCode || '';
      g.error = '';
      toast('Te reenviamos el código');
      render();
    });
    const back = app.querySelector('[data-act="gate-back"]');
    if (back) back.addEventListener('click', () => {
      if (g.cloudVerify) {
        const v = g.cloudVerify;
        g.cloudVerify = null; g.error = ''; g.busy = false;
        if (v.purpose === 'register') {
          g.mode = 'signup';
          g.cloudEmail = v.email || g.cloudEmail || '';
          g.name = v.name || g.name || '';
        } else {
          g.mode = 'cloud';
        }
        render(); return;
      }
      if (g.mode === 'signup') { g.mode = 'choose'; g.error = ''; render(); return; }
      if (g.mode === 'cloud-unlock') {
        g.busy = true;
        api({ type: 'vp:cloud-logout' }).then(() => {
          g.busy = false; g.mode = 'choose'; g.error = ''; g.pass = ''; g.provisional = false; g.cloudVerify = null;
          loadCloud().then(() => render());
        });
        return;
      }
      if (g.mode === 'recover') { g.mode = 'cloud'; g.error = ''; g.recoverMsg = ''; g.recoverDev = ''; g.pass = ''; render(); return; }
      if (g.mode === 'cloud') { g.mode = g.from === 'choose' ? 'choose' : 'lock'; g.error = ''; g.pass = ''; render(); return; }
      if (g.mode === 'setup' && g.step === 1) { g.mode = 'choose'; g.error = ''; render(); return; }
      if (g.step === 2) { g.pass = app.querySelector('#gate-pass')?.value || ''; g.hintInput = app.querySelector('#gate-hint')?.value || ''; }
      g.step -= 1; g.error = ''; render();
    });
    const cloudMode = app.querySelector('[data-act="gate-cloud-mode"]');
    if (cloudMode) cloudMode.addEventListener('click', () => { g.mode = 'cloud'; g.from = 'lock'; g.error = ''; loadCloud().then(() => render()); });
    if (g.mode === 'lock' || g.mode === 'cloud-unlock') loadHint();
    const pass = app.querySelector('#gate-pass');
    if (g.mode === 'setup' && g.step === 2 && pass) pass.addEventListener('input', () => {
      const sc = pass.value ? scorePassword(pass.value) : 0;
      const st = app.querySelector('#gate-strength');
      if (st) { st.dataset.score = String(sc); st.querySelector('.strength-label').textContent = pass.value ? scoreLabel[sc] : 'Muy corta'; }
    });
    if ((g.mode === 'lock' || g.mode === 'cloud-unlock') && g.cooldownUntil > Date.now()) startCooldown();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (g.cloudVerify) {
        if (gateVerify) gateVerify.submit();
        return;
      }
      if (g.mode === 'recover') {
        if (g.busy) return;
        const emailInput = app.querySelector('#gate-recover-email');
        const email = ((emailInput && emailInput.value) || '').trim();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setErr('Escribe un correo válido.'); if (emailInput) emailInput.focus(); return; }
        const btn = form.querySelector('button[type="submit"]');
        g.busy = true; if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
        const r = await api({ type: 'vp:cloud-recover', email });
        g.busy = false;
        if (!r || !r.ok) {
          if (btn) { btn.disabled = false; btn.innerHTML = `${AppIcon('cloud', { size: 'action' })} Enviar clave provisoria`; }
          setErr((r && r.error) || 'No se pudo enviar la clave provisoria.');
          return;
        }
        g.recoverEmail = email;
        g.recoverMsg = r.message || 'Si el correo tiene una cuenta, enviamos una clave provisoria.';
        g.recoverDev = r.devPassword || '';
        g.error = '';
        render();
        return;
      }
      if (g.busy || g.cooldownUntil > Date.now()) return;
      if (g.mode === 'signup') {
        const btn = form.querySelector('button[type="submit"]');
        const name = (app.querySelector('#gate-signup-name')?.value || '').trim();
        const email = (app.querySelector('#gate-signup-email')?.value || '').trim();
        const password = app.querySelector('#gate-signup-password')?.value || '';
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setErr('Escribe un correo válido.'); return; }
        if (password.length < 8) { setErr('La contraseña de la cuenta debe tener al menos 8 caracteres.'); return; }
        g.name = name; g.cloudEmail = email; g.error = '';
        g.busy = true; if (btn) { btn.disabled = true; btn.textContent = 'Enviando código…'; }
        const r = await api({ type: 'vp:cloud-register', email, password, name });
        g.busy = false;
        if (!r || !r.ok) {
          if (btn) { btn.disabled = false; btn.innerHTML = `${AppIcon('cloud', { size: 'action' })} Crear cuenta`; }
          setErr((r && r.error) || 'No se pudo crear la cuenta.');
          return;
        }
        if (r.verificationRequired) {
          g.error = '';
          g.cloudVerify = { purpose: 'register', email: r.email || email, password, name, devCode: r.devCode || '' };
          render();
          toast('Te enviamos un código de 6 dígitos a tu correo');
          return;
        }
        g.mode = 'setup'; g.step = 2; g.email = email; g.error = '';
        render();
        return;
      }
      if (g.mode === 'cloud') {
        const btn = form.querySelector('button[type="submit"]');
        const emailInput = app.querySelector('#gate-cloud-email');
        const passInput = app.querySelector('#gate-cloud-password');
        const email = (emailInput.value || '').trim();
        const password = passInput.value || '';
        if (!email) { setErr('Escribe el correo de tu cuenta.'); emailInput.focus(); return; }
        if (!password) { setErr('Escribe la contraseña de tu cuenta.'); passInput.focus(); return; }
        g.cloudEmail = email;
        g.busy = true; btn.disabled = true; btn.textContent = 'Conectando…';
        const r = await api({ type: 'vp:cloud-login', email, password });
        if (!r || !r.ok) {
          g.busy = false; btn.disabled = false; btn.innerHTML = `${AppIcon('cloud', { size: 'action' })} Entrar`;
          setErr((r && r.error) || 'No se pudo iniciar sesión.');
          return;
        }
        if (r.verificationRequired) {
          g.busy = false; g.cloudEmail = email; g.error = '';
          g.cloudVerify = { purpose: 'login', email: r.email || email, password, devCode: r.devCode || '' };
          render();
          toast('Te enviamos un código de 6 dígitos a tu correo');
          return;
        }
        await finishCloud(email);
        return;
      }
      if (g.mode === 'cloud-unlock') {
        const masterInput = app.querySelector('#gate-master');
        const pw = masterInput ? masterInput.value : '';
        if (!pw) { setErr('Escribe tu contraseña maestra.'); if (masterInput) masterInput.focus(); return; }
        const btn = form.querySelector('button[type="submit"]');
        g.busy = true; if (btn) { btn.disabled = true; btn.textContent = 'Descifrando…'; }
        const res = await api({ type: 'vp:unlock', passphrase: pw });
        g.busy = false;
        if (res && res.ok) {
          const provisional = g.provisional;
          g.pass = ''; g.provisional = false;
          if (provisional) toast('Clave provisoria: cámbiala en Ajustes → Sincronización', 'err', 6000);
          await enterApp();
          return;
        }
        if (res && res.cooldownUntil) {
          g.cooldownUntil = res.cooldownUntil;
          g.error = res.error || 'Demasiados intentos. Espera un momento.';
          render();
          startCooldown();
          return;
        }
        g.error = (res && res.error) || 'Contraseña maestra incorrecta.';
        setErr(g.error);
        if (masterInput) {
          masterInput.value = '';
          masterInput.focus();
          masterInput.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }], { duration: 220, easing: 'ease' });
        }
        if (btn) { btn.disabled = false; btn.innerHTML = `${AppIcon('lockOpen', { size: 'action' })} Desbloquear`; }
        return;
      }
      if (g.mode === 'setup') {
        if (g.step === 1) {
          const email = app.querySelector('#gate-email').value.trim();
          if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setErr('Ese correo no parece válido.'); return; }
          g.name = app.querySelector('#gate-name').value.trim(); g.email = email; g.step = 2; g.error = ''; render(); return;
        }
        if (g.step === 2) {
          const pw = pass.value;
          const sc = pw ? scorePassword(pw) : 0;
          if (pw.length < 10) { setErr('Usa al menos 10 caracteres.'); return; }
          if (sc < 2) { setErr('Esa contraseña maestra es demasiado fácil de adivinar. Prueba con varias palabras o una frase larga.'); return; }
          g.pass = pw; g.hintInput = app.querySelector('#gate-hint').value.trim(); g.step = 3; g.error = ''; render(); return;
        }
        const p2 = app.querySelector('#gate-pass2').value;
        if (p2 !== g.pass) { setErr('Las contraseñas no coinciden.'); app.querySelector('#gate-pass2').focus(); return; }
        g.busy = true; const btn = form.querySelector('button[type="submit"]'); btn.disabled = true; btn.textContent = 'Creando bóveda…';
        const res = await api({ type: 'vp:setup', name: g.name, email: g.email, passphrase: g.pass, hint: g.hintInput });
        g.busy = false;
        if (!res.ok) { setErr(res.error || 'No se pudo crear la bóveda.'); btn.disabled = false; btn.innerHTML = `${AppIcon('shieldCheck', { size: 'action' })} Crear bóveda`; return; }
        g.pass = '';
        toast(res.cloud && res.cloud.synced ? 'Bóveda creada y sincronizada' : 'Bóveda creada');
        await enterApp();
        return;
      }
      // desbloqueo
      const pw = pass.value;
      if (!pw) { setErr('Escribe tu contraseña maestra.'); pass.focus(); return; }
      g.busy = true; const btn = form.querySelector('button[type="submit"]'); btn.disabled = true; btn.textContent = 'Descifrando…';
      const res = await api({ type: 'vp:unlock', passphrase: pw });
      g.busy = false;
      if (res.ok) { await enterApp(); return; }
      if (res.cooldownUntil) { g.cooldownUntil = res.cooldownUntil; g.error = res.error; render(); startCooldown(); return; }
      g.error = res.error || 'Contraseña maestra incorrecta.';
      setErr(g.error); pass.value = ''; pass.focus();
      btn.disabled = false; btn.innerHTML = `${AppIcon('lockOpen', { size: 'action' })} Desbloquear`;
      pass.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }], { duration: 220, easing: 'ease' });
      loadHint();
    });
  }
  function startCooldown() {
    stopCooldown();
    cooldownTimer = setInterval(() => {
      if (S.screen !== 'gate' || (S.gate.mode !== 'lock' && S.gate.mode !== 'cloud-unlock')) { stopCooldown(); return; }
      const left = Math.ceil((S.gate.cooldownUntil - Date.now()) / 1000);
      const btn = document.getElementById('gate-submit');
      if (left <= 0) { stopCooldown(); S.gate.cooldownUntil = 0; S.gate.error = ''; render(); return; }
      if (btn) { btn.disabled = true; btn.textContent = `Demasiados intentos · espera ${left} s`; }
    }, 500);
  }

  /* ------------------------------ shell ---------------------------- */
  function renderApp() {
    decorateSite();
    const meta = S.meta || {};
    const displayName = meta.name || (meta.email ? meta.email.split('@')[0] : 'Tu cuenta');
    const initial = (displayName || 'V').trim().charAt(0).toUpperCase();
    const folders = S.stats.folders || [];
    const total = S.stats.total || 0;
    const byType = S.stats.byType || {};
    const trashCount = S.stats.trash || 0;

    const navBtn = (view, ic, label, count, extra = '') => `<button class="nav-item ${S.view === view && !extra ? 'active' : ''}" data-act="nav" data-view="${view}">${AppIcon(ic, { size: 'nav' })} ${label}${count !== undefined ? `<span class="count">${count}</span>` : ''}</button>`;
    const navType = (t) => {
      const info = entryTypeInfo(t);
      const active = S.view === 'passwords' && S.category === 'type:' + t;
      return `<button class="nav-item nav-sub ${active ? 'active' : ''}" data-act="nav-cat" data-cat="type:${t}">${AppIcon(info.icon, { size: 'nav' })} <span class="truncate">${esc(info.plural)}</span><span class="count">${byType[t] || 0}</span></button>`;
    };

    let content = '';
    if (S.view === 'home') content = viewHome();
    else if (S.view === 'passwords') content = viewPasswords();
    else if (S.view === 'folder') content = viewPasswords(S.folder);
    else if (S.view === 'generator') content = viewGenerator();
    else if (S.view === 'settings') content = viewSettings();
    else if (S.view === 'history') content = viewHistory();
    else if (S.view === 'trash') content = viewTrash();
    else if (S.view === 'security') content = viewSecurity();
    else content = viewHome();

    const searchCat = S.view === 'passwords' || S.view === 'folder' ? S.category : 'all';
    return `<div class="shell">
      <aside class="side">
        <div class="brand">${MARK_SVG}<span class="brand-name">AsyncVault</span></div>
        <div class="side-search">${AppIcon('search', { size: 'action' })}<input id="side-search" placeholder="Buscar" value="${esc(S.query)}" autocomplete="off" spellcheck="false" aria-label="Buscar en la bóveda"><span class="kbd">/</span></div>
        <nav class="nav" aria-label="Secciones">
          ${navBtn('home', 'house', 'Inicio')}
          <button class="nav-item ${S.view === 'passwords' && searchCat === 'all' ? 'active' : ''}" data-act="nav" data-view="passwords">${AppIcon('layoutGrid', { size: 'nav' })} Todos los elementos<span class="count">${total}</span></button>
          <div class="nav-sec"><span>Tipos</span></div>
          ${ENTRY_TYPES.map(navType).join('')}
          <div class="nav-sec"><span>Filtros</span></div>
          <button class="nav-item ${S.view === 'passwords' && S.category === 'favorites' ? 'active' : ''}" data-act="nav-cat" data-cat="favorites">${AppIcon('star', { size: 'nav' })} Favoritos<span class="count">${S.stats.favorites || 0}</span></button>
          <button class="nav-item ${S.view === 'passwords' && S.category === 'weak' ? 'active' : ''}" data-act="nav-cat" data-cat="weak">${AppIcon('triangleAlert', { size: 'nav' })} Débiles${S.health.weak ? '<span class="pin" title="Requieren atención"></span>' : `<span class="count">${S.health.weak}</span>`}</button>
          <button class="nav-item ${S.view === 'passwords' && S.category === 'reused' ? 'active' : ''}" data-act="nav-cat" data-cat="reused">${AppIcon('copy', { size: 'nav' })} Repetidas${S.health.reused ? '<span class="pin"></span>' : `<span class="count">${S.health.reused}</span>`}</button>
          <div class="nav-sec"><span>Carpetas</span><button class="link-btn" data-act="new-folder" title="Crear carpeta">${AppIcon('plus', { size: 'action' })} Nueva</button></div>
          ${folders.length ? folders.map((f) => `<div class="nav-item folder-item ${S.view === 'folder' && S.folder === f ? 'active' : ''}" role="button" tabindex="0" data-act="nav-folder" data-folder="${esc(f)}">${AppIcon('folder', { size: 'nav' })} <span class="truncate" data-i18n-skip>${esc(f)}</span><span class="folder-tools"><span class="count">${S.entries.filter((e) => e.folder === f).length}</span><button class="icon-btn" type="button" data-act="rename-folder" data-name="${esc(f)}" title="Renombrar carpeta" aria-label="Renombrar carpeta ${esc(f)}">${AppIcon('pencil', { size: 'action' })}</button><button class="icon-btn danger" type="button" data-act="delete-folder" data-name="${esc(f)}" title="Eliminar carpeta" aria-label="Eliminar carpeta ${esc(f)}">${AppIcon('trash2', { size: 'action' })}</button></span></div>`).join('') : `<div style="padding:2px 10px 6px;font-size:12px;color:var(--faint);line-height:1.4">Agrupa tus claves, notas, tarjetas… por tema.</div>`}
          <div class="nav-sec"><span>Más</span></div>
          ${navBtn('generator', 'refreshCw', 'Generador')}
          ${navBtn('history', 'history', 'Actividad')}
          <button class="nav-item ${S.view === 'trash' ? 'active' : ''}" data-act="nav" data-view="trash">${AppIcon('trash2', { size: 'nav' })} Papelera<span class="count">${trashCount}</span></button>
          ${navBtn('security', 'shieldCheck', 'Seguridad')}
          ${navBtn('settings', 'settings', 'Ajustes')}
        </nav>
        <div class="side-foot">
          <div class="avatar" title="${esc(displayName)}" data-i18n-skip>${esc(initial)}</div>
          <div class="side-user"><strong data-i18n-skip>${esc(displayName)}</strong><span${meta.email ? ' data-i18n-skip' : ''}>${esc(meta.email || 'Cuenta AsyncVault')}</span></div>
          <button class="icon-btn" data-act="lock" title="Bloquear bóveda" aria-label="Bloquear bóveda">${AppIcon('lockKeyhole', { size: 'action' })}</button>
          <button class="icon-btn" data-act="cloud-logout" title="Cerrar sesión" aria-label="Cerrar sesión">${AppIcon('logOut', { size: 'action' })}</button>
        </div>
      </aside>
      <div class="main">${content}</div>
    </div>`;
  }

  function topbar(title, sub, actions = '') {
    return `<header class="topbar">
      <div><h1${(S.view === 'folder' && S.folder && title === S.folder) ? ' data-i18n-skip' : ''}>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
      <div class="topbar-actions">${actions}</div>
    </header>`;
  }

  /* ------------------------------ inicio --------------------------- */
  /* Sitio actual: misma tarjeta que el hero del popup (inicial/favicon, dominio,
     estado y credencial principal con «Rellenar»). */
  function siteCardHtml() {
    const site = S.site;
    if (!site || !site.host) {
      return `<section class="av-site-card" aria-label="Sitio actual">
        <div class="av-site-top">
          <span class="av-site-icon"><span class="site-icon hero-generic">${AppIcon('globe', { size: 'nav' })}</span></span>
          <div class="av-site-main">
            <div class="av-site-domain">Sitio actual</div>
            <div class="av-site-sub">Abre una web para ver sus credenciales</div>
          </div>
        </div>
      </section>`;
    }
    const entries = site.entries || [];
    const first = entries[0];
    return `<section class="av-site-card" aria-label="Sitio actual">
      <div class="av-site-top">
        <span class="av-site-icon">${entries.length ? siteIconHtml(first) : siteIconHtml({ host: site.host, title: site.title })}</span>
        <div class="av-site-main">
          <div class="av-site-domain" title="${esc(site.url || site.host)}" data-i18n-skip>${esc(site.host)}</div>
          ${entries.length
            ? `<div class="av-site-sub">${entries.length} ${entries.length === 1 ? 'clave guardada' : 'claves guardadas'} · ${(first.username || first.title) ? `<span data-i18n-skip>${esc(first.username || first.title)}</span>` : 'Sin usuario'}</div>`
            : `<div class="av-site-sub">Sin claves para este sitio · <button class="link-btn" type="button" data-act="new-for-site">Guardar una</button></div>`}
        </div>
      </div>
      ${entries.length ? `<div class="av-site-cred">
        ${siteIconHtml(first)}
        <div class="av-site-cred-main">
          <span class="av-site-cred-user">${(first.username || first.title) ? `<span data-i18n-skip>${esc(first.username || first.title)}</span>` : 'Sin usuario'}</span>
          <span class="av-site-cred-meta">${first.lastUsedAt ? `Usada ${timeAgo(first.lastUsedAt)}` : 'Sin usar todavía'}</span>
        </div>
        <button class="av-site-fill" type="button" data-act="fill" data-id="${esc(first.id)}">${AppIcon('textCursorInput', { size: 'action' })} Rellenar</button>
      </div>` : ''}
    </section>`;
  }

  /* Azulejos con contadores (misma lógica que el popup). Cada uno filtra la lista. */
  const TILES = [
    { key: 'all', kind: 'blue', icon: 'layoutGrid', label: 'Todas' },
    { key: 'passwords', kind: 'gray', icon: 'keyRound', label: 'Contraseñas' },
    { key: 'issues', kind: 'red', icon: 'shieldCheck', label: 'Seguridad' },
    { key: 'recent', kind: 'orange', icon: 'history', label: 'Recientes' },
  ];
  function tileCounts() {
    const entries = S.entries;
    const total = entries.length;
    const passwords = entries.filter((e) => (e.type || 'password') === 'password').length;
    const issues = entries.filter((e) => e.weak || e.reused).length;
    const recent = entries.filter((e) => (e.lastUsedAt || e.updatedAt || 0) > Date.now() - 7 * 864e5).length || total;
    return { all: total, passwords, issues, recent };
  }
  function activeTile() {
    if (S.view !== 'passwords' || S.folder !== null || S.query) return '';
    const cat = String(S.category || 'all');
    if (cat === 'all') return 'all';
    if (cat === 'type:password') return 'passwords';
    if (cat === 'issues') return 'issues';
    if (cat === 'recent') return 'recent';
    return '';
  }
  function tilesHtml() {
    const counts = tileCounts();
    const active = activeTile();
    return `<div class="av-tiles av-tiles-4" role="group" aria-label="Categorías">
      ${TILES.map((t) => `<button class="av-tile av-tile-${t.kind}" type="button" data-act="tile" data-tile="${t.key}" aria-pressed="${active === t.key ? 'true' : 'false'}" aria-label="${esc(t.label)}: ${counts[t.key]}">
        <span class="av-tile-top">
          <span class="av-tile-icon">${AppIcon(t.icon, { size: 'action' })}</span>
          <span class="av-tile-count">${counts[t.key]}</span>
        </span>
        <span class="av-tile-name">${esc(t.label)}</span>
      </button>`).join('')}
    </div>`;
  }

  function viewHome() {
    const siteHtml = siteCardHtml();

    const recent = S.entries.slice(0, 5);
    const health = S.health;
    const total = Math.max(1, health.total || 0);
    const strong = Math.max(0, (health.total || 0) - (health.weak || 0));
    const pctStrong = Math.round((strong / total) * 100);
    const pctWeak = Math.round(((health.weak || 0) / total) * 100);
    const reused = S.entries.filter((e) => (e.type || 'password') === 'password' && e.password && S.entries.filter((x) => (x.type || 'password') === 'password' && x.password === e.password).length > 1).length;
    const byType = S.stats.byType || {};
    const typeCount = ENTRY_TYPES.filter((t) => byType[t]).map((t) => { const info = entryTypeInfo(t); return `<span class="chip type-chip t-${esc(t)}">${AppIcon(info.icon, { size: 'action' })} ${esc(info.plural)} · ${byType[t]}</span>`; }).join('');
    const trash = S.stats.trash || 0;

    return `${topbar('Inicio', `Hola${S.meta && S.meta.name ? ', ' + esc(S.meta.name) : ''}. Este es el estado de tu bóveda.`,
      `<button class="btn btn-outline" data-act="new-password">${AppIcon('plus', { size: 'action' })} Nueva contraseña</button>
       <button class="btn btn-primary" data-act="gen-and-add">${AppIcon('wandSparkles', { size: 'action' })} Generar contraseña</button>`)}
    <div class="content">
      <div class="home-top">
        ${siteHtml}
        ${tilesHtml()}
      </div>
      <div class="home-grid">
        <div class="stack">
          <section class="card">
            <div class="card-head"><h2>Recientes</h2><button class="link-btn" data-act="nav" data-view="passwords">Ver todos</button></div>
            <div class="card-pad" style="padding-top:4px">
              ${recent.length ? recent.map((e) => entryRowHtml(e, { fill: true })).join('') : `<div class="empty"><div class="empty-art">${AppIcon('keyRound', { size: 'hero' })}</div><h3>Tu bóveda está vacía</h3><p>Guarda tu primera contraseña, una nota segura, una tarjeta o cualquier otro elemento.</p><button class="btn btn-primary btn-sm" data-act="new">${AppIcon('plus', { size: 'action' })} Añadir elemento</button></div>`}
            </div>
          </section>
          <div class="quick">
            <button data-act="open-gen"><span class="q-ic">${AppIcon('refreshCw', { size: 'heading' })}</span>Generar<small>Crea una contraseña fuerte al instante</small></button>
            <button data-act="new"><span class="q-ic mint">${AppIcon('plus', { size: 'heading' })}</span>Añadir<small>Contraseña, passkey, nota, tarjeta, contacto o documento</small></button>
            <button data-act="nav" data-view="trash"><span class="q-ic violet">${AppIcon('trash2', { size: 'heading' })}</span>Papelera<small>Recupera lo eliminado durante 30 días${trash ? ` · ${trash}` : ''}</small></button>
          </div>
        </div>
        <div class="stack">
          <section class="card stats-card">
            <div class="stats-top">
              <div class="ring-wrap" aria-hidden="true">
                <svg width="78" height="78" viewBox="0 0 78 78"><circle cx="39" cy="39" r="32" fill="none" stroke="var(--line-2)" stroke-width="8"/>
                  <circle cx="39" cy="39" r="32" fill="none" stroke="${pctStrong >= 80 ? 'var(--mint)' : pctStrong >= 50 ? 'var(--amber)' : 'var(--rose)'}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${(2 * Math.PI * 32 * pctStrong) / 100} 999"/></svg>
                <span class="ring-num">${health.total ? pctStrong + '%' : '—'}</span>
              </div>
              <div><strong>Salud de la bóveda</strong><p>${!health.total ? 'Aún no hay contraseñas que analizar.' : health.weak + health.reused === 0 ? 'Todas tus contraseñas se ven bien. Sigue así.' : `Tienes ${health.weak + health.reused} ${health.weak + health.reused === 1 ? 'contraseña que mejorar' : 'contraseñas que mejorar'}.`}</p></div>
            </div>
            <div class="stats-bars">
              <div class="stat-line"><span class="stat-name">Seguras</span><span class="stat-track"><i style="width:${pctStrong}%;background:var(--mint)"></i></span><span class="stat-n">${strong}</span></div>
              <div class="stat-line"><span class="stat-name">Débiles</span><span class="stat-track"><i style="width:${pctWeak}%;background:var(--amber)"></i></span><span class="stat-n">${health.weak || 0}</span></div>
              <div class="stat-line"><span class="stat-name">Repetidas</span><span class="stat-track"><i style="width:${total ? Math.round((reused / total) * 100) : 0}%;background:var(--rose)"></i></span><span class="stat-n">${reused}</span></div>
            </div>
            ${health.weak || health.reused ? `<div class="row" style="margin-top:14px;gap:8px;flex-wrap:wrap">
              ${health.weak ? `<button class="btn btn-soft btn-sm" data-act="nav-cat" data-cat="weak">${AppIcon('triangleAlert', { size: 'action' })} Ver débiles</button>` : ''}
              ${health.reused ? `<button class="btn btn-soft btn-sm" data-act="nav-cat" data-cat="reused">${AppIcon('copy', { size: 'action' })} Ver repetidas</button>` : ''}
            </div>` : ''}
            ${typeCount ? `<div class="type-chips">${typeCount}</div>` : ''}
          </section>
          <section class="card">
            <div class="card-head"><h2>¿Cómo funciona?</h2></div>
            <div class="card-pad" style="display:flex;flex-direction:column;gap:11px;padding-top:8px">
              <div class="row" style="align-items:flex-start"><span class="q-ic" style="width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:var(--blue-50);color:var(--blue);flex:none">${AppIcon('textCursorInput', { size: 'heading' })}</span><p style="color:var(--muted);font-size:13px;line-height:1.5">Entra en una web con inicio de sesión y pulsa en el campo de usuario o contraseña: AsyncVault te dice qué contraseña tienes guardada para ese sitio y la rellena por ti.</p></div>
              <div class="row" style="align-items:flex-start"><span class="q-ic" style="width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:var(--mint-50);color:var(--mint-700);flex:none">${AppIcon('shieldCheck', { size: 'heading' })}</span><p style="color:var(--muted);font-size:13px;line-height:1.5">Guarda contraseñas, passkeys, notas seguras, tarjetas, contactos y documentos. Los elementos que elimines quedan en la papelera 30 días.</p></div>
              <div class="row" style="align-items:flex-start"><span class="q-ic" style="width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:#EEEAFE;color:var(--violet);flex:none">${AppIcon('lockKeyhole', { size: 'heading' })}</span><p style="color:var(--muted);font-size:13px;line-height:1.5">Todo se cifra con AES-256-GCM en tu dispositivo antes de enviarse. La copia cifrada se guarda en tu cuenta AsyncVault a través de su API y se sincroniza entre dispositivos.</p></div>
            </div>
          </section>
        </div>
      </div>
    </div>`;
  }

  function siteCredHtml(e) {
    e = Object.assign({ type: 'password' }, e);
    const revealed = S.revealed.has(e.id);
    const weak = scorePassword(e.password) <= 2;
    return `<div class="site-cred" data-id="${esc(e.id)}">
      ${siteIconHtml(e)}
      <div class="cred-main">
        <span class="cred-user">${(e.username || e.title) ? `<span data-i18n-skip>${esc(e.username || e.title)}</span>` : 'Sin usuario'}</span>
        <span class="cred-meta">${e.lastUsedAt ? `Usada ${timeAgo(e.lastUsedAt)}` : 'Sin usar todavía'}${weak ? ' · <span style="color:var(--rose-700);font-weight:700">contraseña débil</span>' : ''}</span>
      </div>
      <span class="cred-pass ${revealed ? '' : 'masked'}" id="sp-${esc(e.id)}"${revealed ? ' data-i18n-skip' : ''}>${revealed ? esc(e.password || '') : '••••••••'}</span>
      <div class="cred-actions">
        <button class="icon-btn sm" data-act="toggle-reveal" data-id="${esc(e.id)}" title="${revealed ? 'Ocultar contraseña' : 'Mostrar contraseña'}" aria-label="${revealed ? 'Ocultar contraseña' : 'Mostrar contraseña'}">${AppIcon(revealed ? 'eyeOff' : 'eye', { size: 'action' })}</button>
        <button class="icon-btn sm" data-act="copy" data-id="${esc(e.id)}" title="Copiar contraseña" aria-label="Copiar contraseña">${AppIcon('copy', { size: 'action' })}</button>
      </div>
      <button class="btn btn-primary btn-sm" data-act="fill" data-id="${esc(e.id)}">${AppIcon('textCursorInput', { size: 'action' })} Rellenar</button>
    </div>`;
  }

  /* --------------------------- fila reutilizable ------------------- */
  function entryRowHtml(e, opts = {}) {
    const type = e.type || 'password';
    const isPass = type === 'password';
    const info = entryTypeInfo(type);
    const weak = isPass && e.password && scorePassword(e.password) <= 2;
    const title = e.title || (isPass ? baseName(e.host) : '') || info.label;
    let sub;
    const tr = (s) => (window.VPI18N ? window.VPI18N.translateTextValue(s) : s);
    if (isPass) sub = [e.username || tr('Sin usuario'), e.host, e.lastUsedAt ? tr(`usada ${timeAgo(e.lastUsedAt)}`) : null].filter(Boolean).join(' · ');
    else sub = [entrySummary(e), e.folder ? tr(`Carpeta: ${e.folder}`) : null, e.updatedAt ? tr(`editado ${timeAgo(e.updatedAt)}`) : null].filter(Boolean).join(' · ');
    const passHtml = isPass
      ? `<span class="cred-pass ${S.revealed.has(e.id) ? '' : 'masked'}" id="rp-${esc(e.id)}"${S.revealed.has(e.id) ? ' data-i18n-skip' : ''} style="font-family:var(--font-mono);font-size:12.5px;background:var(--line-2);border-radius:7px;padding:3px 8px;max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${S.revealed.has(e.id) ? esc(e.password || '') : '••••••••'}</span>
        <span class="icon-btn sm" data-act="toggle-reveal" data-id="${esc(e.id)}" role="button" tabindex="0" title="${S.revealed.has(e.id) ? 'Ocultar contraseña' : 'Mostrar contraseña'}" aria-label="${S.revealed.has(e.id) ? 'Ocultar contraseña' : 'Mostrar contraseña'}" style="pointer-events:auto">${AppIcon(S.revealed.has(e.id) ? 'eyeOff' : 'eye', { size: 'action' })}</span>`
      : `<span class="type-badge t-${esc(type)}">${esc(info.label)}</span>`;
    return `<div class="entry-row" data-id="${esc(e.id)}" data-type="${esc(type)}">
      <div class="erow" data-act="open-detail" data-id="${esc(e.id)}" role="button" tabindex="0" title="Ver detalle">
        ${typeIconHtml(e)}
        <span class="erow-main">
          <span class="erow-title"><span data-i18n-skip>${esc(title)}</span>${weak ? `<span class="erow-flag" title="Contraseña débil">${AppIcon('triangleAlert', { size: 'action' })}</span>` : ''}</span>
          <span class="erow-sub" data-i18n-skip>${esc(sub)}</span>
        </span>
        ${passHtml}
      </div>
      <div class="row-tools">
        ${opts.fill && isPass ? `<button class="btn btn-soft btn-sm fill-btn" data-act="fill" data-id="${esc(e.id)}" title="Rellenar en la web abierta">${AppIcon('textCursorInput', { size: 'action' })} Rellenar</button>` : ''}
        ${isPass ? `<button class="icon-btn sm" data-act="copy" data-id="${esc(e.id)}" title="Copiar contraseña" aria-label="Copiar contraseña">${AppIcon('copy', { size: 'action' })}</button>` : ''}
        <button class="icon-btn sm star ${e.favorite ? 'on' : ''}" data-act="favorite" data-id="${esc(e.id)}" title="${e.favorite ? 'Quitar de favoritos' : 'Marcar como favorito'}" aria-label="${e.favorite ? 'Quitar de favoritos' : 'Marcar como favorito'}" aria-pressed="${e.favorite ? 'true' : 'false'}">${AppIcon('star', { size: 'action' })}</button>
        <button class="icon-btn sm" data-act="open-detail" data-id="${esc(e.id)}" title="Ver y editar" aria-label="Ver y editar">${AppIcon('pencil', { size: 'action' })}</button>
        <button class="icon-btn sm danger" data-act="delete" data-id="${esc(e.id)}" title="Mover a la papelera" aria-label="Mover a la papelera">${AppIcon('trash2', { size: 'action' })}</button>
      </div>
    </div>`;
  }

  /* --------------------------- lista completa ---------------------- */
  function filteredEntries() {
    const q = S.query.trim().toLowerCase();
    let items = S.entries.slice();
    if (S.view === 'folder') items = items.filter((e) => e.folder === S.folder);
    const cat = String(S.category || 'all');
    if (cat.startsWith('type:')) { const t = cat.slice(5); items = items.filter((e) => (e.type || 'password') === t); }
    if (cat === 'favorites') items = items.filter((e) => e.favorite);
    if (cat === 'weak') items = items.filter((e) => (e.type || 'password') === 'password' && (e.weak || (e.password && scorePassword(e.password) <= 2)));
    if (cat === 'issues') items = items.filter((e) => e.weak || e.reused);
    if (cat === 'recent') {
      // Mismo criterio que el contador del azulejo: últimos 7 días; si no hay, todas.
      const cutoff = Date.now() - 7 * 864e5;
      const byUse = (a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0) || (b.updatedAt || 0) - (a.updatedAt || 0);
      const recent = items.filter((e) => (e.lastUsedAt || e.updatedAt || 0) > cutoff);
      items = recent.length ? recent.sort(byUse) : items.slice().sort(byUse);
    }
    if (cat === 'reused') {
      const counts = new Map();
      S.entries.forEach((e) => { if ((e.type || 'password') === 'password' && e.password) counts.set(e.password, (counts.get(e.password) || 0) + 1); });
      items = items.filter((e) => (e.type || 'password') === 'password' && e.password && counts.get(e.password) > 1);
    }
    if (q) items = items.filter((e) => entrySearchText(e).includes(q));
    const sorters = {
      recent: (a, b) => (b.updatedAt - a.updatedAt) || (b.createdAt - a.createdAt),
      name: (a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'es'),
      site: (a, b) => String(a.host || a.title || '').localeCompare(String(b.host || b.title || ''), 'es') || String(a.title || '').localeCompare(String(b.title || ''), 'es'),
      used: (a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0),
    };
    items.sort(sorters[S.sort] || sorters.recent);
    return items;
  }

  function viewPasswords(folder) {
    if (folder !== undefined && folder !== null) S.folder = folder;
    const items = filteredEntries();
    const folders = S.stats.folders || [];
    const cat = String(S.category || 'all');
    const typeKey = cat.startsWith('type:') ? cat.slice(5) : '';
    const tInfo = typeKey ? entryTypeInfo(typeKey) : null;
    const title = S.view === 'folder' ? S.folder || 'Carpeta'
      : tInfo ? tInfo.plural
      : cat === 'favorites' ? 'Favoritos'
      : cat === 'weak' ? 'Contraseñas débiles'
      : cat === 'reused' ? 'Contraseñas repetidas'
      : cat === 'issues' ? 'Seguridad'
      : cat === 'recent' ? 'Recientes'
      : 'Todos los elementos';
    const sub = S.view === 'folder' ? `${items.length} ${items.length === 1 ? 'elemento' : 'elementos'} en esta carpeta`
      : cat === 'weak' ? 'Cámbialas por otras más largas o generadas por AsyncVault.'
      : cat === 'reused' ? 'Estas contraseñas se usan en más de un sitio.'
      : cat === 'issues' ? (items.length ? 'Contraseñas débiles o repetidas que conviene mejorar.' : 'Todas tus contraseñas se ven bien.')
      : cat === 'recent' ? 'Lo que has usado o guardado últimamente.'
      : tInfo ? `${items.length} ${items.length === 1 ? 'elemento' : 'elementos'} de este tipo`
      : `${S.stats.total || 0} ${S.stats.total === 1 ? 'elemento guardado' : 'elementos guardados'}${S.stats.trash ? ` · ${S.stats.trash} en la papelera` : ''}`;

    function typeChip(t) {
      const info = entryTypeInfo(t);
      const n = (S.stats.byType && S.stats.byType[t]) || 0;
      return `<button class="chip ${cat === 'type:' + t ? 'blue' : ''}" data-act="set-cat" data-cat="type:${t}">${AppIcon(info.icon, { size: 'action' })} ${esc(info.plural)} <span class="n">${n}</span></button>`;
    }
    const reusedCount = S.entries.filter((e) => (e.type || 'password') === 'password' && e.password && S.entries.filter((x) => (x.type || 'password') === 'password' && x.password === e.password).length > 1).length;
    let chips = '';
    if (S.view === 'passwords' && !S.query) {
      chips = `<div class="chips-row">
        <button class="chip ${cat === 'all' ? 'blue' : ''}" data-act="set-cat" data-cat="all">Todos <span class="n">${S.stats.total || 0}</span></button>
        ${ENTRY_TYPES.map(typeChip).join('')}
        <button class="chip ${cat === 'favorites' ? 'blue' : ''}" data-act="set-cat" data-cat="favorites">${AppIcon('star', { size: 'action' })} Favoritos <span class="n">${S.stats.favorites || 0}</span></button>
        <button class="chip ${cat === 'weak' ? 'blue' : ''}" data-act="set-cat" data-cat="weak">${AppIcon('triangleAlert', { size: 'action' })} Débiles <span class="n">${S.health.weak || 0}</span></button>
        <button class="chip ${cat === 'reused' ? 'blue' : ''}" data-act="set-cat" data-cat="reused">${AppIcon('copy', { size: 'action' })} Repetidas <span class="n">${reusedCount}</span></button>
        ${folders.map((f) => `<button class="chip ${cat === 'folder:' + f ? 'blue' : ''}" data-act="set-cat" data-cat="folder:${esc(f)}">${AppIcon('folder', { size: 'action' })} <span data-i18n-skip>${esc(f)}</span></button>`).join('')}
      </div>`;
    } else if (S.view === 'folder' && !S.query) {
      chips = `<div class="chips-row"><button class="chip" data-act="nav" data-view="passwords">Todos los elementos</button>${folders.map((f) => `<button class="chip ${S.folder === f ? 'blue' : ''}" data-act="nav-folder" data-folder="${esc(f)}">${AppIcon('folder', { size: 'action' })} <span data-i18n-skip>${esc(f)}</span></button>`).join('')}</div>`;
    }

    const emptyTitle = S.query ? 'Sin resultados'
      : cat === 'weak' ? 'Ninguna contraseña débil'
      : cat === 'reused' ? 'Ninguna contraseña repetida'
      : cat === 'issues' ? 'Sin problemas'
      : cat === 'recent' ? 'Sin actividad reciente'
      : cat === 'favorites' ? 'Aún no hay favoritos'
      : tInfo ? `Aún no hay ${tInfo.plural.toLowerCase()}`
      : S.view === 'folder' ? 'Carpeta vacía' : 'Tu bóveda está vacía';
    const emptyText = S.query ? `Nada coincide con «${esc(S.query)}». Prueba con otro término.`
      : ['weak', 'reused', 'issues'].includes(cat) ? 'Todas tus contraseñas se ven bien.'
      : cat === 'recent' ? 'Aquí aparecerán las claves que uses o guardes estos días.'
      : cat === 'favorites' ? 'Buen trabajo. Aquí irán apareciendo cuando corresponda.'
      : S.view === 'folder' ? 'Añade un elemento a esta carpeta o muévelo aquí desde su editor.'
      : 'Añade tu primera contraseña o cualquier otro elemento con el botón de arriba.';
    const folderPreset = S.view === 'folder' && S.folder ? `data-folder="${esc(S.folder)}"` : '';
    return `${topbar(title, sub, `${S.view === 'folder' && S.folder ? `<button class="btn btn-outline" data-act="rename-folder" data-name="${esc(S.folder)}">${AppIcon('pencil', { size: 'action' })} Renombrar</button><button class="btn btn-outline" data-act="delete-folder" data-name="${esc(S.folder)}">${AppIcon('trash2', { size: 'action' })} Eliminar carpeta</button>` : ''}<button class="btn btn-outline" data-act="new-password" ${folderPreset}>${AppIcon('keyRound', { size: 'action' })} Nueva contraseña</button><button class="btn btn-primary" data-act="${typeKey ? 'new-direct' : 'new'}" data-type="${typeKey || 'password'}" ${folderPreset}>${AppIcon('plus', { size: 'action' })} ${typeKey ? 'Nuevo ' + esc(tInfo.label.toLowerCase()) : 'Nuevo elemento'}</button>`)}
    <div class="content">
      <div class="list-tools">
        <div class="search" style="margin:0;flex:1;max-width:340px;position:relative">${AppIcon('search', { size: 'action' })}<input id="main-search" placeholder="Buscar por nombre, web, usuario o nota" value="${esc(S.query)}" autocomplete="off" spellcheck="false" aria-label="Buscar"></div>
        <span class="spacer"></span>
        <select class="select" id="sort-select" aria-label="Ordenar">
          <option value="recent" ${S.sort === 'recent' ? 'selected' : ''}>Más recientes</option>
          <option value="name" ${S.sort === 'name' ? 'selected' : ''}>Nombre A-Z</option>
          <option value="site" ${S.sort === 'site' ? 'selected' : ''}>Sitio web</option>
          <option value="used" ${S.sort === 'used' ? 'selected' : ''}>Más usados</option>
        </select>
      </div>
      ${chips}
      <section class="card entries-card" style="padding:6px">
        ${items.length ? items.map((e) => entryRowHtml(e)).join('') : `<div class="empty"><div class="empty-art">${S.query ? AppIcon('search', { size: 'hero' }) : AppIcon('keyRound', { size: 'hero' })}</div><h3>${emptyTitle}</h3><p>${emptyText}</p>${!S.query && (cat === 'all' || S.view === 'folder' || tInfo) ? `<button class="btn btn-primary btn-sm" data-act="${typeKey ? 'new-direct' : 'new'}" data-type="${typeKey || 'password'}" ${folderPreset}>${AppIcon('plus', { size: 'action' })} ${typeKey ? 'Añadir ' + esc(tInfo.label.toLowerCase()) : 'Añadir elemento'}</button>` : ''}</div>`}
      </section>
    </div>`;
  }

  async function loadTrash() {
    const r = await api({ type: 'vp:trash-list' });
    if (r && r.locked) { enterGate('lock'); return; }
    if (r && r.ok) {
      S.trash = r.entries || [];
      S.trashInfo = { retentionDays: r.retentionDays || 30, purged: r.purged || 0 };
    }
  }

  function viewTrash() {
    const items = S.trash || [];
    const days = S.trashInfo.retentionDays || 30;
    return `${topbar('Papelera', `Los elementos eliminados se conservan ${days} días y después se borran definitivamente.`,
      `<button class="btn btn-danger-soft" data-act="empty-trash" ${items.length ? '' : 'disabled'}>${AppIcon('trash2', { size: 'action' })} Vaciar papelera</button>`)}
    <div class="content" style="max-width:900px">
      <div class="lock-tip" style="margin-bottom:14px">${AppIcon('info', { size: 'action' })}<span>Puedes restaurar cualquier elemento antes de que pasen ${days} días. Al llegar a ese plazo se elimina automáticamente.</span></div>
      <section class="card entries-card" style="padding:6px">
        ${items.length ? items.map((e) => {
          const type = e.type || 'password';
          const info = entryTypeInfo(type);
          return `<div class="entry-row trash-row" data-id="${esc(e.id)}" data-type="${esc(type)}">
            <div class="erow">
              ${typeIconHtml(e)}
              <span class="erow-main">
                <span class="erow-title"><span data-i18n-skip>${esc(e.title || info.label)}</span> ${typeBadge(type)}</span>
                <span class="erow-sub">${entrySummary(e) ? `<span data-i18n-skip>${esc(entrySummary(e))}</span> · ` : ''}<span>Eliminado ${timeAgo(e.deletedAt)}</span> · <span>${e.daysLeft === 1 ? 'queda 1 día' : `quedan ${e.daysLeft} días`}</span></span>
              </span>
            </div>
            <div class="row-tools trash-tools">
              <button class="btn btn-soft btn-sm" data-act="restore" data-id="${esc(e.id)}">${AppIcon('rotateCw', { size: 'action' })} Restaurar</button>
              <button class="btn btn-danger-soft btn-sm" data-act="delete-forever" data-id="${esc(e.id)}">${AppIcon('trash2', { size: 'action' })} Eliminar definitivamente</button>
            </div>
          </div>`;
        }).join('') : `<div class="empty"><div class="empty-art">${AppIcon('trash2', { size: 'hero' })}</div><h3>La papelera está vacía</h3><p>Cuando elimines un elemento, se guardará aquí ${days} días por si quieres recuperarlo.</p></div>`}
      </section>
    </div>`;
  }

  /* --------------------------- generador --------------------------- */
  function renderGenValue() {
    const g = S.gen;
    return g.value.split('').map((ch) => /[0-9]/.test(ch) ? `<span class="d">${esc(ch)}</span>` : /[^a-zA-Z0-9]/.test(ch) ? `<span class="s">${esc(ch)}</span>` : esc(ch)).join('');
  }
  function viewGenerator() {
    if (!S.gen.value) regen();
    const g = S.gen;
    return `${topbar('Generador de contraseñas', 'Contraseñas creadas en tu dispositivo con el generador criptográfico del navegador.')}
    <div class="content">
      <div class="gen-page">
        <div class="stack">
          <div class="gen-out-big">
            <div class="gen-value" id="gen-value">${renderGenValue()}</div>
            <div class="gen-foot">
              <div class="strength" id="gen-strength" data-score="${g.score}"><div class="strength-bars"><i></i><i></i><i></i><i></i></div><span class="strength-label">${scoreLabel[g.score]}</span></div>
              <button class="icon-btn" data-act="gen-copy" title="Copiar contraseña" aria-label="Copiar contraseña">${AppIcon('copy', { size: 'action' })}</button>
            </div>
          </div>
          <div class="gen-actions">
            <button class="btn btn-outline btn-lg" data-act="gen-regen">${AppIcon('refreshCw', { size: 'action' })} Generar otra</button>
            <button class="btn btn-primary btn-lg" data-act="gen-save">${AppIcon('plus', { size: 'action' })} Guardar en la bóveda</button>
          </div>
          <p class="gen-note" style="color:var(--muted);font-size:12.5px;line-height:1.5">Consejo: usa una contraseña distinta para cada sitio. Si una web sufre una filtración, las demás siguen seguras.</p>
        </div>
        <section class="card">
          <div class="card-head"><h2>Ajustes del generador</h2></div>
          <div class="card-pad" style="display:flex;flex-direction:column;gap:16px">
            <div>
              <div class="spread" style="margin-bottom:6px"><label class="field-label" for="gen-length">Longitud</label><output for="gen-length" id="gen-length-out" style="font-family:var(--font-display);font-weight:700;font-size:16px">${g.length}</output></div>
              <input id="gen-length" type="range" min="8" max="64" step="1" value="${g.length}" style="width:100%;accent-color:var(--blue)">
              <div class="spread" style="font-size:11.5px;color:var(--faint);margin-top:2px"><span>8</span><span>64</span></div>
            </div>
            <div class="gen-opt-grid" role="group" aria-label="Tipos de carácter">
              ${[['upper', 'Mayúsculas A-Z'], ['lower', 'Minúsculas a-z'], ['digits', 'Números 0-9'], ['symbols', 'Símbolos !@#$']].map(([k, label]) => `<label class="toggle-row"><span>${label}</span><input class="toggle" data-gen="${k}" type="checkbox" ${g[k] ? 'checked' : ''}></label>`).join('')}
            </div>
          </div>
        </section>
      </div>
    </div>`;
  }
  const GEN_SETS = { lower: 'abcdefghijkmnopqrstuvwxyz', upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ', digits: '23456789', symbols: '!@#$%&*?-_=+.:' };
  function secureIndex(max) {
    const limit = Math.floor(0x100000000 / max) * max;
    const buf = new Uint32Array(1);
    do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
    return buf[0] % max;
  }
  function generatePassword(o) {
    let alphabet = '';
    const required = [];
    for (const k of ['lower', 'upper', 'digits', 'symbols']) if (o[k]) { alphabet += GEN_SETS[k]; required.push(GEN_SETS[k]); }
    if (!alphabet) return '';
    const chars = required.map((set) => set[secureIndex(set.length)]);
    for (let i = chars.length; i < o.length; i++) chars.push(alphabet[secureIndex(alphabet.length)]);
    for (let i = chars.length - 1; i > 0; i--) { const j = secureIndex(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
    return chars.slice(0, o.length).join('');
  }
  function regen() { S.gen.value = generatePassword(S.gen); S.gen.score = scorePassword(S.gen.value) || 4; }

  /* --------------------------- ajustes ----------------------------- */
  function viewSettings() {
    const st = S.settings;
    const meta = S.meta || {};
    const cl = S.cloud;
    const cloudUrl = st.cloudUrl || cl.base || '';
    const cloudCard = `<section class="card settings-card" id="cloud-card">
        <div class="card-head" style="padding-left:0;padding-right:0"><h2>Sincronización AsyncVault</h2></div>
        <div class="kv">
          <div class="kv-row">
            <div class="k"><label>Servidor</label><small>Asyncode Hub orquesta las APIs y guarda la bóveda cifrada en su propia base de datos. La contraseña maestra nunca se envía.</small></div>
            <div class="v" style="max-width:360px"><input class="input" id="set-cloud-url" type="url" placeholder="https://hub.asyncode.cl" value="${esc(cloudUrl)}"><button class="btn btn-outline" data-act="save-cloud-url">Guardar</button></div>
          </div>
          <div class="kv-row">
            <div class="k"><label>Estado</label><small>${cl.signedIn ? 'Los cambios se guardan directamente en tu cuenta AsyncVault.' : 'Sin sesión: inicia sesión en AsyncVault para acceder a tu bóveda.'}</small></div>
            <div class="v" style="flex-wrap:wrap;gap:6px">${cl.signedIn
              ? `<span class="chip mint">${AppIcon('cloud', { size: 'action' })} Conectado</span><span class="chip">${AppIcon('userRound', { size: 'action' })} ${esc((cl.user && cl.user.email) || 'Cuenta AsyncVault')}</span>`
              : `<span class="chip">${AppIcon('cloud', { size: 'action' })} Sin sesión</span>${cl.configured ? `<span class="chip">Servidor configurado</span>` : `<span class="chip">Sin servidor</span>`}`}</div>
          </div>
          ${cl.signedIn ? `<div class="kv-row">
            <div class="k"><label>Cuenta</label><small>Tus cambios se sincronizan automáticamente con tus otros dispositivos.</small></div>
            <div class="v" style="flex-wrap:wrap;gap:8px"><button class="btn btn-primary" data-act="cloud-sync">${AppIcon('refreshCw', { size: 'action' })} Sincronizar ahora</button><button class="btn btn-outline" data-act="cloud-logout">Cerrar sesión</button></div>
          </div>${cl.user && cl.user.password_provisional ? `<div class="kv-row">
            <div class="k"><label>Clave provisoria</label><small>Entraste con la clave provisoria enviada a tu correo. Cámbiala por una contraseña propia de la cuenta. Esto no modifica tu contraseña maestra, que sigue siendo la llave de tu bóveda.</small></div>
            <div class="v" style="max-width:360px;flex-direction:column;align-items:stretch">
              <div class="setup-notice" role="status">${AppIcon('info', { size: 'action' })}<span>Usa ahora una contraseña de cuenta distinta de la maestra.</span></div>
              <input class="input" id="cloud-current-password" type="password" placeholder="Clave provisoria actual" autocomplete="current-password">
              <input class="input" id="cloud-new-password" type="password" placeholder="Nueva contraseña de la cuenta (mín. 8)" autocomplete="new-password">
              <button class="btn btn-primary" data-act="cloud-change-password">${AppIcon('shieldCheck', { size: 'action' })} Actualizar contraseña</button>
            </div>
          </div>` : ''}` : cl.verify ? `<div class="kv-row">
            <div class="k"><label>Verifica tu correo</label><small>Enviamos un código de 6 dígitos a <strong>${esc(cl.verify.email)}</strong>. Escríbelo para ${cl.verify.purpose === 'register' ? 'terminar de crear tu cuenta' : 'iniciar sesión'}.</small></div>
            <div class="v" style="max-width:360px;flex-direction:column;align-items:stretch">
              ${cl.verify.devCode ? `<div class="setup-notice" role="status">${AppIcon('circleCheck', { size: 'action' })}<span>Modo desarrollo: tu código es <strong>${esc(cl.verify.devCode)}</strong></span></div>` : ''}
              <div id="cloud-code-mount"></div>
              <div class="row" style="gap:8px"><button class="btn btn-primary" data-act="cloud-verify">${AppIcon('shieldCheck', { size: 'action' })} Verificar</button><button class="btn btn-outline" data-act="cloud-resend">Reenviar código</button><button class="btn btn-ghost" data-act="cloud-verify-cancel">Cancelar</button></div>
            </div>
          </div>` : `<div class="kv-row">
            <div class="k"><label>Cuenta AsyncVault</label><small>Inicia sesión o crea tu cuenta AsyncVault para acceder a tu bóveda cifrada desde cualquier dispositivo. Te enviaremos un código de 6 dígitos al correo para verificarlo. Usa una contraseña de cuenta distinta de la maestra.</small></div>
            <div class="v" style="max-width:360px;flex-direction:column;align-items:stretch">
              ${cl.recoverMsg ? `<div class="setup-notice" role="status">${AppIcon('circleCheck', { size: 'action' })}<span>${esc(cl.recoverMsg)} Revisa tu correo e inicia sesión con la clave provisoria.</span></div>` : ''}
              ${cl.recoverDev ? `<div class="setup-notice" role="status">${AppIcon('info', { size: 'action' })}<span>Modo desarrollo: clave provisoria <strong>${esc(cl.recoverDev)}</strong></span></div>` : ''}
              <input class="input" id="cloud-email" type="email" placeholder="tu@correo.com" autocomplete="username">
              <input class="input" id="cloud-password" type="password" placeholder="Contraseña de la cuenta" autocomplete="current-password">
              <div class="row" style="gap:8px"><button class="btn btn-primary" data-act="cloud-login">${AppIcon('cloud', { size: 'action' })} Iniciar sesión</button><button class="btn btn-outline" data-act="cloud-register">Crear cuenta</button></div>
              <button class="btn btn-ghost btn-sm" type="button" data-act="cloud-forgot" style="align-self:flex-start">¿Olvidaste tu contraseña de la cuenta?</button>
            </div>
          </div>`}
        </div>
      </section>`;
    const langNow = (window.VPI18N && window.VPI18N.getLang()) || 'es';
    const langCard = `<section class="card settings-card" id="lang-card">
        <div class="card-head" style="padding-left:0;padding-right:0"><h2>Idioma</h2></div>
        <div class="kv">
          <div class="kv-row">
            <div class="k"><label for="set-language">Idioma de la interfaz</label><small>Elige el idioma de AsyncVault. Se aplica a todas sus vistas en este navegador.</small></div>
            <div class="v"><select class="select" id="set-language" data-i18n-skip>
              <option value="es" ${langNow === 'es' ? 'selected' : ''}>Español</option>
              <option value="en" ${langNow === 'en' ? 'selected' : ''}>English</option>
            </select></div>
          </div>
        </div>
      </section>`;
    return `${topbar('Ajustes', 'Personaliza cómo protege AsyncVault tu bóveda.')}
    <div class="content" style="max-width:880px;display:flex;flex-direction:column;gap:18px">
      ${langCard}
      ${cloudCard}
      <section class="card settings-card">
        <div class="card-head" style="padding-left:0;padding-right:0"><h2>Seguridad</h2></div>
        <div class="kv">
          <div class="kv-row">
            <div class="k"><label>Privacidad y transparencia</label><small>Quién puede ver tus claves y tarjetas, qué recibe el servidor y cómo comprobarlo tú.</small></div>
            <div class="v"><button class="btn btn-outline" data-act="nav" data-view="security">${AppIcon('shieldCheck', { size: 'action' })} Centro de seguridad</button></div>
          </div>
          <div class="kv-row">
            <div class="k"><label for="set-keep-session">Mantener sesión</label><small>Si está activo, la bóveda no se bloquea por inactividad ni al reabrir el navegador al día siguiente. Solo se conservan en el almacenamiento local de este dispositivo la sesión de tu cuenta y la clave final de la sesión (nunca la bóveda); úsalo solo en un equipo de confianza.</small></div>
            <div class="v"><label class="toggle-row" style="width:100%;max-width:280px" title="Mantener la bóveda desbloqueada"><span>Mantener sesión iniciada</span><input class="toggle" id="set-keep-session" type="checkbox" ${st.keepSignedIn ? 'checked' : ''}></label></div>
          </div>
          <div class="kv-row">
            <div class="k"><label for="set-autolock">Bloqueo automático</label><small>${st.keepSignedIn ? 'Desactivado mientras «Mantener sesión» esté activo.' : 'Cuánto tiempo sin actividad antes de pedir la contraseña maestra otra vez.'}</small></div>
            <div class="v"><select class="select" id="set-autolock" ${st.keepSignedIn ? 'disabled' : ''}>
              ${[[1, '1 minuto'], [2, '2 minutos'], [5, '5 minutos'], [10, '10 minutos'], [15, '15 minutos']].map(([v, l]) => `<option value="${v}" ${Number(st.autoLockMin) === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select></div>
          </div>
          <div class="kv-row">
            <div class="k"><label for="set-copy">Borrar portapapeles tras copiar</label><small>Limpia la contraseña copiada pasado ese tiempo (evita que quede ahí por descuido).</small></div>
            <div class="v"><select class="select" id="set-copy">
              ${[[0, 'Nunca'], [10, 'A los 10 segundos'], [20, 'A los 20 segundos'], [30, 'A los 30 segundos'], [60, 'Al minuto']].map(([v, l]) => `<option value="${v}" ${Number(st.deleteAfterCopySec) === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select></div>
          </div>
          <div class="kv-row">
            <div class="k"><label>Cifrado</label><small>Cómo se protege lo que guardas.</small></div>
            <div class="v" style="flex-wrap:wrap;gap:6px"><span class="chip blue">AES-256-GCM</span><span class="chip">PBKDF2-SHA256 + HKDF · 2 llaves</span><span class="chip mint">${AppIcon('circleCheck', { size: 'action' })} ${cl.signedIn ? 'Cifrado en cliente + AsyncVault' : 'Cifrado en cliente'}</span></div>
          </div>
          <div class="kv-row">
            <div class="k"><label>Bloquear ahora</label><small>Cierra la sesión de la bóveda en todas las pestañas.</small></div>
            <div class="v"><button class="btn btn-outline" data-act="lock">${AppIcon('lockKeyhole', { size: 'action' })} Bloquear bóveda</button></div>
          </div>
        </div>
      </section>
      <section class="card settings-card">
        <div class="card-head" style="padding-left:0;padding-right:0"><h2>Tu bóveda</h2></div>
        <div class="kv">
          <div class="kv-row">
            <div class="k"><label>Perfil de la bóveda</label><small>Nombre visible de la bóveda; la contraseña maestra no se guarda en ningún sitio.</small></div>
            <div class="v" style="flex-wrap:wrap;gap:8px"><span class="chip">${AppIcon('userRound', { size: 'action' })} <span data-i18n-skip>${esc(meta.name || 'Sin nombre')}</span></span><span class="chip" data-i18n-skip>${esc(meta.email || 'Sin correo')}</span></div>
          </div>
          <div class="kv-row">
            <div class="k"><label>Pista de recuperación</label><small>Se muestra si olvidas la contraseña maestra. Se guarda sin cifrar.</small></div>
            <div class="v" style="max-width:320px"><input class="input" id="set-hint" placeholder="Sin pista" value="${esc(meta.hint || '')}" maxlength="80"><button class="btn btn-outline" data-act="save-hint">Guardar</button></div>
          </div>
          <div class="kv-row">
            <div class="k"><label>Exportar copia o hoja</label><small>Descarga tus elementos <b>en claro</b> para guardarlos o pasarlos a otro gestor. JSON conserva todo (tipos, carpetas, papelera y adjuntos); Excel y CSV usan las columnas de NordPass. Guárdalos en un lugar seguro y bórralos al terminar.</small></div>
            <div class="v" style="flex-wrap:wrap;gap:6px"><button class="btn btn-outline" data-act="export">${AppIcon('download', { size: 'action' })} JSON</button><button class="btn btn-outline" data-act="export-xlsx">${AppIcon('download', { size: 'action' })} Excel</button><button class="btn btn-outline" data-act="export-csv">${AppIcon('download', { size: 'action' })} CSV</button></div>
          </div>
          <div class="kv-row">
            <div class="k"><label>Restaurar copia o importar</label><small>Sube un Excel (.xlsx), CSV o una copia JSON de AsyncVault. Reconoce exportaciones de NordPass, Chrome, Bitwarden, LastPass, 1Password y KeePass, o rellena la plantilla descargable. Se fusiona sin duplicar.</small></div>
            <div class="v"><button class="btn btn-outline" data-act="open-import">${AppIcon('upload', { size: 'action' })} Importar…</button></div>
          </div>
        </div>
      </section>
      <section class="card settings-card danger-zone">
        <div class="card-head" style="padding-left:0;padding-right:0"><h2>Zona de riesgo</h2></div>
        <div class="danger-row"><div><strong>Borrar todas las contraseñas</strong><p>Elimina la bóveda cifrada de tu cuenta en la API de AsyncVault y borra su copia en memoria de este dispositivo. No se puede deshacer.</p></div><button class="btn btn-danger-soft" data-act="wipe">${AppIcon('trash2', { size: 'action' })} Borrar bóveda</button></div>
      </section>
    </div>`;
  }

  /* --------------------------- seguridad --------------------------- */
  // Verificación de integridad: recalcula el sello con los archivos de ESTA
  // copia y lo compara con integrity.json (misma regla que scripts/build-sello.mjs).
  async function readIntegrity() {
    try {
      const res = await fetch(chrome.runtime.getURL('integrity.json'), { cache: 'no-store' });
      if (!res.ok) return { ok: false, missing: true };
      const j = await res.json();
      return { ok: true, data: j };
    } catch { return { ok: false, error: 'no se pudo leer integrity.json' }; }
  }
  const integrityCache = new Map();
  async function readExtFile(rel) {
    if (integrityCache.has(rel)) return integrityCache.get(rel);
    const res = await fetch(chrome.runtime.getURL(rel), { cache: 'no-store' });
    if (!res.ok) throw new Error('No se pudo leer ' + rel);
    const buf = new Uint8Array(await res.arrayBuffer());
    integrityCache.set(rel, buf);
    return buf;
  }
  const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  async function computeLocalSeal() {
    const rawFiles = S.seal.pub && S.seal.pub.files;
    const files = Array.isArray(rawFiles) ? rawFiles.slice().sort() : (rawFiles && typeof rawFiles === 'object' ? Object.keys(rawFiles).sort() : []);
    if (!files.length) return { ok: false, error: 'integrity.json no está disponible o no tiene lista de archivos.' };
    try {
      const enc = new TextEncoder();
      const parts = [];
      for (const f of files) {
        const buf = await readExtFile(f);
        parts.push(enc.encode(f), new Uint8Array([0]), enc.encode(String(buf.length)), new Uint8Array([0]), buf);
      }
      const total = parts.reduce((n, p) => n + p.length, 0);
      const all = new Uint8Array(total);
      let off = 0; for (const p of parts) { all.set(p, off); off += p.length; }
      return { ok: true, sha256: toHex(await crypto.subtle.digest('SHA-256', all)), fileCount: files.length };
    } catch (e) {
      return { ok: false, error: (e && e.message) || 'No se pudo leer algún archivo.' };
    }
  }
  function paintSealCard() {
    if (S.screen !== 'app' || S.view !== 'security') return;
    const cur = document.getElementById('seal-card');
    if (!cur) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = sealBoxHtml();
    const next = tmp.firstElementChild;
    if (next) cur.replaceWith(next);
    hydrateIcons(app);
    const inp = document.getElementById('seal-cmp');
    if (inp && S.seal.input) inp.value = S.seal.input;
  }
  let sealRun = null;
  function verifyIntegrity(force = false) {
    if (S.seal.state === 'ok' && !force) return Promise.resolve();
    if (sealRun) return sealRun;
    sealRun = runSealVerify(force).finally(() => { sealRun = null; });
    return sealRun;
  }
  async function runSealVerify(force = false) {
    S.seal.busy = true; S.seal.state = 'checking'; S.seal.error = '';
    paintSealCard();
    try {
      if (force) { integrityCache.clear(); S.seal.pub = null; }
      if (!S.seal.pub) {
        const r = await readIntegrity();
        if (!r.ok) { S.seal.pub = null; S.seal.state = 'missing'; S.seal.error = r.missing ? 'Esta copia no incluye integrity.json.' : (r.error || 'No se pudo leer integrity.json.'); return; }
        S.seal.pub = r.data;
        paintSealCard();
      }
      const local = await computeLocalSeal();
      if (!local.ok) { S.seal.local = null; S.seal.state = 'missing'; S.seal.error = local.error || 'No se pudo verificar.'; return; }
      S.seal.local = local;
      S.seal.state = (local.sha256 === S.seal.pub.sha256 && Number(S.seal.pub.fileCount) === local.fileCount) ? 'ok' : 'bad';
      if (S.seal.state === 'bad') S.seal.error = 'Algún archivo cambió respecto a integrity.json. Reinstala la extensión desde una copia oficial.';
    } catch (e) {
      S.seal.state = 'missing'; S.seal.error = (e && e.message) || 'No se pudo verificar la integridad.';
    } finally {
      S.seal.busy = false;
      paintSealCard();
    }
  }
  function sealBoxHtml() {
    const pub = S.seal.pub; const st = S.seal.state;
    const version = pub ? `v${pub.version}` : '—';
    const count = pub ? `${pub.fileCount} archivos` : '—';
    const hash = pub && pub.sha256 ? pub.sha256 : '—';
    let badge;
    if (st === 'ok') badge = `<span class="seal-badge ok">${AppIcon('circleCheck', { size: 'action' })} Verificada: coincide con integrity.json</span>`;
    else if (st === 'bad') badge = `<span class="seal-badge bad">${AppIcon('triangleAlert', { size: 'action' })} ${esc(S.seal.error || 'No coincide con integrity.json')}</span>`;
    else if (st === 'checking' || S.seal.busy) badge = `<span class="seal-badge wait">${AppIcon('fingerprint', { size: 'action' })} Comprobando archivos…</span>`;
    else badge = `<span class="seal-badge muted">${AppIcon('info', { size: 'action' })} ${esc(S.seal.error || 'Sin verificar')}</span>`;
    return `<section class="card settings-card seal-card" id="seal-card">
      <div class="card-head" style="padding-left:0;padding-right:0;flex-wrap:wrap;gap:8px"><h2>${AppIcon('shieldCheck', { size: 'nav' })} Sello de integridad</h2>${badge}</div>
      <div class="seal-grid">
        <div><span class="seal-k">Versión</span><span class="seal-v">${esc(version)}</span></div>
        <div><span class="seal-k">Archivos</span><span class="seal-v">${esc(count)}</span></div>
      </div>
      <div class="seal-hash-row"><span class="seal-k">Huella SHA-256</span><code class="seal-hash" id="seal-hash">${esc(hash)}</code></div>
      <div class="seal-actions">
        <button class="btn btn-outline btn-sm" data-act="seal-copy" ${pub && pub.sha256 ? '' : 'disabled'}>${AppIcon('copy', { size: 'action' })} Copiar huella</button>
        <button class="btn btn-outline btn-sm" data-act="seal-verify" ${S.seal.busy ? 'disabled' : ''}>${AppIcon('refreshCw', { size: 'action' })} Verificar de nuevo</button>
        <button class="btn btn-ghost btn-sm" data-act="seal-page">${AppIcon('arrowUpRight', { size: 'action' })} Abrir página de transparencia</button>
      </div>
      <div class="seal-cmp-row"><input class="input mono" id="seal-cmp" placeholder="Comparar con otra huella SHA-256…" spellcheck="false" autocomplete="off" value="${esc(S.seal.input || '')}"><button class="btn btn-outline btn-sm" data-act="seal-compare">Comparar</button></div>
      ${S.seal.cmp === null ? '' : `<div class="seal-cmp-out ${S.seal.cmp ? 'ok' : 'bad'}">${S.seal.cmp ? `${AppIcon('circleCheck', { size: 'action' })} Coincide con la huella indicada.` : `${AppIcon('triangleAlert', { size: 'action' })} No coincide con la huella indicada.`}</div>`}
      <p class="seal-note">La huella se recalcula aquí mismo leyendo los archivos de esta copia instalada (SHA-256 sobre <code>ruta + NUL + tamaño + NUL + contenido</code>, ordenados por ruta) y se compara con <code>integrity.json</code>. Es un sello de integridad, no una firma digital: si alguien modificara un archivo, el rastro dejaría de coincidir.</p>
    </section>`;
  }


  function viewSecurity() {
    const signedIn = !!(S.cloud && S.cloud.signedIn);
    return `${topbar('Seguridad y privacidad', 'Cómo protegemos tus claves, tarjetas y notas: solo tú puedes leerlas.',
      `<button class="btn btn-outline" data-act="seal-page">${AppIcon('fileText', { size: 'action' })} Página de transparencia</button><button class="btn btn-outline" data-act="nav" data-view="settings">${AppIcon('settings', { size: 'action' })} Ajustes de seguridad</button>`)}
    <div class="content sec-page">
      <section class="sec-hero">
        <div class="sec-hero-ic">${AppIcon('shieldCheck', { size: 'hero' })}</div>
        <div class="grow">
          <span class="sec-kicker">Privacidad por diseño</span>
          <h2>Tus claves y tarjetas son solo tuyas.</h2>
          <p>AsyncVault cifra todo en tu dispositivo antes de enviarlo a tu cuenta AsyncVault. Tu contraseña maestra no se envía ni se guarda en ningún servidor: aquí se combina con una segunda llave aleatoria que custodia el servidor y, sin tu maestra, ni siquiera esa llave permite leer la bóveda, incluido el desarrollador.</p>
          <div class="sec-pills">
            <span class="chip mint">${AppIcon('lockKeyhole', { size: 'action' })} AES-256-GCM</span>
            <span class="chip">${AppIcon('fingerprint', { size: 'action' })} PBKDF2-SHA256 + HKDF · 2 llaves</span>
            <span class="chip blue">${AppIcon('eyeOff', { size: 'action' })} Solo tú puedes leerla</span>
            <span class="chip">${AppIcon('cloud', { size: 'action' })} Datos siempre desde la API</span>
          </div>
        </div>
      </section>

      ${sealBoxHtml()}

      <div class="sec-grid">
        <section class="card sec-card">
          <span class="sec-ic blue">${AppIcon('lockKeyhole', { size: 'heading' })}</span>
          <h3>Cifrado en tu dispositivo</h3>
          <p>Contraseñas, tarjetas, notas seguras, contactos, passkeys, documentos, carpetas y la papelera se cifran con <b>AES-256-GCM</b> en tu dispositivo antes de enviarse a la API. La clave se deriva de tu contraseña maestra con <b>PBKDF2-SHA256</b> (310 000 iteraciones y sal aleatoria) y se combina con una segunda llave aleatoria de 32 bytes que custodia el servidor mediante <b>HKDF-SHA256</b>; hacen falta ambas. Cada guardado usa un IV nuevo y el contenido va autenticado para detectar manipulaciones.</p>
        </section>
        <section class="card sec-card">
          <span class="sec-ic mint">${AppIcon('keyRound', { size: 'heading' })}</span>
          <h3>Tu contraseña maestra nunca viaja</h3>
          <p>Tu contraseña maestra no se escribe en disco ni se envía al servidor. La bóveda se trae cifrada desde la API y solo se descifra en memoria mientras está desbloqueada; no se guarda ninguna copia de la bóveda en el dispositivo. Si activas <b>Mantener sesión</b>, solo quedan en el almacenamiento local de este dispositivo la sesión de tu cuenta y la clave final de la sesión (nunca la bóveda), y se borran al pulsar <b>Bloquear</b>, al desactivar la opción o al cerrar sesión. Úsalo solo en equipos de confianza.</p>
        </section>
        <section class="card sec-card">
          <span class="sec-ic violet">${AppIcon('eyeOff', { size: 'heading' })}</span>
          <h3>Ni el servidor ni el desarrollador pueden leerla</h3>
          <p>No hay analítica, publicidad ni rastreadores de terceros. El servidor AsyncVault solo recibe el <b>bloque cifrado, la segunda llave aleatoria de la bóveda</b> y metadatos mínimos (sal, verificador, pista opcional, nombre, contador y fechas). No recibe tu contraseña maestra ni tus claves, tarjetas o documentos en claro; sin tu maestra, quien administre la base de datos vería texto cifrado y la segunda llave, que por sí sola no descifra nada.</p>
        </section>
        <section class="card sec-card">
          <span class="sec-ic amber">${AppIcon('shield', { size: 'heading' })}</span>
          <h3>Tú tienes el control</h3>
          <p>La bóveda vive en tu cuenta AsyncVault y se consulta a través de su API, por lo que necesitas conexión para abrirla o guardar cambios. Puedes bloquearla cuando quieras, ajustar el bloqueo automático, exportar una copia solo cuando lo pidas y borrar la bóveda (y su copia en el servidor) desde Ajustes. El relleno en webs solo se envía a la pestaña activa cuando tú lo pides.</p>
        </section>
      </div>

      <section class="card sec-card sec-visibility">
        <div class="card-head" style="padding-left:0;padding-right:0"><h2>Qué ve cada parte</h2><span class="chip ${signedIn ? 'blue' : ''}">${AppIcon('cloud', { size: 'action' })} ${signedIn ? 'API AsyncVault activa' : 'Sin sesión de cuenta'}</span></div>
        <div class="sec-vis-row">
          <div class="sec-vis-who">Tu dispositivo<span>Único lugar donde se descifra</span></div>
          <div class="sec-vis-what">Mientras la bóveda está desbloqueada puedes ver tus datos. Al bloquearla, la clave de descifrado sale de memoria. La copia de trabajo vive solo en la memoria de sesión del navegador (<code>chrome.storage.session</code>), nunca en disco, y se sincroniza con la API.</div>
        </div>
        <div class="sec-vis-row">
          <div class="sec-vis-who">Servidor AsyncVault<span>Siempre (API de tu cuenta)</span></div>
          <div class="sec-vis-what">Bloque cifrado <code>{ iv, data }</code>, segunda llave aleatoria de la bóveda (server_key, que solo se entrega a una sesión autenticada), sal, verificador, pista opcional, nombre de la bóveda, contador y fechas. Además, los datos de tu cuenta: correo, nombre y hash bcrypt de la contraseña de cuenta (distinta de la maestra). Nunca tus claves, tarjetas ni documentos en claro.</div>
        </div>
        <div class="sec-vis-row">
          <div class="sec-vis-who">Desarrollador<span>Quien administra el servicio</span></div>
          <div class="sec-vis-what">Como mucho, lo mismo que hay en la base de datos: un bloque cifrado, la segunda llave aleatoria y metadatos. No tiene tu contraseña maestra y la segunda llave por sí sola no descifra la bóveda. Instala siempre la versión oficial: una extensión modificada o una actualización con permisos nuevos podría hacer otra cosa.</div>
        </div>
        <div class="sec-vis-row">
          <div class="sec-vis-who">Terceros<span>Analítica, anuncios, rastreo</span></div>
          <div class="sec-vis-what">Nada. No hay telemetría ni peticiones a dominios de terceros; las fuentes, iconos y estilos van incluidos dentro de la extensión.</div>
        </div>
      </section>

      <div class="sec-two">
        <section class="card sec-card">
          <div class="card-head" style="padding-left:0;padding-right:0"><h2>Cómo puedes comprobarlo</h2></div>
          <ul class="sec-list">
            <li><b>Sin bóveda en disco:</b> la bóveda cifrada se trae de la API y solo vive en la memoria de sesión mientras el navegador está abierto; en disco únicamente quedan la sesión de tu cuenta y la clave final de la sesión si activas «Mantener sesión»; si no, nada.</li>
            <li><b>Abre DevTools → Red</b> al desbloquear o guardar: no sale ningún dato en claro; solo viaja el bloque cifrado.</li>
            <li><b>Permisos acotados:</b> en <code>chrome://extensions</code> solo verás <code>storage</code>, <code>unlimitedStorage</code>, <code>tabs</code>, <code>alarms</code>, <code>clipboardRead</code> y acceso a <code>https://hub.asyncode.cl</code>.</li>
            <li><b>Código legible:</b> la extensión se distribuye sin ofuscar y no carga código remoto; puedes revisar sus archivos.</li>
            <li><b>Buenas prácticas:</b> activa el bloqueo automático y usa «Mantener sesión» solo en un equipo de confianza.</li>
          </ul>
        </section>
        <section class="card sec-card sec-limits">
          <div class="card-head" style="padding-left:0;padding-right:0"><h2>${AppIcon('triangleAlert', { size: 'nav' })} Límites honestos</h2></div>
          <ul class="sec-list">
            <li><b>Si olvidas la contraseña maestra no hay recuperación posible.</b> Ni el desarrollador ni nadie puede descifrar la bóveda.</li>
            <li><b>La segunda llave no sustituye a tu contraseña maestra:</b> si alguien conoce tu maestra y además accede a tu cuenta o a la base de datos, podría descifrar la bóveda. Dos cuentas con la misma maestra usan llaves y cifrados distintos.</li>
            <li><b>La pista se guarda sin cifrar</b> y se muestra en la pantalla de bloqueo: no escribas en ella datos sensibles.</li>
            <li><b>La copia JSON exportada va en claro:</b> guárdala en un lugar seguro y bórrala cuando termines.</li>
            <li><b>Un dispositivo desbloqueado o comprometido</b> puede exponer lo que se muestra en pantalla. Bloquea la bóveda al terminar.</li>
            <li><b>Ninguna extensión protege datos en un equipo infectado</b> ni en una versión modificada de AsyncVault.</li>
          </ul>
        </section>
      </div>
    </div>`;
  }

  /* --------------------------- actividad --------------------------- */
  function viewHistory() {
    const recent = S.recent;
    return `${topbar('Actividad reciente', 'Lo último que has hecho en esta sesión de la bóveda.')}
    <div class="content" style="max-width:760px">
      <section class="card" style="padding:8px 10px">
        ${recent.length ? recent.map((r) => `<div class="row" style="padding:10px 10px;gap:12px">
          <span class="q-ic" style="width:32px;height:32px;border-radius:10px;display:grid;place-items:center;background:${r.type === 'used' ? 'var(--blue-50)' : r.type === 'saved' ? 'var(--mint-50)' : 'var(--line-2)'};color:${r.type === 'used' ? 'var(--blue)' : r.type === 'saved' ? 'var(--mint-700)' : 'var(--muted)'};flex:none">${AppIcon(r.type === 'used' ? 'textCursorInput' : r.type === 'saved' ? 'plus' : r.type === 'copied' ? 'copy' : 'trash2', { size: 'heading' })}</span>
          <div class="grow"><div style="font-weight:700;font-size:13.5px" data-i18n-skip>${esc(r.title)}</div><div style="color:var(--muted);font-size:12.5px">${esc(r.text)}</div></div>
          <span style="color:var(--faint);font-size:12px">${timeAgo(r.at)}</span>
        </div>`).join('') : `<div class="empty"><div class="empty-art">${AppIcon('history', { size: 'hero' })}</div><h3>Sin actividad todavía</h3><p>Cuando rellenes o guardes contraseñas verás aquí lo más reciente.</p></div>`}
      </section>
    </div>`;
  }

  /* ---------------------------------------------------------------- */
  /* Pintado parcial (no perder foco en buscadores)                    */
  /* ---------------------------------------------------------------- */
  function paintApp() {
    if (S.screen !== 'app') return;
    const activeSearch = document.activeElement && document.activeElement.id === 'main-search';
    const pos = activeSearch ? document.activeElement.selectionStart : null;
    render();
    if (activeSearch) { const el = document.getElementById('main-search'); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch { /* noop */ } } }
  }
  function paintReverse() {
    // Solo refresca los chips de contraseña (mostrar/ocultar) sin re-renderizar todo.
    const id = arguments[0];
    const e = S.entries.find((x) => x.id === id);
    if (!e) return;
    const on = S.revealed.has(id);
    document.querySelectorAll(`[id="sp-${CSS.escape(id)}"], [id="rp-${CSS.escape(id)}"], [id="dp-${CSS.escape(id)}"]`).forEach((el) => {
      if (el.tagName === 'INPUT') {
        if (el.classList.contains('pv-pass') || el.readOnly) el.value = on ? (e.password || '') : '••••••••••••';
      } else {
        el.textContent = on ? (e.password || '') : (el.id.startsWith('dp-') ? '••••••••••••' : '••••••••');
      }
      el.classList.toggle('masked', !on);
      if (el.id.startsWith('dp-') && on) el.style.letterSpacing = '0';
      if (el.id.startsWith('dp-') && !on) el.style.letterSpacing = '';
    });
    document.querySelectorAll(`[data-act="toggle-reveal"][data-id="${CSS.escape(id)}"]`).forEach((b) => {
      b.innerHTML = AppIcon(on ? 'eyeOff' : 'eye', { size: 'action' });
      b.title = on ? 'Ocultar contraseña' : 'Mostrar contraseña';
      b.setAttribute('aria-label', b.title);
    });
    const dlgEye = document.querySelector(`.detail-dlg [data-act="detail-eye"][data-id="${CSS.escape(id)}"]`);
    if (dlgEye) {
      dlgEye.innerHTML = AppIcon(on ? 'eyeOff' : 'eye', { size: 'action' });
      dlgEye.title = on ? 'Ocultar contraseña' : 'Mostrar contraseña';
      dlgEye.setAttribute('aria-label', dlgEye.title);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Eventos del panel                                                 */
  /* ---------------------------------------------------------------- */
  function wireApp() {
    const cloudEmail = document.querySelector('#cloud-card #cloud-email');
    if (cloudEmail) window.VP.attachEmailSuggest(cloudEmail);
    const cloudCodeMount = document.querySelector('#cloud-card #cloud-code-mount');
    if (cloudCodeMount && S.cloud.verify) {
      const v = S.cloud.verify;
      settingsVerify = window.VP.createCodeVerify(cloudCodeMount, {
        autofocus: true,
        ariaLabel: 'Código de verificación de 6 dígitos',
        onValidate: async (code) => {
          const r = await api({ type: v.purpose === 'register' ? 'vp:cloud-register-verify' : 'vp:cloud-login-verify', email: v.email, code });
          if (r && r.ok) return { status: 'ok' };
          return window.VP.classifyVerifyError(r);
        },
        onSuccess: async () => {
          S.cloud.verify = null;
          await finishCloudLink();
        },
        onStateChange: (state) => {
          const busy = state === 'validating' || state === 'success' || state === 'error';
          document.querySelectorAll('#cloud-card [data-act="cloud-verify"], #cloud-card [data-act="cloud-resend"], #cloud-card [data-act="cloud-verify-cancel"]').forEach((btn) => {
            btn.disabled = busy;
          });
          const verifyBtn = document.querySelector('#cloud-card [data-act="cloud-verify"]');
          if (verifyBtn) verifyBtn.innerHTML = state === 'validating' ? 'Verificando…' : `${AppIcon('shieldCheck', { size: 'action' })} Verificar`;
        },
      });
      if (settingsVerify) {
        settingsVerify.input.id = 'cloud-code';
        settingsVerify.input.setAttribute('aria-label', 'Código de verificación de 6 dígitos');
      }
    }
    const ss = document.getElementById('side-search');
    if (ss) {
      ss.addEventListener('input', debounce(() => { S.query = ss.value; if (S.view !== 'passwords' && S.view !== 'folder') { S.view = 'passwords'; S.category = 'all'; render(); const el = document.getElementById('main-search'); if (el && !document.activeElement.closest('.side')) { /* enfocar buscador principal */ } } else paintListOnly(); }, 100));
      ss.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ss.value) { ss.value = ''; S.query = ''; paintListOnly(); } });
    }
    const ms = document.getElementById('main-search');
    if (ms) {
      ms.addEventListener('input', debounce(() => { S.query = ms.value; if (ss) ss.value = ms.value; paintListOnly(); }, 100));
      ms.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ms.value) { ms.value = ''; S.query = ''; if (ss) ss.value = ''; paintListOnly(); } });
    }
    const sort = document.getElementById('sort-select');
    if (sort) sort.addEventListener('change', () => { S.sort = sort.value; paintListOnly(); });

    // Generador
    const len = document.getElementById('gen-length');
    if (len) len.addEventListener('input', () => {
      S.gen.length = Number(len.value);
      const out = document.getElementById('gen-length-out'); if (out) out.textContent = String(S.gen.length);
      regen(); paintGen();
    });
    app.querySelectorAll('[data-gen]').forEach((cb) => cb.addEventListener('change', () => {
      S.gen[cb.dataset.gen] = cb.checked;
      if (!S.gen.upper && !S.gen.lower && !S.gen.digits && !S.gen.symbols) {
        S.gen[cb.dataset.gen] = true; cb.checked = true; toast('Debe haber al menos un tipo de carácter', 'err', 1800); return;
      }
      regen(); paintGen();
    }));

    // Ajustes
    const langSel = document.getElementById('set-language');
    if (langSel) langSel.addEventListener('change', async () => {
      if (!window.VPI18N) return;
      await window.VPI18N.setLanguage(langSel.value);
      location.reload();
    });
    const keep = document.getElementById('set-keep-session');
    if (keep) keep.addEventListener('change', async () => {
      const wanted = keep.checked;
      const r = await api({ type: 'vp:save-settings', patch: { keepSignedIn: wanted } });
      if (r.ok) {
        S.settings = r.settings;
        toast(wanted ? 'Sesión mantenida: la bóveda no se bloqueará sola' : 'Bloqueo automático reactivado');
        render();
      } else {
        keep.checked = !wanted;
        toast(r.error || 'No se pudo guardar el ajuste', 'err');
      }
    });
    const auto = document.getElementById('set-autolock');
    if (auto) auto.addEventListener('change', async () => {
      const r = await api({ type: 'vp:save-settings', patch: { autoLockMin: Number(auto.value) } });
      if (r.ok) { S.settings = r.settings; toast('Bloqueo automático actualizado'); }
    });
    const copy = document.getElementById('set-copy');
    if (copy) copy.addEventListener('change', async () => {
      const r = await api({ type: 'vp:save-settings', patch: { deleteAfterCopySec: Number(copy.value) } });
      if (r.ok) { S.settings = r.settings; toast('Limpieza del portapapeles actualizada'); }
    });
  }

  /** Re-renderiza solo lista+chips de la vista de contraseñas. */
  function paintListOnly() {
    if (S.screen !== 'app') return;
    if (S.view !== 'passwords' && S.view !== 'folder') { S.view = 'passwords'; S.category = 'all'; render(); return; }
    const content = app.querySelector('.content');
    if (!content) { render(); return; }
    const ms = document.getElementById('main-search');
    const pos = ms && document.activeElement === ms ? ms.selectionStart : null;
    const html = viewPasswords();
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    const newContent = tmp.querySelector('.content');
    if (newContent) {
      // Conserva el buscador tal cual (evita perder el foco y sus listeners al escribir)
      // Reemplaza chips + lista
      const oldChips = content.querySelector('.chips-row'); if (oldChips) oldChips.remove();
      const newChips = newContent.querySelector('.chips-row'); const tools = content.querySelector('.list-tools');
      if (newChips && tools) tools.insertAdjacentElement('afterend', newChips);
      else if (!newChips && tools && tools.nextElementSibling && tools.nextElementSibling.classList.contains('entries-card')) { /* sin chips */ }
      const oldCard = content.querySelector('.entries-card'); const newCard = newContent.querySelector('.entries-card');
      if (oldCard && newCard) oldCard.replaceWith(newCard);
    }
    hydrateIcons(content);
    wireSiteIcons(content);
    if (ms && pos !== null) { ms.focus(); try { ms.setSelectionRange(pos, pos); } catch { /* noop */ } }
    // re-wire del selector de orden
    const sort = document.getElementById('sort-select');
    if (sort) sort.addEventListener('change', () => { S.sort = sort.value; paintListOnly(); });
  }

  function paintGen() {
    const val = document.getElementById('gen-value');
    if (val) val.innerHTML = renderGenValue();
    const st = document.getElementById('gen-strength');
    if (st) { st.dataset.score = String(S.gen.score); st.querySelector('.strength-label').textContent = scoreLabel[S.gen.score]; }
  }

  /* ---------------------------------------------------------------- */
  /* Acciones                                                          */
  /* ---------------------------------------------------------------- */
  async function getFull(id) {
    const e = S.entries.find((x) => x.id === id);
    const t = e && (e.type || 'password');
    // Los documentos pueden ser grandes: su fileData solo llega desde vp:detail.
    if (e && e.password !== undefined && t !== 'document' && !(t === 'card' && e.cardNumber === undefined)) return e;
    if (e && t === 'document' && e.fileDataLoaded) return e;
    const r = await api({ type: 'vp:detail', id });
    if (r && r.locked) { enterGate('lock'); return null; }
    if (r && r.ok) {
      const i = S.entries.findIndex((x) => x.id === id);
      if (i >= 0) S.entries[i] = Object.assign({}, S.entries[i], r.entry, { fileDataLoaded: true });
      return S.entries.find((x) => x.id === id) || r.entry;
    }
    toast((r && r.error) || 'No se pudo leer el elemento', 'err');
    return null;
  }

  async function copyPass(id) {
    const entry = S.entries.find((x) => x.id === id);
    if (entry && (entry.type || 'password') !== 'password') {
      if (entry.type === 'note') { try { await navigator.clipboard.writeText(entry.notes || ''); toast('Nota copiada'); } catch { toast('No se pudo copiar', 'err'); } return; }
      toast('Solo las contraseñas se pueden copiar con este botón', 'err'); return;
    }
    const e = await getFull(id);
    if (!e) return;
    try {
      await navigator.clipboard.writeText(e.password || '');
      toast('Contraseña copiada');
      const sec = Number(S.settings.deleteAfterCopySec) || 0;
      if (sec > 0) {
        setTimeout(async () => {
          try { const cur = await navigator.clipboard.readText(); if (cur === e.password) await navigator.clipboard.writeText(''); toast('Portapapeles limpiado'); } catch { /* sin permiso de lectura: lo dejamos */ }
        }, sec * 1000);
      }
      api({ type: 'vp:mark-copied', id });
      pushRecent({ type: 'copied', id, title: e.title || e.host, username: e.username, text: `Contraseña copiada${e.username ? ' · ' + e.username : ''}` });
    } catch { toast('No se pudo copiar al portapapeles', 'err'); }
  }

  function pushRecent(r) {
    r.at = Date.now();
    S.recent = [r, ...S.recent.filter((x) => !(x.type === r.type && x.id === r.id))].slice(0, 30);
    if (S.view === 'history') paintApp();
  }

  async function toggleReveal(id) {
    const e = await getFull(id);
    if (!e) return;
    if (S.revealed.has(id)) S.revealed.delete(id); else S.revealed.add(id);
    paintReverse(id);
    const passEl = document.getElementById('rp-' + id);
    if (passEl) { passEl.textContent = S.revealed.has(id) ? (e.password || '') : '••••••••'; passEl.classList.toggle('masked', !S.revealed.has(id)); }
  }

  async function fillOnSite(id) {
    const res = await api({ type: 'vp:fill', id });
    if (res && res.ok) {
      const e = S.entries.find((x) => x.id === id);
      toast('Credencial rellenada en la web');
      pushRecent({ type: 'used', id, title: (e && (e.title || e.host)) || 'Web', username: e && e.username, text: `Rellenada en ${S.site ? S.site.host : 'la pestaña activa'}` });
    } else if (res && res.locked) enterGate('lock');
    else toast((res && res.error) || 'No se pudo rellenar', 'err', 3600);
  }

  async function toggleFavorite(id) {
    const e = S.entries.find((x) => x.id === id);
    if (!e) return;
    const r = await api({ type: 'vp:update-meta', id, favorite: !e.favorite });
    if (!r.ok) { toast(r.error || 'No se pudo cambiar', 'err'); return; }
    await refresh(); paintApp();
  }

  async function deleteEntry(id) {
    const e = S.entries.find((x) => x.id === id);
    if (!e) return;
    const info = entryTypeInfo(e.type || 'password');
    const days = (S.trashInfo && S.trashInfo.retentionDays) || 30;
    const ok = await confirmDialog({ title: `¿Mover a la papelera?`, text: `«${e.title || e.host || info.label}» se guardará en la papelera ${days} días. Podrás recuperarlo o eliminarlo definitivamente antes.`, confirmLabel: 'Mover a papelera', danger: true, iconName: 'trash2' });
    if (!ok) return;
    const r = await api({ type: 'vp:delete', id });
    if (!r.ok) { toast(r.error || 'No se pudo eliminar', 'err'); return; }
    S.revealed.delete(id);
    if (S.detail && S.detail.id === id) closeDetail();
    toast(`Guardado en la papelera · ${days} días para recuperarlo`);
    pushRecent({ type: 'deleted', id, title: e.title || e.host, username: e.username, text: `${info.label} enviado a la papelera` });
    await refresh();
    if (S.view === 'trash') await loadTrash();
    paintApp();
  }

  async function restoreTrash(id) {
    const e = S.trash.find((x) => x.id === id);
    const r = await api({ type: 'vp:restore', id });
    if (!r.ok) { if (r.locked) { enterGate('lock'); return; } toast(r.error || 'No se pudo restaurar', 'err'); return; }
    toast(`«${(e && e.title) || 'Elemento'}» restaurado`);
    pushRecent({ type: 'saved', id, title: (e && e.title) || 'Elemento', text: 'Restaurado de la papelera' });
    await refresh(); await loadTrash(); paintApp();
  }

  async function deleteForever(id) {
    const e = S.trash.find((x) => x.id === id);
    const ok = await confirmDialog({ title: '¿Eliminar definitivamente?', text: `«${(e && e.title) || 'Este elemento'}» se borrará para siempre. No se puede deshacer.`, confirmLabel: 'Eliminar definitivamente', danger: true, iconName: 'trash2' });
    if (!ok) return;
    const r = await api({ type: 'vp:delete-forever', id });
    if (!r.ok) { if (r.locked) { enterGate('lock'); return; } toast(r.error || 'No se pudo eliminar', 'err'); return; }
    toast('Eliminado definitivamente');
    await refresh(); await loadTrash(); paintApp();
  }

  async function emptyTrash() {
    if (!S.trash.length) return;
    const ok = await confirmDialog({ title: '¿Vaciar la papelera?', text: `Se eliminarán definitivamente los ${S.trash.length} elementos de la papelera. No se puede deshacer.`, confirmLabel: 'Vaciar papelera', danger: true, iconName: 'trash2' });
    if (!ok) return;
    const r = await api({ type: 'vp:empty-trash' });
    if (!r.ok) { if (r.locked) { enterGate('lock'); return; } toast(r.error || 'No se pudo vaciar', 'err'); return; }
    toast('Papelera vaciada');
    await refresh(); await loadTrash(); paintApp();
  }

  async function createFolder() {
    const name = await promptDialog({ title: 'Nueva carpeta', text: 'Agrupa claves, notas, tarjetas y demás elementos por tema.', label: 'Nombre de la carpeta', confirmLabel: 'Crear carpeta' });
    if (!name) return;
    const r = await api({ type: 'vp:save-folder', name });
    if (!r.ok) { if (r.locked) { enterGate('lock'); return; } toast(r.error || 'No se pudo crear la carpeta', 'err'); return; }
    await refresh();
    S.view = 'folder'; S.folder = r.name; S.category = 'all'; S.revealed.clear();
    toast(`Carpeta «${r.name}» creada`);
    render();
  }

  async function renameFolder(name) {
    const newName = await promptDialog({ title: 'Renombrar carpeta', label: 'Nuevo nombre', value: name, confirmLabel: 'Renombrar' });
    if (!newName || newName === name) return;
    const r = await api({ type: 'vp:rename-folder', name, newName });
    if (!r.ok) { if (r.locked) { enterGate('lock'); return; } toast(r.error || 'No se pudo renombrar', 'err'); return; }
    if (S.folder === name) S.folder = r.name;
    toast('Carpeta renombrada');
    await refresh(); paintApp();
  }

  async function deleteFolder(name) {
    const n = S.entries.filter((e) => e.folder === name).length;
    const ok = await confirmDialog({ title: `¿Eliminar la carpeta «${name}»?`, text: n ? `La carpeta contiene ${n} ${n === 1 ? 'elemento' : 'elementos'}. No se borrarán: se quedarán sin carpeta.` : 'La carpeta está vacía.', confirmLabel: 'Eliminar carpeta', danger: true, iconName: 'trash2' });
    if (!ok) return;
    const r = await api({ type: 'vp:delete-folder', name });
    if (!r.ok) { if (r.locked) { enterGate('lock'); return; } toast(r.error || 'No se pudo eliminar la carpeta', 'err'); return; }
    if (S.folder === name) { S.view = 'passwords'; S.folder = null; }
    toast('Carpeta eliminada');
    await refresh(); paintApp();
  }

  async function lockNow() {
    await api({ type: 'vp:lock', reason: 'manual' });
    S.revealed.clear(); S.entries = []; S.site = null; S.recent = [];
    enterGate('lock', 'Tu bóveda está bloqueada. Vuelve a introducir la contraseña maestra para entrar.');
  }

  /** Descarga un Blob como archivo, con nombre y extensión dados. */
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  const stampDate = () => new Date().toISOString().slice(0, 10);
  const trText = (s) => (window.VPI18N ? window.VPI18N.translateTextValue(s) : s);

  /** Exporta en claro: JSON (copia completa), Excel o CSV con columnas NordPass. */
  async function doExport(format = 'json') {
    const r = await api({ type: 'vp:export' });
    if (!r.ok) { if (r.locked) enterGate('lock'); else toast(r.error || 'No se pudo exportar', 'err'); return; }
    const date = stampDate();
    if (format === 'xlsx') {
      if (!window.VPImport) { toast('No se pudo preparar el Excel', 'err'); return; }
      const bytes = window.VPImport.buildExportXlsx(r.entries || []);
      downloadBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `asyncvault-${date}.xlsx`);
      toast('Excel exportado');
      return;
    }
    if (format === 'csv') {
      if (!window.VPImport) { toast('No se pudo preparar el CSV', 'err'); return; }
      const text = window.VPImport.buildExportCsv(r.entries || []);
      downloadBlob(new Blob([text], { type: 'text/csv;charset=utf-8' }), `asyncvault-${date}.csv`);
      toast('CSV exportado');
      return;
    }
    downloadBlob(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }), `asyncvault-copia-${date}.json`);
    toast('Copia exportada');
  }

  function downloadTemplate(format) {
    if (!window.VPImport) { toast('No se pudo preparar la plantilla', 'err'); return; }
    if (format === 'csv') {
      downloadBlob(new Blob([window.VPImport.buildTemplateCsv()], { type: 'text/csv;charset=utf-8' }), 'asyncvault-plantilla.csv');
    } else {
      downloadBlob(new Blob([window.VPImport.buildTemplateXlsx()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'asyncvault-plantilla.xlsx');
    }
    toast('Plantilla descargada');
  }

  function previewRowsHtml(entries, limit = 6) {
    const list = entries.slice(0, limit);
    if (!list.length) return '';
    const counts = {};
    for (const e of entries) counts[e.type || 'password'] = (counts[e.type || 'password'] || 0) + 1;
    const chips = Object.keys(counts).map((type) => {
      const info = entryTypeInfo(type);
      return `<span class="chip">${esc(info.label)} · ${counts[type]}</span>`;
    }).join('');
    const rows = list.map((e) => {
      const type = e.type || 'password';
      const info = entryTypeInfo(type);
      const title = e.title || e.name || e.contactName || trText('(sin nombre)');
      const detail = type === 'password' ? (e.username || '') : (type === 'contact' ? (e.email || e.phone || '') : '');
      return `<li><span class="type-badge t-${esc(type)}">${esc(info.label)}</span><span class="import-sample-title" data-i18n-skip>${esc(title)}</span><span class="import-sample-meta" data-i18n-skip>${esc([detail, e.folder || ''].filter(Boolean).join(' · '))}</span></li>`;
    }).join('');
    return `<div class="import-counts">${chips}</div><ul class="import-sample">${rows}${entries.length > limit ? `<li class="import-more">… ${entries.length - limit} más</li>` : ''}</ul>`;
  }

  function importLang() {
    return window.VPI18N && typeof window.VPI18N.getLang === 'function' ? (window.VPI18N.getLang() || 'es') : 'es';
  }

  function importIssuesHtml(issues) {
    const errors = issues && Array.isArray(issues.errors) ? issues.errors : [];
    const warnings = issues && Array.isArray(issues.warnings) ? issues.warnings : [];
    const lang = importLang();
    const fmt = (list) => list.slice(0, 20).map((issue) => {
      const text = window.VPImport && typeof window.VPImport.formatIssue === 'function'
        ? window.VPImport.formatIssue(issue, lang)
        : (issue && issue.message) || String(issue);
      return `<li data-i18n-skip>${esc(text)}</li>`;
    }).join('') + (list.length > 20 ? `<li class="import-more" data-i18n-skip>… ${list.length - 20} ${esc(trText('más'))}</li>` : '');
    let html = '';
    if (errors.length) {
      html += `<div class="import-errors" role="alert"><strong>${esc(trText('Errores de validación'))} (${errors.length})</strong><ul>${fmt(errors)}</ul></div>`;
    }
    if (warnings.length) {
      html += `<div class="import-warnings"><strong>${esc(trText('Advertencias'))} (${warnings.length})</strong><ul>${fmt(warnings)}</ul></div>`;
    }
    return html;
  }

  /** Diálogo de importación con asistente de mapeo: paso 1 columnas, paso 2 campos, paso 3 confirmar. */
  function openImportDialog() {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg dlg-wide import-dlg';
    const columns = (window.VPImport ? window.VPImport.TEMPLATE_HEADERS : []).join(', ');
    dlg.innerHTML = `<div class="dlg-body">
      <div class="dlg-head">
        <div>
          <div class="dlg-title">Importar datos</div>
          <p class="dlg-text" style="margin-top:3px">Sube un Excel (.xlsx), CSV o una copia JSON de AsyncVault. Te guiamos para indicar qué contiene cada columna y qué campos quieres cargar.</p>
        </div>
        <button class="icon-btn dlg-close" type="button" data-act="x" title="Cerrar" aria-label="Cerrar">${AppIcon('x', { size: 'action' })}</button>
      </div>
      <div class="import-steps" id="import-steps" aria-hidden="true">
        <span class="import-step on" data-step="1"><b>1</b> Elige qué columnas cargar</span>
        <span class="import-step" data-step="2"><b>2</b> Marca los campos que necesitas</span>
        <span class="import-step" data-step="3"><b>3</b> Revisa y confirma</span>
      </div>
      <section class="import-guide">
        <div class="import-guide-head"><strong>Formato de la hoja</strong><span class="chip blue">Excel .xlsx · CSV</span></div>
        <p>Puedes subir tu archivo tal cual, aunque tenga encabezados propios de otro gestor (NordPass, Chrome, Bitwarden, LastPass, 1Password, KeePass, Dashlane…). En el paso 1 marca qué columna es cada cosa y en el paso 2 revisa los campos que AsyncVault necesita. Lo que no tengas o no quieras cargar, déjalo como «No se carga».</p>
        <code class="import-cols" data-i18n-skip>${esc(columns)}</code>
        <ul class="import-rules">
          <li>password → contraseña; cardnumber → tarjeta; full_name, email o teléfono → contacto; solo note → nota segura.</li>
          <li>La columna folder crea o respeta la carpeta; si falta, se guarda sin carpeta. totp y campos extra se conservan en la nota.</li>
          <li>Las tarjetas necesitan entre 12 y 19 dígitos válidos (Luhn) en cardnumber; CVC de 3–4 dígitos y caducidad MM/AAAA, MM/AA o AAAA-MM.</li>
          <li>Se validan encabezados (sin columnas duplicadas ni desconocidas con datos), tipos, URL, correo, teléfono, tarjetas y longitudes antes de importar. Si una fila tiene un error, se muestra el detalle y no se importa nada hasta corregir el archivo.</li>
          <li>Las copias JSON de AsyncVault conservan todos los tipos, adjuntos y la papelera.</li>
        </ul>
        <div class="import-tpl-actions">
          <span>Descarga una plantilla lista para rellenar:</span>
          <button class="btn btn-outline btn-sm" type="button" data-act="tpl-xlsx">${AppIcon('download', { size: 'action' })} Plantilla Excel</button>
          <button class="btn btn-outline btn-sm" type="button" data-act="tpl-csv">${AppIcon('download', { size: 'action' })} Plantilla CSV</button>
        </div>
      </section>
      <div class="import-pick">
        <button class="btn btn-primary" type="button" data-act="pick-file">${AppIcon('upload', { size: 'action' })} Elegir archivo…</button>
        <input type="file" id="import-file" class="sr-only" accept=".xlsx,.csv,.json,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
        <span class="import-filename" id="import-filename" data-i18n-skip></span>
      </div>
      <div id="import-mapper"></div>
      <div class="import-status" id="import-status" role="status" aria-live="polite"></div>
      <div class="import-preview" id="import-preview"></div>
      <label class="toggle-row import-replace hidden" id="import-replace-row">
        <span>Borrar lo que tengo ahora y reemplazar la bóveda</span>
        <input class="toggle" type="checkbox" id="import-replace">
      </label>
      <div class="field-error" id="import-error" role="alert"></div>
      <div class="dlg-actions">
        <button class="btn btn-ghost" type="button" data-act="cancel">Cancelar</button>
        <button class="btn btn-primary" type="button" data-act="do-import" id="import-confirm" disabled>Importar</button>
      </div>
    </div>`;
    document.body.appendChild(dlg);
    hydrateIcons(dlg);
    const $ = (sel) => dlg.querySelector(sel);
    const fileInput = $('#import-file');
    const filenameEl = $('#import-filename');
    const statusEl = $('#import-status');
    const previewEl = $('#import-preview');
    const errorEl = $('#import-error');
    const confirmBtn = $('#import-confirm');
    const replaceRow = $('#import-replace-row');
    const replaceCb = $('#import-replace');
    const mapperEl = $('#import-mapper');
    let parsed = null;
    let busy = false;
    let work = null;
    let revalSeq = 0;

    const close = () => { try { dlg.close(); } catch { /* noop */ } dlg.remove(); };
    const setError = (msg) => { errorEl.textContent = msg || ''; };
    const setStatus = (msg) => { statusEl.textContent = msg || ''; };
    const L = (es, en) => (importLang() === 'en' ? en : es);
    const setStep = (n) => {
      dlg.querySelectorAll('#import-steps .import-step').forEach((el) => {
        const s = Number(el.dataset.step);
        el.classList.toggle('on', s === n);
        el.classList.toggle('done', s < n);
      });
    };
    const resetResults = () => {
      parsed = null; setError(''); setStatus(''); previewEl.innerHTML = ''; confirmBtn.disabled = true;
      confirmBtn.textContent = trText('Importar');
      replaceRow.classList.add('hidden'); replaceCb.checked = false; replaceCb.disabled = false;
    };
    const resetWork = () => {
      work = null; mapperEl.innerHTML = ''; resetResults(); setStep(1);
    };

    function renderValidationResult(res, meta) {
      const entries = res.entries || [];
      const errors = res.errors || [];
      const warnings = res.warnings || [];
      const canImport = errors.length === 0 && entries.length > 0;
      const kind = meta && meta.kind === 'json' ? 'json' : 'sheet';
      if (errors.length) {
        const n = errors.length;
        setStatus(trText(`${n} ${n === 1 ? 'error' : 'errores'} de validación · no se importará nada hasta corregir el archivo.`));
        setError(trText('Corrige los errores de validación antes de importar.'));
      } else if (!entries.length) {
        setStatus(trText('El archivo no contiene elementos para importar.'));
        setError(trText('El archivo no contiene elementos para importar.'));
      } else {
        let msg = `${entries.length} ${entries.length === 1 ? 'elemento listo' : 'elementos listos'} para importar`;
        if (kind === 'json' && res.trashCount) msg += ` · ${res.trashCount} en la papelera`;
        if (warnings.length) msg += ` · ${warnings.length} ${warnings.length === 1 ? 'advertencia' : 'advertencias'}`;
        msg += '.';
        setStatus(trText(msg));
        setError('');
      }
      const pv = previewRowsHtml(entries);
      const issues = importIssuesHtml({ errors, warnings });
      previewEl.innerHTML = (pv || issues) ? `${pv}${issues}` : '';
      confirmBtn.textContent = entries.length === 1 ? 'Importar 1 elemento' : `Importar ${entries.length} elementos`;
      confirmBtn.disabled = !canImport;
      replaceRow.classList.toggle('hidden', !canImport);
      if (!canImport) replaceCb.checked = false;
      return canImport;
    }

    /* ---------------- asistente de mapeo ---------------- */
    const TYPE_KEYS = ['password', 'card', 'contact', 'note', 'passkey', 'document'];
    const TYPE_META = {
      password: { label: 'Contraseña', labelEn: 'Password', icon: 'keyRound' },
      card: { label: 'Tarjeta', labelEn: 'Card', icon: 'creditCard' },
      contact: { label: 'Contacto', labelEn: 'Contact', icon: 'userRound' },
      note: { label: 'Nota segura', labelEn: 'Secure note', icon: 'fileText' },
      passkey: { label: 'Passkey', labelEn: 'Passkey', icon: 'fingerprint' },
      document: { label: 'Documento', labelEn: 'Document', icon: 'fileText' },
    };
    const INSTRUCTION_SHEET_RE = /^(formato|formats?|instruc|ayuda|help|readme|l[eé]eme|gu[ií]a|notes?$)/i;
    const typeLabel = (key) => { const t = TYPE_META[key]; return t ? L(t.label, t.labelEn) : key; };
    const fieldLabel = (key) => {
      const pair = window.VPImport && window.VPImport.MAP_FIELD_LABELS && window.VPImport.MAP_FIELD_LABELS[key];
      if (pair) return L(pair[0], pair[1]);
      return key;
    };
    const fieldMeta = (key) => (window.VPImport ? window.VPImport.MAP_FIELD_BY_KEY.get(key) : null);
    const colLabel = (col) => (col && col.name ? col.name : L('Columna', 'Column') + ' ' + ((col ? col.index : 0) + 1));
    const sampleOf = (col) => {
      const s = (col && col.samples || []).filter(Boolean).join(' · ');
      return s || L('(vacía)', '(empty)');
    };
    const isMappedField = (k) => !!(k && k !== 'type' && k !== 'ignore' && k !== 'omit' && fieldMeta(k));

    const enabledSheets = () => (work ? work.sheets.filter((s) => s.enabled) : []);

    /** Tipos de elemento a los que apunta el mapeo actual de una hoja. */
    function sheetTypes(sheet) {
      const fields = new Set();
      for (const col of sheet.columns) if (isMappedField(sheet.map[col.index])) fields.add(sheet.map[col.index]);
      const types = new Set();
      for (const k of fields) {
        if (k === 'email') continue; // ambiguo: usuario de contraseña o correo de contacto
        const meta = fieldMeta(k);
        if (meta && meta.types.length === 1) types.add(meta.types[0]);
      }
      if (!types.size) {
        if (fields.has('email') && !fields.has('password') && !fields.has('username') && !fields.has('url')) types.add('contact');
        else if (fields.has('password') || fields.has('username') || fields.has('url') || fields.has('email')) types.add('password');
        else if (fields.has('notes')) types.add('note');
        else types.add('password');
      }
      return TYPE_KEYS.filter((t) => types.has(t));
    }

    /** Columnas con datos que la persona dejó como «No se carga». */
    function ignoredDataCols(sheet) {
      return sheet.columns.filter((c) => sheet.map[c.index] === 'ignore' && (c.nonEmpty || 0) > 0);
    }

    function roleOptionsHtml(selected) {
      const fieldOpt = (f) => `<option value="${f.key}" ${selected === f.key ? 'selected' : ''}>${esc(fieldLabel(f.key))}</option>`;
      const common = window.VPImport.MAP_FIELDS.filter((f) => f.types.length > 1);
      const groups = TYPE_KEYS.map((t) => {
        const fields = window.VPImport.MAP_FIELDS.filter((f) => f.types.length === 1 && f.types.includes(t));
        if (!fields.length) return '';
        return `<optgroup label="${esc(typeLabel(t))}">${fields.map(fieldOpt).join('')}</optgroup>`;
      }).join('');
      return `<option value="omit" ${selected === 'omit' ? 'selected' : ''}>${esc(L('— Elige qué contiene esta columna —', '— Choose what this column contains —'))}</option>`
        + `<option value="ignore" ${selected === 'ignore' ? 'selected' : ''}>${esc(L('No se carga (ignorar esta columna)', 'Do not import (ignore this column)'))}</option>`
        + `<option value="type" ${selected === 'type' ? 'selected' : ''}>${esc(L('Tipo de elemento (password/card/note/contact/passkey/document)', 'Item type (password/card/note/contact/passkey/document)'))}</option>`
        + `<optgroup label="${esc(L('Comunes', 'Common'))}">${common.map(fieldOpt).join('')}</optgroup>`
        + groups;
    }

    function sheetPickerHtml() {
      if (!work || work.sheets.length <= 1) return '';
      return `<div class="map-sheets-pick"><span>${esc(L('Hojas a importar:', 'Sheets to import:'))}</span>`
        + work.sheets.map((sheet) => `<label class="map-check"><input type="checkbox" class="map-sheet-on" data-key="${esc(sheet.key)}" ${sheet.enabled ? 'checked' : ''}><span data-i18n-skip>${esc(sheet.name)}</span></label>`).join('')
        + '</div>';
    }

    function renderStep1() {
      if (!work) return;
      const sheetsHtml = work.sheets.map((sheet, si) => {
        const picker = work.sheets.length > 1
          ? `<label class="map-check map-sheet-toggle"><input type="checkbox" class="map-sheet-on" data-key="${esc(sheet.key)}" ${sheet.enabled ? 'checked' : ''}><strong data-i18n-skip>${esc(sheet.name)}</strong></label>`
          : `<div class="map-sheet-head"><strong data-i18n-skip>${esc(sheet.name || L('Hoja 1', 'Sheet 1'))}</strong></div>`;
        if (!sheet.enabled) return `<div class="map-sheet off" data-sheet="${si}">${picker}</div>`;
        const rows = sheet.columns.map((col) => {
          const sel = sheet.map[col.index] || 'omit';
          return `<tr data-col="${col.index}">
            <td><div class="map-col-name" data-i18n-skip>${esc(colLabel(col))}</div><div class="map-samples" data-i18n-skip>${esc(sampleOf(col))}</div></td>
            <td><select class="select map-role" data-sheet="${si}" data-col="${col.index}" aria-label="${esc(L('Qué contiene la columna', 'What the column contains'))}" data-i18n-skip>${roleOptionsHtml(sel)}</select></td>
          </tr>`;
        }).join('');
        const ignored = ignoredDataCols(sheet);
        const ignoredHtml = ignored.length
          ? `<p class="map-ignored">${esc(L('No se cargarán los datos de:', 'Data from these columns will not be imported:'))} ${esc(ignored.map(colLabel).join(', '))}.</p>`
          : '';
        const detected = TYPE_KEYS.filter((t) => sheet.guessed && sheet.guessed[t]);
        return `<div class="map-sheet" data-sheet="${si}">
          ${picker}
          ${detected.length ? `<p class="map-hint">${esc(L('Columnas reconocidas como:', 'Columns recognized as:'))} ${esc(detected.map(typeLabel).join(', '))}. ${esc(L('Revisa que cada columna tenga el campo correcto.', 'Check that each column has the right field.'))}</p>` : ''}
          <div class="map-table-wrap"><table class="map-table"><thead><tr><th>${esc(L('Columna del archivo', 'File column'))}</th><th>${esc(L('¿Qué contiene?', 'What does it contain?'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
          ${ignoredHtml}
        </div>`;
      }).join('');
      mapperEl.innerHTML = `<div class="map-panel" data-step="1">
        <div class="map-head"><div><strong>${esc(L('Paso 1 · ¿Qué hay en cada columna?', 'Step 1 · What is in each column?'))}</strong><p>${esc(L('Indica qué representa cada columna de tu archivo. Elige el campo que quieras para cada una o «No se carga» para lo que no vayas a importar.', 'Tell us what each column of your file represents. Pick the field you want for each one or “Do not import” for anything you do not want to load.'))}</p></div></div>
        ${sheetPickerHtml()}
        ${sheetsHtml}
        <div class="map-actions">
          <span class="map-hint">${esc(L('En el paso 2 verás qué campos necesita AsyncVault y podrás marcar la columna de cada uno.', 'In step 2 you will see which fields AsyncVault needs and can choose the column for each one.'))}</span>
          <button class="btn btn-primary btn-sm" type="button" data-act="map-next">${esc(L('Siguiente: campos', 'Next: fields'))} ${AppIcon('chevronRight', { size: 'action' })}</button>
        </div>
      </div>`;
      hydrateIcons(mapperEl);
      mapperEl.onchange = (ev) => {
        const t = ev.target;
        if (t.classList.contains('map-role')) {
          const si = Number(t.dataset.sheet);
          const sheet = work.sheets[si];
          const col = Number(t.dataset.col);
          const val = t.value;
          if (val === 'type') {
            // Solo puede haber una columna de tipo por hoja.
            for (const c of sheet.columns) if (c.index !== col && sheet.map[c.index] === 'type') sheet.map[c.index] = 'ignore';
          }
          if (val !== 'omit' && val !== 'ignore' && val !== 'type') {
            // Un campo solo puede recibir una columna: libera la anterior.
            for (const c of sheet.columns) if (c.index !== col && sheet.map[c.index] === val) sheet.map[c.index] = 'ignore';
          }
          sheet.map[col] = val;
          renderStep1();
        } else if (t.classList.contains('map-sheet-on')) {
          const sheet = work.sheets.find((s) => s.key === t.dataset.key);
          if (!sheet) return;
          sheet.enabled = t.checked;
          renderStep1();
        }
      };
      mapperEl.querySelector('[data-act="map-next"]').addEventListener('click', () => {
        if (!enabledSheets().length) { setError(L('Selecciona al menos una hoja para importar.', 'Select at least one sheet to import.')); return; }
        setError('');
        renderStep2();
      });
    }

    function renderStep2() {
      if (!work) return;
      const blocks = [];
      for (const sheet of enabledSheets()) {
        for (const type of sheetTypes(sheet)) blocks.push({ sheet, type });
      }
      const blocksHtml = blocks.map((b) => {
        const { sheet, type } = b;
        const meta = fieldMeta(type) ? null : null;
        const mappedForType = new Set();
        for (const col of sheet.columns) {
          const k = sheet.map[col.index];
          const fm = fieldMeta(k);
          if (fm && fm.types.includes(type)) mappedForType.add(k);
        }
        const typeFields = window.VPImport.MAP_FIELDS.filter((f) => f.types.includes(type));
        const requiredGroups = window.VPImport.REQUIRED_ANY[type] || [];
        const requiredKeys = new Set(requiredGroups.flat());
        const suggestedKeys = new Set(window.VPImport.SUGGESTED_FIELDS[type] || []);
        const order = (f) => (requiredKeys.has(f.key) ? 0 : suggestedKeys.has(f.key) ? 1 : 2);
        const fields = typeFields.slice().sort((a, b2) => order(a) - order(b2));
        const missingGroups = requiredGroups.filter((g) => !g.some((k) => mappedForType.has(k)));
        const rows = fields.map((f) => {
          const curCol = sheet.columns.find((c) => sheet.map[c.index] === f.key);
          const colOpts = `<option value="ignore" ${curCol ? '' : 'selected'}>${esc(L('No se carga', 'Do not import'))}</option>`
            + sheet.columns.filter((c) => sheet.map[c.index] !== 'type').map((c) => `<option value="${c.index}" ${curCol && curCol.index === c.index ? 'selected' : ''}>${esc(colLabel(c))}</option>`).join('');
          const value = curCol ? (sheet.columnValues[curCol.index] || '') : '';
          const req = requiredKeys.has(f.key);
          const sug = suggestedKeys.has(f.key);
          const badge = req ? `<span class="map-req">${esc(L('obligatorio', 'required'))}</span>`
            : sug ? `<span class="map-sug">${esc(L('recomendado', 'recommended'))}</span>` : '';
          const missing = req && !curCol ? ` <span class="map-missing">${esc(L('falta esta columna', 'this column is missing'))}</span>` : '';
          return `<tr data-field="${f.key}" class="${req && !curCol ? 'missing' : ''}">
            <td><strong>${esc(fieldLabel(f.key))}</strong> ${badge}</td>
            <td><select class="select map-field-select" data-sheet="${work.sheets.indexOf(sheet)}" data-field="${f.key}" aria-label="${esc(fieldLabel(f.key))}" data-i18n-skip>${colOpts}</select>${missing}</td>
            <td class="map-value" data-i18n-skip>${value ? esc(value.slice(0, 80)) : `<span class="map-muted">${esc(L('(vacío)', '(empty)'))}</span>`}</td>
          </tr>`;
        }).join('');
        const missingText = missingGroups.map((g) => g.map(fieldLabel).join(' / ')).join('; ');
        const alertHtml = missingGroups.length
          ? `<p class="map-block-error">${esc(L('Falta un campo obligatorio:', 'A required field is missing:'))} ${esc(missingText)}. ${esc(L('Elige una columna o, si no existe en tu archivo, la importación se bloqueará al validar.', 'Choose a column or, if it does not exist in your file, the import will be blocked during validation.'))}</p>`
          : '';
        return `<div class="map-block" data-sheet="${work.sheets.indexOf(sheet)}" data-type="${type}">
          <div class="map-block-head">
            <span class="map-type-ic t-${esc(type)}">${AppIcon(TYPE_META[type].icon, { size: 'action' })}</span>
            <strong>${esc(typeLabel(type))}</strong>
            <span class="map-sheet-tag" data-i18n-skip>${esc(sheet.name || L('Hoja 1', 'Sheet 1'))}</span>
          </div>
          ${alertHtml}
          <div class="map-table-wrap"><table class="map-table"><thead><tr><th>${esc(L('Campo de AsyncVault', 'AsyncVault field'))}</th><th>${esc(L('Columna de tu archivo', 'Column in your file'))}</th><th>${esc(L('Valor que se cargará (primer dato)', 'Value to be imported (first entry)'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
        </div>`;
      }).join('');
      mapperEl.innerHTML = `<div class="map-panel" data-step="2">
        <div class="map-head"><div><strong>${esc(L('Paso 2 · Marca las columnas de cada campo', 'Step 2 · Match the column for each field'))}</strong><p>${esc(L('Estos son los campos que necesita AsyncVault para cada tipo. Revisa la columna asignada a cada uno; si un dato no existe en tu archivo o no quieres cargarlo, deja «No se carga».', 'These are the fields AsyncVault needs for each type. Check the column assigned to each one; if something does not exist in your file or you do not want to load it, leave “Do not import”.'))}</p></div></div>
        ${blocksHtml}
        <div class="map-actions">
          <button class="btn btn-ghost btn-sm" type="button" data-act="map-back">${AppIcon('arrowLeft', { size: 'action' })} ${esc(L('Atrás', 'Back'))}</button>
          <span class="map-hint">${esc(L('Cada campo solo puede recibir una columna. La validación de abajo se actualiza en cuanto cambias una asignación.', 'Each field can only receive one column. The validation below updates as soon as you change an assignment.'))}</span>
        </div>
      </div>`;
      hydrateIcons(mapperEl);
      mapperEl.onchange = (ev) => {
        const t = ev.target;
        if (!t.classList.contains('map-field-select')) return;
        const si = Number(t.dataset.sheet);
        const sheet = work.sheets[si];
        const field = t.dataset.field;
        const val = t.value;
        // Quita este campo de cualquier otra columna de la hoja.
        for (const c of sheet.columns) if (c.index !== Number(val) && sheet.map[c.index] === field) sheet.map[c.index] = 'ignore';
        if (val === 'ignore') {
          renderStep2();
          revalidate();
          return;
        }
        const col = Number(val);
        sheet.map[col] = field;
        renderStep2();
        revalidate();
      };
      mapperEl.querySelector('[data-act="map-back"]').addEventListener('click', () => {
        resetResults(); renderStep1();
      });
      revalidate();
    }

    function revalidate() {
      if (!work) return;
      const seq = ++revalSeq;
      const sheetsOn = enabledSheets();
      if (!sheetsOn.length) {
        resetResults();
        setStatus(L('Selecciona al menos una hoja para importar.', 'Select at least one sheet to import.'));
        setStep(2);
        return;
      }
      const apply = (res) => {
        if (seq !== revalSeq || !work) return;
        if (!res || res.ok === false) {
          parsed = null;
          setStatus(''); setError(trText((res && res.error) || 'No se pudo leer el archivo.')); previewEl.innerHTML = '';
          confirmBtn.disabled = true; replaceRow.classList.add('hidden');
          setStep(2);
          return;
        }
        parsed = { kind: 'sheet', entries: res.entries || [], errors: res.errors || [], warnings: res.warnings || [] };
        const can = renderValidationResult(res, { kind: 'sheet' });
        setStep(can ? 3 : 2);
      };
      try {
        if (work.kind === 'xlsx') {
          const opts = { sheets: {} };
          for (const sheet of work.sheets) {
            opts.sheets[sheet.name] = sheet.enabled ? { map: sheet.map, headerIndex: sheet.headerIndex } : { skip: true };
          }
          Promise.resolve(window.VPImport.parseXlsxBytes(work.bytes, opts)).then(apply).catch((err) => apply({ ok: false, error: (err && err.message) || 'No se pudo leer el Excel.' }));
        } else {
          const sheet = work.sheets[0];
          const res = window.VPImport.parseCsvText(work.text, { customMap: sheet.map, headerIndex: sheet.headerIndex });
          apply(res);
        }
      } catch (err) {
        apply({ ok: false, error: (err && err.message) || 'No se pudo leer el archivo.' });
      }
    }

    /* ---------------- lectura de archivo ---------------- */
    async function readFile(file) {
      resetWork();
      if (!file) return;
      filenameEl.textContent = file.name || '';
      const ext = (String(file.name || '').split('.').pop() || '').toLowerCase();
      setStatus(trText('Leyendo archivo…'));
      try {
        if (file.size > (window.VPImport ? window.VPImport.MAX_IMPORT_BYTES : 15 * 1024 * 1024)) {
          throw new Error('El archivo supera el tamaño máximo de 15 MB.');
        }
        if (ext === 'json') {
          if (!window.VPImport) throw new Error('No se pudo cargar el lector de JSON.');
          const text = await file.text();
          const res = window.VPImport.parseJsonText(text);
          if (!res.ok) throw new Error(res.error || 'El archivo no es un JSON válido.');
          parsed = {
            kind: 'json', text, total: res.incomingCount != null ? res.incomingCount : (res.entries || []).length,
            trashCount: res.trashCount || 0, entries: res.entries || [], errors: res.errors || [], warnings: res.warnings || [],
          };
          setStep(3);
          renderValidationResult(res, { kind: 'json' });
          return;
        }
        let kind;
        let bytes = null;
        let text = '';
        let analyses = [];
        let rawSheets = [];
        if (ext === 'xlsx') {
          if (!window.VPImport) throw new Error('No se pudo cargar el lector de Excel.');
          kind = 'xlsx';
          bytes = new Uint8Array(await file.arrayBuffer());
          const analysis = await window.VPImport.analyzeXlsx(bytes);
          if (!analysis.ok) throw new Error(analysis.error || 'No se pudo leer el Excel.');
          analyses = analysis.sheets;
          rawSheets = await window.VPImport.parseXlsx(bytes);
        } else if (ext === 'csv' || file.type === 'text/csv') {
          if (!window.VPImport) throw new Error('No se pudo cargar el lector de CSV.');
          kind = 'csv';
          text = await file.text();
          const analysis = window.VPImport.analyzeCsv(text);
          if (!analysis.ok) throw new Error(analysis.error || 'No se pudo leer el CSV.');
          analyses = analysis.sheets;
          rawSheets = [{ name: '', rows: window.VPImport.parseCsv(text) }];
        } else {
          throw new Error('Formato no compatible. Usa un archivo Excel .xlsx, CSV o JSON.');
        }
        const sheets = analyses.map((a, idx) => {
          const raw = rawSheets.find((s) => (s.name || '') === (a.name || '')) || (rawSheets[idx] || { rows: [] });
          const rows = raw.rows || [];
          const columnValues = {};
          const map = {};
          for (const col of a.columns) {
            let val = '';
            for (let i = a.headerIndex + 1; i < rows.length; i++) {
              const v = String((rows[i] || [])[col.index] == null ? '' : (rows[i] || [])[col.index]).trim();
              if (v) { val = v; break; }
            }
            columnValues[col.index] = val;
            if (col.suggested === 'type') map[col.index] = 'type';
            else if (isMappedField(col.suggested)) map[col.index] = col.suggested;
            else map[col.index] = col.nonEmpty > 0 ? 'omit' : 'ignore';
          }
          const instruction = analyses.length > 1 && INSTRUCTION_SHEET_RE.test(a.name || '');
          return {
            key: `${idx}:${a.name || ''}`, name: a.name || '', headerIndex: a.headerIndex,
            columns: a.columns, columnValues, map, guessed: a.guessed || {}, enabled: !instruction,
          };
        });
        if (!sheets.length) throw new Error('No se reconoció la fila de encabezados. Descarga la plantilla e incluye columnas como name, url, username, password, note o folder.');
        work = { kind, bytes, text, sheets };
        setStatus('');
        setStep(1);
        renderStep1();
      } catch (err) {
        setStatus('');
        setError(trText((err && err.message) || 'No se pudo leer el archivo.'));
      }
    }

    fileInput.addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0];
      if (f) readFile(f);
    });
    dlg.querySelector('[data-act="pick-file"]').addEventListener('click', () => { if (!busy) fileInput.click(); });
    dlg.querySelector('[data-act="tpl-xlsx"]').addEventListener('click', () => downloadTemplate('xlsx'));
    dlg.querySelector('[data-act="tpl-csv"]').addEventListener('click', () => downloadTemplate('csv'));
    dlg.querySelector('[data-act="x"]').addEventListener('click', close);
    dlg.querySelector('[data-act="cancel"]').addEventListener('click', close);
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg && !busy) close(); });
    dlg.addEventListener('cancel', (ev) => { if (busy) ev.preventDefault(); });
    dlg.querySelector('[data-act="do-import"]').addEventListener('click', async () => {
      if (!parsed || busy) return;
      if ((parsed.errors && parsed.errors.length) || !(parsed.entries && parsed.entries.length)) return;
      const replace = !!replaceCb.checked;
      const count = parsed.kind === 'json' ? parsed.total : parsed.entries.length;
      if (replace) {
        const ok = await confirmDialog({
          title: '¿Reemplazar la bóveda actual?',
          text: `Se borrarán los elementos actuales y se importarán ${count} ${count === 1 ? 'elemento' : 'elementos'}. Esta acción no se puede deshacer.`,
          confirmLabel: 'Reemplazar e importar', danger: true, iconName: 'triangleAlert',
        });
        if (!ok) return;
      }
      busy = true; setError(''); confirmBtn.disabled = true;
      replaceCb.disabled = true;
      let r;
      if (parsed.kind === 'json') r = await api({ type: 'vp:import', text: parsed.text, replace });
      else r = await api({ type: 'vp:import-data', entries: parsed.entries, replace });
      busy = false;
      if (!r.ok) {
        if (r.locked) { close(); enterGate('lock'); return; }
        setError(trText(r.error || 'No se pudo importar'));
        if (Array.isArray(r.errors) && r.errors.length) {
          previewEl.innerHTML = importIssuesHtml({ errors: r.errors, warnings: [] }) + previewEl.innerHTML;
        }
        confirmBtn.disabled = !parsed || !!(parsed.errors && parsed.errors.length);
        replaceCb.disabled = false;
        return;
      }
      close();
      toast(`Importados ${r.added} ${r.added === 1 ? 'elemento' : 'elementos'}${r.skipped ? ` · ${r.skipped} omitidos` : ''}`);
      await refresh();
      S.view = 'passwords'; S.category = 'all'; S.folder = null; S.query = ''; render();
    });
    dlg.showModal();
  }

  /* --------------------------- editor ------------------------------ */
  function closeTopDialog() { const ds = document.querySelectorAll('dialog[open]'); if (ds.length) { const d = ds[ds.length - 1]; try { d.close(); } catch { /* noop */ } d.remove(); } }

  /** Diálogo pequeño para crear/renombrar carpeta o pedir un texto. */
  function promptDialog({ title, text = '', label = 'Nombre', value = '', confirmLabel = 'Guardar', maxLength = 40 }) {
    return new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'dlg';
      dlg.innerHTML = `<form class="dlg-body" novalidate>
        <div class="dlg-head"><div><div class="dlg-title">${esc(title)}</div>${text ? `<p class="dlg-text" style="margin-top:3px">${esc(text)}</p>` : ''}</div><button class="icon-btn dlg-close" type="button" data-act="x" title="Cerrar" aria-label="Cerrar">${AppIcon('x', { size: 'action' })}</button></div>
        <div class="field"><span class="field-label">${esc(label)}</span><input class="input" name="value" value="${esc(value)}" maxlength="${maxLength}" autocomplete="off" autofocus></div>
        <div class="field-error" id="prompt-error" role="alert"></div>
        <div class="dlg-actions"><button class="btn btn-ghost" type="button" data-act="cancel">Cancelar</button><button class="btn btn-primary" type="submit">${esc(confirmLabel)}</button></div>
      </form>`;
      document.body.appendChild(dlg);
      hydrateIcons(dlg);
      let done = false;
      const finish = (v) => { if (done) return; done = true; try { dlg.close(); } catch { /* noop */ } dlg.remove(); resolve(v); };
      dlg.querySelector('[data-act="x"]').addEventListener('click', () => finish(null));
      dlg.querySelector('[data-act="cancel"]').addEventListener('click', () => finish(null));
      dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); finish(null); });
      dlg.addEventListener('click', (ev) => { if (ev.target === dlg) finish(null); });
      const form = dlg.querySelector('form');
      const input = dlg.querySelector('input');
      form.addEventListener('submit', (ev) => { ev.preventDefault(); const v = input.value.trim(); if (!v) { dlg.querySelector('#prompt-error').textContent = 'Escribe un valor.'; input.focus(); return; } finish(v); });
      dlg.showModal();
      setTimeout(() => { input.focus(); input.select(); }, 0);
    });
  }

  /** Selector de tipo al crear un elemento nuevo. */
  function openNewChooser(initialType = 'password', preset = {}, passwordPreset = {}) {
    const types = ENTRY_TYPES;
    if (preset && preset.type) { openEditor(preset); return; }
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg dlg-wide type-chooser';
    const desc = {
      password: 'Usuario, contraseña y sitio web. Se rellena sola en las webs.',
      passkey: 'Credencial de llave de acceso: sitio, usuario e ID de la credencial.',
      note: 'Texto libre cifrado: notas, claves de recuperación, PIN…',
      card: 'Número, titular, caducidad y CVV de una tarjeta.',
      contact: 'Nombre, correo, teléfono, dirección y empresa.',
      document: 'Número de documento o pasaporte y archivo adjunto (máx. 1 MB).',
    };
    dlg.innerHTML = `<div class="dlg-body">
      <div class="dlg-head">
        <div><div class="dlg-title">¿Qué quieres guardar?</div><p class="dlg-text" style="margin-top:3px">Elige el tipo de elemento. Podrás cambiarlo o editarlo cuando quieras.</p></div>
        <button class="icon-btn dlg-close" type="button" data-act="close" title="Cerrar" aria-label="Cerrar">${AppIcon('x', { size: 'action' })}</button>
      </div>
      <div class="type-grid">
        ${types.map((t) => {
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
      const init = Object.assign({}, preset, t === 'password' ? passwordPreset : {}, { type: t, id: null });
      openEditor(init, { focus: 'title' });
    }));
    dlg.showModal();
  }

  function openEditor(initial, opts = {}) {
    const e = Object.assign({
      id: null, type: 'password', title: '', url: '', username: '', password: '', notes: '', folder: '', favorite: false, host: '',
      rpId: '', credentialId: '', publicKey: '', privateKey: '',
      cardholder: '', cardNumber: '', cardBrand: '', expMonth: '', expYear: '', cvv: '',
      contactName: '', email: '', phone: '', address: '', company: '',
      documentType: '', documentNumber: '', documentHolder: '', documentExpiry: '', documentIssuer: '', fileName: '', mimeType: '', fileData: '', fileSize: 0,
    }, initial || {});
    if (!ENTRY_TYPES.includes(e.type)) e.type = 'password';
    if (e.url && !e.host) e.host = hostnameOf(e.url);
    if (!e.title && e.host) e.title = baseName(e.host);
    const type = e.type;
    const isEdit = !!e.id;
    const folders = S.stats.folders || [];
    const info = entryTypeInfo(type);
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg dlg-wide';
    const field = (label, name, value, ph = '', extra = '') => `<label class="field"><span class="field-label">${esc(label)}</span><input class="input" name="${name}" placeholder="${esc(ph)}" value="${esc(value || '')}" autocomplete="off" spellcheck="false" ${extra}></label>`;
    let body = '';

    if (type === 'password') {
      body = `
        ${field('Nombre', 'title', e.title, 'Google, Banco, Netflix…', 'maxlength="80" ' + (opts.focus && opts.focus !== 'title' ? '' : 'autofocus'))}
        <div class="field-row-2">
          <label class="field"><span class="field-label">Sitio web</span><input class="input" name="url" placeholder="google.com" value="${esc(e.url || e.host)}" spellcheck="false" autocomplete="off"></label>
          <label class="field"><span class="field-label">Carpeta</span><input class="input" name="folder" list="vp-folders" placeholder="Sin carpeta" value="${esc(e.folder || '')}" maxlength="40" autocomplete="off"><datalist id="vp-folders">${folders.map((f) => `<option value="${esc(f)}">`).join('')}</datalist></label>
        </div>
        <label class="field"><span class="field-label">Usuario o correo</span><input class="input" name="username" placeholder="tu@correo.com" value="${esc(e.username)}" autocomplete="off" spellcheck="false" ${opts.focus === 'username' ? 'autofocus' : ''}></label>
        <div class="field">
          <span class="field-label">Contraseña</span>
          <div class="input-wrap"><input class="input mono" name="password" id="entry-password" type="password" placeholder="Contraseña" value="${esc(e.password || '')}" autocomplete="new-password" spellcheck="false"><button class="icon-btn input-reveal" type="button" data-act="toggle-pw" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button></div>
          <div class="row" style="gap:8px;align-items:center"><div style="flex:1"><div class="strength" data-score="${e.password ? scorePassword(e.password) : 0}"><div class="strength-bars"><i></i><i></i><i></i><i></i></div><span class="strength-label">${e.password ? scoreLabel[scorePassword(e.password)] : 'Sin contraseña'}</span></div></div><button class="btn btn-soft btn-sm" type="button" data-act="gen">${AppIcon('refreshCw', { size: 'action' })} Generar</button></div>
        </div>
        <label class="field"><span class="field-label">Nota <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea" name="notes" placeholder="Preguntas de seguridad, PIN, observaciones…" maxlength="4000" rows="2">${esc(e.notes || '')}</textarea></label>`;
    } else if (type === 'passkey') {
      body = `
        ${field('Nombre', 'title', e.title, 'Passkey de google.com', 'maxlength="80" ' + (opts.focus ? '' : 'autofocus'))}
        <div class="field-row-2">
          <label class="field"><span class="field-label">Sitio / dominio (RP)</span><input class="input" name="rpId" placeholder="google.com" value="${esc(e.rpId || e.host || '')}" spellcheck="false" autocomplete="off"></label>
          <label class="field"><span class="field-label">Carpeta</span><input class="input" name="folder" list="vp-folders" placeholder="Sin carpeta" value="${esc(e.folder || '')}" maxlength="40" autocomplete="off"><datalist id="vp-folders">${folders.map((f) => `<option value="${esc(f)}">`).join('')}</datalist></label>
        </div>
        ${field('Usuario o correo', 'username', e.username, 'tu@correo.com')}
        <label class="field"><span class="field-label">ID de la credencial</span><input class="input mono" name="credentialId" placeholder="Identificador de la passkey (obligatorio)" value="${esc(e.credentialId || '')}" spellcheck="false" autocomplete="off" required></label>
        <div class="field-row-2">
          <label class="field"><span class="field-label">Clave pública <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea mono" name="publicKey" rows="2" placeholder="Base64/JSON" maxlength="8192">${esc(e.publicKey || '')}</textarea></label>
          <label class="field"><span class="field-label">Clave privada <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea mono" name="privateKey" rows="2" placeholder="Se guarda cifrada" maxlength="16384">${esc(e.privateKey || '')}</textarea></label>
        </div>
        <label class="field"><span class="field-label">Nota <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea" name="notes" placeholder="Dispositivo donde se creó, observaciones…" maxlength="4000" rows="2">${esc(e.notes || '')}</textarea></label>`;
    } else if (type === 'note') {
      body = `
        ${field('Título', 'title', e.title, 'Claves de recuperación, PIN del móvil…', 'maxlength="80" ' + (opts.focus ? '' : 'autofocus'))}
        <label class="field"><span class="field-label">Carpeta</span><input class="input" name="folder" list="vp-folders" placeholder="Sin carpeta" value="${esc(e.folder || '')}" maxlength="40" autocomplete="off"><datalist id="vp-folders">${folders.map((f) => `<option value="${esc(f)}">`).join('')}</datalist></label>
        <label class="field"><span class="field-label">Contenido</span><textarea class="textarea" name="notes" rows="7" placeholder="Escribe aquí tu nota segura. Se guarda cifrada." maxlength="20000" required>${esc(e.notes || '')}</textarea></label>`;
    } else if (type === 'card') {
      body = `
        ${field('Nombre', 'title', e.title, 'Tarjeta del banco, Visa personal…', 'maxlength="80" ' + (opts.focus ? '' : 'autofocus'))}
        <div class="field-row-2">
          <label class="field"><span class="field-label">Titular</span><input class="input" name="cardholder" placeholder="Como aparece en la tarjeta" value="${esc(e.cardholder || '')}" autocomplete="off"></label>
          <label class="field"><span class="field-label">Carpeta</span><input class="input" name="folder" list="vp-folders" placeholder="Sin carpeta" value="${esc(e.folder || '')}" maxlength="40" autocomplete="off"><datalist id="vp-folders">${folders.map((f) => `<option value="${esc(f)}">`).join('')}</datalist></label>
        </div>
        <label class="field"><span class="field-label">Número de tarjeta</span><input class="input mono" name="cardNumber" inputmode="numeric" placeholder="1234 5678 9012 3456" value="${esc(e.cardNumber || '')}" autocomplete="off" spellcheck="false"></label>
        <div class="field-row-3">
          <label class="field"><span class="field-label">Mes (MM)</span><input class="input" name="expMonth" inputmode="numeric" placeholder="12" maxlength="2" value="${esc(e.expMonth || '')}" autocomplete="off"></label>
          <label class="field"><span class="field-label">Año (AAAA)</span><input class="input" name="expYear" inputmode="numeric" placeholder="2028" maxlength="4" value="${esc(e.expYear || '')}" autocomplete="off"></label>
          <label class="field"><span class="field-label">CVV</span><input class="input mono" name="cvv" type="password" inputmode="numeric" placeholder="123" maxlength="4" value="${esc(e.cvv || '')}" autocomplete="off"></label>
        </div>
        <label class="field"><span class="field-label">Nota <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea" name="notes" placeholder="Banco, teléfono de atención…" maxlength="4000" rows="2">${esc(e.notes || '')}</textarea></label>`;
    } else if (type === 'contact') {
      body = `
        ${field('Nombre visible', 'title', e.title, 'Juan Pérez', 'maxlength="80" ' + (opts.focus ? '' : 'autofocus'))}
        <div class="field-row-2">
          <label class="field"><span class="field-label">Nombre completo</span><input class="input" name="contactName" placeholder="Juan Pérez" value="${esc(e.contactName || '')}" autocomplete="off"></label>
          <label class="field"><span class="field-label">Carpeta</span><input class="input" name="folder" list="vp-folders" placeholder="Sin carpeta" value="${esc(e.folder || '')}" maxlength="40" autocomplete="off"><datalist id="vp-folders">${folders.map((f) => `<option value="${esc(f)}">`).join('')}</datalist></label>
        </div>
        <div class="field-row-2">
          <label class="field"><span class="field-label">Correo</span><input class="input" name="email" type="email" placeholder="juan@correo.com" value="${esc(e.email || '')}" autocomplete="off" spellcheck="false"></label>
          <label class="field"><span class="field-label">Teléfono</span><input class="input" name="phone" type="tel" placeholder="+34 600 000 000" value="${esc(e.phone || '')}" autocomplete="off"></label>
        </div>
        <div class="field-row-2">
          <label class="field"><span class="field-label">Empresa <span style="color:var(--faint);font-weight:600">(opcional)</span></span><input class="input" name="company" placeholder="Acme S.L." value="${esc(e.company || '')}" autocomplete="off"></label>
          <label class="field"><span class="field-label">Dirección <span style="color:var(--faint);font-weight:600">(opcional)</span></span><input class="input" name="address" placeholder="Calle, ciudad…" value="${esc(e.address || '')}" autocomplete="off"></label>
        </div>
        <label class="field"><span class="field-label">Nota <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea" name="notes" rows="2" maxlength="4000">${esc(e.notes || '')}</textarea></label>`;
    } else if (type === 'document') {
      body = `
        ${field('Nombre', 'title', e.title, 'DNI, Pasaporte, Seguro…', 'maxlength="80" ' + (opts.focus ? '' : 'autofocus'))}
        <div class="field-row-2">
          <label class="field"><span class="field-label">Tipo de documento</span><input class="input" name="documentType" list="vp-doctypes" placeholder="DNI, Pasaporte…" value="${esc(e.documentType || '')}" autocomplete="off"><datalist id="vp-doctypes"><option value="DNI"><option value="Pasaporte"><option value="Permiso de conducir"><option value="Seguro médico"><option value="Contrato"><option value="Otro"></datalist></label>
          <label class="field"><span class="field-label">Carpeta</span><input class="input" name="folder" list="vp-folders" placeholder="Sin carpeta" value="${esc(e.folder || '')}" maxlength="40" autocomplete="off"><datalist id="vp-folders">${folders.map((f) => `<option value="${esc(f)}">`).join('')}</datalist></label>
        </div>
        <div class="field-row-2">
          <label class="field"><span class="field-label">Número de documento</span><input class="input mono" name="documentNumber" placeholder="12345678A" value="${esc(e.documentNumber || '')}" autocomplete="off" spellcheck="false"></label>
          <label class="field"><span class="field-label">Titular</span><input class="input" name="documentHolder" placeholder="Nombre del titular" value="${esc(e.documentHolder || '')}" autocomplete="off"></label>
        </div>
        <div class="field-row-2">
          <label class="field"><span class="field-label">Fecha de caducidad <span style="color:var(--faint);font-weight:600">(opcional)</span></span><input class="input" name="documentExpiry" type="date" value="${esc(e.documentExpiry || '')}"></label>
          <label class="field"><span class="field-label">Organismo emisor <span style="color:var(--faint);font-weight:600">(opcional)</span></span><input class="input" name="documentIssuer" placeholder="DGP, Ministerio…" value="${esc(e.documentIssuer || '')}" autocomplete="off"></label>
        </div>
        <div class="field">
          <span class="field-label">Archivo adjunto <span style="color:var(--faint);font-weight:600">(opcional, máx. 1 MB)</span></span>
          <div class="file-pick">
            <input class="input" id="entry-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.json,.doc,.docx">
            <input type="hidden" name="fileName" value="${esc(e.fileName || '')}">
            <input type="hidden" name="fileData" value="">
          </div>
          <div class="file-info" id="entry-file-info">${e.fileData ? `${AppIcon('fileText', { size: 'action' })} <span data-i18n-skip>${esc(e.fileName || 'Archivo')}</span> · ${formatBytes(e.fileSize || 0)} <button class="link-btn" type="button" data-act="remove-file">Quitar</button>` : 'Sin archivo adjunto.'}</div>
        </div>
        <label class="field"><span class="field-label">Nota <span style="color:var(--faint);font-weight:600">(opcional)</span></span><textarea class="textarea" name="notes" rows="2" maxlength="4000">${esc(e.notes || '')}</textarea></label>`;
    }

    dlg.innerHTML = `
      <form class="dlg-body" id="entry-form" novalidate>
        <div class="dlg-head">
          <div><div class="dlg-title">${isEdit ? 'Editar ' : 'Nuevo '}${esc(info.label.toLowerCase())}</div><p class="dlg-text" style="margin-top:3px">${isEdit ? 'Los cambios se guardan cifrados al instante.' : 'Se cifra con tu contraseña maestra en tu dispositivo antes de enviarla a tu cuenta.'}</p></div>
          <button class="icon-btn dlg-close" type="button" data-act="close" title="Cerrar" aria-label="Cerrar">${AppIcon('x', { size: 'action' })}</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:12px">
          ${body}
          <label class="row" style="gap:8px;cursor:pointer;user-select:none"><input class="toggle" type="checkbox" name="favorite" ${e.favorite ? 'checked' : ''}><span class="field-label">Marcar como favorito</span></label>
          <div class="field-error" id="entry-error" role="alert"></div>
        </div>
        <div class="dlg-actions"><button class="btn btn-ghost" type="button" data-act="close">Cancelar</button><button class="btn btn-primary" type="submit">${isEdit ? 'Guardar cambios' : 'Guardar ' + esc(info.label.toLowerCase())}</button></div>
      </form>`;
    document.body.appendChild(dlg);
    hydrateIcons(dlg);
    const form = dlg.querySelector('#entry-form');
    form.querySelectorAll('input[type="email"]').forEach((el) => window.VP.attachEmailSuggest(el));
    const errEl = dlg.querySelector('#entry-error');
    let pickedFile = { name: e.fileName || '', data: e.fileData || '', size: e.fileSize || 0, mime: e.mimeType || '' };
    let fileRemoved = false;

    const closeDlg = () => { try { dlg.close(); } catch { /* noop */ } dlg.remove(); };
    if (type === 'password') {
      const pwInput = dlg.querySelector('#entry-password');
      const st = dlg.querySelector('.strength');
      const paintStrength = () => { const s = pwInput.value ? scorePassword(pwInput.value) : 0; st.dataset.score = String(s); st.querySelector('.strength-label').textContent = pwInput.value ? scoreLabel[s] : 'Sin contraseña'; };
      pwInput.addEventListener('input', () => { paintStrength(); errEl.textContent = ''; });
      dlg.querySelector('[data-act="toggle-pw"]').addEventListener('click', (ev) => {
        const b = ev.currentTarget; const show = pwInput.type === 'password';
        pwInput.type = show ? 'text' : 'password';
        b.innerHTML = AppIcon(show ? 'eyeOff' : 'eye', { size: 'action' });
        b.title = show ? 'Ocultar contraseña' : 'Mostrar contraseña';
        b.setAttribute('aria-label', b.title);
      });
      dlg.querySelector('[data-act="gen"]').addEventListener('click', () => {
        pwInput.type = 'text'; pwInput.value = generatePassword({ length: 20, lower: true, upper: true, digits: true, symbols: true }); paintStrength();
        const eye = dlg.querySelector('[data-act="toggle-pw"]');
        eye.innerHTML = AppIcon('eyeOff', { size: 'action' });
        eye.title = 'Ocultar contraseña';
        eye.setAttribute('aria-label', 'Ocultar contraseña');
      });
    }
    if (type === 'document') {
      const fi = dlg.querySelector('#entry-file');
      const infoEl = dlg.querySelector('#entry-file-info');
      const paintFile = () => {
        infoEl.innerHTML = pickedFile.data ? `${AppIcon('fileText', { size: 'action' })} <span data-i18n-skip>${esc(pickedFile.name || 'Archivo')}</span> · ${formatBytes(pickedFile.size || 0)} <button class="link-btn" type="button" data-act="remove-file">Quitar</button>` : 'Sin archivo adjunto.';
      };
      fi.addEventListener('change', () => {
        const f = fi.files && fi.files[0];
        if (!f) return;
        if (f.size > DOC_MAX_BYTES) { errEl.textContent = 'El archivo es demasiado grande (máximo 1 MB).'; fi.value = ''; return; }
        const reader = new FileReader();
        reader.onload = () => {
          pickedFile = { name: f.name, data: String(reader.result || ''), size: f.size, mime: f.type || '' };
          fileRemoved = false;
          paintFile();
          errEl.textContent = '';
          const inf = form.elements.fileName; if (inf) inf.value = pickedFile.name;
        };
        reader.onerror = () => { errEl.textContent = 'No se pudo leer el archivo.'; };
        reader.readAsDataURL(f);
      });
      infoEl.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-act="remove-file"]'); if (!b) return;
        pickedFile = { name: '', data: '', size: 0, mime: '' };
        fileRemoved = true;
        fi.value = '';
        const inf = form.elements.fileName; if (inf) inf.value = '';
        paintFile();
      });
    }
    dlg.querySelectorAll('[data-act="close"]').forEach((b) => b.addEventListener('click', closeDlg));
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) closeDlg(); });
    dlg.addEventListener('cancel', () => dlg.remove());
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
        if (!payload.title) payload.title = baseName(hostnameOf(payload.url)) || shortUrl(payload.url);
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
      if (!res.ok) { if (res.locked) { closeDlg(); enterGate('lock'); return; } errEl.textContent = res.error || 'No se pudo guardar.'; return; }
      closeDlg();
      toast(isEdit ? 'Cambios guardados' : `${info.label} guardado${info.label.endsWith('a') ? 'a' : ''}`);
      pushRecent({ type: 'saved', id: res.entry.id, title: res.entry.title, username: res.entry.username, text: isEdit ? `${info.label} actualizado` : `${info.label} guardado` });
      await refresh();
      if (S.view === 'trash') await loadTrash();
      if (S.detail && S.detail.id === res.entry.id) S.detail = res.entry;
      paintApp();
    });
    dlg.showModal();
    const auto = dlg.querySelector('[autofocus]'); if (auto) auto.focus();
  }

  /* --------------------------- detalle ----------------------------- */
  function detailValueRow(label, value, opts = {}) {
    if (!value) return '';
    const v = String(value);
    return `<div class="field"><span class="field-label">${esc(label)}</span><div class="row"><input class="input" value="${esc(opts.mask && !opts.revealed ? (opts.maskOf ? opts.maskOf(v) : '••••••••') : v)}" readonly ${opts.mono ? 'style="font-family:var(--font-mono)"' : ''}></div></div>`;
  }

  function closeDetail() {
    document.querySelectorAll('dialog.detail-dlg').forEach((d) => { try { d.close(); } catch { /* noop */ } d.remove(); });
    S.detail = null;
  }

  async function openDetail(id) {
    const r = await api({ type: 'vp:detail', id });
    if (r && r.locked) { enterGate('lock'); return; }
    if (!r.ok) { toast(r.error || 'Ese elemento ya no existe', 'err'); return; }
    closeDetail();
    const e = r.entry;
    e.type = e.type || 'password';
    const type = e.type;
    const info = entryTypeInfo(type);
    const i = S.entries.findIndex((x) => x.id === id); if (i >= 0) S.entries[i] = Object.assign({}, S.entries[i], e, { fileDataLoaded: true });
    S.revealed.delete(id);
    const isPass = type === 'password';
    const weak = isPass && scorePassword(e.password) <= 2;
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg detail-dlg';
    const folderChip = e.folder ? `<span class="chip">${AppIcon('folder', { size: 'action' })} <span data-i18n-skip>${esc(e.folder)}</span></span>` : '';
    const favChip = e.favorite ? `<span class="chip amber">${AppIcon('star', { size: 'action' })} Favorito</span>` : '';
    const headSub = isPass ? (shortUrl(e.url) || e.host || '') : [info.label, e.host || e.rpId || ''].filter(Boolean).join(' · ');
    let bodyHtml = '';
    let footHtml = '';

    if (isPass) {
      bodyHtml = `
        <div class="field"><span class="field-label">Usuario</span><div class="row"><input class="input" id="dp-user" value="${esc(e.username || '')}" readonly><button class="icon-btn" data-act="detail-copy-user" title="Copiar usuario" aria-label="Copiar usuario">${AppIcon('copy', { size: 'action' })}</button></div></div>
        <div class="field"><span class="field-label">Contraseña</span><div class="row"><div class="pv-pass masked grow" id="dp-${esc(e.id)}" style="font-family:var(--font-mono);font-size:13px;background:var(--line-2);border-radius:9px;height:38px;display:flex;align-items:center;padding:0 12px;letter-spacing:.1em;color:var(--muted)">••••••••••••</div><button class="icon-btn" data-act="detail-eye" data-id="${esc(e.id)}" title="Mostrar contraseña" aria-label="Mostrar contraseña">${AppIcon('eye', { size: 'action' })}</button><button class="icon-btn" data-act="detail-copy" data-id="${esc(e.id)}" title="Copiar contraseña" aria-label="Copiar contraseña">${AppIcon('copy', { size: 'action' })}</button></div>
          <div class="row" style="gap:6px;flex-wrap:wrap"><span class="chip ${weak ? 'rose' : 'mint'}">${weak ? 'Débil' : scoreLabel[scorePassword(e.password)]}</span>${folderChip}${favChip}${weak ? `<button class="link-btn" data-act="detail-suggest" style="font-size:12px">Generar una fuerte</button>` : ''}</div>
        </div>
        ${e.notes ? `<div class="field"><span class="field-label">Nota</span><div class="textarea" style="min-height:0;background:var(--canvas);border-color:transparent;white-space:pre-wrap" data-i18n-skip>${esc(e.notes)}</div></div>` : ''}
        <div class="usage"><span>Creada <b>${fmtDate(e.createdAt)}</b></span><span>Última vez <b>${e.lastUsedAt ? timeAgo(e.lastUsedAt) : 'nunca'}</b></span><span>Usos <b>${e.useCount || 0}</b></span><span>Copias <b>${e.copyCount || 0}</b></span></div>`;
      footHtml = `
        <button class="btn btn-danger-soft" data-act="detail-delete" data-id="${esc(e.id)}">${AppIcon('trash2', { size: 'action' })} Eliminar</button>
        <span class="spacer"></span>
        <button class="btn btn-outline" data-act="detail-edit" data-id="${esc(e.id)}">${AppIcon('pencil', { size: 'action' })} Editar</button>
        <button class="btn btn-outline" data-act="detail-copy-user">${AppIcon('copy', { size: 'action' })} Copiar usuario</button>
        <button class="btn btn-primary" data-act="detail-fill" data-id="${esc(e.id)}">${AppIcon('textCursorInput', { size: 'action' })} Rellenar en la web</button>`;
    } else if (type === 'passkey') {
      bodyHtml = `
        ${detailValueRow('Sitio / dominio (RP)', e.rpId || e.host)}
        ${detailValueRow('Usuario', e.username)}
        ${detailValueRow('ID de la credencial', e.credentialId, { mono: true })}
        ${e.publicKey ? `<div class="field"><span class="field-label">Clave pública</span><div class="textarea mono" style="min-height:0;background:var(--canvas);border-color:transparent;white-space:pre-wrap;word-break:break-all;font-size:12px" data-i18n-skip>${esc(e.publicKey)}</div></div>` : ''}
        <div class="row" style="gap:6px;flex-wrap:wrap">${folderChip}${favChip}</div>
        ${e.notes ? `<div class="field"><span class="field-label">Nota</span><div class="textarea" style="min-height:0;background:var(--canvas);border-color:transparent;white-space:pre-wrap" data-i18n-skip>${esc(e.notes)}</div></div>` : ''}
        <div class="usage"><span>Creada <b>${fmtDate(e.createdAt)}</b></span><span>Actualizada <b>${timeAgo(e.updatedAt)}</b></span></div>`;
      footHtml = `
        <button class="btn btn-danger-soft" data-act="detail-delete" data-id="${esc(e.id)}">${AppIcon('trash2', { size: 'action' })} Eliminar</button>
        <span class="spacer"></span>
        ${e.credentialId ? `<button class="btn btn-outline" data-act="detail-copy-field" data-field="credentialId" data-id="${esc(e.id)}">${AppIcon('copy', { size: 'action' })} Copiar ID</button>` : ''}
        <button class="btn btn-primary" data-act="detail-edit" data-id="${esc(e.id)}">${AppIcon('pencil', { size: 'action' })} Editar</button>`;
    } else if (type === 'note') {
      bodyHtml = `
        <div class="field"><span class="field-label">Contenido</span><div class="textarea" style="min-height:120px;background:var(--canvas);border-color:transparent;white-space:pre-wrap" data-i18n-skip>${esc(e.notes || '')}</div></div>
        <div class="row" style="gap:6px;flex-wrap:wrap">${folderChip}${favChip}</div>
        <div class="usage"><span>Creada <b>${fmtDate(e.createdAt)}</b></span><span>Actualizada <b>${timeAgo(e.updatedAt)}</b></span></div>`;
      footHtml = `
        <button class="btn btn-danger-soft" data-act="detail-delete" data-id="${esc(e.id)}">${AppIcon('trash2', { size: 'action' })} Eliminar</button>
        <span class="spacer"></span>
        <button class="btn btn-outline" data-act="detail-copy-note" data-id="${esc(e.id)}">${AppIcon('copy', { size: 'action' })} Copiar nota</button>
        <button class="btn btn-primary" data-act="detail-edit" data-id="${esc(e.id)}">${AppIcon('pencil', { size: 'action' })} Editar</button>`;
    } else if (type === 'card') {
      const revealed = S.revealed.has(e.id);
      const num = e.cardNumber ? (revealed ? String(e.cardNumber).replace(/(\d{4})(?=\d)/g, '$1 ') : maskCardNumber(e.cardNumber)) : '';
      bodyHtml = `
        <div class="field"><span class="field-label">Titular</span><div class="row"><input class="input" value="${esc(e.cardholder || '')}" readonly></div></div>
        <div class="field"><span class="field-label">Número de tarjeta ${e.cardBrand ? `<span class="type-badge t-card">${esc(e.cardBrand)}</span>` : ''}</span><div class="row"><input class="input mono" id="dp-card-${esc(e.id)}" value="${esc(num)}" readonly><button class="icon-btn" data-act="detail-eye-card" data-id="${esc(e.id)}" title="${revealed ? 'Ocultar número' : 'Mostrar número'}" aria-label="${revealed ? 'Ocultar número' : 'Mostrar número'}">${AppIcon(revealed ? 'eyeOff' : 'eye', { size: 'action' })}</button><button class="icon-btn" data-act="detail-copy-card" data-id="${esc(e.id)}" title="Copiar número" aria-label="Copiar número">${AppIcon('copy', { size: 'action' })}</button></div></div>
        <div class="field-row-2">
          ${detailValueRow('Caducidad', cardExpiry(e))}
          <div class="field"><span class="field-label">CVV</span><div class="row"><input class="input mono" id="dp-cvv-${esc(e.id)}" type="password" value="${esc(e.cvv || '')}" readonly><button class="icon-btn" data-act="detail-eye-cvv" data-id="${esc(e.id)}" title="Mostrar CVV" aria-label="Mostrar CVV">${AppIcon('eye', { size: 'action' })}</button><button class="icon-btn" data-act="detail-copy-cvv" data-id="${esc(e.id)}" title="Copiar CVV" aria-label="Copiar CVV">${AppIcon('copy', { size: 'action' })}</button></div></div>
        </div>
        <div class="row" style="gap:6px;flex-wrap:wrap">${folderChip}${favChip}</div>
        ${e.notes ? `<div class="field"><span class="field-label">Nota</span><div class="textarea" style="min-height:0;background:var(--canvas);border-color:transparent;white-space:pre-wrap" data-i18n-skip>${esc(e.notes)}</div></div>` : ''}
        <div class="usage"><span>Creada <b>${fmtDate(e.createdAt)}</b></span><span>Actualizada <b>${timeAgo(e.updatedAt)}</b></span></div>`;
      footHtml = `
        <button class="btn btn-danger-soft" data-act="detail-delete" data-id="${esc(e.id)}">${AppIcon('trash2', { size: 'action' })} Eliminar</button>
        <span class="spacer"></span>
        <button class="btn btn-outline" data-act="detail-copy-card" data-id="${esc(e.id)}">${AppIcon('copy', { size: 'action' })} Copiar número</button>
        <button class="btn btn-primary" data-act="detail-edit" data-id="${esc(e.id)}">${AppIcon('pencil', { size: 'action' })} Editar</button>`;
    } else if (type === 'contact') {
      const row = (label, val) => val ? `<div class="field"><span class="field-label">${esc(label)}</span><div class="row"><input class="input" value="${esc(val)}" readonly><button class="icon-btn" data-act="detail-copy-text" data-text="${esc(val)}" title="Copiar ${esc(label.toLowerCase())}" aria-label="Copiar ${esc(label.toLowerCase())}">${AppIcon('copy', { size: 'action' })}</button></div></div>` : '';
      bodyHtml = `
        ${row('Nombre', e.contactName)}
        <div class="field-row-2">${row('Correo', e.email)}${row('Teléfono', e.phone)}</div>
        ${row('Empresa', e.company)}
        ${row('Dirección', e.address)}
        <div class="row" style="gap:6px;flex-wrap:wrap">${folderChip}${favChip}</div>
        ${e.notes ? `<div class="field"><span class="field-label">Nota</span><div class="textarea" style="min-height:0;background:var(--canvas);border-color:transparent;white-space:pre-wrap" data-i18n-skip>${esc(e.notes)}</div></div>` : ''}
        <div class="usage"><span>Creada <b>${fmtDate(e.createdAt)}</b></span><span>Actualizada <b>${timeAgo(e.updatedAt)}</b></span></div>`;
      footHtml = `
        <button class="btn btn-danger-soft" data-act="detail-delete" data-id="${esc(e.id)}">${AppIcon('trash2', { size: 'action' })} Eliminar</button>
        <span class="spacer"></span>
        ${e.email ? `<button class="btn btn-outline" data-act="detail-copy-text" data-text="${esc(e.email)}">${AppIcon('copy', { size: 'action' })} Copiar correo</button>` : ''}
        <button class="btn btn-primary" data-act="detail-edit" data-id="${esc(e.id)}">${AppIcon('pencil', { size: 'action' })} Editar</button>`;
    } else if (type === 'document') {
      bodyHtml = `
        ${detailValueRow('Tipo', e.documentType)}
        ${detailValueRow('Número', e.documentNumber, { mono: true })}
        ${detailValueRow('Titular', e.documentHolder)}
        <div class="field-row-2">${detailValueRow('Caducidad', e.documentExpiry)}${detailValueRow('Organismo emisor', e.documentIssuer)}</div>
        ${e.hasFile || e.fileName ? `<div class="field"><span class="field-label">Archivo adjunto</span><div class="file-info">${AppIcon('fileText', { size: 'action' })} <span data-i18n-skip>${esc(e.fileName || 'Archivo')}</span> · ${formatBytes(e.fileSize || 0)} ${e.hasFile ? `<button class="btn btn-outline btn-sm" data-act="detail-download" data-id="${esc(e.id)}">${AppIcon('download', { size: 'action' })} Descargar</button>` : ''}</div></div>` : ''}
        <div class="row" style="gap:6px;flex-wrap:wrap">${folderChip}${favChip}</div>
        ${e.notes ? `<div class="field"><span class="field-label">Nota</span><div class="textarea" style="min-height:0;background:var(--canvas);border-color:transparent;white-space:pre-wrap" data-i18n-skip>${esc(e.notes)}</div></div>` : ''}
        <div class="usage"><span>Creada <b>${fmtDate(e.createdAt)}</b></span><span>Actualizada <b>${timeAgo(e.updatedAt)}</b></span></div>`;
      footHtml = `
        <button class="btn btn-danger-soft" data-act="detail-delete" data-id="${esc(e.id)}">${AppIcon('trash2', { size: 'action' })} Eliminar</button>
        <span class="spacer"></span>
        <button class="btn btn-primary" data-act="detail-edit" data-id="${esc(e.id)}">${AppIcon('pencil', { size: 'action' })} Editar</button>`;
    }

    dlg.dataset.type = type;
    dlg.innerHTML = `
      <div class="detail-head">
        ${typeIconHtml(e)}
        <div class="grow"><h2 class="truncate" data-i18n-skip>${esc(e.title || info.label)}</h2><span class="url" data-i18n-skip>${esc(headSub)}</span></div>
        <button class="icon-btn dlg-close" type="button" data-act="x" title="Cerrar" aria-label="Cerrar" style="margin:0">${AppIcon('x', { size: 'action' })}</button>
      </div>
      <div class="detail-body">${bodyHtml}</div>
      <div class="detail-foot">${footHtml}</div>`;
    document.body.appendChild(dlg);
    hydrateIcons(dlg);
    S.detail = e;
    const close = () => { try { dlg.close(); } catch { /* noop */ } dlg.remove(); S.detail = null; S.revealed.delete(id); };
    dlg.querySelector('[data-act="x"]').addEventListener('click', close);
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) close(); });
    dlg.addEventListener('cancel', () => { S.revealed.delete(id); S.detail = null; });
    dlg.addEventListener('close', () => { if (dlg.isConnected) dlg.remove(); if (S.detail && S.detail.id === id) S.detail = null; S.revealed.delete(id); });
    dlg.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-act]'); if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'detail-eye') { if (S.revealed.has(id)) S.revealed.delete(id); else S.revealed.add(id); paintReverse(id); }
      else if (act === 'detail-copy') { await copyPass(id); S.revealed.delete(id); paintReverse(id); }
      else if (act === 'detail-copy-user') { try { await navigator.clipboard.writeText(e.username || ''); toast('Usuario copiado'); } catch { toast('No se pudo copiar', 'err'); } }
      else if (act === 'detail-copy-field') {
        const field = btn.dataset.field;
        const full = await getFull(id);
        const val = String((full && full[field]) || e[field] || '');
        try { await navigator.clipboard.writeText(val); toast('Copiado'); } catch { toast('No se pudo copiar', 'err'); }
      }
      else if (act === 'detail-copy-text') { try { await navigator.clipboard.writeText(btn.dataset.text || ''); toast('Copiado'); } catch { toast('No se pudo copiar', 'err'); } }
      else if (act === 'detail-copy-note') { try { await navigator.clipboard.writeText(e.notes || ''); toast('Nota copiada'); } catch { toast('No se pudo copiar', 'err'); } }
      else if (act === 'detail-copy-card') {
        const full = await getFull(id); const num = String((full && full.cardNumber) || e.cardNumber || '');
        try { await navigator.clipboard.writeText(num); toast('Número de tarjeta copiado'); api({ type: 'vp:mark-copied', id }); } catch { toast('No se pudo copiar', 'err'); }
      }
      else if (act === 'detail-copy-cvv') {
        const full = await getFull(id); const cvv = String((full && full.cvv) || '');
        try { await navigator.clipboard.writeText(cvv); toast('CVV copiado'); } catch { toast('No se pudo copiar', 'err'); }
      }
      else if (act === 'detail-eye-card') {
        const full = await getFull(id); const on = S.revealed.has(id);
        if (!on) S.revealed.add(id); else S.revealed.delete(id);
        const inp = dlg.querySelector('#dp-card-' + CSS.escape(id));
        if (inp) inp.value = S.revealed.has(id) ? String((full && full.cardNumber) || '').replace(/(\d{4})(?=\d)/g, '$1 ') : maskCardNumber((full && full.cardNumber) || '');
        btn.innerHTML = AppIcon(S.revealed.has(id) ? 'eyeOff' : 'eye', { size: 'action' });
        btn.title = S.revealed.has(id) ? 'Ocultar número' : 'Mostrar número';
        btn.setAttribute('aria-label', btn.title);
      }
      else if (act === 'detail-eye-cvv') {
        const inp = dlg.querySelector('#dp-cvv-' + CSS.escape(id)); if (inp) { const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; btn.innerHTML = AppIcon(show ? 'eyeOff' : 'eye', { size: 'action' }); }
      }
      else if (act === 'detail-download') {
        const full = await getFull(id);
        if (full && full.fileData) {
          const a = document.createElement('a');
          a.href = full.fileData; a.download = full.fileName || 'documento'; document.body.appendChild(a); a.click(); a.remove();
          toast('Descargando ' + (full.fileName || 'documento'));
        } else toast('Este documento no tiene archivo adjunto', 'err');
      }
      else if (act === 'detail-suggest') {
        const nw = generatePassword({ length: 20, lower: true, upper: true, digits: true, symbols: true });
        try { await navigator.clipboard.writeText(nw); toast('Nueva contraseña generada y copiada'); } catch { toast('Nueva contraseña generada', 'ok'); }
        dlg.querySelector('.detail-body').insertAdjacentHTML('afterbegin', `<div class="lock-tip" style="background:var(--blue-50);color:var(--blue-700)">${AppIcon('refreshCw', { size: 'action' })}<span>Contraseña sugerida: <b style="font-family:var(--font-mono)">${esc(nw)}</b> (copiada). Pulsa «Editar» abajo para reemplazarla.</span></div>`);
      }
      else if (act === 'detail-edit') { close(); openEditor(Object.assign({}, S.entries.find((x) => x.id === id) || {}, e)); }
      else if (act === 'detail-fill') { close(); fillOnSite(id); }
      else if (act === 'detail-delete') { close(); deleteEntry(id); }
    });
    dlg.showModal();
  }

  /* ---------------------------------------------------------------- */
  /* Listener global del panel                                         */
  /* ---------------------------------------------------------------- */
  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'side-search') {
      const ms = document.getElementById('main-search');
      if (ms) ms.value = e.target.value;
    }
  });

  app.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    switch (act) {
      case 'nav': {
        S.view = btn.dataset.view; S.category = 'all'; S.folder = null; S.revealed.clear(); S.query = '';
        history.replaceState(null, '', location.pathname + location.search);
        if (S.view === 'trash') await loadTrash();
        render(); break;
      }
      case 'tile': {
        // Azulejos: cada uno filtra la lista de elementos (Todas / Contraseñas / Seguridad / Recientes).
        const key = btn.dataset.tile || 'all';
        S.view = 'passwords';
        S.category = key === 'all' ? 'all' : key === 'passwords' ? 'type:password' : key;
        S.folder = null; S.revealed.clear(); S.query = '';
        const ss = document.getElementById('side-search'); if (ss) ss.value = '';
        history.replaceState(null, '', location.pathname + location.search);
        render(); break;
      }
      case 'nav-cat': S.view = 'passwords'; S.category = btn.dataset.cat; S.folder = null; S.revealed.clear(); S.query = ''; render(); break;
      case 'nav-folder': S.view = 'folder'; S.folder = btn.dataset.folder; S.category = 'all'; S.revealed.clear(); render(); break;
      case 'set-cat': if (String(btn.dataset.cat).startsWith('folder:')) { S.view = 'folder'; S.folder = btn.dataset.cat.slice(7); S.category = 'all'; } else { S.view = 'passwords'; S.category = btn.dataset.cat; S.folder = null; } S.revealed.clear(); render(); break;
      case 'new-folder': await createFolder(); break;
      case 'rename-folder': await renameFolder(btn.dataset.name || S.folder); break;
      case 'delete-folder': await deleteFolder(btn.dataset.name || S.folder); break;
      case 'restore': await restoreTrash(id); break;
      case 'delete-forever': await deleteForever(id); break;
      case 'empty-trash': await emptyTrash(); break;
      case 'new-password': openEditor({ type: 'password', folder: S.view === 'folder' && S.folder ? S.folder : (btn.dataset.folder || '') }, { focus: 'title' }); break;
      case 'new': {
        const preset = { folder: S.view === 'folder' && S.folder ? S.folder : (btn.dataset.folder || '') };
        const sitePrefill = S.site && S.site.host ? { host: S.site.host, url: S.site.url, title: baseName(S.site.host) } : {};
        openNewChooser('password', preset, sitePrefill);
        break;
      }
      case 'new-direct': {
        openEditor({ type: btn.dataset.type || 'password', folder: S.view === 'folder' && S.folder ? S.folder : (btn.dataset.folder || '') }, { focus: 'title' });
        break;
      }
      case 'new-for-site': if (S.site) openEditor({ type: 'password', host: S.site.host, url: S.site.url, title: baseName(S.site.host) }, { focus: 'username' }); break;
      case 'seal-copy': {
        const sha = S.seal.pub && S.seal.pub.sha256; if (!sha) break;
        try { await navigator.clipboard.writeText(sha); toast('Huella copiada'); } catch { toast('No se pudo copiar', 'err'); }
        break;
      }
      case 'seal-verify': await verifyIntegrity(true); break;
      case 'seal-compare': {
        const inp = document.getElementById('seal-cmp');
        S.seal.input = inp ? inp.value : (S.seal.input || '');
        const wanted = String(S.seal.input || '').trim().toLowerCase().replace(/[^0-9a-f]/g, '');
        const have = S.seal.pub && S.seal.pub.sha256;
        if (!/^[0-9a-f]{64}$/.test(wanted)) { toast('Pega una huella SHA-256 completa (64 caracteres)', 'err'); break; }
        S.seal.cmp = !!have && wanted === String(have).toLowerCase();
        paintSealCard();
        break;
      }
      case 'seal-page': {
        try { await chrome.tabs.create({ url: chrome.runtime.getURL('privacy.html') }); } catch { window.open(chrome.runtime.getURL('privacy.html'), '_blank', 'noopener'); }
        break;
      }
      case 'gen-and-add': S.view = 'generator'; render(); break;
      case 'open-gen': S.view = 'generator'; render(); break;
      case 'lock': S.lockingLocal = true; try { await lockNow(); } finally { S.lockingLocal = false; } break;
      case 'copy': await copyPass(id); break;
      case 'toggle-reveal': await toggleReveal(id); break;
      case 'fill': await fillOnSite(id); break;
      case 'favorite': await toggleFavorite(id); break;
      case 'delete': await deleteEntry(id); break;
      case 'open-detail': openDetail(id); break;
      case 'gen-regen': regen(); paintGen(); break;
      case 'gen-copy': try { await navigator.clipboard.writeText(S.gen.value); toast('Contraseña copiada'); } catch { toast('No se pudo copiar', 'err'); } break;
      case 'gen-save': if (!S.gen.value) { toast('Genera una contraseña primero', 'err'); break; } openEditor({ password: S.gen.value }, { focus: 'title' }); break;
      case 'save-hint': {
        const hint = (document.getElementById('set-hint').value || '').trim();
        const r = await api({ type: 'vp:save-hint', hint });
        if (r.ok) { S.meta.hint = hint; toast('Pista guardada'); } else toast(r.error || 'No se pudo guardar', 'err');
        break;
      }
      case 'save-cloud-url': {
        const raw = (document.getElementById('set-cloud-url').value || '').trim();
        if (raw && !VP.cloud.isValidBase(raw)) { toast('La URL del servidor no es válida', 'err'); break; }
        const r = await api({ type: 'vp:save-settings', patch: { cloudUrl: raw ? VP.cloud.normalizeBase(raw) : '' } });
        if (r.ok) { S.settings = r.settings; await loadCloud(); toast(raw ? 'Servidor guardado' : 'Servidor desactivado'); render(); }
        else toast(r.error || 'No se pudo guardar el servidor', 'err');
        break;
      }
      case 'cloud-forgot': {
        const email = (document.getElementById('cloud-email')?.value || '').trim();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Escribe el correo de tu cuenta para recuperarla', 'err'); const el = document.getElementById('cloud-email'); if (el) el.focus(); break; }
        const r = await api({ type: 'vp:cloud-recover', email });
        if (!r || !r.ok) { toast((r && r.error) || 'No se pudo enviar la clave provisoria', 'err'); break; }
        S.cloud.recoverMsg = r.message || 'Si el correo tiene una cuenta, enviamos una clave provisoria.';
        S.cloud.recoverDev = r.devPassword || '';
        render();
        toast('Enviamos una clave provisoria a tu correo');
        break;
      }
      case 'cloud-change-password': {
        const cur = document.getElementById('cloud-current-password')?.value || '';
        const neo = document.getElementById('cloud-new-password')?.value || '';
        if (!cur) { toast('Escribe tu clave actual', 'err'); break; }
        if (neo.length < 8) { toast('La nueva contraseña de la cuenta debe tener al menos 8 caracteres', 'err'); break; }
        if (neo === cur) { toast('La nueva contraseña debe ser distinta de la actual', 'err'); break; }
        const r = await api({ type: 'vp:cloud-change-password', currentPassword: cur, newPassword: neo });
        if (!r || !r.ok) { toast((r && r.error) || 'No se pudo cambiar la contraseña', 'err'); break; }
        await loadCloud();
        render();
        toast('Contraseña de la cuenta actualizada');
        break;
      }
      case 'cloud-login':
      case 'cloud-register': {
        const email = (document.getElementById('cloud-email')?.value || '').trim();
        const password = document.getElementById('cloud-password')?.value || '';
        if (!email || !password) { toast('Escribe el correo y la contraseña de la cuenta', 'err'); break; }
        if (password.length < 8) { toast('La contraseña de la cuenta debe tener al menos 8 caracteres', 'err'); break; }
        const purpose = act === 'cloud-login' ? 'login' : 'register';
        const name = (S.meta && S.meta.name) || '';
        const r = await api({ type: purpose === 'login' ? 'vp:cloud-login' : 'vp:cloud-register', email, password, name });
        if (!r.ok) { toast(r.error || 'No se pudo conectar con AsyncVault', 'err'); break; }
        if (r.verificationRequired) {
          S.cloud.verify = { purpose, email: r.email || email, password, name, devCode: r.devCode || '' };
          render();
          toast('Te enviamos un código de 6 dígitos a tu correo');
          break;
        }
        await finishCloudLink();
        break;
      }
      case 'cloud-verify': {
        if (!S.cloud.verify) break;
        if (settingsVerify) settingsVerify.submit();
        break;
      }
      case 'cloud-resend': {
        const v = S.cloud.verify;
        if (!v || (settingsVerify && settingsVerify.isBusy())) break;
        const btn = document.querySelector('#cloud-card [data-act="cloud-resend"]');
        if (btn) { btn.disabled = true; btn.textContent = 'Reenviando…'; }
        const r = await api({ type: v.purpose === 'register' ? 'vp:cloud-register' : 'vp:cloud-login', email: v.email, password: v.password, name: v.name || '' });
        if (!r || !r.ok) {
          if (btn) { btn.disabled = false; btn.textContent = 'Reenviar código'; }
          toast((r && r.error) || 'No se pudo reenviar el código', 'err');
          break;
        }
        v.devCode = r.devCode || '';
        render();
        toast('Te reenviamos el código');
        break;
      }
      case 'cloud-verify-cancel': {
        if (settingsVerify && settingsVerify.isBusy()) break;
        S.cloud.verify = null;
        render();
        break;
      }
      case 'cloud-logout': {
        await api({ type: 'vp:cloud-logout' });
        await loadCloud();
        S.meta = null; S.entries = []; S.trash = []; S.detail = null; S.site = null;
        enterGate('choose');
        toast('Sesión cerrada');
        break;
      }
      case 'cloud-sync': {
        const r = await api({ type: 'vp:sync' });
        if (r && r.locked) { enterGate('lock', r.message || 'La bóveda se actualizó desde AsyncVault. Introduce tu contraseña maestra.'); break; }
        await loadCloud();
        if (r && r.ok) { toast('Bóveda sincronizada'); if (S.view === 'settings') paintApp(); }
        else toast((r && r.error) || 'No se pudo sincronizar', 'err');
        break;
      }
      case 'export': await doExport('json'); break;
      case 'export-xlsx': await doExport('xlsx'); break;
      case 'export-csv': await doExport('csv'); break;
      case 'open-import': openImportDialog(); break;
      case 'wipe': {
        const ok = await confirmDialog({ title: '¿Borrar toda la bóveda?', text: 'Se eliminará la bóveda cifrada de tu cuenta AsyncVault y se borrará de la sesión en este dispositivo. Si no tienes una copia, no hay vuelta atrás.', confirmLabel: 'Borrar todo', danger: true, iconName: 'trash2' });
        if (!ok) break;
        const r = await api({ type: 'vp:clear' });
        if (r.ok) { S.entries = []; S.site = null; enterGate('choose'); toast('Bóveda borrada'); }
        break;
      }
    }
  });

  document.addEventListener('keydown', (e) => {
    if (S.screen !== 'app') return;
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.matches && e.target.matches('[role="button"][data-act]')) {
      e.preventDefault();
      e.target.click();
      return;
    }
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) && !document.querySelector('dialog[open]')) {
      e.preventDefault(); const ms = document.getElementById('main-search') || document.getElementById('side-search'); if (ms) ms.focus();
    }
    if ((e.key === 'n' || e.key === 'N') && (e.metaKey || e.ctrlKey) && e.shiftKey) { e.preventDefault(); openNewChooser('password'); }
  });

  // Al volver a la pestaña, refrescamos el sitio activo (puede haber cambiado de web).
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    // Cambio de ventana: el navegador puede haber cambiado la ventana enfocada, así
    // que pedimos la pestaña web activa real (no la de este panel) aunque estemos en el gate.
    if (S.screen === 'app') {
      const st = await api({ type: 'vp:status' });
      if (st && st.configured && !st.unlocked) { enterGate('lock'); return; }
      await refresh();
      paintApp();
    }
  });
  window.addEventListener('focus', async () => {
    if (S.screen !== 'app') return;
    // Solo el sitio actual: repintamos si cambió (o si estamos en Inicio, para refrescar contadores).
    const changed = await refreshSiteFromTab();
    if (S.view === 'home' || changed) paintApp();
  });

  window.addEventListener('hashchange', () => {
    if (S.screen !== 'app') return;
    const h = parseHash();
    if (h.entry) openDetail(h.entry);
    else if (h.view) { S.view = h.view; render(); }
  });

  if (window.VPI18N) window.VPI18N.onChange(() => {
    if (S.screen === 'app' || S.screen === 'gate') render();
  });

  boot().catch((err) => {
    // Nunca dejar el panel en blanco: si algo falla, mostrar el error.
    const el = document.getElementById('app');
    if (el) el.innerHTML = `<div style="padding:24px;font:14px/1.5 system-ui,sans-serif;color:#3c3a46"><strong>AsyncVault no pudo iniciar.</strong><p style="color:#777">${esc((err && err.message) || 'Error desconocido')}</p></div>`;
  });
})();
