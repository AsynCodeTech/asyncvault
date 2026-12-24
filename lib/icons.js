'use strict';

/**
 * AppIcon · sistema de iconografía de AsyncVault (estilo SF Symbols).
 *
 * La geometría procede de Lucide (https://lucide.dev, licencia ISC,
 * lucide-react v0.577.0): trazos de contorno, uniones y extremos redondeados,
 * rejilla de 24×24 y `currentColor` para adaptarse al tema claro u oscuro.
 * No se usa React ni build: AppIcon devuelve el SVG como cadena para las
 * plantillas de la extensión.
 *
 * Reglas centralizadas aquí:
 *  - Tamaños por rol: acción 16 px · navegación 18 px · encabezado 20 px · hero 24 px.
 *  - Grosor de trazo único: 1.6.
 *  - Color: siempre `currentColor`; el azul de sistema se aplica desde el CSS
 *    solo a la selección y a la acción principal, y el gris al resto.
 *  - Icono decorativo: aria-hidden. Si se pasa `label`, se expone como role="img".
 */
const APP_ICON_SIZES = Object.freeze({
  action: 16,   // botones, chips, avisos, acciones en filas
  nav: 18,      // navegación lateral y cabeceras de vista
  heading: 20,  // encabezados de sección y estados destacados
  hero: 24,     // estados vacíos y bloques grandes
});
const APP_ICON_STROKE = 1.6;

/**
 * Catálogo de iconos (geometría Lucide). Claves semánticas en español de uso:
 *  - keyRound (Contraseñas) · lockKeyhole (bóveda bloqueada) · lockOpen (desbloquear)
 *  - shieldCheck (Seguridad) · star (Favoritos) · search (Buscar) · copy (Copiar)
 *  - eye / eyeOff (mostrar u ocultar) · textCursorInput (Autocompletar)
 *  - refreshCw (Generador) · creditCard (Tarjetas) · userRound (Identidades)
 *  - fileText (Notas) · settings (Ajustes) · arrowUpRight (abrir bóveda completa)
 */
const ICONS = {
  keyRound: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  lockKeyhole: '<circle cx="12" cy="16" r="1"/><rect x="3" y="10" width="18" height="12" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/>',
  lockOpen: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  shieldCheck: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
  textCursorInput: '<path d="M12 20h-1a2 2 0 0 1-2-2 2 2 0 0 1-2 2H6"/><path d="M13 8h7a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-7"/><path d="M5 16H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h1"/><path d="M6 4h1a2 2 0 0 1 2 2 2 2 0 0 1 2-2h1"/><path d="M9 6v12"/>',
  refreshCw: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  rotateCw: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  creditCard: '<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/>',
  userRound: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  fileText: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  settings: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  arrowUpRight: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  triangleAlert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  trash2: '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  logOut: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  circleCheck: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  circleHelp: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronUp: '<path d="m18 15-6-6-6 6"/>',
  arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  layoutGrid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  house: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  download: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
  upload: '<path d="M12 3v12"/><path d="m17 8-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
  fingerprint: '<path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/>',
  wandSparkles: '<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>',
  triangleFill: '<path d="M13.73 4a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" fill="currentColor"/><path d="M12 9v4" stroke="var(--surface, #fff)"/><path d="M12 17h.01" stroke="var(--surface, #fff)"/>',
};

function escAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Componente de icono reutilizable.
 *
 * @param {keyof typeof ICONS} name  clave del catálogo
 * @param {object} [options]
 * @param {'action'|'nav'|'heading'|'hero'|number} [options.size='action'] rol de tamaño (o píxeles)
 * @param {number} [options.stroke=1.75] grosor de trazo (solo si hace falta ajustar el peso)
 * @param {string} [options.label] si se indica, el icono deja de ser decorativo (role="img" + aria-label)
 * @param {string} [options.className] clases extra para el <svg>
 * @returns {string} SVG serializado
 */
