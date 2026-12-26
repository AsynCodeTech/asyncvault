// Prueba E2E de la extensión en Chromium con Playwright (carga la extensión real).
// Ejecutar: node tests/e2e.mjs
// Variables: PW_PATH (ruta a playwright), CHROME (binario de Chromium), HEADLESS=0 para verlo.
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFile, writeFile, cp, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const extSrc = path.resolve(here, '..');
// Copia temporal de la extensión: el manifiesto de producción solo pide
// https://hub.asyncode.cl/*; para la prueba E2E añadimos permiso al mock local.
const extRoot = await mkdtemp(path.join(os.tmpdir(), 'vp-e2e-ext-'));
const ext = path.join(extRoot, 'ext');
await cp(extSrc, ext, {
  recursive: true,
  filter: (src) => {
    const rel = path.relative(extSrc, src);
    if (!rel) return true;
    const top = rel.split(path.sep)[0];
    return !['.git', 'tests', 'store', 'logo.png', 'README.md'].includes(top) && !rel.endsWith('.zip');
  },
});
{
  const mf = JSON.parse(await readFile(path.join(ext, 'manifest.json'), 'utf8'));
  mf.host_permissions = [...new Set([...(mf.host_permissions || []), 'http://127.0.0.1/*'])];
  await writeFile(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
  // El manifiesto temporal cambia: recalculamos el sello de la copia de prueba.
  execFileSync(process.execPath, [path.join(ext, 'scripts', 'build-sello.mjs')], { stdio: 'ignore' });
}
const fixtures = path.join(here, 'fixtures');
const shots = path.join(here, 'shots');
const PW = process.env.PW_PATH || '/home/feardoom/.npm/_npx/e41f203b7505f1fb/node_modules/playwright';
const CHROME = process.env.CHROME || '/home/feardoom/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const require = createRequire(import.meta.url);
const { chromium } = require(PW);
const MASTER = 'caballo-correcto-grapa';
const ACCOUNT_EMAIL = 'ada@example.com';
const ACCOUNT_PW = 'Cuenta-Segura-2026';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const file = path.join(fixtures, path.normalize(u.pathname).replace(/^\/+/, '') || 'google.html');
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('no'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

/* ---------------- API AsyncVault simulada (en memoria) ---------------- */
function createMockApi() {
  const users = new Map();
  const tokens = new Map();
  const pending = new Map();
  let seq = 0;
  let tick = 0;
  const stamp = () => new Date(Date.now() + (++tick)).toISOString();
  const userJson = (u) => ({ id: u.id, name: u.name, email: u.email, password_provisional: !!u.provisional, created_at: u.created_at, updated_at: u.updated_at });
  const issue = (u) => { const token = 'tok-' + (++seq); tokens.set(token, u); return token; };
  const code6 = () => String(100000 + ((++seq * 7919) % 900000));
  const send = (res, status, payload) => {
    res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Authorization, Content-Type, Accept', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS' });
    res.end(JSON.stringify(payload));
  };
  const error = (res, status, message, extra) => send(res, status, Object.assign({ message }, extra || {}));
  const readBody = (req) => new Promise((resolve) => {
    let text = '';
    req.on('data', (c) => { text += c; if (text.length > 20_000_000) req.destroy(); });
    req.on('end', () => { try { resolve(text ? JSON.parse(text) : {}); } catch { resolve({}); } });
  });
  const auth = (req) => {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    return tokens.get(token) || null;
  };
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    if (req.method === 'OPTIONS') return send(res, 204, {});
    const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req);
    if (p === '/api/vault/health') return send(res, 200, { data: { status: 'ok', database: true } });
    if (p === '/api/vault/auth/register' && req.method === 'POST') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error(res, 422, 'Escribe un correo válido.', { errors: { email: ['Escribe un correo válido.'] } });
      if (password.length < 8) return error(res, 422, 'La contraseña debe tener al menos 8 caracteres.', { errors: { password: ['La contraseña debe tener al menos 8 caracteres.'] } });
      if (users.has(email)) return error(res, 422, 'El valor del campo email ya está en uso.', { errors: { email: ['El valor del campo email ya está en uso.'] } });
      const code = code6();
      pending.set(email, { kind: 'register', code, name: String(body.name || '').trim(), password });
      return send(res, 200, { data: { verification_required: true, email, expires_in: 900, dev_code: code } });
    }
    if (p === '/api/vault/auth/register/verify' && req.method === 'POST') {
      const email = String(body.email || '').trim().toLowerCase();
      const rec = pending.get(email);
      if (!rec || rec.kind !== 'register' || rec.code !== String(body.code || '')) return error(res, 422, 'El código no es válido o venció.');
      pending.delete(email);
      const when = stamp();
      const user = { id: 'u-' + (++seq), name: rec.name, email, password: rec.password, provisional: false, created_at: when, updated_at: when, vault: null, settings: {} };
      users.set(email, user);
      const token = issue(user);
      return send(res, 201, { data: { token, token_expires_at: new Date(Date.now() + 30 * 86400000).toISOString(), user: userJson(user) } });
    }
    if (p === '/api/vault/auth/login' && req.method === 'POST') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const user = users.get(email);
      if (!user || user.password !== password) return error(res, 422, 'Correo o contraseña incorrectos.');
      const code = code6();
      pending.set(email, { kind: 'login', code });
      return send(res, 200, { data: { verification_required: true, email, expires_in: 900, dev_code: code } });
    }
    if (p === '/api/vault/auth/login/verify' && req.method === 'POST') {
      const email = String(body.email || '').trim().toLowerCase();
      const rec = pending.get(email);
      if (!rec || rec.kind !== 'login' || rec.code !== String(body.code || '')) return error(res, 422, 'El código no es válido o venció.');
      pending.delete(email);
      const user = users.get(email);
      const token = issue(user);
      return send(res, 200, { data: { token, token_expires_at: new Date(Date.now() + 30 * 86400000).toISOString(), user: userJson(user) } });
    }
    if (p === '/api/vault/auth/recover' && req.method === 'POST') {
      const email = String(body.email || '').trim().toLowerCase();
      const user = users.get(email);
      if (user) {
        const temp = 'Temp-' + code6();
        user.password = temp; user.provisional = true; user.updated_at = stamp();
        return send(res, 200, { data: { message: 'Si el correo tiene una cuenta, enviamos una clave provisoria.', dev_password: temp } });
      }
      return send(res, 200, { data: { message: 'Si el correo tiene una cuenta, enviamos una clave provisoria.' } });
    }
    if (p === '/api/vault/auth/logout' && req.method === 'POST') {
      const h = req.headers.authorization || '';
      const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
      if (!tokens.has(token)) return error(res, 401, 'No autenticado.');
      tokens.delete(token);
      return send(res, 200, { data: { ok: true } });
    }
    const user = auth(req);
    if (!user) return error(res, 401, 'No autenticado.');
    if (p === '/api/vault/auth/me' && req.method === 'GET') return send(res, 200, { data: userJson(user) });
    if (p === '/api/vault/auth/password' && req.method === 'POST') {
      if (String(body.current_password || '') !== user.password) return error(res, 422, 'La contraseña actual no es correcta.');
      if (String(body.new_password || '').length < 8) return error(res, 422, 'La nueva contraseña debe tener al menos 8 caracteres.');
      user.password = String(body.new_password); user.provisional = false; user.updated_at = stamp();
      return send(res, 200, { data: { user: userJson(user) } });
    }
    if (p === '/api/vault/vault' && req.method === 'GET') {
      return send(res, 200, { data: { vault: user.vault ? JSON.parse(JSON.stringify(user.vault)) : null, settings: JSON.parse(JSON.stringify(user.settings || {})), user: userJson(user) } });
    }
    if (p === '/api/vault/vault' && req.method === 'PUT') {
      if (body.base_updated_at && user.vault && body.base_updated_at !== user.vault.updated_at) {
        return error(res, 409, 'La bóveda cambió en otro dispositivo.', { vault: JSON.parse(JSON.stringify(user.vault)) });
      }
      const when = stamp();
      const prev = user.vault || {};
      const incomingKey = body.server_key == null ? '' : String(body.server_key).trim().toLowerCase();
      if (prev.server_key && incomingKey !== prev.server_key) {
        return error(res, 409, 'La segunda llave de la bóveda no coincide.', { vault: JSON.parse(JSON.stringify(prev)) });
      }
      user.vault = {
        id: body.id, user_id: user.id, version: 4, kdf: body.kdf || 'PBKDF2-SHA256', iterations: Number(body.iterations) || 310000,
        salt: body.salt, verifier: body.verifier, hint: body.hint || '', name: body.name || '', blob: body.blob || '',
        server_key: prev.server_key || incomingKey,
        data: body.data || {}, count: Number(body.count) || 0,
        created_at: prev.created_at || when, updated_at: when,
      };
      user.updated_at = when;
      return send(res, 200, { data: { updated_at: when, id: user.vault.id, count: user.vault.count } });
    }
    if (p === '/api/vault/vault' && req.method === 'PATCH') {
      if (!user.vault) return error(res, 404, 'La bóveda no existe.');
      if (body.base_updated_at && body.base_updated_at !== user.vault.updated_at) {
        return error(res, 409, 'La bóveda cambió en otro dispositivo.', { vault: JSON.parse(JSON.stringify(user.vault)) });
      }
      const data = JSON.parse(JSON.stringify(user.vault.data || {}));
      for (const patch of body.patches || []) {
        const pathArr = patch.path || [];
        if (!pathArr.length) continue;
        let cur = data;
        for (let i = 0; i < pathArr.length - 1; i++) {
          if (!cur[pathArr[i]] || typeof cur[pathArr[i]] !== 'object') cur[pathArr[i]] = {};
          cur = cur[pathArr[i]];
        }
        cur[pathArr[pathArr.length - 1]] = patch.value;
      }
      for (const rem of body.removes || []) {
        if (!rem.length) continue;
        let cur = data;
        for (let i = 0; i < rem.length - 1; i++) cur = cur && cur[rem[i]];
        if (cur && typeof cur === 'object') delete cur[rem[rem.length - 1]];
      }
      user.vault.data = data;
      if (body.hint !== undefined) user.vault.hint = String(body.hint || '');
      if (body.name !== undefined) user.vault.name = String(body.name || '');
      if (body.count !== undefined) user.vault.count = Number(body.count) || 0;
      user.vault.updated_at = stamp();
      user.updated_at = user.vault.updated_at;
      return send(res, 200, { data: { id: user.vault.id, count: user.vault.count, updated_at: user.vault.updated_at } });
    }
    if (p === '/api/vault/vault/settings' && req.method === 'PATCH') {
      user.settings = body.settings && typeof body.settings === 'object' ? body.settings : {};
      user.updated_at = stamp();
      return send(res, 200, { data: { settings: user.settings } });
    }
    if (p === '/api/vault/vault' && req.method === 'DELETE') {
      user.vault = null;
      user.updated_at = stamp();
      return send(res, 200, { data: { ok: true } });
    }
    return error(res, 404, 'No encontrado.');
  });
  return { srv, users, tokens };
}
const mockApi = createMockApi();
const apiServer = mockApi.srv;
await new Promise((r) => apiServer.listen(0, '127.0.0.1', r));
const API_URL = `http://127.0.0.1:${apiServer.address().port}`;

const userDir = await (await import('node:fs/promises')).mkdtemp(path.join(os.tmpdir(), 'vp-e2e-'));
const headless = process.env.HEADLESS !== '0';
const context = await chromium.launchPersistentContext(userDir, {
  channel: 'chromium',
  headless,
  executablePath: CHROME,
  args: [
    `--disable-extensions-except=${ext}`,
    `--load-extension=${ext}`,
    '--no-sandbox',
    '--window-size=1280,860',
    '--lang=es',
    '--intl.accept_languages=es-ES,es',
  ],
  ignoreDefaultArgs: ['--disable-extensions'],
  viewport: { width: 1280, height: 860 },
});

