/* AsyncVault · página pública de transparencia (privacy.html)
 * Calcula en el propio navegador la huella SHA-256 de los archivos que se
 * cargan en la extensión, con la misma regla que scripts/build-sello.mjs.
 * Sin red, sin dependencias y sin código remoto.
 */
(() => {
  'use strict';
  const SKIP_DIRS = new Set(['tests', 'scripts', 'store', 'node_modules', '.git']);
  const SKIP_FILES = new Set(['integrity.json', 'README.md', 'logo.png', '.DS_Store']);
  const INTEGRITY_URL = 'integrity.json';
  const enc = new TextEncoder();

  const $ = (id) => document.getElementById(id);
  const T = (value) => {
    try { return window.VPI18N ? window.VPI18N.translateTextValue(value) : value; } catch { return value; }
  };
  const setState = (el, text, cls) => { if (!el) return; el.textContent = T(text); el.classList.remove('ok', 'bad'); if (cls) el.classList.add(cls); };
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  const sha256 = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));

  // Espejo exacto de scripts/build-sello.mjs: archivos ordenados por ruta.
  const FILES = [
    '_locales/en/messages.json', '_locales/es/messages.json',
    'assets/fonts/manrope-latin-ext.woff2', 'assets/fonts/manrope-latin.woff2',
    'assets/fonts/sora-latin-ext.woff2', 'assets/fonts/sora-latin.woff2',
    'background.core.js', 'background.js', 'content.js',
    'icons/icon-128.png', 'icons/icon-16.png', 'icons/icon-32.png', 'icons/icon-48.png', 'icons/icon.svg', 'icons/mark.svg',
    'lib/cloud.js', 'lib/code-verify.js', 'lib/crypto.js', 'lib/i18n.js', 'lib/icons.js', 'lib/import.js', 'lib/util.js', 'lib/vault.js',
    'manifest.json', 'panel.html', 'panel.js', 'popup.html', 'popup.js',
    'privacy.html', 'privacy.js', 'styles/code-verify.css', 'styles/common.css', 'styles/content.css', 'styles/panel.css', 'styles/popup.css', 'styles/privacy.css', 'styles/shared.css',
    'welcome.html', 'welcome.js',
  ];

  async function computeFromFiles(list) {
    const files = Array.isArray(list) && list.length ? list.slice().sort() : FILES;
    const parts = [];
    const per = {};
    for (const f of files) {
      const res = await fetch(new URL(f, location.href), { cache: 'no-store' });
      if (!res.ok) throw new Error(`No se pudo leer ${f} (${res.status})`);
      const buf = new Uint8Array(await res.arrayBuffer());
      per[f] = await sha256(buf);
      // Misma regla que scripts/build-sello.mjs: ruta + NUL + tamaño + NUL + contenido.
      parts.push(enc.encode(f), new Uint8Array([0]), enc.encode(String(buf.length)), new Uint8Array([0]), buf);
    }
    const total = parts.reduce((n, p) => n + p.length, 0);
    const all = new Uint8Array(total);
    let off = 0;
    for (const p of parts) { all.set(p, off); off += p.length; }
    return { sha256: await sha256(all), fileCount: files.length, per, files };
  }

  async function readManifest() {
    try {
      const res = await fetch(new URL('manifest.json', location.href), { cache: 'no-store' });
      return res.ok ? await res.json() : null;
    } catch { return null; }
  }

  async function readPublished() {
    try {
      const res = await fetch(new URL(INTEGRITY_URL, location.href), { cache: 'no-store' });
      return res.ok ? await res.json() : null;
    } catch { return null; }
  }

  let localSeal = null;

  async function paintSeal() {
    const state = $('seal-state');
    const hashEl = $('seal-hash');
    const listEl = $('seal-files');
    const manifest = await readManifest();
    $('seal-version').textContent = manifest ? `v${manifest.version}` : '—';
    const pub = await readPublished();
    const list = pub && pub.files && typeof pub.files === 'object'
      ? (Array.isArray(pub.files) ? pub.files.slice().sort() : Object.keys(pub.files).sort())
      : FILES.slice();
    try {
      localSeal = await computeFromFiles(list);
    } catch (e) {
      hashEl.textContent = T('No disponible');
      setState(state, e && e.message ? e.message : 'No se pudo calcular la huella.', 'bad');
      return;
    }
    $('seal-count').textContent = T(`${localSeal.fileCount} archivos`);
    hashEl.textContent = localSeal.sha256;
    listEl.innerHTML = '';
    for (const f of localSeal.files) {
      const row = document.createElement('div');
      row.className = 'pv-seal-file';
      const c = document.createElement('code'); c.textContent = f;
      const s = document.createElement('span'); s.textContent = localSeal.per[f].slice(0, 16) + '…';
      s.title = localSeal.per[f];
      row.append(c, s);
      listEl.appendChild(row);
    }
    setState(state, 'Huella calculada en este navegador a partir de los archivos instalados.');
    await checkCoherence();
  }

  async function checkCoherence() {
    const state = $('seal-state');
    const pub = await readPublished();
    if (!pub || !pub.sha256) return;
    if (pub.sha256 === localSeal.sha256) {
      setState(state, '✓ Coincide con integrity.json publicado en esta copia.', 'ok');
    } else {
      setState(state, '✗ No coincide con integrity.json: algún archivo cambió después de generar el sello.', 'bad');
    }
  }

  function normalizeHash(v) {
    return String(v || '').trim().toLowerCase().replace(/[^0-9a-f]/g, '');
  }

  function compareWith(input) {
    const out = $('seal-cmp-out');
    const wanted = normalizeHash(input);
    if (!/^[0-9a-f]{64}$/.test(wanted)) {
      setState(out, 'Pega una huella SHA-256 completa (64 caracteres hexadecimales).', 'bad');
      return;
    }
    if (!localSeal) { setState(out, 'La huella local aún no está calculada.', 'bad'); return; }
    if (wanted === localSeal.sha256) setState(out, '✓ Coincide: esta copia es idéntica a la huella indicada.', 'ok');
    else setState(out, `✗ No coincide. Huella de esta copia: ${localSeal.sha256}`, 'bad');
  }

  function wire() {
    $('seal-copy').addEventListener('click', async () => {
      if (!localSeal) return;
      try {
        await navigator.clipboard.writeText(localSeal.sha256);
        setState($('seal-state'), 'Huella copiada al portapapeles.', 'ok');
      } catch {
        setState($('seal-state'), 'No se pudo copiar; selecciónala y cópiala a mano.', 'bad');
      }
    });
    $('seal-verify').addEventListener('click', async () => {
      const state = $('seal-state');
      setState(state, 'Leyendo y verificando archivos…');
      try {
        const fresh = await computeFromFiles(localSeal && localSeal.files);
        const pub = await readPublished();
        const okLocal = fresh.sha256 === localSeal.sha256;
        const okPub = !pub || !pub.sha256 || fresh.sha256 === pub.sha256;
        if (okLocal && okPub) setState(state, '✓ Todos los archivos coinciden con la huella mostrada y con la publicada.', 'ok');
        else setState(state, '✗ Se detectaron cambios en los archivos respecto a la huella. Vuelve a calcularla.', 'bad');
      } catch (e) {
        setState(state, (e && e.message) || 'No se pudieron verificar los archivos.', 'bad');
      }
    });
    $('seal-recheck').addEventListener('click', async () => {
      setState($('seal-state'), 'Comprobando coherencia con integrity.json…');
      await checkCoherence();
    });
    $('seal-compare').addEventListener('click', () => compareWith($('seal-cmp-input').value));
    $('seal-cmp-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); compareWith($('seal-cmp-input').value); } });
    // Enlace directo para compartir la huella actual: #huella=...
    const applyHash = () => {
      const m = location.hash.match(/^#huella=([0-9a-fA-F]{64})$/);
      if (m) { const inp = $('seal-cmp-input'); if (inp) { inp.value = m[1].toLowerCase(); compareWith(inp.value); } }
    };
    window.addEventListener('hashchange', applyHash);
    paintSeal().then(applyHash);
  }

  // Exponer el cómputo para pruebas y para quien quiera auditarlo desde la consola.
  window.VPPrivacy = { FILES, computeFromFiles, checkCoherence };

  async function start() {
    if (window.VPI18N) {
      const info = await window.VPI18N.ready;
      if (info && info.needsChoice) { window.VPI18N.showChooser(); return; }
    }
    wire();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