function AppIcon(name, options = {}) {
  const opts = typeof options === 'number' ? { size: options } : (options || {});
  const role = opts.size === undefined ? 'action' : opts.size;
  const px = typeof role === 'number' ? role : (APP_ICON_SIZES[role] || APP_ICON_SIZES.action);
  const stroke = Number.isFinite(Number(opts.stroke)) && opts.stroke !== undefined && opts.stroke !== null
    ? Number(opts.stroke) : APP_ICON_STROKE;
  const inner = ICONS[name];
  if (!inner && typeof console !== 'undefined') console.warn('[AsyncVault] icono desconocido:', name);
  const cls = `app-icon${opts.className ? ' ' + opts.className : ''}`;
  // Un icono con etiqueta es contenido con significado; sin ella, decorativo.
  const a11y = opts.label
    ? `role="img" aria-label="${escAttr(opts.label)}"`
    : 'aria-hidden="true" focusable="false"';
  return `<svg class="${cls}" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${inner || ''}</svg>`;
}

/** Alias corto para plantillas existentes. */
const icon = AppIcon;

/** Sustituye <i data-ic="nombre" data-size="action|nav|heading|hero|16…"> por su SVG. */
function hydrateIcons(root = document) {
  root.querySelectorAll('i[data-ic]').forEach((el) => {
    const rawSize = el.dataset.size || 'action';
    const size = /^\d+$/.test(rawSize) ? Number(rawSize) : rawSize;
    const stroke = el.dataset.stroke ? Number(el.dataset.stroke) : undefined;
    const label = el.dataset.label || undefined;
    el.outerHTML = AppIcon(el.dataset.ic, { size, stroke, label });
  });
}

/** Escapa texto para interpolarlo en HTML. */
function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Marca oficial (PNG incrustado en icons/mark.svg, accesible desde content scripts). */
const MARK_URL = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL)
  ? chrome.runtime.getURL('icons/mark.svg')
  : 'icons/mark.svg';
const MARK_SVG =
  '<img class="brand-mark" src="' + MARK_URL + '" alt="" aria-hidden="true">';

/** Host de toasts (se crea si no existe). */
function toastHost() {
  let host = document.querySelector('.toast-host');
  if (!host) {
    host = document.createElement('div');
    host.className = 'toast-host';
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  return host;
}

/** Muestra un toast breve. */
function toast(message, kind = 'ok', ms = 2400) {
  const el = document.createElement('div');
  el.className = `toast ${kind === 'err' ? 'err' : ''}`;
  el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  el.innerHTML = `${AppIcon(kind === 'err' ? 'triangleAlert' : 'check', { size: 'action' })}<span>${esc(message)}</span>`;
  toastHost().appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 200);
  }, ms);
}

/** Diálogo de confirmación. Resuelve true/false. */
function confirmDialog({ title, text, confirmLabel, danger = false, iconName = 'triangleAlert' }) {
  const tr = (v) => {
    try { return window.VPI18N ? window.VPI18N.translateTextValue(v) : v; } catch { return v; }
  };
  const okLabel = tr(confirmLabel || 'Confirmar');
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dlg';
    dlg.innerHTML = `
      <div class="dlg-body">
        <div class="dlg-icon">${AppIcon(iconName, { size: 'heading' })}</div>
        <div class="dlg-title">${esc(tr(title))}</div>
        <p class="dlg-text" style="margin-top:6px">${esc(tr(text))}</p>
        <div class="dlg-actions">
          <button class="btn btn-ghost" data-act="cancel">${esc(tr('Cancelar'))}</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${esc(okLabel)}</button>
        </div>
      </div>`;
    document.body.appendChild(dlg);
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      resolve(v);
      dlg.close();
      dlg.remove();
    };
    dlg.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'ok') finish(true);
      else if (act === 'cancel' || e.target === dlg) finish(false);
    });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(false); });
    dlg.showModal();
    dlg.querySelector('[data-act="ok"]').focus();
  });
}

(function (g) {
  g.VP = g.VP || {};
  Object.assign(g.VP, {
    AppIcon, icon, ICONS, APP_ICON_SIZES, APP_ICON_STROKE,
    hydrateIcons, esc, MARK_SVG, toast, confirmDialog,
  });
})(typeof window !== 'undefined' ? window : globalThis);
