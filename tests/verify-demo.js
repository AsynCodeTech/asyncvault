/* Demo aislada del componente VP.createCodeVerify (sin lógica real de envío). */
(() => {
  'use strict';

  const DEMO_CODE = '482913';
  const statusEl = document.getElementById('demo-status');
  const form = document.getElementById('demo-form');
  let pending = null;
  let busy = false;

  function setStatus(text, tone) {
    statusEl.textContent = text;
    if (tone) statusEl.dataset.tone = tone; else statusEl.removeAttribute('data-tone');
  }

  const cv = VP.createCodeVerify(document.getElementById('demo-code'), {
    autofocus: true,
    onValidate: () => new Promise((resolve) => {
      pending = resolve;
      setStatus('Validando… esperando la respuesta simulada del servidor.', 'busy');
    }),
    onSuccess: () => {
      busy = false;
      setStatus('Correcto ✓ — el flujo normal continúa (en la app se descarga la bóveda).', 'ok');
    },
    onError: (result) => {
      busy = false;
      const msg = document.querySelector('#demo-code .cv-msg')?.textContent || '';
      setStatus(`Error (${result.status}): ${msg}`, 'err');
    },
    onStateChange: (state) => {
      busy = state === 'validating' || state === 'success' || state === 'error';
      if (state === 'success') setStatus('Respuesta correcta: las casillas convergen y se dibuja el check…', 'ok');
      if (state === 'error') setStatus('Respuesta incorrecta: se acercan, chispas y vuelven a su sitio…', 'err');
    },
  });

  // Simula la respuesta del servidor. Si no hay validación en curso, autocompleta
  // el código (como si el usuario lo hubiera escrito/pegado) y la inicia.
  function respond(kind) {
    if (pending) {
      const resolve = pending;
      pending = null;
      resolve({ status: kind });
      return;
    }
    if (busy) return;
    cv.reset();
    cv.setValue(DEMO_CODE, { submit: true });
    if (pending) {
      const resolve = pending;
      pending = null;
      resolve({ status: kind });
    }
  }

  document.querySelectorAll('[data-sim]').forEach((btn) => {
    btn.addEventListener('click', () => respond(btn.dataset.sim));
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (pending) return;
    cv.submit();
  });

  document.getElementById('demo-back').addEventListener('click', () => {
    pending = null;
    cv.reset();
    setStatus('Atrás: en la app volvería a la pantalla anterior.', null);
  });

  document.getElementById('demo-resend').addEventListener('click', () => {
    pending = null;
    cv.reset();
    cv.focus();
    setStatus('Código reenviado (demo). Escribe el nuevo código.', null);
  });

  document.getElementById('demo-reset').addEventListener('click', () => {
    pending = null;
    cv.reset();
    cv.focus();
    setStatus('Listo. Esperando el código…', null);
  });
})();