let passed = 0, failed = 0;
const errors = [];
async function step(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.error('  ✗', name, '\n', e && e.stack || e); if (errors.length) console.error('    errores de página:', errors.join('\n')); }
}
const shot = async (page, name) => { await page.screenshot({ path: path.join(shots, name + '.png') }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let sw = context.serviceWorkers()[0];
if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
const extId = sw.url().split('/')[2];
console.log('Extensión:', extId, '· SW:', sw.url());

context.on('weberror', (e) => errors.push('pageerror: ' + (e.error() && e.error().stack || e.error())));

/* ---------------- onboarding ---------------- */
let welcome;
const pages0 = context.pages();
await sleep(1200);
welcome = context.pages().find((p) => p.url().includes('welcome.html'));
if (!welcome) {
  // A veces onInstalled tarda en abrir la pestaña
  await sleep(1500);
  welcome = context.pages().find((p) => p.url().includes('welcome.html'));
}
await step('onInstalled abre welcome.html', async () => {
  assert.ok(welcome, 'welcome.html debería estar abierta: ' + context.pages().map((p) => p.url()).join(', '));
  await welcome.waitForSelector('.welcome-cta .btn-primary');
  await welcome.click('.welcome-privacy summary');
  await sleep(150);
  assert.match(await welcome.textContent('.welcome-privacy'), /ni el servidor ni el desarrollador pueden leer/i);
  await shot(welcome, '01-welcome');
});

/* ---------------- panel: configuración ---------------- */
const panel = await context.newPage();
panel.on('console', (m) => { if (m.type() === 'error') console.error('    [panel console]', m.text()); });
panel.on('pageerror', (e) => errors.push('panel: ' + e.stack));
await panel.setViewportSize({ width: 1280, height: 860 });
await panel.goto(`chrome-extension://${extId}/panel.html`);
// El mock local hace de Hub AsyncVault; en producción la URL por defecto es
// https://hub.asyncode.cl. La URL se guarda en la sesión (nunca en disco).
await panel.evaluate((url) => new Promise((resolve) => chrome.storage.session.set({ settings: { autoLockMin: 15, deleteAfterCopySec: 0, keepSignedIn: false, cloudUrl: url } }, resolve)), API_URL);
await panel.reload();
async function readDevCode(page) {
  await page.waitForFunction(() => /tu código es\s*\d{6}/i.test(document.body.innerText || ''), null, { timeout: 10000 });
  return page.evaluate(() => {
    const m = (document.body.innerText || '').match(/tu código es\s*(\d{6})/i);
    return m ? m[1] : '';
  });
}
await step('panel abre en el asistente: crear cuenta, verificar correo con código y elegir maestra', async () => {
  await panel.waitForSelector('.gate-card h1');
  assert.match(await panel.textContent('.gate-card h1'), /¿Ya tienes cuenta\?/);
  await panel.click('[data-act="gate-choose-create"]');
  await panel.waitForSelector('#gate-signup-email');
  assert.match(await panel.textContent('.gate-card h1'), /Crea tu cuenta/);
  await panel.fill('#gate-signup-name', 'Ada Lovelace');
  await panel.fill('#gate-signup-email', ACCOUNT_EMAIL);
  await panel.fill('#gate-signup-password', ACCOUNT_PW);
  await shot(panel, '02-panel-setup-1');
  await panel.click('#gate-form button[type=submit]');
  await panel.waitForSelector('#gate-cloud-code-input', { timeout: 10000 });
  const regCode = await readDevCode(panel);
  assert.ok(regCode, 'código de verificación visible en modo desarrollo');
  await panel.fill('#gate-cloud-code-input', regCode);
  await panel.waitForSelector('#gate-pass', { timeout: 10000 });
  assert.match(await panel.textContent('.gate-card h1'), /Elige tu contraseña maestra/);
  await panel.fill('#gate-pass', MASTER);
  await panel.fill('#gate-hint', 'el caballo de la grapa');
  await shot(panel, '03-panel-setup-2');
  await panel.click('#gate-form button[type=submit]');
  await panel.waitForSelector('#gate-pass2');
  await panel.fill('#gate-pass2', MASTER);
  await panel.click('#gate-form button[type=submit]');
  await panel.waitForSelector('.shell .side', { timeout: 15000 });
  await panel.waitForSelector('.topbar h1');
  await sleep(300);
  const remote = mockApi.users.get(ACCOUNT_EMAIL);
  assert.ok(remote && remote.vault && remote.vault.data && remote.vault.data.version === 4, 'bóveda v4 cifrada en el mock de la API');
  const stored = await panel.evaluate(async () => ({ local: await chrome.storage.local.get(null), session: await chrome.storage.session.get(null) }));
  assert.ok(!('vault' in stored.local) && !('meta' in stored.local) && !('settings' in stored.local) && !('lang' in stored.local), 'sin bóveda, metadatos ni ajustes en disco');
  assert.ok(!stored.local.vpCloud && !stored.local.vpKeepSession, 'sin sesión de cuenta en disco si no se activó «Mantener sesión»');
  assert.ok(stored.session.vpCloud && stored.session.vpCloud.token, 'sesión de cuenta solo en memoria de sesión');
  assert.ok(stored.session.vault && stored.session.meta && stored.session.settings, 'bóveda/metadatos/ajustes en memoria de sesión');
  await shot(panel, '04-panel-home-vacia');
});

/* ---------------- pestaña web de prueba + login ---------------- */
const site = await context.newPage();
site.on('pageerror', (e) => errors.push('site: ' + e.stack));
await site.setViewportSize({ width: 1100, height: 760 });
await site.goto(`${BASE}/google.html`);
await step('content script inyecta la tarjeta al enfocar el campo de contraseña (bóveda vacía)', async () => {
  await site.click('#password');
  await site.waitForFunction(() => {
    const h = document.getElementById('vp-root');
    return h && h.shadowRoot && h.shadowRoot.querySelector('.vp-card');
  }, null, { timeout: 8000 });
  await sleep(400);
  await shot(site, '05-site-card-vacia');
});

/* ---------------- guardar contraseña para el sitio desde el panel ---------------- */
await step('el panel muestra el sitio activo y guarda una credencial con el editor', async () => {
  await panel.bringToFront();
  await panel.waitForSelector('.av-site-card .av-site-domain');
  await panel.evaluate(() => window.dispatchEvent(new Event('focus')));
  await sleep(600);
  assert.match(await panel.textContent('.av-site-card'), new RegExp(`127\\.0\\.0\\.1:${new URL(BASE).port}`));
  await shot(panel, '06-panel-home-con-sitio');
  await panel.click('[data-act="new-for-site"]');
  await panel.waitForSelector('dialog.dlg #entry-form');
  const dlg = panel.locator('dialog.dlg');
  const title = await dlg.locator('input[name=title]').inputValue();
  // baseName del host local con puerto (127.0.0.1:PUERTO)
  assert.equal(title, `127.0.0.1:${new URL(BASE).port}`);
  await dlg.locator('input[name=username]').fill('ada@gmail.com');
  await dlg.locator('#entry-password').fill('S3creta-Google-77!');
  await sleep(350);
  await shot(panel, '07-panel-editor');
  await dlg.locator('button[type=submit]').click();
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await sleep(400);
  assert.match(await panel.textContent('.av-site-card'), /ada@gmail\.com/);
  await shot(panel, '08-panel-home-con-credencial');
});

/* ---------------- tarjeta en la web: muestra la credencial y rellena ---------------- */
await step('en google.html, al enfocar la contraseña aparece la tarjeta con la credencial del sitio', async () => {
  await site.bringToFront();
  await site.click('#identifier');
  await sleep(300);
  await site.fill('#identifier', '');
  await site.click('#password');
  await site.waitForFunction(() => {
    const h = document.getElementById('vp-root');
    const c = h && h.shadowRoot && h.shadowRoot.querySelector('.vp-card');
    return c && /ada@gmail\.com/.test(c.textContent || '');
  }, null, { timeout: 8000 });
  await sleep(350);
  const cardText = await site.evaluate(() => document.getElementById('vp-root').shadowRoot.querySelector('.vp-card').textContent);
  assert.ok(!cardText.includes('S3creta-Google-77!'), 'la tarjeta no debe recibir la contraseña antes de pulsar Rellenar');
  await shot(site, '09-site-card-con-credencial');
});
await step('pulsar «Rellenar» en la tarjeta rellena usuario y contraseña', async () => {
  const filled = await site.evaluate(() => {
    const root = document.getElementById('vp-root').shadowRoot;
    const btn = root.querySelector('.vp-card .vp-item');
    if (!btn) return 'sin botón: ' + [...root.querySelectorAll('.vp-card button')].map((b) => b.textContent).join('|');
    btn.click();
    return '';
  });
  assert.equal(filled, '');
  await site.waitForFunction(() => document.getElementById('identifier').value === 'ada@gmail.com' && document.getElementById('password').value === 'S3creta-Google-77!', null, { timeout: 5000 });
  await sleep(300);
  await shot(site, '10-site-rellenado');
});
await step('enviar el formulario inicia sesión', async () => {
  await site.click('#login button[type=submit]');
  await sleep(300);
  assert.equal(await site.textContent('h1'), '¡Hola de nuevo!');
});
await step('registro.html: sugiere los correos guardados y rellena el campo al pulsar', async () => {
  await site.goto(`${BASE}/registro.html`);
  await site.click('input[type="email"]');
  await site.waitForFunction(() => {
    const h = document.getElementById('vp-root');
    const c = h && h.shadowRoot && h.shadowRoot.querySelector('.vp-card.vp-card-emails');
    const txt = (c && c.textContent) || '';
    return /ada@gmail\.com/.test(txt);
  }, null, { timeout: 8000 });
  await sleep(250);
  await shot(site, '15-registro-correos');
  const txt = await site.evaluate(() => document.getElementById('vp-root').shadowRoot.querySelector('.vp-card').textContent);
  assert.ok(!/S3creta-Google-77!/.test(txt), 'la tarjeta de correos no debe mostrar contraseñas');
  const picked = await site.evaluate(() => {
    const sh = document.getElementById('vp-root').shadowRoot;
    const b = [...sh.querySelectorAll('.vp-email-item')].find((x) => x.dataset.email === 'ada@gmail.com');
    if (!b) return false;
    b.click();
    return true;
  });
  assert.equal(picked, true);
  await sleep(300);
  assert.equal(await site.inputValue('input[type="email"]'), 'ada@gmail.com');
});
await step('registro.html: la contraseña sugerida cumple las reglas (mínimo 8) y rellena ambas', async () => {
  await site.click('#new_password');
  await site.waitForFunction(() => {
    const h = document.getElementById('vp-root');
    const c = h && h.shadowRoot && h.shadowRoot.querySelector('.vp-card-signup');
    return !!(c && c.querySelector('[data-act="gen-use"]'));
  }, null, { timeout: 8000 });
  await sleep(250);
  const suggested = await site.evaluate(() => document.getElementById('vp-root').shadowRoot.querySelector('.vp-gen-value').textContent.trim());
  assert.equal(suggested.length, 8, 'mínimo 8 → longitud 8');
  assert.match(suggested, /^[A-Za-z0-9]{8}$/, 'sin símbolos y dentro del rango 8-20');
  assert.match(suggested, /[A-Z]/);
  assert.match(suggested, /[a-z]/);
  assert.match(suggested, /[0-9]/);
  const cardText = await site.evaluate(() => document.getElementById('vp-root').shadowRoot.querySelector('.vp-card').textContent);
  assert.ok(/O usa una contraseña guardada/.test(cardText) && /ada@gmail\.com/.test(cardText), 'ofrece también contraseñas guardadas');
  assert.ok(!/S3creta-Google-77!/.test(cardText), 'no muestra las contraseñas guardadas antes de usarlas');
  await shot(site, '16-registro-contrasena-sugerida');
  await site.evaluate(() => document.getElementById('vp-root').shadowRoot.querySelector('[data-act="gen-regen"]').click());
  await sleep(250);
  const regen = await site.evaluate(() => document.getElementById('vp-root').shadowRoot.querySelector('.vp-gen-value').textContent.trim());
  assert.notEqual(regen, suggested);
  assert.equal(regen.length, 8);
  assert.match(regen, /^[A-Za-z0-9]{8}$/);
  await site.evaluate(() => document.getElementById('vp-root').shadowRoot.querySelector('[data-act="gen-use"]').click());
  await sleep(350);
  const vals = await site.evaluate(() => ({ a: document.getElementById('new_password').value, b: document.getElementById('new_password2').value, ok1: document.getElementById('new_password').checkValidity(), ok2: document.getElementById('new_password2').checkValidity() }));
  assert.equal(vals.a.length, 8);
  assert.equal(vals.b, vals.a, 'rellena también la confirmación');
  assert.equal(vals.ok1, true, 'la sugerencia debe pasar la validación HTML del campo');
  assert.equal(vals.ok2, true);
  await shot(site, '17-registro-rellenado');
  // También ofrece una contraseña ya guardada y la rellena en ambos campos.
  const usedSaved = await site.evaluate(() => {
    const sh = document.getElementById('vp-root').shadowRoot;
    const b = [...sh.querySelectorAll('.vp-card-signup .vp-item[data-tid]')].find((x) => /ada@gmail\.com/.test(x.textContent || ''));
    if (!b) return false;
    b.click();
    return true;
  });
  assert.equal(usedSaved, true);
  await sleep(450);
  const savedVals = await site.evaluate(() => ({ a: document.getElementById('new_password').value, b: document.getElementById('new_password2').value }));
  assert.equal(savedVals.a, 'S3creta-Google-77!');
  assert.equal(savedVals.b, 'S3creta-Google-77!');
});
await step('todos.html (sin login) no muestra tarjeta', async () => {
  await site.goto(`${BASE}/todos.html`);
  await sleep(600);
  const has = await site.evaluate(() => !!document.getElementById('vp-root'));
  // el host puede existir, pero sin tarjeta
  const card = await site.evaluate(() => { const h = document.getElementById('vp-root'); return !!(h && h.shadowRoot && h.shadowRoot.querySelector('.vp-card')); });
  assert.equal(card, false);
});

/* ---------------- popup (como página, 380 × 580, app Contraseñas iOS 18) ---------------- */
const popPage = () => context.pages().find((p) => p.url().includes('popup.html'));
const popMsg = (p, m) => p.evaluate((x) => new Promise((res) => chrome.runtime.sendMessage(x, res)), m);
const openPopup = async () => {
  const pop = await context.newPage();
  pop.on('pageerror', (e) => errors.push('popup: ' + e.stack));
  await pop.setViewportSize({ width: 380, height: 580 });
  await pop.goto(`chrome-extension://${extId}/popup.html`);
  await pop.waitForSelector('.screen', { timeout: 8000 });
  await pop.waitForSelector('.vault-main-screen, .lock-screen, .setup-screen', { timeout: 8000 }).catch(() => {});
  await sleep(420);
  return pop;
};

await step('popup: Inicio/lista (380×580, header 54, buscador, fila, footer 44)', async () => {
  const pop = await openPopup();
  await pop.waitForSelector('.vault-main-screen');
  await shot(pop, '11-popup-inicio');
  const m = await pop.evaluate(() => {
    const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { w: b.width, h: b.height, x: b.x, y: b.y, bottom: b.bottom, right: b.right }; };
    const cs = getComputedStyle(document.body);
    const head = document.querySelector('.home-head');
    const foot = document.querySelector('.vault-foot');
    const row = document.querySelector('#vault-list .item');
    return {
      w: Math.round(document.body.getBoundingClientRect().width), h: Math.round(document.body.getBoundingClientRect().height),
      innerW: innerWidth, innerH: innerHeight, docOverflowX: document.documentElement.scrollWidth - innerWidth, docOverflowY: document.documentElement.scrollHeight - innerHeight,
      screen: document.querySelector('.screen')?.dataset.screen,
      bg: cs.backgroundColor, fs: cs.fontSize, ff: cs.fontFamily,
      head: r('.home-head'), headPos: getComputedStyle(head).position, headBlur: getComputedStyle(head).backdropFilter || getComputedStyle(head).webkitBackdropFilter,
      brandMark: r('.home-head .brand-mark'), brandName: document.querySelector('.home-head .brand-name')?.textContent,
      addCircle: r('.add-circle'), addRadius: getComputedStyle(document.querySelector('.add-circle')).borderRadius,
      menuAria: document.querySelector('.menu-dots')?.getAttribute('aria-label'),
      title: document.querySelector('.list-title')?.textContent,
      searchH: document.querySelector('.list-search input')?.getBoundingClientRect().height,
      searchPlaceholder: document.querySelector('#search-input')?.placeholder,
      rows: document.querySelectorAll('#vault-list .item').length,
      rowH: row ? row.getBoundingClientRect().height : 0,
      avatar: row?.querySelector('.site-icon') ? row.querySelector('.site-icon').getBoundingClientRect().width : 0,
      rowText: row ? row.textContent.replace(/\s+/g, ' ').trim() : '',
      foot: r('.vault-foot'), footPos: foot ? getComputedStyle(foot).position : null,
      footText: foot ? foot.textContent.replace(/\s+/g, ' ').trim() : '',
    };
  });
  assert.equal(m.w, 380, 'ancho fijo 380px'); assert.equal(m.h, 580, 'alto fijo 580px');
  assert.equal(m.innerW, 380); assert.equal(m.innerH, 580);
  assert.ok(m.docOverflowX <= 0 && m.docOverflowY <= 0, 'sin scroll de documento: ' + JSON.stringify(m));
  assert.equal(m.screen, 'list');
  assert.equal(m.bg, 'rgb(246, 247, 249)', 'fondo claro #f6f7f9');
  assert.equal(m.fs, '14px', 'base 14px');
  assert.match(m.ff, /SF Pro|Inter|system-ui|-apple-system/);
  assert.ok(Math.abs(m.head.h - 54) < 0.5, 'header 54px: ' + m.head.h);
  assert.equal(m.headPos, 'sticky');
  assert.match(m.headBlur, /blur/);
  assert.equal(m.brandMark.w, 28, 'logo 28px');
  assert.equal(m.brandName, 'AsyncVault');
  assert.equal(m.addCircle.w, 32); assert.equal(m.addRadius, '50%');
  assert.equal(m.menuAria, 'Más opciones');
  assert.equal(m.title, 'Contraseñas');
  assert.equal(m.searchH, 36, 'buscador 36px');
  assert.equal(m.searchPlaceholder, 'Buscar');
  assert.equal(m.rows, 1, 'la lista muestra la credencial existente');
  assert.ok(Math.abs(m.rowH - 56) < 0.5, 'fila 56px: ' + m.rowH);
  assert.equal(m.avatar, 36, 'avatar 36px');
  assert.match(m.rowText, /127\.0\.0\.1.*ada@gmail\.com/, 'fila con dominio y usuario: ' + m.rowText);
  assert.ok(Math.abs(m.foot.h - 44) < 0.5, 'footer 44px: ' + m.foot.h);
  assert.equal(m.footPos, 'sticky');
  assert.ok(Math.abs(m.foot.bottom - 580) < 1, 'footer pegado al fondo');
  assert.match(m.footText, /Solo tú puedes leerlo/);
  assert.match(m.footText, /Gestionar/);
});

await step('popup: Lista → Detalle → Volver; copiar al tocar con toast; ojo; modo oscuro; búsqueda', async () => {
  const pop = popPage();
  assert.ok(pop, 'el popup debe seguir abierto');
  await pop.bringToFront();
  await pop.waitForSelector('.vault-main-screen');
  await shot(pop, '11a-popup-lista');
  const listM = await pop.evaluate(() => {
    const r = (el) => { const b = el.getBoundingClientRect(); return { w: b.width, h: b.height }; };
    const row = document.querySelector('#vault-list .item');
    const title = document.querySelector('.list-title');
    const search = document.querySelector('.list-search input');
    const group = document.querySelector('.list-group');
    return {
      screen: document.querySelector('.screen')?.dataset.screen,
      title: title?.textContent, titleFs: title ? getComputedStyle(title).fontSize : null, titleFw: title ? getComputedStyle(title).fontWeight : null,
      searchH: search ? search.getBoundingClientRect().height : 0,
      rows: document.querySelectorAll('#vault-list .item').length,
      rowH: row ? row.getBoundingClientRect().height : 0,
      avatar: row?.querySelector('.site-icon') ? r(row.querySelector('.site-icon')).w : 0,
      rowTitleFs: row?.querySelector('.item-title') ? getComputedStyle(row.querySelector('.item-title')).fontSize : null,
      rowSubFs: row?.querySelector('.item-sub') ? getComputedStyle(row.querySelector('.item-sub')).fontSize : null,
      rowText: row ? row.textContent.replace(/\s+/g, ' ').trim() : '',
      groupRadius: group ? getComputedStyle(group).borderRadius : null,
    };
  });
  assert.equal(listM.screen, 'list');
  assert.equal(listM.title, 'Contraseñas');
  assert.equal(listM.searchH, 36);
  assert.equal(listM.rows, 1, 'la lista muestra la entrada existente');
  assert.ok(Math.abs(listM.rowH - 56) < 0.5, 'fila 56px: ' + listM.rowH);
  assert.equal(listM.avatar, 36, 'avatar 36px');
  assert.equal(listM.rowTitleFs, '15px'); assert.equal(listM.rowSubFs, '12px');
  assert.match(listM.rowText, /127\.0\.0\.1.*ada@gmail\.com/, 'fila con dominio y usuario: ' + listM.rowText);
  assert.equal(listM.groupRadius, '20px');

  // Detalle (push, nunca expandido en la lista)
  await pop.locator('#vault-list .item').first().click();
  await pop.waitForSelector('.vault-detail');
  await pop.waitForSelector('.pv-pass');
  await sleep(420);
  assert.equal(await pop.locator('#vault-list').count(), 0, 'el detalle es pantalla aparte');
  const det = await pop.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const cs = (s) => getComputedStyle(q(s));
    const r = (s) => q(s).getBoundingClientRect();
    return {
      screen: q('.screen')?.dataset.screen,
      back: q('.detail-back')?.textContent.trim(), edit: q('.detail-edit-btn')?.textContent.trim(),
      avatar: r('.detail-avatar .site-icon').width,
      domain: q('.detail-domain')?.textContent, domainFs: cs('.detail-domain').fontSize, domainFw: cs('.detail-domain').fontWeight,
      status: q('.detail-status')?.textContent.trim(),
      labels: [...document.querySelectorAll('.df-label')].map((x) => x.textContent.trim()),
      labelFs: cs('.df-label').fontSize, valueFs: cs('.df-value').fontSize,
      primary: q('.detail-primary')?.textContent.trim(), primaryH: r('.detail-primary').height,
      deleteText: q('.detail-delete')?.textContent.trim(),
      meter: !!q('.detail-meter .strength'), updated: q('.detail-updated')?.textContent.trim(),
      eyeAria: q('[data-act="toggle-reveal"]')?.getAttribute('aria-label'),
    };
  });
  assert.equal(det.screen, 'detail');
  assert.equal(det.back, '‹ Atrás'); assert.equal(det.edit, 'Editar');
  assert.equal(det.avatar, 64, 'avatar de detalle 64px');
  assert.match(det.domain, /^127\.0\.0\.1(:\d+)?$/, 'dominio como nombre: ' + det.domain);
  assert.equal(det.domainFs, '20px'); assert.ok(Number(det.domainFw) >= 700);
  assert.match(det.status, /Segura|Débil|Reutilizada/);
  assert.deepEqual(det.labels, ['Usuario', 'Contraseña', 'Sitio web']);
  assert.equal(det.labelFs, '12px'); assert.equal(det.valueFs, '15px');
  assert.match(det.primary, /Rellenar en la web/);
  assert.equal(det.primaryH, 42, 'primario 42px');
  assert.match(det.deleteText, /Eliminar contraseña/);
  assert.ok(det.meter, 'medidor de seguridad'); assert.match(det.updated, /^Modificada el /);
  assert.equal(det.eyeAria, 'Mostrar contraseña');
  await shot(pop, '11b-popup-detalle');

  // Ojo: muestra y oculta la contraseña
  assert.match(await pop.locator('.pv-pass').textContent(), /^•+$/);
  await pop.locator('[data-act="toggle-reveal"]').click();
  await sleep(120);
  assert.equal(await pop.locator('.pv-pass').textContent(), 'S3creta-Google-77!');
  assert.equal(await pop.locator('[data-act="toggle-reveal"]').getAttribute('aria-label'), 'Ocultar contraseña');
  await pop.locator('[data-act="toggle-reveal"]').click();
  await sleep(120);
  assert.match(await pop.locator('.pv-pass').textContent(), /^•+$/);
  assert.equal(await pop.locator('[data-act="toggle-reveal"]').getAttribute('aria-label'), 'Mostrar contraseña');

  // Tocar un valor copia: toast flotante «Copiado» (1,4 s) + flash del campo
  assert.equal(await pop.locator('.detail-field [data-act="copy-pass"], .detail-field [data-act="copy-user"]').count(), 0, 'sin botones de copiar por línea');
  await pop.locator('.df-copy[data-field="username"]').click();
  await pop.waitForSelector('.copy-toast.show', { timeout: 2000 });
  await pop.waitForSelector('.df-copy.flash', { timeout: 1000 });
  assert.equal(await pop.locator('.copy-toast').textContent(), 'Usuario copiado');
  const toastCs = await pop.evaluate(() => { const t = document.querySelector('.copy-toast'); const c = getComputedStyle(t); const b = t.getBoundingClientRect(); return { pos: c.position, blur: c.backdropFilter || c.webkitBackdropFilter, radius: c.borderRadius, bottom: innerHeight - b.bottom }; });
  assert.equal(toastCs.pos, 'fixed'); assert.match(toastCs.blur, /blur/); assert.ok(toastCs.bottom < 80, 'toast flotante inferior: ' + toastCs.bottom);
  await shot(pop, '11b-popup-copiado');
  await sleep(1550);
  assert.equal(await pop.locator('.copy-toast.show').count(), 0, 'el toast se desvanece tras 1,4 s');
  assert.equal(await pop.locator('.df-copy.flash').count(), 0, 'el flash del campo termina');
  // Copiar contraseña (también oculta) y el sitio web
  await pop.locator('.df-copy[data-field="password"]').click();
  await pop.waitForSelector('.copy-toast.show', { timeout: 2000 });
  await pop.locator('.df-copy[data-field="url"]').click();
  await pop.waitForSelector('.copy-toast.show', { timeout: 2000 });

  // Confirmación inline de borrado (sin alert): aparece y se cancela
  await pop.locator('[data-act="delete-entry"]').click();
  await pop.waitForSelector('.delete-confirm');
  assert.match(await pop.locator('.delete-confirm').textContent(), /¿Eliminar esta contraseña\?[\s\S]*papelera[\s\S]*Cancelar[\s\S]*Eliminar/);
  await shot(pop, '11b-popup-eliminar-confirmar');
  await pop.locator('[data-act="delete-cancel"]').click();
  await pop.waitForSelector('.delete-confirm', { state: 'detached' });

  // Modo oscuro en detalle
  const lightDetBg = await pop.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await pop.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await sleep(350);
  const darkDet = await pop.evaluate(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    card: getComputedStyle(document.querySelector('.detail-group')).backgroundColor,
    label: getComputedStyle(document.querySelector('.df-value')).color,
  }));
  assert.notEqual(darkDet.bg, lightDetBg, 'fondo oscuro');
  assert.notEqual(darkDet.card, 'rgba(0, 0, 0, 0)', 'tarjeta oscura');
  await shot(pop, '11b-popup-oscuro-detalle');
  await pop.evaluate(() => { delete document.documentElement.dataset.theme; });
  await sleep(350);

  // Volver a la lista y buscar
  await pop.locator('[data-act="detail-back"]').click();
  await pop.waitForSelector('#search-input');
  await sleep(420);
  assert.equal(await pop.evaluate(() => document.querySelector('.screen')?.dataset.screen), 'list');
  await pop.fill('#search-input', 'ada@gmail');
  await sleep(260);
  assert.equal(await pop.locator('#vault-list .item').count(), 1, 'la búsqueda filtra por usuario');
  await pop.locator('.list-search [data-act="clear-search"]').click();
  await sleep(220);
  assert.equal(await pop.inputValue('#search-input'), '');
  assert.equal(await pop.locator('#vault-list .item').count(), 1);
});

