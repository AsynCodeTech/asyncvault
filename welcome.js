/* AsyncVault · página de bienvenida (se abre una sola vez al instalar) */
(async () => {
  'use strict';
  if (window.VPI18N) {
    const info = await window.VPI18N.ready;
    if (info && info.needsChoice) { window.VPI18N.showChooser(); return; }
  }
  const { hydrateIcons, MARK_SVG } = window.VP;
  document.getElementById('mark-a').innerHTML = MARK_SVG;
  document.getElementById('mark-b').innerHTML = MARK_SVG;
  hydrateIcons(document);

  const seen = () => new Promise((resolve) => {
    try { chrome.storage.session.set({ welcomeSeen: true }, () => resolve()); } catch { resolve(); }
  });
  const send = (message) => new Promise((resolve) => {
    try { chrome.runtime.sendMessage(message, (res) => { void chrome.runtime.lastError; resolve(res); }); } catch { resolve(null); }
  });

  async function openPanel(view) {
    await seen();
    await send(view ? { type: 'vp:open-panel', view } : { type: 'vp:open' });
    window.close();
  }

  document.getElementById('go').addEventListener('click', () => openPanel(''));
  document.getElementById('close').addEventListener('click', async () => { await seen(); window.close(); });
})();