await step('popup: 20 elementos, índice alfabético, título colapsable y modo oscuro (limpieza final)', async () => {
  const pop = popPage();
  assert.ok(pop, 'el popup debe seguir abierto');
  const addedIds = [];
  for (const [host, user, pass] of [['github.com', 'ada@github.dev', 'G1tHub-Super-Segura!'], ['netflix.com', 'ada@netflix.dev', 'N3tflix-2026-fuerte'], ['apple.com', 'ada@apple.dev', 'ApPle-Key-99887766'], ['amazon.es', 'ada@amazon.dev', 'Amaz0n-Pedidos-2026'], ['microsoft.com', 'ada@microsoft.dev', 'M1crosoft-Cuenta-88'], ['dropbox.com', 'ada@dropbox.dev', 'Dr0pbox-Archivos-99'], ['notion.so', 'ada@notion.dev', 'N0tion-Tareas-2026'], ['figma.com', 'ada@figma.dev', 'F1gma-Diseno-2026'], ['spotify.com', 'ada@spotify.dev', 'Sp0tify-Musica-77'], ['slack.com', 'ada@slack.dev', 'Slack-Equipo-2026!'], ['paypal.com', 'ada@paypal.dev', 'P4ypal-Dinero-2026'], ['reddit.com', 'ada@reddit.dev', 'R3ddit-Comenta-77'], ['steam.com', 'ada@steam.dev', 'St3am-Juegos-2026'], ['discord.com', 'ada@discord.dev', 'D1scord-Chat-2026'], ['telegram.org', 'ada@tlg.dev', 'T3legram-Mensajes-88'], ['whatsapp.com', 'ada@wa.dev', 'Wh4tsApp-2026-xx'], ['linkedin.com', 'ada@li.dev', 'L1nkedIn-Red-2026'], ['gitlab.com', 'ada@gl.dev', 'G1tLab-Repo-2026!'], ['openai.com', 'ada@openai.dev', 'Op3nAI-Clave-2026']]) {
    const r = await popMsg(pop, { type: 'vp:save-entry', payload: { type: 'password', title: host.split('.')[0], url: 'https://' + host, username: user, password: pass } });
    if (r && r.ok && r.entry && r.entry.id) addedIds.push(r.entry.id);
  }
  const cleanup = async () => {
    for (const id of addedIds.splice(0)) {
      await popMsg(pop, { type: 'vp:delete', id }).catch(() => {});
      await popMsg(pop, { type: 'vp:delete-forever', id }).catch(() => {});
    }
  };
  const reloadHome = async () => {
    await pop.goto(`chrome-extension://${extId}/popup.html`);
    await pop.waitForSelector('.vault-main-screen', { timeout: 8000 });
    await sleep(420);
  };
  try {
    await reloadHome();
    assert.equal(await pop.locator('#vault-list .item').count(), 20, 'lista con 20 elementos');
    await shot(pop, '11c-popup-lista-20');
    const m = await pop.evaluate(() => {
      const list = document.querySelector('#vault-list');
      const rows = [...document.querySelectorAll('#vault-list .item')];
      const first = rows[0];
      const sepRow = rows.find((r) => r.previousElementSibling && r.previousElementSibling.classList.contains('item')) || rows[1];
      const before = getComputedStyle(sepRow, '::before');
      const idx = document.querySelector('.alpha-index');
      return {
        rows: rows.length, listScroll: list.scrollHeight - list.clientHeight,
        rowH: rows[0].getBoundingClientRect().height, avatar: first.querySelector('.site-icon').getBoundingClientRect().width,
        sepContent: before.content, sepH: before.height, sepLeft: before.left,
        indexButtons: idx ? [...idx.querySelectorAll('button')].map((b) => b.textContent) : [],
        letters: [...document.querySelectorAll('.list-letter')].map((x) => x.textContent.trim()),
        letterPos: getComputedStyle(document.querySelector('.list-letter')).position,
      };
    });
    assert.equal(m.rows, 20);
    assert.ok(m.listScroll > 0, 'la lista hace scroll interno');
    assert.ok(Math.abs(m.rowH - 56) < 0.5, 'filas 56px');
    assert.equal(m.avatar, 36);
    assert.notEqual(m.sepContent, 'none', 'separadores inline');
    assert.ok(Math.abs(parseFloat(m.sepH) - 0.5) < 0.05, 'separador .5px: ' + m.sepH);
    assert.ok(parseFloat(m.sepLeft) > 40, 'separador inset: ' + m.sepLeft);
    assert.ok(m.indexButtons.length >= 10, 'índice alfabético lateral (>15 elementos): ' + m.indexButtons.join(''));
    assert.ok(m.letters.includes('S') && m.letters.includes('A'), 'letras de sección: ' + m.letters.join(','));
    assert.equal(m.letterPos, 'sticky');

    // Al hacer scroll el título grande se reduce y aparece la clase scrolled
    await pop.evaluate(() => { const l = document.querySelector('#vault-list'); l.scrollTop = 260; l.dispatchEvent(new Event('scroll')); });
    await sleep(320);
    const collapsed = await pop.evaluate(() => {
      const sc = document.querySelector('.vault-main-screen');
      const l = document.querySelector('#vault-list');
      return {
        scrolled: sc.classList.contains('scrolled'), scrolling: l.classList.contains('scrolling'),
        titleTransform: getComputedStyle(document.querySelector('.list-title')).transform,
      };
    });
    assert.equal(collapsed.scrolled, true);
    assert.equal(collapsed.scrolling, true, 'clase .scrolling activa al desplazar');
    assert.notEqual(collapsed.titleTransform, 'none', 'título grande colapsa');
    await shot(pop, '11d-popup-lista-20-scroll');
    await sleep(800);
    assert.equal(await pop.evaluate(() => document.querySelector('#vault-list').classList.contains('scrolling')), false, 'scrollbar se oculta tras 0,7 s');

    // Índice alfabético: saltar a la S
    await pop.evaluate(() => { const l = document.querySelector('#vault-list'); l.scrollTop = 0; l.dispatchEvent(new Event('scroll')); });
    await sleep(250);
    await pop.locator('.alpha-index button[data-letter="S"]').click();
    await sleep(600);
    const jump = await pop.evaluate(() => { const l = document.querySelector('#vault-list'); const t = l.querySelector('.list-letter[data-letter="S"]'); const a = t.getBoundingClientRect().top - l.getBoundingClientRect().top; return { st: l.scrollTop, off: a }; });
    assert.ok(jump.st > 50, 'el índice desplaza la lista: ' + jump.st);

    // Modo oscuro de la lista
    const lightList = await pop.evaluate(() => ({ bg: getComputedStyle(document.body).backgroundColor, card: getComputedStyle(document.querySelector('.list-group')).backgroundColor }));
    await pop.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await sleep(350);
    const darkList = await pop.evaluate(() => ({
      bg: getComputedStyle(document.body).backgroundColor,
      card: getComputedStyle(document.querySelector('.list-group')).backgroundColor,
      label: getComputedStyle(document.body).color,
      page: getComputedStyle(document.documentElement).overflow,
    }));
    assert.notEqual(darkList.bg, lightList.bg);
    assert.notEqual(darkList.card, lightList.card);
    assert.equal(darkList.label, 'rgb(238, 242, 245)');
    await shot(pop, '11e-popup-oscuro-lista');
    await pop.evaluate(() => { delete document.documentElement.dataset.theme; });
    await sleep(350);

    // Buscar y limpiar
    await pop.fill('#search-input', 'spotify');
    await sleep(260);
    assert.equal(await pop.locator('#vault-list .item').count(), 1, 'búsqueda filtra a 1');
    assert.match(await pop.locator('#vault-list .item').textContent(), /spotify[\s\S]*ada@spotify\.dev/);
    assert.equal(await pop.locator('.alpha-index').count(), 0, 'sin índice al filtrar');
    await pop.locator('.list-search [data-act="clear-search"]').click();
    await sleep(250);
    assert.equal(await pop.locator('#vault-list .item').count(), 20);
    assert.ok(await pop.locator('.alpha-index').count(), 'el índice vuelve al limpiar la búsqueda');
  } finally {
    await cleanup();
    await pop.evaluate(() => { delete document.documentElement.dataset.theme; }).catch(() => {});
    await reloadHome().catch(() => {});
    await sleep(250);
  }
});

await step('popup: hoja Añadir/Editar (guardar deshabilitado, mini generador, guardar y eliminar a papelera, editar) y nota vía tipos', async () => {
  const pop = popPage();
  assert.ok(pop, 'el popup debe seguir abierto');
  await pop.bringToFront();
  await pop.waitForSelector('.vault-main-screen');
  // Abrir hoja con el botón +
  await pop.locator('.add-circle').click();
  await pop.waitForSelector('dialog.dlg.sheet[open]');
  await sleep(340);
  const sheetM = await pop.evaluate(() => {
    const dlg = document.querySelector('dialog.dlg.sheet');
    const b = dlg.getBoundingClientRect();
    return {
      bottom: b.bottom, width: b.width, innerH: innerHeight, top: b.top, topRadius: getComputedStyle(dlg).borderTopLeftRadius, bottomRadius: getComputedStyle(dlg).borderBottomLeftRadius,
      cancel: dlg.querySelector('.sheet-cancel')?.textContent.trim(), title: dlg.querySelector('.sheet-title')?.textContent.trim(), save: dlg.querySelector('.sheet-save')?.textContent.trim(),
      saveDisabled: dlg.querySelector('.sheet-save')?.disabled, saveColor: getComputedStyle(dlg.querySelector('.sheet-save')).color,
      types: [...dlg.querySelectorAll('.sheet-type')].map((x) => x.dataset.type),
      labels: [...dlg.querySelectorAll('.sheet-field > .field-label')].map((x) => x.textContent.trim()).slice(0, 4),
      fields: ['title', 'url', 'username', 'password', 'notes', 'folder', 'favorite'].map((n) => !!dlg.querySelector(`[name="${n}"]`)),
      genBtn: !!dlg.querySelector('[data-act="gen"]'),
    };
  });
  assert.ok(Math.abs(sheetM.bottom - (sheetM.innerH - 8)) < 1, 'hoja a 8px del borde inferior: ' + sheetM.bottom);
  assert.equal(sheetM.width, 364, 'hoja de 364px (380 - 16)');
  assert.ok(sheetM.top > 40, 'hoja modal desde abajo con fondo atenuado');
  assert.equal(sheetM.topRadius, '26px', 'esquinas superiores 26px'); assert.equal(sheetM.bottomRadius, '20px');
  assert.equal(sheetM.cancel, 'Cancelar'); assert.equal(sheetM.title, 'Nueva contraseña'); assert.equal(sheetM.save, 'Guardar');
  assert.equal(sheetM.saveDisabled, true, 'Guardar deshabilitado hasta ser válido');
  assert.deepEqual(sheetM.types, ['password', 'passkey', 'note', 'card', 'contact', 'document'], 'acceso a otros tipos');
  assert.deepEqual(sheetM.labels, ['Sitio', 'Sitio web', 'Usuario', 'Contraseña']);
  assert.deepEqual(sheetM.fields, [true, true, true, true, true, true, true], 'campos title/url/username/password/notes/folder/favorite');
  assert.ok(sheetM.genBtn, 'botón Generar');
  await shot(pop, '11g-popup-hoja-nueva');

  // Rellenar campos y abrir el mini generador
  await pop.fill('#entry-form input[name="title"]', 'nuevaweb');
  await pop.fill('#entry-form input[name="url"]', 'https://nuevaweb.com');
  await pop.fill('#entry-form input[name="username"]', 'ada@nuevaweb.com');
  await pop.locator('#entry-form [data-act="gen"]').click();
  await pop.waitForSelector('#mini-gen:not([hidden])');
  const gen1 = await pop.evaluate(() => ({
    value: document.querySelector('#mini-gen-value').textContent, len: document.querySelector('#mini-gen-length').value,
    symbols: document.querySelector('#mini-gen-symbols').checked, digits: document.querySelector('#mini-gen-digits').checked,
    font: getComputedStyle(document.querySelector('#mini-gen-value')).fontFamily,
    hasSlider: document.querySelector('#mini-gen-length').type === 'range',
    hasToggles: !!document.querySelector('#mini-gen-symbols') && !!document.querySelector('#mini-gen-digits'),
    genRow: !!document.querySelector('.mini-gen-use'),
  }));
  assert.equal(gen1.value.length, 18, 'resultado del generador (18)'); assert.equal(gen1.len, '18');
  assert.equal(gen1.symbols, true); assert.equal(gen1.digits, true);
  assert.match(gen1.font, /mono|Menlo|Consolas/i, 'resultado monoespaciado');
  assert.ok(gen1.hasSlider && gen1.hasToggles && gen1.genRow);
  // Longitud 24 con slider y regenerar
  await pop.evaluate(() => { const s = document.querySelector('#mini-gen-length'); s.value = '24'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(120);
  const gen2 = await pop.evaluate(() => ({ value: document.querySelector('#mini-gen-value').textContent, out: document.querySelector('.mini-gen-len output').textContent }));
  assert.equal(gen2.value.length, 24, 'slider cambia la longitud a 24'); assert.equal(gen2.out, '24');
  const before = gen2.value;
  await pop.locator('[data-act="mini-regen"]').click();
  await sleep(100);
  const gen3 = await pop.evaluate(() => document.querySelector('#mini-gen-value').textContent);
  assert.equal(gen3.length, 24); assert.notEqual(gen3, before, 'regenerar produce otra contraseña');
  await shot(pop, '11h-popup-hoja-generador');
  // Usar la contraseña generada → Guardar se habilita
  await pop.locator('[data-act="mini-use"]').click();
  await sleep(150);
  assert.equal(await pop.locator('#mini-gen').getAttribute('hidden'), '', 'el mini generador se cierra al usar');
  assert.equal(await pop.inputValue('#entry-password'), gen3, 'el campo Contraseña recibe el resultado');
  assert.equal(await pop.locator('.sheet-save').isDisabled(), false, 'Guardar habilitado con datos válidos');
  // Modo oscuro de la hoja
  await pop.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await sleep(350);
  const darkSheet = await pop.evaluate(() => { const d = document.querySelector('dialog.dlg.sheet'); const g = d.querySelector('.sheet-group'); return { bg: getComputedStyle(d).backgroundColor, card: getComputedStyle(g).backgroundColor }; });
  await shot(pop, '11h-popup-hoja-oscuro');
  await pop.evaluate(() => { delete document.documentElement.dataset.theme; });
  await sleep(300);

  // Guardar
  await pop.locator('.sheet-save').click();
  await pop.waitForSelector('dialog.dlg.sheet', { state: 'detached' });
  await sleep(450);
  await pop.waitForSelector('.vault-main-screen');
  assert.equal(await pop.locator('#vault-list .item').count(), 2, 'lista con 2 elementos tras guardar');
  const savedList = await popMsg(pop, { type: 'vp:list', query: '', category: 'all' });
  const newEntry = (savedList.entries || []).find((x) => x.title === 'nuevaweb');
  assert.ok(newEntry, 'la nueva entrada se guarda en la bóveda');

  // Abrirla desde la lista y eliminarla con confirmación inline (vp:delete → papelera)
  await pop.fill('#search-input', 'nuevaweb');
  await sleep(260);
  assert.equal(await pop.locator('#vault-list .item').count(), 1);
  await pop.locator('#vault-list .item').first().click();
  await pop.waitForSelector('.vault-detail');
  await sleep(420);
  await pop.locator('[data-act="delete-entry"]').click();
  await pop.waitForSelector('.delete-confirm');
  await pop.locator('[data-act="delete-confirm"]').click();
  await pop.waitForSelector('.delete-confirm', { state: 'detached' });
  await sleep(450);
  const afterDel = await popMsg(pop, { type: 'vp:list', query: '', category: 'all' });
  assert.ok(!(afterDel.entries || []).some((x) => x.id === newEntry.id), 'eliminada de la lista activa');
  const trash = await popMsg(pop, { type: 'vp:trash-list' });
  assert.ok((trash.entries || []).some((x) => x.id === newEntry.id), 'vp:delete la mueve a la papelera (30 días)');
  await popMsg(pop, { type: 'vp:delete-forever', id: newEntry.id });
  // Recargar el popup para volver a la lista limpia
  await pop.goto(`chrome-extension://${extId}/popup.html`);
  await pop.waitForSelector('.vault-main-screen', { timeout: 8000 });
  await sleep(420);
  assert.equal(await pop.locator('#vault-list .item').count(), 1);

  // Editar la entrada existente: hoja con título «Editar contraseña», valores precargados y Guardar activo
  await pop.locator('#vault-list .item').first().click();
  await pop.waitForSelector('.vault-detail');
  await sleep(420);
  await pop.locator('.detail-edit-btn').click();
  await pop.waitForSelector('dialog.dlg.sheet[open]');
  await sleep(320);
  assert.equal(await pop.locator('.sheet-title').textContent(), 'Editar contraseña');
  assert.equal(await pop.locator('.sheet-save').isDisabled(), false, 'Guardar activo en edición');
  assert.equal(await pop.inputValue('#entry-form input[name="username"]'), 'ada@gmail.com', 'conserva el usuario');
  assert.equal(await pop.inputValue('#entry-password'), 'S3creta-Google-77!', 'conserva la contraseña');
  await pop.locator('.sheet-cancel').click();
  await pop.waitForSelector('dialog.dlg.sheet', { state: 'detached' });
  await pop.locator('.detail-back').click();
  await pop.waitForSelector('#search-input');
  await sleep(420);

  // Nota segura desde la tira de tipos de la hoja
  await pop.locator('.add-circle').click();
  await pop.waitForSelector('dialog.dlg.sheet[open]');
  await pop.locator('.sheet-type[data-act="pick-type"][data-type="note"]').click();
  await pop.waitForSelector('dialog.dlg.sheet[open] #entry-form textarea[name="notes"]');
  assert.ok(await pop.locator('#entry-form textarea[name="notes"]').count());
  assert.ok(await pop.locator('#entry-form input[name="folder"]').count());
  assert.equal(await pop.locator('.sheet-save').isDisabled(), true, 'nota vacía: Guardar deshabilitado');
  await pop.locator('.sheet-cancel').click();
  await pop.waitForSelector('dialog.dlg.sheet', { state: 'detached' });
});

await step('popup: menú ···, bloqueo, error con sacudida y desbloqueo', async () => {
  const pop = popPage();
  assert.ok(pop, 'el popup debe seguir abierto');
  await pop.bringToFront();
  await pop.waitForSelector('.vault-main-screen');
  await pop.locator('.menu-dots').click();
  await pop.waitForSelector('.home-menu');
  const menu = await pop.locator('.home-menu button').allTextContents();
  assert.deepEqual(menu.map((x) => x.trim()), ['Sincronizar', 'Abrir en pestaña', 'Cerrar sesión', 'Bloquear']);
  await shot(pop, '11i-popup-menu');
  await pop.keyboard.press('Escape');
  await sleep(180);
  assert.equal(await pop.locator('.home-menu').count(), 0, 'Esc cierra el menú');
  await pop.locator('.menu-dots').click();
  await pop.waitForSelector('.home-menu');
  await pop.locator('.home-menu [data-act="lock"]').click();
  await pop.waitForSelector('.lock-screen');
  await sleep(320);
  const lockM = await pop.evaluate(() => {
    const q = (s) => document.querySelector(s); const cs = (s) => getComputedStyle(q(s)); const r = (s) => q(s).getBoundingClientRect();
    return {
      screen: q('.screen')?.dataset.screen,
      badge: { w: r('.lock-badge').width, h: r('.lock-badge').height }, badgeRadius: cs('.lock-badge').borderRadius,
      icon: r('.lock-badge svg').width, title: q('.lock-title')?.textContent, titleFs: cs('.lock-title').fontSize,
      inputH: r('#lock-password').height, btnText: q('.lock-submit')?.textContent.trim(), btnH: r('.lock-submit').height,
      keep: !!q('#lock-keep-session'), forgot: q('.lock-forgot')?.textContent.trim(), tip: q('#lock-tip-text')?.textContent.trim(),
    };
  });
  assert.equal(lockM.screen, 'lock');
  assert.ok(Math.abs(lockM.badge.w - 72) < 0.5 && Math.abs(lockM.badge.h - 72) < 0.5, 'squircle 72px');
  assert.ok(parseFloat(lockM.badgeRadius) >= 16, 'esquinas squircle: ' + lockM.badgeRadius);
  assert.equal(lockM.icon, 44, 'candado 44px');
  assert.equal(lockM.title, 'AsyncVault'); assert.ok(parseFloat(lockM.titleFs) >= 22);
  assert.equal(lockM.inputH, 44); assert.equal(lockM.btnText, 'Desbloquear'); assert.equal(lockM.btnH, 44);
  assert.ok(lockM.keep, 'conserva «Mantener sesión iniciada»');
  assert.match(lockM.forgot, /Olvidaste tu contraseña maestra/);
  assert.match(lockM.tip, /Solo tú puedes leer tus datos/);
  await shot(pop, '11j-popup-bloqueado');

  // Maestra incorrecta → sacudida horizontal + error rojo pequeño
  await pop.fill('#lock-password', 'maestra-incorrecta');
  await pop.locator('.lock-submit').click();
  await pop.waitForSelector('.lock-center.shake', { timeout: 1500 });
  await sleep(120);
  const errM = await pop.evaluate(() => { const e = document.querySelector('.lock-error'); const c = getComputedStyle(e); const b = e.getBoundingClientRect(); return { text: e.textContent, color: c.color, fs: c.fontSize, bg: c.backgroundColor, h: b.height }; });
  assert.match(errM.text, /incorrecta|maestra/i);
  assert.match(errM.color, /rgb\(/);
  assert.ok(parseFloat(errM.fs) <= 12.5, 'texto rojo pequeño');
  assert.equal(errM.bg, 'rgba(0, 0, 0, 0)', 'sin fondo de píldora');
  assert.equal(await pop.evaluate(() => document.querySelector('.lock-center').getAnimations().some((a) => a.animationName === 'vp-shake')), true, 'animación de sacudida');
  await shot(pop, '11k-popup-bloqueado-error');
  await sleep(450);
  assert.equal(await pop.locator('.lock-center.shake').count(), 0);

  // Maestra correcta → desbloquea en la lista
  await pop.fill('#lock-password', MASTER);
  await pop.locator('.lock-submit').click();
  await pop.waitForSelector('.vault-main-screen', { timeout: 8000 });
  await sleep(420);
  assert.equal(await pop.evaluate(() => document.querySelector('.screen')?.dataset.screen), 'list');
  assert.equal(await pop.locator('#vault-list .item').count(), 1);
  // El panel abierto en otra pestaña recibió vp:locked; con la sesión ya desbloqueada, recargarlo restaura su interfaz.
  await panel.reload();
  await panel.waitForSelector('.shell .side', { timeout: 10000 });
  await sleep(300);
});

/* ---------------- panel: resto de vistas ---------------- */
await step('panel: centro de seguridad (privacidad, quién ve qué, límites)', async () => {
  await panel.bringToFront();
  await panel.click('.nav-item[data-view="security"]');
  await panel.waitForSelector('.sec-hero');
  await sleep(250);
  const txt = await panel.textContent('.content');
  assert.match(txt, /solo tú puedes leer/i);
  assert.match(txt, /ni el servidor ni el desarrollador pueden leerla/i);
  assert.match(txt, /AES-256-GCM/);
  assert.match(txt, /310 000/);
  assert.match(txt, /Límites honestos/);
  await shot(panel, '12b-panel-seguridad');
});

await step('panel: sello de integridad verificado y página pública de transparencia', async () => {
  await panel.bringToFront();
  await panel.click('.nav-item[data-view="security"]');
  await panel.waitForSelector('#seal-card');
  await panel.waitForFunction(() => /Verificada: coincide con integrity\.json/.test(document.querySelector('#seal-card .seal-badge')?.textContent || ''), null, { timeout: 15000 });
  const pub = JSON.parse(await readFile(path.join(ext, 'integrity.json'), 'utf8'));
  assert.equal(await panel.textContent('#seal-hash'), pub.sha256);
  assert.match(await panel.textContent('#seal-card .seal-grid'), new RegExp(pub.fileCount + ' archivos'));
  // Comparar con la huella publicada: coincide; con otra inventada: no coincide.
  await panel.fill('#seal-cmp', pub.sha256);
  await panel.click('[data-act="seal-compare"]');
  await panel.waitForSelector('#seal-card .seal-cmp-out.ok');
  await panel.fill('#seal-cmp', '0'.repeat(64));
  await panel.click('[data-act="seal-compare"]');
  await panel.waitForSelector('#seal-card .seal-cmp-out.bad');
  // Abrir la página de transparencia en otra pestaña desde el botón del panel.
  const [privPage] = await Promise.all([context.waitForEvent('page'), panel.click('[data-act="seal-page"]')]);
  privPage.on('pageerror', (e) => errors.push('privacy: ' + e.stack));
  await privPage.setViewportSize({ width: 1280, height: 900 });
  await privPage.waitForSelector('#seal-hash');
  await privPage.waitForFunction((want) => (document.getElementById('seal-hash')?.textContent || '') === want, pub.sha256, { timeout: 15000 });
  // La huella se pinta antes de terminar la comparación con integrity.json; esperamos el veredicto.
  await privPage.waitForFunction(() => /Coincide con integrity\.json/.test(document.getElementById('seal-state')?.textContent || ''), null, { timeout: 15000 });
  const privTxt = await privPage.textContent('body');
  assert.match(privTxt, /Tus claves y tarjetas son solo tuyas/);
  assert.match(privTxt, /Ni el servidor ni el desarrollador/i);
  assert.match(privTxt, /Límites honestos/);
  // Comparador de la página pública
  await privPage.fill('#seal-cmp-input', pub.sha256);
  await privPage.click('#seal-compare');
  await privPage.waitForFunction(() => /Coincide/.test(document.getElementById('seal-cmp-out')?.textContent || ''));
  await privPage.fill('#seal-cmp-input', 'f'.repeat(64));
  await privPage.click('#seal-compare');
  await privPage.waitForFunction(() => /No coincide/.test(document.getElementById('seal-cmp-out')?.textContent || ''));
  await privPage.fill('#seal-cmp-input', pub.sha256);
  await privPage.click('#seal-compare');
  await privPage.click('#seal-verify');
  await privPage.waitForFunction(() => /Todos los archivos coinciden/.test(document.getElementById('seal-state')?.textContent || ''), null, { timeout: 15000 });
  await sleep(200);
  await shot(privPage, '12c-transparencia');
  await privPage.close();
  await panel.bringToFront();
});

await step('panel: vista de contraseñas + detalle', async () => {
  await panel.bringToFront();
  await panel.click('.nav-item[data-view="passwords"]');
  await panel.waitForSelector('.entries-card');
  await sleep(300);
  await shot(panel, '12-panel-contrasenas');
  assert.match(await panel.textContent('.entries-card'), /ada@gmail\.com/);
});
await step('panel: generador', async () => {
  await panel.click('.nav-item[data-view="generator"]');
  await panel.waitForSelector('#gen-value');
  await sleep(300);
  const v1 = await panel.textContent('#gen-value');
  await panel.click('[data-act="gen-regen"]');
  const v2 = await panel.textContent('#gen-value');
  assert.notEqual(v1, v2);
  assert.ok(v2.length >= 16);
  const groups = await Promise.all(['upper', 'lower', 'digits', 'symbols'].map((k) => panel.locator(`[data-gen="${k}"]`).isChecked()));
  assert.deepEqual(groups, [true, true, true, true]);
  await shot(panel, '13-panel-generador');
});
await step('panel: ajustes (pista, auto-bloqueo, exportar)', async () => {
  await panel.click('.nav-item[data-view="settings"]');
  await panel.waitForSelector('#set-autolock');
  await sleep(200);
  await panel.selectOption('#set-autolock', '5');
  await sleep(400);
  await panel.fill('#set-hint', 'pista nueva');
  await panel.click('[data-act="save-hint"]');
  await sleep(300);
  await shot(panel, '14-panel-ajustes');
  const [dl] = await Promise.all([panel.waitForEvent('download'), panel.click('[data-act="export"]')]);
  const fs = await import('node:fs/promises');
  const p = await dl.path();
  const js = JSON.parse(await fs.readFile(p, 'utf8'));
  assert.equal(js.entries.length, 1);
  assert.equal(js.entries[0].password, 'S3creta-Google-77!');
  // Sincronización AsyncVault: la cuenta creada al inicio sigue conectada a la API.
  assert.ok(await panel.locator('#cloud-card').count(), 'tarjeta de sincronización AsyncVault en Ajustes');
  const cloudCardText = await panel.textContent('#cloud-card');
  assert.match(cloudCardText, /Conectado/);
  assert.match(cloudCardText, /ada@example\.com/);
  assert.ok(await panel.locator('#set-cloud-url').inputValue(), 'URL del servidor configurada');
  // Con la sesión abierta, abrir el panel no debe cerrar la sesión de la bóveda.
  await panel.reload();
  await panel.waitForSelector('.shell .side', { timeout: 10000 });
});
await step('panel: «mantener sesión» desactiva el auto-bloqueo y persiste la sesión en el dispositivo', async () => {
  await panel.click('.nav-item[data-view="settings"]');
  await panel.waitForSelector('#set-keep-session');
  const readState = () => panel.evaluate(async () => {
    const got = await chrome.storage.session.get(['settings']);
    const local = await chrome.storage.local.get(['vpKeepSession', 'vpCloud']);
    const alarm = await new Promise((res) => chrome.alarms.get('vp-autolock', (a) => res(a || null)));
    const sel = document.getElementById('set-autolock');
    return {
      keep: !!(got.settings && got.settings.keepSignedIn),
      persisted: !!(local.vpKeepSession && local.vpKeepSession.keyJwk),
      persistedCloud: !!(local.vpCloud && local.vpCloud.token),
      alarm: !!alarm,
      selectDisabled: !!(sel && sel.disabled),
    };
  });
  assert.equal((await readState()).keep, false, 'por defecto la sesión no se mantiene');
  await panel.click('#set-keep-session');
  await panel.waitForFunction(() => !!(document.getElementById('set-keep-session') && document.getElementById('set-keep-session').checked && document.getElementById('set-autolock').disabled), null, { timeout: 8000 });
  await sleep(300);
  const on = await readState();
  assert.equal(on.keep, true);
  assert.equal(on.persisted, true, 'la clave de sesión queda guardada en este dispositivo');
  assert.equal(on.persistedCloud, true, 'la sesión de cuenta queda guardada solo al activar «Mantener sesión»');
  assert.equal(on.alarm, false, 'no debe haber alarma de auto-bloqueo');
  assert.equal(on.selectDisabled, true, 'el bloqueo automático se desactiva en la UI');
  await shot(panel, '14-panel-ajustes-mantener-sesion');
  // Desactivar restaura el auto-bloqueo y borra la sesión persistida.
  await panel.click('#set-keep-session');
  await panel.waitForFunction(() => !!(document.getElementById('set-keep-session') && !document.getElementById('set-keep-session').checked && !document.getElementById('set-autolock').disabled), null, { timeout: 8000 });
  await sleep(300);
  const off = await readState();
  assert.equal(off.keep, false);
  assert.equal(off.persisted, false);
  assert.equal(off.alarm, true);
  assert.equal(off.selectDisabled, false);
});
await step('panel: editar entrada (favorito) y ver detalle', async () => {
  await panel.click('.nav-item[data-view="passwords"]');
  await panel.waitForSelector('.entries-card .entry-row');
  await panel.locator('.entry-row .erow').first().click();
  await panel.waitForSelector('dialog.detail-dlg');
  await sleep(250);
  await shot(panel, '15-panel-detalle');
  await panel.click('dialog.detail-dlg [data-act="detail-eye"]');
  await sleep(150);
  assert.equal(await panel.textContent('.detail-dlg .pv-pass'), 'S3creta-Google-77!');
  await panel.keyboard.press('Escape');
  await panel.waitForSelector('dialog.detail-dlg', { state: 'detached' });
  await panel.locator('.entry-row [data-act="favorite"]').first().click();
  await sleep(500);
});

/* ---------------- bloqueo y desbloqueo ---------------- */
await step('bloquear: el panel pide la maestra y muestra la pista; la tarjeta de la web se cierra', async () => {
  await site.bringToFront();
  await site.goto(`${BASE}/google.html`);
  await site.click('#password');
  await site.waitForFunction(() => { const h = document.getElementById('vp-root'); return h && h.shadowRoot && h.shadowRoot.querySelector('.vp-card'); }, null, { timeout: 8000 }).catch(() => {});
  await panel.bringToFront();
  await panel.click('[data-act="lock"]');
  await panel.waitForSelector('#gate-pass');
  await sleep(300);
  const hintHidden = await panel.evaluate(() => document.getElementById('gate-hint').classList.contains('hidden'));
  await panel.click('.gate-security summary');
  await sleep(150);
  assert.match(await panel.textContent('.gate-security'), /ni el servidor ni el desarrollador pueden leer tus contraseñas, tarjetas o notas/i);
  await shot(panel, '16-panel-bloqueo');
  // la tarjeta de la web se ha cerrado (vp:lock-ui)
  await sleep(500);
  const cardOnSite = await site.evaluate(() => { const h = document.getElementById('vp-root'); return !!(h && h.shadowRoot && h.shadowRoot.querySelector('.vp-card')); });
  assert.equal(cardOnSite, false, 'la tarjeta debe cerrarse al bloquear');
  return hintHidden;
});
await step('maestra incorrecta muestra error; correcta desbloquea', async () => {
  await panel.fill('#gate-pass', 'mala-contrasena-1');
  await panel.click('#gate-form button[type=submit]');
  await panel.waitForFunction(() => /incorrecta/i.test(document.getElementById('gate-error').textContent || ''), null, { timeout: 8000 });
  await shot(panel, '17-panel-error-maestra');
  await panel.fill('#gate-pass', MASTER);
  await panel.click('#gate-form button[type=submit]');
  await panel.waitForSelector('.shell .side', { timeout: 10000 });
  await sleep(300);
});

/* ---------------- AsyncVault: cuenta y sincronización con la API ---------------- */
const CLOUD_URL = API_URL;
await step('AsyncVault: sincronizar y comprobar que la API guarda la bóveda cifrada v4', async () => {
  await panel.bringToFront();
  await panel.click('.nav-item[data-view="settings"]');
  await panel.waitForSelector('#cloud-card');
  assert.match(await panel.textContent('#cloud-card'), /Conectado/);
  await panel.click('[data-act="cloud-sync"]');
  await sleep(700);
  const { vpCloud } = await panel.evaluate(() => chrome.storage.session.get('vpCloud'));
  const res = await fetch(CLOUD_URL + '/api/vault/vault', { headers: { Authorization: 'Bearer ' + vpCloud.token, Accept: 'application/json' } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.data.vault && body.data.vault.data && body.data.vault.data.version === 4, 'JSONB cifrado v4 en el servidor');
  assert.match(body.data.vault.server_key || '', /^[0-9a-f]{64}$/, 'la API guarda la segunda llave aleatoria de la bóveda');
  assert.ok(body.data.vault.data.passwords && Object.keys(body.data.vault.data.passwords).length === 1, 'credencial cifrada en la sección passwords');
  const raw = JSON.stringify(body.data.vault.data);
  assert.ok(!raw.includes(MASTER) && !raw.includes('S3creta-Google-77!') && !raw.includes('ada@gmail.com'), 'el servidor no ve datos en claro');
  assert.equal(body.data.vault.count, 1);
});
await step('AsyncVault: cerrar sesión borra memoria y volver a entrar restaura la bóveda desde la API', async () => {
  await panel.click('[data-act="cloud-logout"]');
  await panel.waitForSelector('[data-act="gate-choose-signin"]', { timeout: 10000 });
  const afterLogout = await panel.evaluate(async () => ({ local: await chrome.storage.local.get(null), session: await chrome.storage.session.get(null) }));
  assert.ok(!afterLogout.local.vpCloud && !afterLogout.local.vpKeepSession, 'sin sesión de cuenta ni clave persistida en disco');
  assert.ok(!afterLogout.session.vpCloud && !afterLogout.session.vpKeepSession, 'sin sesión de cuenta ni clave en memoria');
  assert.ok(!afterLogout.session.vault && !afterLogout.session.meta, 'sin bóveda ni metadatos en memoria de sesión');
  // En producción la URL por defecto es hub.asyncode.cl; en la prueba apuntamos al mock local.
  await panel.evaluate((url) => new Promise((resolve) => chrome.storage.session.set({ settings: { autoLockMin: 15, deleteAfterCopySec: 0, keepSignedIn: false, cloudUrl: url } }, resolve)), API_URL);
  await panel.click('[data-act="gate-choose-signin"]');
  await panel.waitForSelector('#gate-cloud-email');
  assert.equal(await panel.locator('#gate-cloud-master, #gate-master').count(), 0, 'pide solo correo y contraseña de cuenta antes de validar');
  await panel.fill('#gate-cloud-email', ACCOUNT_EMAIL);
  await panel.fill('#gate-cloud-password', ACCOUNT_PW);
  await panel.click('#gate-form button[type=submit]');
  await panel.waitForSelector('#gate-cloud-code-input', { timeout: 10000 });
  assert.equal(await panel.locator('#gate-master').count(), 0, 'aún no pide la maestra antes de verificar el código');
  const loginCode = await readDevCode(panel);
  assert.ok(loginCode, 'código de inicio de sesión visible en modo desarrollo');
  await panel.fill('#gate-cloud-code-input', loginCode);
  // Cuando la cuenta y el código de 6 dígitos ya están validados, recién pide la maestra.
  await panel.waitForSelector('#gate-master', { timeout: 15000 });
  assert.match(await panel.textContent('.gate-card h1'), /Desbloquea tu bóveda/);
  await panel.fill('#gate-master', MASTER);
  await panel.click('#gate-form button[type=submit]');
  await panel.waitForSelector('.shell .side', { timeout: 15000 });
  await panel.click('.nav-item[data-view="passwords"]');
  await panel.waitForSelector('.entries-card .entry-row', { timeout: 8000 });
  assert.match(await panel.textContent('.entries-card'), /ada@gmail\.com/);
  // Volvemos a bloquear para las pruebas posteriores.
  await panel.click('.nav-item[data-view="settings"]');
  await panel.click('[data-act="lock"]');
  await panel.waitForSelector('#gate-pass', { timeout: 8000 });
});

/* ---------------- tipos de elemento, carpetas y papelera ---------------- */
async function ensurePanelUnlocked() {
  if (await panel.locator('#gate-pass').count()) {
    await panel.fill('#gate-pass', MASTER);
    await panel.click('#gate-form button[type=submit]');
    await panel.waitForSelector('.shell .side', { timeout: 10000 });
    await sleep(300);
  }
}

await step('panel: carpetas (crear, renombrar, eliminar) y nota segura + tarjeta + passkey', async () => {
  await panel.bringToFront();
  await ensurePanelUnlocked();
  await panel.click('.nav-item[data-view="passwords"]');
  await panel.waitForSelector('.entries-card');
  // Crear carpeta
  await panel.click('[data-act="new-folder"]');
  await panel.waitForSelector('dialog.dlg input[name="value"]');
  await panel.fill('dialog.dlg input[name="value"]', 'Trabajo');
  await panel.click('dialog.dlg button[type=submit]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await panel.waitForSelector('.nav-item[data-folder="Trabajo"]');
  assert.match(await panel.textContent('.topbar h1'), /Trabajo/);
  // Renombrar carpeta
  await panel.click('[data-act="rename-folder"]');
  await panel.waitForSelector('dialog.dlg input[name="value"]');
  await panel.fill('dialog.dlg input[name="value"]', 'Archivo');
  await panel.click('dialog.dlg button[type=submit]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await panel.waitForSelector('.nav-item[data-folder="Archivo"]');
  assert.equal(await panel.locator('.nav-item[data-folder="Trabajo"]').count(), 0);
  // Crear y eliminar una carpeta vacía
  await panel.click('[data-act="new-folder"]');
  await panel.waitForSelector('dialog.dlg input[name="value"]');
  await panel.fill('dialog.dlg input[name="value"]', 'Temporal');
  await panel.click('dialog.dlg button[type=submit]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await panel.waitForSelector('.nav-item[data-folder="Temporal"]');
  await panel.click('.nav-item[data-folder="Temporal"] [data-act="delete-folder"]');
  await panel.waitForSelector('dialog.dlg [data-act="ok"]');
  await panel.click('dialog.dlg [data-act="ok"]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await panel.waitForFunction(() => !document.querySelector('.nav-item[data-folder="Temporal"]'));
  // Nota segura dentro de la carpeta Archivo
  await panel.click('.nav-item[data-folder="Archivo"]');
  await panel.waitForSelector('.entries-card');
  await panel.click('.topbar [data-act="new"]');
  await panel.waitForSelector('dialog.type-chooser');
  await panel.click('dialog.type-chooser [data-act="pick-type"][data-type="note"]');
  await panel.waitForSelector('dialog.dlg #entry-form');
  await panel.fill('dialog.dlg input[name="title"]', 'Claves del banco');
  await panel.fill('dialog.dlg textarea[name="notes"]', 'PIN: 4455 · recuperación: AAA-BBB');
  assert.equal(await panel.locator('dialog.dlg input[name="folder"]').inputValue(), 'Archivo');
  await panel.click('dialog.dlg button[type=submit]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await sleep(300);
  assert.match(await panel.textContent('.entries-card'), /Claves del banco/);
  // Tarjeta dentro de la carpeta
  await panel.click('.topbar [data-act="new"]');
  await panel.waitForSelector('dialog.type-chooser');
  await panel.click('dialog.type-chooser [data-act="pick-type"][data-type="card"]');
  await panel.waitForSelector('dialog.dlg #entry-form');
  await panel.fill('dialog.dlg input[name="title"]', 'Tarjeta bancaria');
  await panel.fill('dialog.dlg input[name="cardholder"]', 'ADA LOVELACE');
  await panel.fill('dialog.dlg input[name="cardNumber"]', '4111 1111 1111 1111');
  await panel.fill('dialog.dlg input[name="expMonth"]', '12');
  await panel.fill('dialog.dlg input[name="expYear"]', '2028');
  await panel.fill('dialog.dlg input[name="cvv"]', '123');
  await panel.click('dialog.dlg button[type=submit]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await sleep(300);
  assert.match(await panel.textContent('.entries-card'), /Tarjeta bancaria/);
  assert.match(await panel.textContent('.entries-card'), /Visa/);
  // Passkey en la vista general (sin carpeta)
  await panel.click('.nav-item[data-view="passwords"]');
  await panel.waitForSelector('.entries-card');
  await panel.click('.topbar [data-act="new"]');
  await panel.waitForSelector('dialog.type-chooser');
  await panel.click('dialog.type-chooser [data-act="pick-type"][data-type="passkey"]');
  await panel.waitForSelector('dialog.dlg #entry-form');
  await panel.fill('dialog.dlg input[name="title"]', 'Passkey Google');
  await panel.fill('dialog.dlg input[name="rpId"]', 'accounts.google.com');
  await panel.fill('dialog.dlg input[name="username"]', 'ada@gmail.com');
  await panel.fill('dialog.dlg input[name="credentialId"]', 'cred-google-123');
  await panel.click('dialog.dlg button[type=submit]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await sleep(300);
  assert.match(await panel.textContent('.entries-card'), /Passkey Google/);
  await shot(panel, '20-panel-tipos');
});

await step('panel: contacto y documento con archivo adjunto (descargar)', async () => {
  // Contacto
  await panel.click('.topbar [data-act="new"]');
  await panel.waitForSelector('dialog.type-chooser');
  await panel.click('dialog.type-chooser [data-act="pick-type"][data-type="contact"]');
  await panel.waitForSelector('dialog.dlg #entry-form');
  await panel.fill('dialog.dlg input[name="title"]', 'Juan Pérez');
  await panel.fill('dialog.dlg input[name="contactName"]', 'Juan Pérez');
  await panel.fill('dialog.dlg input[name="email"]', 'juan@example.com');
  await panel.fill('dialog.dlg input[name="phone"]', '+34 600 111 222');
  await panel.click('dialog.dlg button[type=submit]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await sleep(300);
  assert.match(await panel.textContent('.entries-card'), /Juan Pérez/);
  // Documento con archivo
  await panel.click('.topbar [data-act="new"]');
  await panel.waitForSelector('dialog.type-chooser');
  await panel.click('dialog.type-chooser [data-act="pick-type"][data-type="document"]');
  await panel.waitForSelector('dialog.dlg #entry-form');
  await panel.fill('dialog.dlg input[name="title"]', 'DNI de Ada');
  await panel.fill('dialog.dlg input[name="documentType"]', 'DNI');
  await panel.fill('dialog.dlg input[name="documentNumber"]', '12345678A');
  await panel.fill('dialog.dlg input[name="documentHolder"]', 'Ada Lovelace');
  await panel.setInputFiles('#entry-file', { name: 'dni.txt', mimeType: 'text/plain', buffer: Buffer.from('Hola documento') });
  await panel.waitForFunction(() => /dni\.txt/.test(document.getElementById('entry-file-info')?.textContent || ''));
  await panel.click('dialog.dlg button[type=submit]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await sleep(300);
  assert.match(await panel.textContent('.entries-card'), /DNI de Ada/);
  // Abrir detalle y descargar
  await panel.locator('.entry-row', { hasText: 'DNI de Ada' }).locator('.erow').click();
  await panel.waitForSelector('dialog.detail-dlg');
  assert.match(await panel.textContent('dialog.detail-dlg'), /dni\.txt/);
  const [dl] = await Promise.all([panel.waitForEvent('download'), panel.click('dialog.detail-dlg [data-act="detail-download"]')]);
  const content = await readFile(await dl.path(), 'utf8');
  assert.equal(content, 'Hola documento');
  await shot(panel, '21-panel-documento');
  // Editar conserva el archivo adjunto
  await panel.click('dialog.detail-dlg [data-act="detail-edit"]');
  await panel.waitForSelector('dialog.dlg #entry-form');
  assert.match(await panel.textContent('#entry-file-info'), /dni\.txt/);
  await panel.click('dialog.dlg [data-act="close"]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  // Buscar y filtrar por tipo
  await panel.fill('#main-search', 'DNI de Ada');
  await sleep(350);
  assert.equal(await panel.locator('.entries-card .entry-row').count(), 1);
  await panel.fill('#main-search', '');
  await sleep(350);
  await panel.click('[data-act="set-cat"][data-cat="type:card"]');
  await sleep(250);
  assert.equal(await panel.locator('.entries-card .entry-row').count(), 1);
  assert.match(await panel.textContent('.entries-card'), /Tarjeta bancaria/);
  await panel.click('[data-act="set-cat"][data-cat="all"]');
  await sleep(250);
});

await step('panel: papelera (mover, 30 días, restaurar, eliminar definitivamente y vaciar)', async () => {
  // Mover tarjeta a la papelera
  await panel.click('.nav-item[data-folder="Archivo"]');
  await panel.waitForSelector('.entries-card .entry-row');
  await panel.locator('.entry-row', { hasText: 'Tarjeta bancaria' }).locator('[data-act="delete"]').click();
  await panel.waitForSelector('dialog.dlg [data-act="ok"]');
  assert.match(await panel.textContent('dialog.dlg'), /papelera/i);
  await panel.click('dialog.dlg [data-act="ok"]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await sleep(400);
  assert.equal(await panel.locator('.entries-card .entry-row', { hasText: 'Tarjeta bancaria' }).count(), 0);
  // Ver en la papelera: días restantes y restaurar
  await panel.click('.nav-item[data-view="trash"]');
  await panel.waitForSelector('.trash-row');
  const trashText = await panel.textContent('.entries-card');
  assert.match(trashText, /Tarjeta bancaria/);
  assert.match(trashText, /quedan 30 días/);
  await shot(panel, '22-panel-papelera');
  await panel.locator('.trash-row', { hasText: 'Tarjeta bancaria' }).locator('[data-act="restore"]').click();
  await panel.waitForFunction(() => !document.querySelector('.trash-row'));
  await sleep(300);
  await panel.click('.nav-item[data-folder="Archivo"]');
  await panel.waitForSelector('.entries-card .entry-row');
  assert.match(await panel.textContent('.entries-card'), /Tarjeta bancaria/);
  // Eliminar definitivamente un contacto
  await panel.click('.nav-item[data-view="passwords"]');
  await panel.waitForSelector('.entries-card .entry-row');
  await panel.locator('.entry-row', { hasText: 'Juan Pérez' }).locator('[data-act="delete"]').click();
  await panel.waitForSelector('dialog.dlg [data-act="ok"]');
  await panel.click('dialog.dlg [data-act="ok"]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await sleep(300);
  await panel.click('.nav-item[data-view="trash"]');
  await panel.waitForSelector('.trash-row');
  await panel.locator('.trash-row', { hasText: 'Juan Pérez' }).locator('[data-act="delete-forever"]').click();
  await panel.waitForSelector('dialog.dlg [data-act="ok"]');
  await panel.click('dialog.dlg [data-act="ok"]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await panel.waitForFunction(() => !document.querySelector('.trash-row'));
  // Vaciar papelera con una nota
  await panel.click('.nav-item[data-folder="Archivo"]');
  await panel.waitForSelector('.entries-card .entry-row');
  await panel.locator('.entry-row', { hasText: 'Claves del banco' }).locator('[data-act="delete"]').click();
  await panel.waitForSelector('dialog.dlg [data-act="ok"]');
  await panel.click('dialog.dlg [data-act="ok"]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await sleep(300);
  await panel.click('.nav-item[data-view="trash"]');
  await panel.waitForSelector('.trash-row');
  await panel.click('[data-act="empty-trash"]');
  await panel.waitForSelector('dialog.dlg [data-act="ok"]');
  await panel.click('dialog.dlg [data-act="ok"]');
  await panel.waitForSelector('dialog.dlg', { state: 'detached' });
  await panel.waitForFunction(() => !document.querySelector('.trash-row'));
  assert.match(await panel.textContent('.entries-card'), /papelera está vacía/i);
  // La papelera no afecta a la búsqueda de credenciales del sitio
  const siteLookup = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'vp:known-emails' }));
  assert.equal(siteLookup.ok, true);
  assert.ok((siteLookup.emails || []).some((e) => e.email === 'ada@gmail.com'));
});

await step('aviso de guardar: sobrevive a una recarga tras pulsar Entrar y permite guardar', async () => {
  // Tras las pruebas de nube el panel puede quedar bloqueado: lo desbloqueamos para comprobar el guardado real.
  await ensurePanelUnlocked();
  await site.goto(`${BASE}/login-lento.html`);
  await site.fill('#identifier', 'lento@example.com');
  await site.fill('#password', 'Clave-Lenta-77!');
  await site.press('#password', 'Enter');
  // El aviso aparece antes de que la web navegue (a los ~450 ms).
  await site.waitForFunction(() => {
    const h = document.getElementById('vp-root');
    const el = h && h.shadowRoot && h.shadowRoot.querySelector('.vp-save');
    return !!(el && /lento@example\.com/.test(el.textContent || ''));
  }, null, { timeout: 5000 });
  await shot(site, '18-aviso-guardar-antes-recarga');
  await site.waitForURL('**/login-lento-ok.html', { timeout: 8000 });
  // Tras la recarga/navegación el aviso debe reaparecer con la credencial pendiente y poder guardarse.
  await site.waitForFunction(() => {
    const h = document.getElementById('vp-root');
    const el = h && h.shadowRoot && h.shadowRoot.querySelector('.vp-save');
    const btn = el && el.querySelector('[data-act="yes"]');
    return !!(el && /lento@example\.com/.test(el.textContent || '') && btn && !btn.disabled);
  }, null, { timeout: 8000 });
  await sleep(300);
  await shot(site, '19-aviso-guardar-tras-recarga');
  await site.evaluate(() => { document.getElementById('vp-root').shadowRoot.querySelector('.vp-save [data-act="yes"]').click(); });
  await sleep(1000);
  const saved = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'vp:list', query: '', category: 'all' }));
  assert.ok(saved && saved.ok, 'la bóveda debe estar accesible para comprobar el guardado');
  assert.ok((saved.entries || []).some((e) => e.username === 'lento@example.com' && e.password === 'Clave-Lenta-77!'), 'la credencial debe quedar guardada tras la recarga');
});

/* ---------------- i18n: inglés y selector de idioma ---------------- */
const SPANISH_HINTS = /(Configuración|Ajustes|Contraseña|Bóveda|Buscar|Cerrar|Guardar|Eliminar|Inicio|Seguridad|Papelera|Generador|Idioma|Privacidad|Bienvenido|Crear mi bóveda|Más tarde|Sincronización)/;

await step('i18n: cambiar a inglés traduce panel, privacidad, bienvenida y tarjeta web', async () => {
  await panel.evaluate(() => new Promise((resolve) => chrome.storage.session.set({ lang: 'en' }, resolve)));
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('.shell .side, .gate-card', { timeout: 10000 });
  await sleep(600);
  const panelText = await panel.evaluate(() => document.body.innerText);
  assert.match(panelText, /(Home|All items|Settings|Security|Open vault|Welcome to AsyncVault|Create your vault|Sign in)/);
  assert.doesNotMatch(panelText, SPANISH_HINTS);

  const privacy = await context.newPage();
  await privacy.goto(`chrome-extension://${extId}/privacy.html`);
  await privacy.waitForFunction(() => {
    const s = document.getElementById('seal-state');
    return s && /matches|Fingerprint/i.test(s.textContent || '');
  }, null, { timeout: 10000 });
  const pvText = await privacy.evaluate(() => document.body.innerText);
  assert.match(pvText, /Your keys and cards are yours alone\./);
  assert.match(pvText, /Who can see each piece of data/);
  assert.match(pvText, /Honest limits/);
  assert.doesNotMatch(pvText, /(Transparencia por diseño|Quién puede ver|Límites honestos|Tus claves y tarjetas|Copiar huella)/);
  await privacy.close();

  const welcomePage = await context.newPage();
  await welcomePage.goto(`chrome-extension://${extId}/welcome.html`);
  await welcomePage.waitForSelector('.welcome-cta .btn-primary');
  await welcomePage.click('.welcome-privacy summary');
  await sleep(200);
  const wText = await welcomePage.evaluate(() => document.body.innerText);
  assert.match(wText, /Your passwords and cards, under lock and key/);
  assert.match(wText, /Who can see my passwords and cards\?/);
  assert.match(wText, /Only you\./);
  assert.match(wText, /Create my vault/);
  assert.doesNotMatch(wText, /(Bienvenido a AsyncVault|Solo tú|Crear mi bóveda|Más tarde|¿Quién puede ver)/);
  await welcomePage.close();

  // Tarjeta incrustada en la web (shadow DOM) en inglés.
  await site.goto(`${BASE}/google.html`);
  await sleep(500);
  await site.click('#password');
  await site.waitForFunction(() => {
    const h = document.getElementById('vp-root');
    const c = h && h.shadowRoot && h.shadowRoot.querySelector('.vp-card');
    if (!c) return false;
    return /Saved credentials|No keys for this site|No credentials/.test(c.textContent || '');
  }, null, { timeout: 8000 });
  // Dejamos el idioma en español para el resto del entorno.
  await panel.evaluate(() => new Promise((resolve) => chrome.storage.session.set({ lang: 'es' }, resolve)));
});

await step('i18n: idioma no soportado muestra el selector y no la interfaz', async () => {
  const dir2 = await (await import('node:fs/promises')).mkdtemp(path.join(os.tmpdir(), 'vp-e2e-i18n-'));
  const ctx2 = await chromium.launchPersistentContext(dir2, {
    channel: 'chromium',
    headless,
    executablePath: CHROME,
    args: [
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      '--no-sandbox',
      '--lang=fr-FR',
      '--intl.accept_languages=fr-FR,fr',
    ],
    ignoreDefaultArgs: ['--disable-extensions'],
    viewport: { width: 1000, height: 760 },
  });
  try {
    let sw2 = ctx2.serviceWorkers()[0];
    if (!sw2) sw2 = await ctx2.waitForEvent('serviceworker', { timeout: 15000 });
    const id2 = sw2.url().split('/')[2];
    // Chromium en este entorno ignora --lang al resolver chrome.i18n/navigator.languages;
    // forzamos un idioma no soportado para probar el selector.
    await ctx2.addInitScript(() => {
      try { Object.defineProperty(chrome.i18n, 'getUILanguage', { value: () => 'fr-FR', configurable: true }); } catch (e) {}
      try {
        Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'fr'], configurable: true });
        Object.defineProperty(navigator, 'language', { get: () => 'fr-FR', configurable: true });
      } catch (e) {}
    });
    const p = await ctx2.newPage();
    await p.goto(`chrome-extension://${id2}/panel.html`);
    await p.waitForSelector('.vp-lang-chooser', { timeout: 10000 });
    const chooser = await p.evaluate(() => {
      const el = document.querySelector('.vp-lang-chooser');
      return { text: el ? el.innerText : '', buttons: [...document.querySelectorAll('.vp-lang-chooser button[data-lang]')].map((b) => b.dataset.lang) };
    });
    assert.deepEqual(chooser.buttons.sort(), ['en', 'es']);
    assert.match(chooser.text, /Elige tu idioma/);
    assert.match(chooser.text, /Choose your language/);
    assert.equal(await p.locator('.gate-card, .shell').count(), 0, 'la interfaz no debe renderizarse tras el selector');
  } finally {
    await ctx2.close().catch(() => {});
    await (await import('node:fs/promises')).rm(dir2, { recursive: true, force: true }).catch(() => {});
  }
});

await step('panel: exportar Excel/CSV, descargar plantillas e importar CSV y XLSX', async () => {
  const fs = await import('node:fs/promises');
  // Primero comprobamos que el nuevo diálogo y sus estados se traducen al inglés.
  await panel.evaluate(() => new Promise((resolve) => chrome.storage.session.set({ lang: 'en' }, resolve)));
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('.shell .side, #gate-pass', { timeout: 10000 });
  await ensurePanelUnlocked();
  await panel.click('.nav-item[data-view="settings"]');
  await panel.waitForSelector('[data-act="open-import"]');
  assert.match(await panel.textContent('main'), /Export backup or sheet/);
  await panel.click('[data-act="open-import"]');
  await panel.waitForSelector('dialog.import-dlg[open]');
  await sleep(350);
  const enDlg = await panel.textContent('dialog.import-dlg');
  assert.match(enDlg, /Import data/);
  assert.match(enDlg, /Sheet format/);
  assert.match(enDlg, /Excel template/);
  assert.match(enDlg, /Choose file…/);
  assert.match(enDlg, /Cancel/);
  assert.doesNotMatch(enDlg, /(Formato de la hoja|Elegir archivo|Plantilla Excel|Plantilla CSV|Importar datos|Cancelar)/);
  await panel.setInputFiles('#import-file', { name: 'en.csv', mimeType: 'text/csv', buffer: Buffer.from('name,url,username,password,folder\nInglés,https://en.example.com,ada,pw-1,Sala\n', 'utf8') });
  await panel.waitForSelector('.map-panel[data-step="1"]', { timeout: 8000 });
  const step1En = await panel.textContent('#import-mapper');
  assert.match(step1En, /Step 1 · What is in each column\?/);
  assert.match(step1En, /Do not import/);
  assert.doesNotMatch(step1En, /(Paso 1|No se carga|Columna del archivo)/);
  await panel.click('[data-act="map-next"]');
  await panel.waitForFunction(() => { const b = document.getElementById('import-confirm'); return b && !b.disabled; }, null, { timeout: 8000 });
  await sleep(350);
  const step2En = await panel.textContent('#import-mapper');
  assert.match(step2En, /Step 2 · Match the column for each field/);
  assert.match(step2En, /Do not import/);
  assert.doesNotMatch(step2En, /(Paso 2|No se carga|Contraseña)/);
  assert.match(await panel.textContent('#import-confirm'), /Import 1 item/);
  assert.match(await panel.textContent('#import-status'), /1 item ready to import\./);
  assert.doesNotMatch(await panel.textContent('#import-preview'), /Contraseña/);
  // Un archivo con errores bloquea la importación y muestra el detalle en inglés.
  await panel.setInputFiles('#import-file', { name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('name,cardnumber\nMala,4111111111111112\n', 'utf8') });
  await panel.waitForSelector('.map-panel[data-step="1"]', { timeout: 8000 });
  await panel.click('[data-act="map-next"]');
  await panel.waitForFunction(() => { const e = document.querySelector('.import-errors'); return e && /Validation errors/.test(e.textContent || ''); }, null, { timeout: 8000 });
  assert.equal(await panel.isDisabled('#import-confirm'), true, 'con errores no se puede importar');
  const badEn = await panel.textContent('#import-preview');
  assert.match(badEn, /Row 2 · cardnumber/);
  assert.match(badEn, /Luhn/);
  assert.doesNotMatch(badEn, /(Errores de validación|Fila 2|no pasa la verificación)/);
  await panel.click('dialog.import-dlg [data-act="cancel"]');
  await panel.waitForSelector('dialog.import-dlg', { state: 'detached' });
  // Volvemos al español para el resto de la prueba.
  await panel.evaluate(() => new Promise((resolve) => chrome.storage.session.set({ lang: 'es' }, resolve)));
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('.shell .side', { timeout: 10000 });
  await sleep(200);
  await panel.goto(`chrome-extension://${extId}/panel.html`);
  await panel.waitForSelector('.shell .side, #gate-pass', { timeout: 10000 });
  await ensurePanelUnlocked();
  await panel.click('.nav-item[data-view="settings"]');
  await panel.waitForSelector('[data-act="export-xlsx"]');

  // Exportar Excel (.xlsx real, cabecera ZIP) y CSV con columnas NordPass.
  const [dlx] = await Promise.all([panel.waitForEvent('download'), panel.click('[data-act="export-xlsx"]')]);
  assert.match(dlx.suggestedFilename(), /^asyncvault-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xbuf = await fs.readFile(await dlx.path());
  assert.deepEqual([...xbuf.subarray(0, 2)], [0x50, 0x4B], 'el Excel debe ser un .xlsx ZIP');
  const [dcsv] = await Promise.all([panel.waitForEvent('download'), panel.click('[data-act="export-csv"]')]);
  assert.match(dcsv.suggestedFilename(), /^asyncvault-\d{4}-\d{2}-\d{2}\.csv$/);
  const csvText = await fs.readFile(await dcsv.path(), 'utf8');
  assert.match(csvText, /name,url,username,password,note,cardholdername,cardnumber,cvc,expirydate,zipcode,folder,full_name,phone_number,email,address1,address2,city,country,state,totp,shared_folder/);

  // Diálogo de importación: guía de formato y plantillas descargables.
  await panel.click('[data-act="open-import"]');
  await panel.waitForSelector('dialog.import-dlg[open]');
  await sleep(250);
  const dlgText = await panel.textContent('dialog.import-dlg');
  assert.match(dlgText, /Formato de la hoja/);
  assert.match(dlgText, /name, url, username, password/);
  assert.match(dlgText, /Plantilla Excel/);
  assert.match(dlgText, /NordPass/);
  const [dtpl] = await Promise.all([panel.waitForEvent('download'), panel.click('dialog.import-dlg [data-act="tpl-xlsx"]')]);
  assert.match(dtpl.suggestedFilename(), /plantilla\.xlsx$/);
  const tplBuf = await fs.readFile(await dtpl.path());
  assert.deepEqual([...tplBuf.subarray(0, 2)], [0x50, 0x4B]);
  const [dtplCsv] = await Promise.all([panel.waitForEvent('download'), panel.click('dialog.import-dlg [data-act="tpl-csv"]')]);
  assert.match(dtplCsv.suggestedFilename(), /plantilla\.csv$/);

  // Vista previa + importación de CSV (contraseña con carpeta) y deduplicación.
  const csv = 'name,url,username,password,note,folder\nImportada E2E,https://import-e2e.example.com,ada,Clave-E2E-99!,nota de prueba,Carpeta E2E\n';
  await panel.setInputFiles('#import-file', { name: 'e2e-import.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await panel.waitForSelector('.map-panel[data-step="1"]', { timeout: 8000 });
  assert.match(await panel.textContent('#import-mapper'), /Paso 1 · ¿Qué hay en cada columna\?/);
  await panel.click('[data-act="map-next"]');
  await panel.waitForFunction(() => { const b = document.getElementById('import-confirm'); return b && !b.disabled; }, null, { timeout: 8000 });
  await sleep(200);
  const step2Es = await panel.textContent('#import-mapper');
  assert.match(step2Es, /Paso 2 · Marca las columnas de cada campo/);
  assert.match(step2Es, /Contraseña/);
  assert.match(step2Es, /No se carga/);
  const preview = await panel.textContent('#import-preview');
  assert.match(preview, /Importada E2E/);
  assert.match(preview, /Carpeta E2E/);
  await shot(panel, '20-panel-importar');
  await panel.click('#import-confirm');
  await panel.waitForSelector('dialog.import-dlg', { state: 'detached' });
  await sleep(500);
  const list1 = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'vp:list', query: '', category: 'all' }));
  const imported = list1.entries.find((e) => e.title === 'Importada E2E');
  assert.ok(imported, 'la entrada CSV debe quedar importada');
  assert.equal(imported.folder, 'Carpeta E2E');
  assert.equal(imported.username, 'ada');
  assert.equal(list1.entries.filter((e) => e.title === 'Importada E2E').length, 1);

  // Reimportar el mismo CSV no duplica.
  await panel.click('.nav-item[data-view="settings"]');
  await panel.waitForSelector('[data-act="open-import"]');
  await panel.click('[data-act="open-import"]');
  await panel.waitForSelector('dialog.import-dlg[open]');
  await panel.setInputFiles('#import-file', { name: 'e2e-import.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await panel.waitForSelector('.map-panel[data-step="1"]', { timeout: 8000 });
  await panel.click('[data-act="map-next"]');
  await panel.waitForFunction(() => { const b = document.getElementById('import-confirm'); return b && !b.disabled; }, null, { timeout: 8000 });
  await panel.click('#import-confirm');
  await panel.waitForSelector('dialog.import-dlg', { state: 'detached' });
  await sleep(400);
  const list2 = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'vp:list', query: '', category: 'all' }));
  assert.equal(list2.entries.filter((e) => e.title === 'Importada E2E').length, 1, 'no debe duplicar al reimportar');

  // Importar un .xlsx real generado con la misma librería (tarjeta).
  await panel.click('.nav-item[data-view="settings"]');
  await panel.waitForSelector('[data-act="open-import"]');
  await panel.click('[data-act="open-import"]');
  await panel.waitForSelector('dialog.import-dlg[open]');
  const xbytes = await panel.evaluate(() => {
    const entries = [{ type: 'card', title: 'Tarjeta E2E', cardholder: 'ADA', cardNumber: '4111111111111111', cvv: '321', expMonth: '11', expYear: '2029', folder: 'Banco E2E' }];
    return Array.from(window.VPImport.buildExportXlsx(entries));
  });
  await panel.setInputFiles('#import-file', { name: 'e2e-import.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(xbytes) });
  await panel.waitForSelector('.map-panel[data-step="1"]', { timeout: 8000 });
  await panel.click('[data-act="map-next"]');
  await panel.waitForFunction(() => { const p = document.getElementById('import-preview'); return p && /Tarjeta E2E/.test(p.textContent || ''); }, null, { timeout: 8000 });
  const xprev = await panel.textContent('#import-preview');
  assert.match(xprev, /Tarjeta E2E/);
  assert.match(xprev, /Banco E2E/);
  await panel.click('#import-confirm');
  await panel.waitForSelector('dialog.import-dlg', { state: 'detached' });
  await sleep(500);
  const list3 = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'vp:list', query: '', category: 'all' }));
  const card = list3.entries.find((e) => e.title === 'Tarjeta E2E');
  assert.ok(card, 'la tarjeta del Excel debe quedar importada');
  assert.equal(card.folder, 'Banco E2E');
  const det = await panel.evaluate((id) => chrome.runtime.sendMessage({ type: 'vp:detail', id }), card.id);
  assert.equal(det.entry.cvv, '321');
  assert.equal(det.entry.expMonth, '11');
  assert.equal(det.entry.expYear, '2029');

  // Asistente de mapeo: encabezados propios, columnas ignoradas y campo obligatorio sin asignar.
  await panel.click('.nav-item[data-view="settings"]');
  await panel.waitForSelector('[data-act="open-import"]');
  await panel.click('[data-act="open-import"]');
  await panel.waitForSelector('dialog.import-dlg[open]');
  const customCsv = 'Col0,Col1,Col2,Col3,NoImportar,Col5\nMapeada,https://map.example.com,ada,Clave-Map-1!,dato sensible,password\n';
  await panel.setInputFiles('#import-file', { name: 'mapeada.csv', mimeType: 'text/csv', buffer: Buffer.from(customCsv, 'utf8') });
  await panel.waitForSelector('.map-panel[data-step="1"]', { timeout: 8000 });
  // Las columnas desconocidas con datos aparecen sin asignar; las mapeamos o las dejamos como «No se carga».
  const setRole = async (col, value) => {
    await panel.selectOption(`.map-role[data-col="${col}"]`, value);
  };
  await setRole(0, 'title');
  await setRole(1, 'url');
  await setRole(2, 'username');
  await setRole(3, 'password');
  await setRole(4, 'ignore');
  await setRole(5, 'type');
  assert.match(await panel.textContent('#import-mapper'), /No se cargarán los datos de: NoImportar/);
  await panel.click('[data-act="map-next"]');
  await panel.waitForFunction(() => { const b = document.getElementById('import-confirm'); return b && !b.disabled; }, null, { timeout: 8000 });
  const mapStep2 = await panel.textContent('#import-mapper');
  assert.match(mapStep2, /Contraseña/);
  assert.match(mapStep2, /obligatorio/i);
  const mapPreview = await panel.textContent('#import-preview');
  assert.match(mapPreview, /Mapeada/);
  assert.match(mapPreview, /Columnas con datos que elegiste no importar: NoImportar/);
  await panel.click('#import-confirm');
  await panel.waitForSelector('dialog.import-dlg', { state: 'detached' });
  await sleep(400);
  const listMapped = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'vp:list', query: '', category: 'all' }));
  const mapped = listMapped.entries.find((e) => e.title === 'Mapeada');
  assert.ok(mapped, 'la entrada con columnas mapeadas debe importarse');
  const mappedDet = await panel.evaluate((id) => chrome.runtime.sendMessage({ type: 'vp:detail', id }), mapped.id);
  assert.equal(mappedDet.entry.url, 'https://map.example.com');
  assert.equal(mappedDet.entry.username, 'ada');
  assert.equal(mappedDet.entry.password, 'Clave-Map-1!');
  assert.doesNotMatch(JSON.stringify(mappedDet.entry), /dato sensible/, 'la columna «No se carga» no debe importarse');

  // Paso 2: si falta un campo obligatorio (contraseña) porque se marca «No se carga», se bloquea.
  await panel.click('.nav-item[data-view="settings"]');
  await panel.waitForSelector('[data-act="open-import"]');
  await panel.click('[data-act="open-import"]');
  await panel.waitForSelector('dialog.import-dlg[open]');
  await panel.setInputFiles('#import-file', { name: 'falta.csv', mimeType: 'text/csv', buffer: Buffer.from('name,url,username,password\nSinClave,https://sin.example.com,ada,pw-1\n', 'utf8') });
  await panel.waitForSelector('.map-panel[data-step="1"]', { timeout: 8000 });
  await panel.click('[data-act="map-next"]');
  await panel.waitForSelector('.map-field-select[data-field="password"]', { timeout: 8000 });
  await panel.selectOption('.map-field-select[data-field="password"]', 'ignore');
  await panel.waitForFunction(() => { const e = document.querySelector('.import-errors'); return e && /Falta la contraseña/.test(e.textContent || ''); }, null, { timeout: 8000 });
  assert.equal(await panel.isDisabled('#import-confirm'), true, 'sin contraseña asignada no se puede importar');
  assert.match(await panel.textContent('#import-mapper'), /Falta un campo obligatorio/);
  await panel.click('dialog.import-dlg [data-act="cancel"]');
  await panel.waitForSelector('dialog.import-dlg', { state: 'detached' });

  // Validación estricta: CSV inválido y JSON inválido se muestran con detalle y no importan nada.
  const countBeforeBad = (await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'vp:list', query: '', category: 'all' }))).entries.length;
  await panel.click('.nav-item[data-view="settings"]');
  await panel.waitForSelector('[data-act="open-import"]');
  await panel.click('[data-act="open-import"]');
  await panel.waitForSelector('dialog.import-dlg[open]');
  await panel.setInputFiles('#import-file', { name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('name,cardnumber\nTarjeta rota,4111111111111112\n', 'utf8') });
  await panel.waitForSelector('.map-panel[data-step="1"]', { timeout: 8000 });
  await panel.click('[data-act="map-next"]');
  await panel.waitForFunction(() => { const e = document.querySelector('.import-errors'); return e && /Luhn/.test(e.textContent || ''); }, null, { timeout: 8000 });
  assert.equal(await panel.isDisabled('#import-confirm'), true, 'el CSV con errores no debe poder importarse');
  assert.match(await panel.textContent('#import-preview'), /Errores de validación/);
  assert.match(await panel.textContent('#import-preview'), /Fila 2 · cardnumber/);
  assert.match(await panel.textContent('#import-status'), /1 error de validación/);
  await panel.setInputFiles('#import-file', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ entries: [{ type: 'password', title: 'JSON roto', url: 'no es url', username: 'u', password: '' }], folders: 'no-lista' }), 'utf8') });
  await panel.waitForFunction(() => { const p = document.getElementById('import-preview'); return p && /Elemento 1/.test(p.textContent || '') && document.querySelector('.import-errors'); }, null, { timeout: 8000 });
  assert.equal(await panel.isDisabled('#import-confirm'), true, 'el JSON con errores no debe poder importarse');
  assert.match(await panel.textContent('#import-preview'), /Faltan la contraseña|Falta la contraseña/);
  // Defensa en profundidad: el background rechaza lotes inválidos aunque no pasen por el panel.
  const directBad = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'vp:import-data', entries: [{ type: 'card', title: 'Mala', cardNumber: '1234' }] }));
  assert.equal(directBad.ok, false);
  assert.ok(Array.isArray(directBad.errors) && directBad.errors.length > 0);
  const directJsonBad = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'vp:import', text: JSON.stringify([{ type: 'password', title: 'X', username: 'u', password: '' }]) }));
  assert.equal(directJsonBad.ok, false);
  assert.ok(Array.isArray(directJsonBad.errors) && directJsonBad.errors.length > 0);
  const countAfterBad = (await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'vp:list', query: '', category: 'all' }))).entries.length;
  assert.equal(countAfterBad, countBeforeBad, 'ninguna importación inválida debe modificar la bóveda');
  await panel.click('dialog.import-dlg [data-act="cancel"]');
  await panel.waitForSelector('dialog.import-dlg', { state: 'detached' });
});

await step('sin errores de consola no controlados', async () => {
  assert.deepEqual(errors, []);
});

console.log(`\n${passed} pasos OK, ${failed} fallidos`);
if (failed) process.exitCode = 1;
await context.close().catch(() => {});
server.close();
apiServer.close();
await (await import('node:fs/promises')).rm(userDir, { recursive: true, force: true }).catch(() => {});
await rm(extRoot, { recursive: true, force: true }).catch(() => {});
