/* AsyncVault · i18n (ES/EN)
 * - Detecta el idioma del navegador; si no es español ni inglés, pide elegirlo.
 * - Guarda la preferencia en chrome.storage.session (`lang`) y la comparte entre
 *   popup, panel, welcome, privacidad y content scripts (nada en disco).
 * - Diccionario EN indexado por el texto español original: el marcado y los
 *   mensajes siguen escritos en español y se traducen al pintar el DOM, sin
 *   tocar los datos del usuario ni los estilos/animaciones existentes.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'lang';
  const SUPPORTED = ['es', 'en'];
  const isPage = typeof document !== 'undefined';
  // El idioma vive solo en la memoria de sesión del navegador (nunca en disco).
  const hasChromeStorage = !!(root.chrome && root.chrome.storage && root.chrome.storage.session);
  const hasSessionStorage = hasChromeStorage;
  const langArea = () => root.chrome.storage.session;

  const EN_HTML = {
    'pv.kicker': 'Transparency by design',
    'pv.h1': 'Your keys and cards are yours alone.',
    'pv.lead': 'AsyncVault encrypts everything on your device <b>before</b> storing it in your account. Your master password is never sent to or stored on a server: it is combined here with a random second key held by the server and, without your master password, your vault is still an unreadable block to anyone. <b>Neither the server nor the developer can read your passwords, cards or notes.</b>',
    'pv.pills': `
          <span class="pv-pill">AES-256-GCM</span>
          <span class="pv-pill">PBKDF2-SHA256 + HKDF · 2 keys</span>
          <span class="pv-pill">No analytics or tracking</span>
          <span class="pv-pill">No remote code</span>
          <span class="pv-pill">Data always from the API</span>
        `,
    'pv.table': `
        <div class="pv-tr pv-th" role="row">
          <div role="columnheader">Party</div>
          <div role="columnheader">What it can see</div>
          <div role="columnheader">When</div>
        </div>
        <div class="pv-tr" role="row">
          <div role="cell"><strong>Your device</strong><span>The only place where data is decrypted</span></div>
          <div role="cell">Your passwords, cards, notes, contacts, passkeys and documents while the vault is unlocked. When you lock it, the key is removed from memory. The working copy lives only in the browser's session memory and is fetched from the API.</div>
          <div role="cell"><span class="pv-tag ok">Always</span></div>
        </div>
        <div class="pv-tr" role="row">
          <div role="cell"><strong>AsyncVault server</strong><span>Always (your account's API)</span></div>
          <div role="cell">Encrypted block <code>{ iv, data }</code>, the vault's random second key (<code>server_key</code>, only returned to an authenticated session), salt, verifier, optional hint, vault name, counter and dates. Plus your account data: email, name and bcrypt hash of the account password (different from the master password). <b>Never</b> your keys, cards or documents in plain text.</div>
          <div role="cell"><span class="pv-tag warn">Encrypted only</span></div>
        </div>
        <div class="pv-tr" role="row">
          <div role="cell"><strong>Developer</strong><span>Whoever runs the service</span></div>
          <div role="cell">At most the same as what is in the database: an encrypted block, the random second key and metadata. They do not have your master password and the second key alone cannot decrypt the vault.</div>
          <div role="cell"><span class="pv-tag warn">Encrypted only</span></div>
        </div>
        <div class="pv-tr" role="row">
          <div role="cell"><strong>Third parties</strong><span>Analytics, ads, tracking</span></div>
          <div role="cell">Nothing. There is no telemetry and no requests to third-party domains: fonts, icons and styles are bundled inside the extension.</div>
          <div role="cell"><span class="pv-tag ok">Nothing</span></div>
        </div>
      `,
    'pv.grid': `
        <article class="pv-card">
          <h3>Encryption on your device</h3>
          <p>Everything is encrypted with <b>AES-256-GCM</b> on your device before being sent to the API. The key is derived from your master password using <b>PBKDF2-SHA256</b> (310,000 iterations and a random 16-byte salt) and combined with a random 32-byte second key held by the server using <b>HKDF-SHA256</b>: both are required. Each save uses a new IV and the content is authenticated with AAD that includes the vault identifier.</p>
        </article>
        <article class="pv-card">
          <h3>Your master password never travels</h3>
          <p>Your master password is never written to disk or sent to the server. The vault is fetched encrypted from the API and only decrypted in memory while unlocked. No copy of the vault is stored on the device. If you enable “Keep me signed in”, only your account session and the final session key (never the vault) are kept in this device's local storage, and they are erased when you press <b>Lock</b>, turn the option off, sign out or delete the vault.</p>
        </article>
        <article class="pv-card">
          <h3>The server stores an unreadable block and a second key</h3>
          <p>The API receives the encrypted block, a random second key per vault and minimal metadata. That second key is combined on your device with the one derived from your master password; on its own it cannot decrypt anything and the master password is never sent. The account password (API login) is stored as a bcrypt hash and is different from the master password. Whoever administers the database would see encrypted text and the second key, but not your master password.</p>
        </article>
        <article class="pv-card">
          <h3>You are in control</h3>
          <p>The vault lives in your AsyncVault account and is accessed through its API, so you need a connection to unlock it or save changes. You can lock it whenever you want, adjust auto-lock, export a backup only when you ask and delete the vault (and its copy on the server) from Settings. Autofill is only sent to the active tab when you ask for it.</p>
        </article>
      `,
    'pv.sealNote': 'The hash is computed <b>right here</b>, in your browser, by reading the files of the installed extension with the same rule as the seal published in <code>integrity.json</code>: for each file, in path order, <code>path + NUL + size + content</code>, and then a SHA-256 of the whole set.',
    'pv.steps': `
        <li><b>No vault on disk.</b> The encrypted vault is fetched from the API and only lives in session memory while the browser is open; on disk only your account session and the final session key remain if you enable “Keep me signed in”; otherwise nothing.</li>
        <li><b>DevTools → Network.</b> Open developer tools while unlocking or saving: no data leaves in plain text; only the encrypted block <code>{ iv, data }</code> travels.</li>
        <li><b>Scoped permissions.</b> In <code>chrome://extensions</code> you will see <code>storage</code>, <code>unlimitedStorage</code>, <code>tabs</code>, <code>alarms</code>, <code>clipboardRead</code> and access to <code>https://hub.asyncode.cl</code>; the content script only runs on <code>http</code>/<code>https</code> pages to detect login forms and fill them in when you ask. The clipboard is only read to clear it after copying a password; nothing is ever sent.</li>
        <li><b>Readable code and no remote code.</b> The extension is distributed unobfuscated and all its files are inside the package; you can review them or recompute the seal yourself.</li>
        <li><b>Recompute the seal.</b> Copy the extension folder and run <code>node scripts/build-sello.mjs</code>: the result must match the hash on this page and the published one. If anyone modified a file — even a single character — the hash changes.</li>
        <li><b>Best practices.</b> Enable auto-lock and use “Keep me signed in” only on a trusted computer.</li>
      `,
    'pv.codeHint': 'Seal rule, in a few lines: <code>SHA-256( for each file: relative_path + 0x00 + size_in_bytes + content )</code>, with files sorted by path and excluding <code>tests/</code>, <code>scripts/</code>, <code>store/</code>, <code>README.md</code>, <code>logo.png</code> and <code>integrity.json</code>.',
    'pv.limitsSub': 'What AsyncVault <b>cannot</b> promise, stated plainly.',
    'pv.limits': `
          <li><b>If you forget your master password, there is no possible recovery.</b> Neither the developer nor anyone else can decrypt the vault.</li>
          <li><b>The second key does not replace your master password:</b> if someone knows your master password and also accesses your account or the database, they could decrypt the vault. Two accounts with the same master password use different keys and ciphertexts.</li>
          <li><b>The hint is stored unencrypted</b> and shown on the lock screen: do not write sensitive data in it.</li>
          <li><b>The exported JSON backup is in plain text:</b> keep it in a safe place and delete it when you are done.</li>
          <li><b>An unlocked or compromised device</b> can expose what is shown on screen. Lock the vault when you finish.</li>
          <li><b>No extension protects data on an infected computer</b> or in a modified version of AsyncVault. Always install the official version and review permissions when updating.</li>
        `,
    'pv.contact': `
        <p><b>Holder:</b> Asyncode SpA, located in Santiago, Región Metropolitana, Chile.</p>
        <p><b>Contact:</b> <a href="mailto:contacto@asyncode.cl">contacto@asyncode.cl</a> · Phone: +56 9 8319 9553.</p>
        <p><b>Public privacy policy:</b> <a href="https://hub.asyncode.cl/asyncvault/privacidad" target="_blank" rel="noopener">hub.asyncode.cl/asyncvault/privacidad</a>.</p>
        <p><b>Last updated:</b> December 24, 2026.</p>
      `,
    'welcome.h1': 'Your passwords and cards, under lock and key. Only you hold the key.',
    'welcome.heroP': 'Everything is encrypted on your computer with your master password before being stored. Neither the server nor the developer can read your keys, cards or notes: only you.',
    'welcome.lead': 'You are all set. In under a minute your vault will be ready to save and fill in passwords.',
    'welcome.steps': `
        <div class="step"><span class="n">1</span><div><strong>Create your account and master password</strong><p>Create your AsyncVault account and choose a master password: it is the only one you will have to remember and everything else is encrypted with it.</p></div></div>
        <div class="step"><span class="n">2</span><div><strong>Save your credentials</strong><p>Add them by hand, generate new ones with one click or let AsyncVault offer to save them when you sign in.</p></div></div>
        <div class="step"><span class="n">3</span><div><strong>Sign in without typing</strong><p>When you click the username or password field on a website, you will see which password you have saved for that site and you can fill it in.</p></div></div>
      `,
    'welcome.privacySummary': 'Who can see my passwords and cards?',
    'welcome.privacyBody': `
          <p><strong>Only you.</strong> Everything is encrypted with AES-256-GCM on this device using your master password. The master password is never stored or sent to the server, and there is no analytics, advertising or third-party trackers.</p>
          <p>AsyncVault stores the encrypted vault in your account through its API. The server also holds a random second key per vault that is combined on your device with the one derived from your master password; without the master password, neither the server nor the developer can read your passwords, cards or notes.</p>
          <p class="dim">Honest limits: if you forget your master password there is no recovery; the second key does not protect you if someone knows your master password and also accesses your account or the database; the hint is stored unencrypted; an exported JSON backup is in plain text; and an unlocked or infected device can expose what it shows.</p>
        `,
    'welcome.note': '<strong>Important:</strong> if you forget your master password there is no way to recover the vault. Write down a hint or keep a backup when you have data.',
  };

  /* ------------------------------ diccionario ------------------------------ */
  const EN = {
    // ---- común / acciones ----
    'Aceptar': 'Accept',
    'Cancelar': 'Cancel',
    'Cerrar': 'Close',
    'Guardar': 'Save',
    'Guardar cambios': 'Save changes',
    'Eliminar': 'Delete',
    'Editar': 'Edit',
    'Copiar': 'Copy',
    'Copiado': 'Copied',
    'Hecho': 'Done',
    'Volver': 'Back',
    'Atrás': 'Back',
    '‹ Atrás': '‹ Back',
    'Siguiente': 'Next',
    'Continuar': 'Continue',
    'Restaurar': 'Restore',
    'Generar': 'Generate',
    'Generar otra': 'Generate another',
    'Generar contraseña': 'Generate password',
    'Nueva': 'New',
    'Nuevo': 'New',
    'Nueva contraseña': 'New password',
    'Nuevo elemento': 'New item',
    'Nuevo nombre': 'New name',
    'Todos': 'All',
    'Todas': 'All',
    'Todos los elementos': 'All items',
    'Más': 'More',
    'Más opciones': 'More options',
    'Opciones de AsyncVault': 'AsyncVault options',
    'Cerrar menú': 'Close menu',
    'Cerrar sesión': 'Sign out',
    'Iniciar sesión': 'Sign in',
    'Inicia sesión': 'Sign in',
    'Continuar': 'Continue',
    'Buscar': 'Search',
    'Buscar en la bóveda': 'Search the vault',
    'Buscar por nombre, web, usuario o nota': 'Search by name, website, username or note',
    'Limpiar búsqueda': 'Clear search',
    'Índice alfabético': 'Alphabetical index',
    'Sin resultados': 'No results',
    'Sin resultados para «{{}}»': 'No results for “{{}}”',
    'Sin título': 'Untitled',
    'Sin nombre': 'No name',
    'Sin correo': 'No email',
    'Sin usuario': 'No username',
    'Sin contraseña': 'No password',
    'Sin usar todavía': 'Not used yet',
    'Sin actividad todavía': 'No activity yet',
    'Sin actividad reciente': 'No recent activity',
    'Sin pista': 'No hint',
    'Sin carpeta': 'No folder',
    'Sin archivo adjunto': 'No attachment',
    'Sin archivo adjunto.': 'No attachment.',
    'Sin problemas': 'All good',
    'Sin verificar': 'Not verified',
    'Sin conexión': 'Offline',
    'Sin conexión con la extensión.': 'No connection to the extension.',
    'Sin conexión:': 'Offline:',
    'Sin servidor': 'No server',
    'Sin sesión': 'Signed out',
    'Sin sesión: inicia sesión en AsyncVault para acceder a tu bóveda.': 'Signed out: sign in to AsyncVault to access your vault.',
    'Sin sesión de cuenta': 'No account session',
    'Cuenta AsyncVault': 'AsyncVault account',
    'API AsyncVault activa': 'AsyncVault API active',
    'Datos siempre desde la API': 'Data always from the API',
    'Siempre (API de tu cuenta)': 'Always (your account API)',
    'Los cambios se guardan directamente en tu cuenta AsyncVault.': 'Changes are saved directly to your AsyncVault account.',
    'AsyncVault cifra tus contraseñas en tu dispositivo y las guarda en tu cuenta AsyncVault a través de su API. Cuéntanos cómo llamarte (puedes dejarlo en blanco).': 'AsyncVault encrypts your passwords on your device and stores them in your AsyncVault account through its API. Tell us what to call you (you can leave it blank).',
    'AsyncVault guarda la bóveda cifrada a través de la API de tu cuenta. El servidor custodia también una segunda llave aleatoria por bóveda que se combina con la derivada de tu contraseña maestra en tu dispositivo; sin la maestra, ni el servidor ni el desarrollador pueden leer tus contraseñas, tarjetas o notas.': 'AsyncVault stores the encrypted vault through your account\'s API. The server also holds a random second key per vault that is combined on your device with the one derived from your master password; without the master password, neither the server nor the developer can read your passwords, cards or notes.',
    'Elimina la bóveda cifrada de tu cuenta en la API de AsyncVault y borra su copia en memoria de este dispositivo. No se puede deshacer.': 'Deletes the encrypted vault from your account on the AsyncVault API and clears its in-memory copy on this device. This cannot be undone.',
    'Se eliminará la bóveda cifrada de tu cuenta AsyncVault y se borrará de la sesión en este dispositivo. Si no tienes una copia, no hay vuelta atrás.': 'The encrypted vault will be deleted from your AsyncVault account and cleared from the session on this device. If you do not have a backup, there is no going back.',
    'La bóveda vive en tu cuenta AsyncVault y se consulta a través de su API, por lo que necesitas conexión para abrirla o guardar cambios. Puedes bloquearla cuando quieras, ajustar el bloqueo automático, exportar una copia solo cuando lo pidas y borrar la bóveda (y su copia en el servidor) desde Ajustes. El relleno en webs solo se envía a la pestaña activa cuando tú lo pides.': 'The vault lives in your AsyncVault account and is accessed through its API, so you need a connection to unlock it or save changes. You can lock it whenever you want, adjust auto-lock, export a backup only when you ask and delete the vault (and its copy on the server) from Settings. Web autofill is only sent to the active tab when you ask for it.',
    'La copia de trabajo vive solo en la memoria de sesión del navegador (': 'The working copy lives only in the browser\'s session memory (',
    '), nunca en disco, y se sincroniza con la API.': '), never on disk, and syncs with the API.',
    'No hay analítica, publicidad ni rastreadores de terceros. El servidor AsyncVault solo recibe el': 'There is no analytics, advertising or third-party trackers. The AsyncVault server only receives the',
    'Tu contraseña maestra no se escribe en disco ni se envía al servidor. La bóveda se trae cifrada desde la API y solo se descifra en memoria mientras está desbloqueada; no se guarda ninguna copia de la bóveda en el dispositivo. Si activas': 'Your master password is never written to disk or sent to the server. The vault is fetched encrypted from the API and only decrypted in memory while unlocked; no copy of the vault is stored on the device. If you enable',
    'Si está activo, la bóveda no se bloquea por inactividad ni al reabrir el navegador al día siguiente. Solo se conservan en el almacenamiento local de este dispositivo la sesión de tu cuenta y la clave final de la sesión (nunca la bóveda); úsalo solo en un equipo de confianza.': 'If enabled, the vault does not lock on inactivity or when reopening the browser the next day. Only your account session and the final session key (never the vault) are kept in this device\'s local storage; use it only on a trusted computer.',
    'Todo se cifra con AES-256-GCM en tu dispositivo antes de enviarse. La copia cifrada se guarda en tu cuenta AsyncVault a través de su API y se sincroniza entre dispositivos.': 'Everything is encrypted with AES-256-GCM on your device before being sent. The encrypted copy is stored in your AsyncVault account through its API and syncs across devices.',
    'Sin analítica ni rastreo': 'No analytics or tracking',
    'Sin rastreo': 'No tracking',
    'Sin código remoto': 'No remote code',
    'Sin cifrar': 'Unencrypted',
    'Sin nombre': 'No name',
    'Al día': 'Up to date',
    'Actividad': 'Activity',
    'Actividad reciente': 'Recent activity',
    'Ajustes': 'Settings',
    'Ajustes de seguridad': 'Security settings',
    'Seguridad': 'Security',
    'Seguridad y privacidad': 'Security & privacy',
    'Centro de seguridad': 'Security center',
    'Privacidad y transparencia': 'Privacy & transparency',
    'Privacidad por diseño': 'Privacy by design',
    'Idioma': 'Language',
    'Idioma de la interfaz de AsyncVault.': 'Language of the AsyncVault interface.',
    'Español': 'Spanish',
    'English': 'English',
    'Generador': 'Generator',
    'Generador de contraseñas': 'Password generator',
    'Papelera': 'Trash',
    'Inicio': 'Home',
    'Recientes': 'Recent',
    'Más recientes': 'Most recent',
    'Más usados': 'Most used',
    'Nombre A-Z': 'Name A-Z',
    'Carpeta': 'Folder',
    'Carpetas': 'Folders',
    'Carpeta vacía': 'Folder is empty',
    'Carpeta eliminada': 'Folder deleted',
    'Carpeta renombrada': 'Folder renamed',
    'Carpeta guardada': 'Folder saved',
    'Crear carpeta': 'Create folder',
    'Nueva carpeta': 'New folder',
    'Nombre de la carpeta': 'Folder name',
    'Renombrar carpeta': 'Rename folder',
    'Eliminar carpeta': 'Delete folder',
    'Renombrar': 'Rename',
    'Sin nombre': 'No name',
    'Contraseña': 'Password',
    'Contraseñas': 'Passwords',
    'Passkey': 'Passkey',
    'Passkeys': 'Passkeys',
    'Nota segura': 'Secure note',
    'Notas seguras': 'Secure notes',
    'Nota': 'Note',
    'Notas': 'Notes',
    'Nota vacía': 'Empty note',
    'Nota copiada': 'Note copied',
    'Tarjeta': 'Card',
    'Tarjetas': 'Cards',
    'Contacto': 'Contact',
    'Contactos': 'Contacts',
    'Documento': 'Document',
    'Documentos': 'Documents',
    'Archivo': 'File',
    'Archivo adjunto': 'Attachment',
    'Archivos': 'Files',
    'Elemento': 'Item',
    'Elemento guardado': 'Saved item',
    'Este elemento': 'this item',
    'Ese elemento ya no existe': 'That item no longer exists',
    'Ese elemento ya no existe.': 'That item no longer exists.',
    'Ese elemento no es una contraseña.': 'That item is not a password.',
    'Esa contraseña ya no existe.': 'That password no longer exists.',
    'Ese elemento ya no está en la papelera.': 'That item is no longer in the trash.',
    'Tipo': 'Type',
    'Tipo de elemento': 'Item type',
    'Qué quieres guardar': 'What do you want to save',
    '¿Qué quieres guardar?': 'What do you want to save?',
    'Elige el tipo de elemento. Podrás cambiarlo o editarlo cuando quieras.': 'Choose the item type. You can change or edit it later.',
    'Elige el tipo de elemento.': 'Choose the item type.',
    'Usuario': 'Username',
    'Usuario o correo': 'Username or email',
    'Contraseña': 'Password',
    'Sitio': 'Site',
    'Sitio web': 'Website',
    'Sitio actual': 'Current site',
    'Sitio / dominio (RP)': 'Site / domain (RP)',
    'Dominio': 'Domain',
    'Google, Banco, Netflix…': 'Google, Bank, Netflix…',
    'Titular': 'Cardholder',
    'Nombre del titular': 'Cardholder name',
    'Como aparece en la tarjeta': 'As it appears on the card',
    'Número de tarjeta': 'Card number',
    'Caducidad': 'Expiry',
    'Fecha de caducidad': 'Expiry date',
    'Mes (MM)': 'Month (MM)',
    'Año (AAAA)': 'Year (YYYY)',
    'CVV': 'CVV',
    'Nombre': 'Name',
    'Nombre completo': 'Full name',
    'Nombre visible': 'Display name',
    'Correo': 'Email',
    'Correo de tu cuenta': 'Account email',
    'Teléfono': 'Phone',
    'Empresa': 'Company',
    'Dirección': 'Address',
    'Empresa (opcional)': 'Company (optional)',
    'Dirección (opcional)': 'Address (optional)',
    'Organismo emisor (opcional)': 'Issuing authority (optional)',
    'Nota <span style="color:var(--faint);font-weight:600">(opcional)</span>': 'Note <span style="color:var(--faint);font-weight:600">(optional)</span>',
    'Tipo de documento': 'Document type',
    'Número de documento': 'Document number',
    'Número': 'Number',
    'Contenido': 'Content',
    'Pista': 'Hint',
    'Pista de recuperación': 'Recovery hint',
    'Pista guardada': 'Hint saved',
    'Tu nombre (opcional)': 'Your name (optional)',
    'tu@correo.com': 'you@email.com',
    'tu@correo.com (opcional)': 'you@email.com (optional)',
    'juan@correo.com': 'john@email.com',
    'Juan Pérez': 'John Smith',
    'Pista para ti (opcional)': 'Hint for yourself (optional)',
    'Algo que solo tú entiendas': 'Something only you understand',
    'Repite la contraseña maestra': 'Repeat your master password',
    'Escríbela de nuevo': 'Enter it again',
    'Contraseña maestra': 'Master password',
    'Tu contraseña maestra': 'Your master password',
    'Contraseña de la cuenta': 'Account password',
    'Escribe la contraseña maestra': 'Enter your master password',
    'Introduce tu contraseña maestra': 'Enter your master password',
    'Mostrar contraseña': 'Show password',
    'Ocultar contraseña': 'Hide password',
    'Mostrar número': 'Show number',
    'Ocultar número': 'Hide number',
    'Mostrar CVV': 'Show CVV',
    'Mostrar y copiar': 'Show and copy',
    'Copiar usuario': 'Copy username',
    'Copiar contraseña': 'Copy password',
    'Copiar sitio web': 'Copy website',
    'Copiar nota': 'Copy note',
    'Copiar número': 'Copy number',
    'Copiar CVV': 'Copy CVV',
    'Copiar correo': 'Copy email',
    'Copiar credencial': 'Copy credential',
    'Copiar ID': 'Copy ID',
    'Copiar mi usuario': 'Copy username',
    'Quitar de favoritos': 'Remove from favorites',
    'Marcar como favorito': 'Mark as favorite',
    'Favorito': 'Favorite',
    'Favoritos': 'Favorites',
    'Aún no hay favoritos': 'No favorites yet',
    'Ver detalle': 'View details',
    'Ver y editar': 'View and edit',
    'Ver todos': 'View all',
    'Ver débiles': 'View weak',
    'Rellenar': 'Fill',
    'Rellenar en la web': 'Fill on website',
    'Rellenar en la web abierta': 'Fill on the open website',
    'Usar': 'Use',
    'Usar esta contraseña': 'Use this password',
    'Usar esta contraseña guardada': 'Use this saved password',
    'Guardar en la bóveda': 'Save to vault',
    'Guardar contraseña para {{}}': 'Save password for {{}}',
    'Guardar contraseña': 'Save password',
    'Añadir': 'Add',
    'Añadir contraseña': 'Add password',
    'Añadir elemento': 'Add item',
    'Abrir bóveda': 'Open vault',
    'Abrir bóveda completa': 'Open full vault',
    'Abrir en pestaña': 'Open in tab',
    'Abrir página de transparencia': 'Open transparency page',
    'Gestionar': 'Manage',
    'Bloquear': 'Lock',
    'Bloquear ahora': 'Lock now',
    'Bloquear bóveda': 'Lock vault',
    'Desbloquear': 'Unlock',
    'Descifrando…': 'Decrypting…',
    'Desbloquea tu bóveda': 'Unlock your vault',
    'Desbloquear bóveda': 'Unlock vault',
    'Bloqueo automático': 'Auto-lock',
    'Bloqueo automático actualizado': 'Auto-lock updated',
    'Bloqueo automático reactivado': 'Auto-lock re-enabled',
    'Mantener sesión': 'Keep signed in',
    'Mantener sesión iniciada': 'Keep me signed in',
    'Mantener la bóveda desbloqueada': 'Keep the vault unlocked',
    'Sesión mantenida: la bóveda no se bloqueará sola': 'Session kept: the vault will not lock itself',
    'No bloquear la bóveda por inactividad ni al reabrir el navegador': 'Do not lock the vault after inactivity or when reopening the browser',
    'Desactivado mientras «Mantener sesión» esté activo.': 'Disabled while “Keep signed in” is on.',
    'Cuánto tiempo sin actividad antes de pedir la contraseña maestra otra vez.': 'How long without activity before asking for the master password again.',
    'Borrar portapapeles tras copiar': 'Clear clipboard after copying',
    'Limpia la contraseña copiada pasado ese tiempo (evita que quede ahí por descuido).': 'Clears the copied password after that time (so it does not linger by mistake).',
    'Limpieza del portapapeles actualizada': 'Clipboard cleanup updated',
    'Nunca': 'Never',
    '1 minuto': '1 minute',
    '2 minutos': '2 minutes',
    '5 minutos': '5 minutes',
    '10 minutos': '10 minutes',
    '15 minutos': '15 minutes',
    'A los 10 segundos': 'After 10 seconds',
    'A los 20 segundos': 'After 20 seconds',
    'A los 30 segundos': 'After 30 seconds',
    'Al minuto': 'After 1 minute',
    'Cifrado en cliente': 'Client-side encryption',
    'Cifrado en tu dispositivo': 'Encryption on your device',
    'en tu dispositivo antes de enviarse a la API. La clave se deriva de tu contraseña maestra con': 'on your device before being sent to the API. The key is derived from your master password with',
    '(310 000 iteraciones y sal aleatoria) y se combina con una segunda llave aleatoria de 32 bytes que custodia el servidor mediante': '(310,000 iterations and random salt) and is combined with a random 32-byte second key held by the server using',
    '; hacen falta ambas. Cada guardado usa un IV nuevo y el contenido va autenticado para detectar manipulaciones.': '; both are required. Each save uses a new IV and the content is authenticated to detect tampering.',
    'bloque cifrado, la segunda llave aleatoria de la bóveda': 'encrypted block, the vault\'s random second key',
    '(310 000 iteraciones y sal aleatoria de 16 bytes), cada guardado usa un IV nuevo y el contenido va autenticado con un AAD que incluye el identificador de la bóveda.': '(310,000 iterations and a random 16-byte salt), each save uses a new IV and the content is authenticated with AAD that includes the vault identifier.',
    'Cifrado en cliente + AsyncVault': 'Client-side encryption + AsyncVault',
    'Solo tú puedes leerlo': 'Only you can read it',
    'Cifrado': 'Encryption',
    'Cómo se protege lo que guardas.': 'How what you save is protected.',
    'Cierra la sesión de la bóveda en todas las pestañas.': 'Signs out of the vault in all tabs.',
    'Perfil de la bóveda': 'Vault profile',
    'Nombre visible de la bóveda; la contraseña maestra no se guarda en ningún sitio.': 'Display name of the vault; the master password is not stored anywhere.',
    'Se muestra si olvidas la contraseña maestra. Se guarda sin cifrar.': 'Shown if you forget your master password. Stored unencrypted.',
    'Crear copia de seguridad': 'Create backup',
    'Descarga un JSON con todos tus elementos (contraseñas, notas, tarjetas, contactos, documentos y papelera) <b>en claro</b>. Guárdalo en un lugar seguro y bórralo cuando termines.': 'Downloads a JSON file with all your items (passwords, notes, cards, contacts, documents and trash) <b>in plain text</b>. Keep it in a safe place and delete it when you are done.',
    'Descarga un JSON con todos tus elementos (contraseñas, notas, tarjetas, contactos, documentos y papelera)': 'Download a JSON file with all your items (passwords, notes, cards, contacts, documents and trash)',
    '. Guárdalo en un lugar seguro y bórralo cuando termines.': '. Keep it in a safe place and delete it when you are done.',
    'Exportar JSON': 'Export JSON',
    'Restaurar copia o importar': 'Restore backup or import',
    'Acepta copias de AsyncVault (todos los tipos, carpetas y papelera), listas JSON con campos title, url, username y password, o el CSV de contraseñas de Chrome.': 'Accepts AsyncVault backups (all types, folders and trash), JSON lists with title, url, username and password fields, or Chrome\'s password CSV.',
    'Importar…': 'Import…',
    'Zona de riesgo': 'Danger zone',
    'Borrar todas las contraseñas': 'Delete all passwords',
    'Borrar bóveda': 'Delete vault',
    'Tu bóveda': 'Your vault',
    'Ajustes del generador': 'Generator settings',
    'Longitud': 'Length',
    'Mayúsculas A-Z': 'Uppercase A-Z',
    'Minúsculas a-z': 'Lowercase a-z',
    'Números 0-9': 'Numbers 0-9',
    'Símbolos !@#$': 'Symbols !@#$',
    'Mayúsculas': 'Uppercase',
    'Minúsculas': 'Lowercase',
    'Números': 'Numbers',
    'Símbolos': 'Symbols',
    'Tipos de carácter': 'Character types',
    'Debe haber al menos un tipo de carácter': 'At least one character type is required',
    'Elige al menos un tipo de carácter': 'Choose at least one character type',
    'Contraseña generada': 'Generated password',
    'Contraseña generada y copiada': 'Password generated and copied',
    'Nueva contraseña generada': 'New password generated',
    'Nueva contraseña generada y copiada': 'New password generated and copied',
    'Genera una contraseña primero': 'Generate a password first',
    'Genera una fuerte': 'Generate a strong one',
    'Guardar una': 'Save one',
    'Sugerencias de AsyncVault': 'AsyncVault suggestions',
    'Contraseñas creadas en tu dispositivo con el generador criptográfico del navegador.': 'Passwords created on your device with the browser\'s cryptographic generator.',
    'Se genera en tu dispositivo con el generador criptográfico del navegador y nunca se envía a un servidor.': 'Generated on your device with the browser\'s cryptographic generator and never sent to a server.',
    'Consejo: usa una contraseña distinta para cada sitio. Si una web sufre una filtración, las demás siguen seguras.': 'Tip: use a different password for each site. If one website suffers a leak, the others remain safe.',
    'Longitud': 'Length',
    'Números': 'Numbers',
    'Símbolos': 'Symbols',
    'Minúsculas': 'Lowercase',
    'Mayúsculas': 'Uppercase',
    'Débil': 'Weak',
    'Aceptable': 'Fair',
    'Buena': 'Good',
    'Fuerte': 'Strong',
    'Muy corta': 'Too short',
    'Segura': 'Strong',
    'Seguras': 'Strong',
    'Seguridad': 'Security',
    'Débiles': 'Weak',
    'Débil': 'Weak',
    'Salud de la bóveda': 'Vault health',
    'contraseña que mejorar': 'password to improve',
    'contraseñas que mejorar': 'passwords to improve',
    'Todas tus contraseñas se ven bien.': 'All your passwords look good.',
    'Todas tus contraseñas se ven bien. Sigue así.': 'All your passwords look good. Keep it up.',
    'Todas tus contraseñas se ven bien.': 'All your passwords look good.',
    'Contraseñas débiles y repetidas': 'Weak and reused passwords',
    'Contraseñas débiles': 'Weak passwords',
    'Contraseñas repetidas': 'Reused passwords',
    'Contraseñas débiles o repetidas que conviene mejorar.': 'Weak or reused passwords worth improving.',
    'Cámbialas por otras más largas o generadas por AsyncVault.': 'Replace them with longer ones or ones generated by AsyncVault.',
    'Estas contraseñas se usan en más de un sitio.': 'These passwords are used on more than one site.',
    'Ninguna contraseña débil': 'No weak passwords',
    'Ninguna contraseña repetida': 'No reused passwords',
    'Lo que has usado o guardado últimamente.': 'What you have used or saved recently.',
    'Lo último que has hecho en esta sesión de la bóveda.': 'The latest actions in this vault session.',
    'Aún no hay contraseñas que analizar.': 'No passwords to analyze yet.',
    'Aún no hay': 'No',
    'Aquí aparecerán las claves que uses o guardes estos días.': 'The keys you use or save these days will appear here.',
    'Buen trabajo. Aquí irán apareciendo cuando corresponda.': 'Good job. They will appear here when relevant.',
    'Añade un elemento a esta carpeta o muévelo aquí desde su editor.': 'Add an item to this folder or move one here from its editor.',
    'Añade tu primera contraseña o cualquier otro elemento con el botón de arriba.': 'Add your first password or any other item with the button above.',
    'Añade tu primera contraseña para tenerla siempre a mano.': 'Add your first password to always have it at hand.',
    'Aún no tienes contraseñas guardadas. Puedes usar la sugerida de arriba.': 'You have no saved passwords yet. You can use the suggested one above.',
    'Guarda tu primera contraseña, una nota segura, una tarjeta o cualquier otro elemento.': 'Save your first password, secure note, card or any other item.',
    'Tu bóveda está vacía': 'Your vault is empty',
    'Nada coincide con «{{}}». Prueba con otro término.': 'Nothing matches “{{}}”. Try another term.',
    'Prueba con otro dominio, usuario o nota.': 'Try another domain, username or note.',
    'No hay elementos que coincidan con este filtro.': 'No items match this filter.',
    'No hay credenciales para': 'No credentials for',
    '¿Cómo funciona?': 'How does it work?',
    'Añadir': 'Add',
    'Añadir contraseña': 'Add password',
    'Añadir elemento': 'Add item',
    'Crear bóveda': 'Create vault',
    'Crear mi bóveda': 'Create my vault',
    'Bóveda creada': 'Vault created',
    'Bóveda creada y desbloqueada': 'Vault created and unlocked',
    'Bóveda creada y sincronizada': 'Vault created and synced',
    'Bóveda sincronizada': 'Vault synced',
    'Bóveda borrada': 'Vault deleted',
    'Creando bóveda…': 'Creating vault…',
    'No se pudo crear la bóveda.': 'Could not create the vault.',
    'Guardado en la papelera': 'Moved to trash',
    'Movida a la papelera': 'Moved to trash',
    'Elemento enviado a la papelera': 'Item moved to trash',
    'Eliminado definitivamente': 'Permanently deleted',
    'Restaurado de la papelera': 'Restored from trash',
    'Papelera vaciada': 'Trash emptied',
    '¿Mover a la papelera?': 'Move to trash?',
    'Mover a papelera': 'Move to trash',
    'Mover a la papelera': 'Move to trash',
    '¿Eliminar definitivamente?': 'Delete permanently?',
    'Eliminar definitivamente': 'Delete permanently',
    '¿Vaciar la papelera?': 'Empty the trash?',
    'Vaciar papelera': 'Empty trash',
    'No se pudo eliminar': 'Could not delete',
    'No se pudo restaurar': 'Could not restore',
    'No se pudo vaciar': 'Could not empty the trash',
    'No se pudo eliminar la carpeta': 'Could not delete the folder',
    'No se pudo crear la carpeta': 'Could not create the folder',
    'No se pudo renombrar': 'Could not rename',
    'No se pudo guardar el ajuste': 'Could not save the setting',
    'No se pudo guardar': 'Could not save',
    'No se pudo guardar.': 'Could not save.',
    'No se pudo exportar': 'Could not export',
    'No se pudo importar': 'Could not import',
    'No se pudo copiar': 'Could not copy',
    'No se pudo copiar al portapapeles': 'Could not copy to clipboard',
    'No se pudo leer': 'Could not read',
    'No se pudo leer el elemento': 'Could not read the item',
    'No se pudo leer el archivo.': 'Could not read the file.',
    'No se pudo leer algún archivo.': 'Could not read a file.',
    'No se pudo leer la imagen.': 'Could not read the image.',
    'No se pudo rellenar': 'Could not fill',
    'No se pudo cambiar': 'Could not change',
    'No se pudo acceder a tu bóveda.': 'Could not access your vault.',
    'No se pudo verificar.': 'Could not verify.',
    'No se pudo verificar la integridad.': 'Could not verify integrity.',
    'No se pudo descifrar la bóveda.': 'Could not decrypt the vault.',
    'No se pudo sincronizar': 'Could not sync',
    'No se pudo sincronizar.': 'Could not sync.',
    'No se pudo consultar la nube.': 'Could not check the cloud.',
    'No se pudo conectar con AsyncVault': 'Could not connect to AsyncVault',
    'No se pudo conectar con el servidor de AsyncVault. Revisa tu conexión o la URL.': 'Could not connect to the AsyncVault server. Check your connection or the URL.',
    'No se pudo calcular la huella.': 'Could not compute the hash.',
    'No se pudieron verificar los archivos.': 'Could not verify the files.',
    'No se pudo copiar; selecciónala y cópiala a mano.': 'Could not copy; select it and copy it manually.',
    'No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.': 'Could not connect to the server. Check your connection and try again.',
    'No se pudo verificar el código. Inténtalo de nuevo.': 'Could not verify the code. Try again.',
    'El código venció. Pide uno nuevo.': 'The code has expired. Request a new one.',
    'El código ya fue usado. Pide uno nuevo.': 'The code has already been used. Request a new one.',
    'Demasiados intentos con este código. Pide uno nuevo.': 'Too many attempts with this code. Request a new one.',
    'Código incorrecto, inténtalo de nuevo.': 'Incorrect code, try again.',
    'No disponible': 'Unavailable',
    'Cargando…': 'Loading…',
    'Rellenar en la web': 'Fill on website',
    'Credencial rellenada en la web': 'Credential filled on website',
    'Contraseña enviada a la web': 'Password sent to the website',
    'La pestaña activa': 'the active tab',
    'la pestaña activa': 'the active tab',
    'Abre la web donde quieras iniciar sesión y vuelve a intentarlo.': 'Open the website where you want to sign in and try again.',
    'Abre una web para ver sus credenciales': 'Open a website to see its credentials',
    'Recarga la página para que AsyncVault pueda rellenar el formulario.': 'Reload the page so AsyncVault can fill the form.',
    'No encuentro un formulario de acceso en esta página.': 'I cannot find a login form on this page.',
    'AsyncVault está bloqueado': 'AsyncVault is locked',
    'AsyncVault está bloqueado. Desbloquéalo para continuar.': 'AsyncVault is locked. Unlock it to continue.',
    'Este navegador no expone las contraseñas guardadas.': 'This browser does not expose saved passwords.',
    'No se pudo leer el gestor de contraseñas del navegador.': 'Could not read the browser\'s password manager.',
    'Error interno.': 'Internal error.',
    'Error desconocido': 'Unknown error',
    'AsyncVault no pudo iniciar.': 'AsyncVault could not start.',
    'Tu bóveda se ha bloqueado.': 'Your vault has been locked.',
    'Tu bóveda se ha bloqueado. Vuelve a introducir la contraseña maestra.': 'Your vault has been locked. Enter your master password again.',
    'Tu bóveda está bloqueada. Vuelve a introducir la contraseña maestra para entrar.': 'Your vault is locked. Enter your master password again to get in.',
    'Abre tu bóveda con tu contraseña maestra.': 'Open your vault with your master password.',
    'La bóveda está bloqueada.': 'The vault is locked.',
    'La bóveda se actualizó desde AsyncVault. Introduce tu contraseña maestra.': 'The vault was updated from AsyncVault. Enter your master password.',
    'La bóveda se actualizó desde la nube. Vuelve a introducir tu contraseña maestra.': 'The vault was updated from the cloud. Enter your master password again.',
    'Vuelve a introducir tu contraseña maestra': 'Enter your master password again',
    'Contraseña maestra incorrecta.': 'Incorrect master password.',
    'Escribe tu contraseña maestra.': 'Enter your master password.',
    'Escribe tu contraseña maestra para abrir tu bóveda.': 'Enter your master password to open your vault.',
    'Demasiados intentos. Espera un momento.': 'Too many attempts. Wait a moment.',
    'Demasiados intentos': 'Too many attempts',
    'Sesión iniciada. Crea tu bóveda para sincronizarla con tu cuenta.': 'Signed in. Create your vault to sync it with your account.',
    'Sesión iniciada y bóveda sincronizada': 'Signed in and vault synced',
    'Sesión iniciada, pero no se pudo sincronizar la bóveda': 'Signed in, but the vault could not be synced',
    'Sesión cerrada': 'Signed out',
    'Actualizado': 'Updated',
    'Actualizar contraseña': 'Update password',
    'Actualizar': 'Update',
    'Bóveda actualizada': 'Vault updated',
    'Guardar': 'Save',
    'Guardado': 'Saved',
    'Guardada': 'Saved',
    'No hay nada que copiar': 'Nothing to copy',
    'No hay usuario que copiar': 'No username to copy',
    'Este documento no tiene archivo adjunto': 'This document has no attachment',
    'Este elemento no tiene nada que copiar': 'This item has nothing to copy',
    'Usuario copiado': 'Username copied',
    'Sitio copiado': 'Site copied',
    'Contraseña copiada': 'Password copied',
    'Nota copiada': 'Note copied',
    'Número de tarjeta copiado': 'Card number copied',
    'CVV copiado': 'CVV copied',
    'Contacto copiado': 'Contact copied',
    'Huella copiada': 'Hash copied',
    'Huella copiada al portapapeles.': 'Hash copied to clipboard.',
    'Pega una huella SHA-256 completa (64 caracteres)': 'Paste a full SHA-256 hash (64 characters)',
    'Pega una huella SHA-256 completa (64 caracteres hexadecimales).': 'Paste a full SHA-256 hash (64 hexadecimal characters).',
    'La huella local aún no está calculada.': 'The local hash has not been computed yet.',
    'Comprobando coherencia con integrity.json…': 'Checking consistency with integrity.json…',
    'Leyendo y verificando archivos…': 'Reading and verifying files…',
    'Cerrar sesión': 'Sign out',
  };

  Object.assign(EN, {
    // ---- páginas estáticas ----
    'AsyncVault · Bóveda': 'AsyncVault · Vault',
    'AsyncVault · Bienvenida': 'AsyncVault · Welcome',
    'AsyncVault · Transparencia y privacidad': 'AsyncVault · Transparency & privacy',
    'Cómo protege AsyncVault tus contraseñas y tarjetas: cifrado en tu dispositivo, sello de integridad verificable y límites honestos.': 'How AsyncVault protects your passwords and cards: encryption on your device, a verifiable integrity seal and honest limits.',
    'AsyncVault · inicio': 'AsyncVault · home',
    'Quién ve qué': 'Who sees what',
    'Sellos': 'Seals',
    'Verificar': 'Verify',
    'Límites': 'Limits',
    'Abrir bóveda': 'Open vault',
    'Quién puede ver cada dato': 'Who can see each piece of data',
    'Resumen directo, sin letra pequeña.': 'Straightforward summary, no fine print.',
    'Cómo se protege': 'How it is protected',
    'Lo que hace la extensión, en cuatro ideas.': 'What the extension does, in four ideas.',
    'Sello de integridad de esta copia': 'Integrity seal of this copy',
    'Una huella verificable de los archivos que se cargan en tu navegador.': 'A verifiable fingerprint of the files loaded in your browser.',
    'Versión': 'Version',
    'Archivos': 'Files',
    'Huella SHA-256': 'SHA-256 fingerprint',
    'Huella SHA-256 del paquete': 'SHA-256 fingerprint of the package',
    'calculando…': 'calculating…',
    'Copiar huella': 'Copy fingerprint',
    'Verificar archivos': 'Verify files',
    'Comprobar coherencia': 'Check consistency',
    'Archivos incluidos en el sello': 'Files included in the seal',
    'Comparar con otra huella (p. ej. la publicada)': 'Compare with another fingerprint (e.g. the published one)',
    'Pega aquí una huella SHA-256…': 'Paste a SHA-256 fingerprint here…',
    'Comparar': 'Compare',
    'Cómo puedes comprobarlo': 'How you can check it',
    'No hace falta confiar por fe.': 'No need to take it on faith.',
    'Límites honestos': 'Honest limits',
    'Responsable y contacto': 'Owner and contact',
    'Quién está detrás de AsyncVault y cómo contactar.': 'Who is behind AsyncVault and how to get in touch.',
    'Privacidad por diseño · sin analítica ni rastreadores · huella verificable': 'Privacy by design · no analytics or trackers · verifiable fingerprint',
    'Volver arriba': 'Back to top',
    'Activa JavaScript para calcular la huella de integridad de esta copia; el resto de la página se lee igualmente.': 'Enable JavaScript to compute the integrity fingerprint of this copy; the rest of the page can still be read.',
    'Bienvenido a AsyncVault': 'Welcome to AsyncVault',
    'Solo tú puedes leerla': 'Only you can read it',
    'Crear mi bóveda': 'Create my vault',
    'No disponible': 'Unavailable',
    'No se pudo calcular la huella.': 'Could not compute the fingerprint.',
    'No se pudieron verificar los archivos.': 'Could not verify the files.',
    'No se pudo copiar; selecciónala y cópiala a mano.': 'Could not copy; select it and copy it manually.',

    // ---- contenido / banners ----
    '¿Guardar usuario y contraseña en AsyncVault?': 'Save username and password in AsyncVault?',
    'Ahora no': 'Not now',
    'como': 'as',
    'Contraseña sugerida': 'Suggested password',
    'contraseñas': 'passwords',
    'correo': 'email',
    'Credenciales guardadas para': 'Saved credentials for',
    'Generada en tu dispositivo': 'Generated on your device',
    'Guarda la que uses en este sitio y te la rellenaré la próxima vez.': 'Save the one you use on this site and I will fill it in next time.',
    'Guardado cifrado en tu navegador': 'Stored encrypted in your browser',
    'guardado en tu bóveda': 'stored in your vault',
    'Guardar usuario y contraseña': 'Save username and password',
    'La confirmación tiene otra contraseña: al usarla se reemplaza.': 'The confirmation has a different password: using it replaces the saved one.',
    'Las contraseñas viajan cifradas': 'Passwords travel encrypted',
    'mayúscula': 'uppercase',
    'minúscula': 'lowercase',
    'número': 'number',
    'Política de la página:': 'Page policy:',
    'Se guardará para': 'It will be saved for',
    'Selecciona el correo para rellenar el campo': 'Select the email to fill in the field',
    'Selecciona uno para rellenar el campo': 'Select one to fill in the field',
    'símbolo': 'symbol',
    'sitio': 'site',
    'Sugerencias para tu registro': 'Suggestions for your sign-up',
    'Ya tienes una entrada para': 'You already have an entry for',

    // ---- popup / setup ----
    '¿Eliminar esta contraseña?': 'Delete this password?',
    '¿Eliminar este elemento?': 'Delete this item?',
    '¿No la recuerdas? En el panel de la bóveda puedes ver tu pista de recuperación.': 'Don’t remember it? In the vault panel you can see your recovery hint.',
    '¿Olvidaste tu contraseña maestra?': 'Forgot your master password?',
    '¿Ya tienes cuenta?': 'Already have an account?',
    'activar tu cuenta': 'activate your account',
    'Añade al menos un nombre, un número de documento o un archivo.': 'Add at least a name, a document number or a file.',
    'Caducidad (opcional)': 'Expiry (optional)',
    'Clave provisoria: cámbiala en Ajustes del panel': 'Temporary password: change it in the panel Settings',
    'Claves de recuperación, PIN…': 'Recovery keys, PIN…',
    'Código de verificación': 'Verification code',
    'Confirmar eliminación': 'Confirm deletion',
    'Contraseña débil': 'Weak password',
    'Contraseña maestra de la bóveda': 'Vault master password',
    'Contraseña reutilizada': 'Reused password',
    'Crea tu bóveda': 'Create your vault',
    'Crea tu cuenta': 'Create your account',
    'Crear cuenta nueva': 'Create new account',
    'Cuenta verificada. Elige tu contraseña maestra': 'Account verified. Choose your master password',
    'Editar contraseña': 'Edit password',
    'El año de caducidad debe tener 4 cifras (p. ej. 2028).': 'The expiry year must have 4 digits (e.g. 2028).',
    'El archivo es demasiado grande (máximo 1 MB).': 'The file is too large (maximum 1 MB).',
    'El correo no parece válido.': 'The email does not look valid.',
    'El CVV debe tener 3 o 4 dígitos.': 'The CVV must have 3 or 4 digits.',
    'El dominio no parece válido (p. ej. google.com).': 'The domain does not look valid (e.g. google.com).',
    'El mes de caducidad debe estar entre 01 y 12.': 'The expiry month must be between 01 and 12.',
    'El número de tarjeta debe tener entre 12 y 19 dígitos.': 'The card number must have between 12 and 19 digits.',
    'El sitio web no parece una URL válida.': 'The website does not look like a valid URL.',
    'Elige una contraseña maestra': 'Choose a master password',
    'Enviando código…': 'Sending code…',
    'Es la llave de todas las demás. Elígela larga y que solo tú conozcas.': 'It is the key to all the others. Make it long and known only to you.',
    'Esa contraseña es demasiado fácil de adivinar. Prueba con varias palabras o una frase larga.': 'That password is too easy to guess. Try several words or a long phrase.',
    'Escribe el contenido de la nota segura.': 'Write the contents of the secure note.',
    'Escribe el correo de tu cuenta y te enviaremos una clave provisoria para entrar. Tu contraseña maestra de la bóveda no cambia.': 'Enter your account email and we will send you a temporary password to sign in. Your vault master password does not change.',
    'Escribe la contraseña de tu cuenta.': 'Enter your account password.',
    'Ese correo no parece válido.': 'That email does not look valid.',
    'Indica al menos un nombre, correo o teléfono del contacto.': 'Enter at least a contact name, email or phone number.',
    'Indica el ID de la credencial de la passkey.': 'Enter the passkey credential ID.',
    'Indica el sitio o dominio de la passkey.': 'Enter the passkey site or domain.',
    'Inicia sesión en la bóveda para sincronizar': 'Sign in to the vault to sync',
    'Inicia sesión y accede desde cualquier dispositivo': 'Sign in and access from any device',
    'La contraseña de la cuenta debe tener al menos 8 caracteres.': 'The account password must have at least 8 characters.',
    'La contraseña maestra no se guarda ni se envía a ningún servidor. Ni el desarrollador puede abrir tu bóveda sin ella.': 'The master password is not stored or sent to any server. Not even the developer can open your vault without it.',
    'La contraseña no puede estar vacía.': 'The password cannot be empty.',
    'Las contraseñas no coinciden.': 'Passwords do not match.',
    'Los cambios se guardan cifrados al instante.': 'Changes are saved encrypted instantly.',
    'Mínimo 10 caracteres': 'Minimum 10 characters',
    'Mínimo 8 caracteres': 'Minimum 8 characters',
    'No es la contraseña maestra': 'Not the master password',
    'No es la contraseña maestra de la bóveda; esa se elige en el siguiente paso.': 'This is not the vault master password; that one is chosen in the next step.',
    'No se pudo crear la cuenta.': 'Could not create the account.',
    'No se pudo enviar la clave provisoria.': 'Could not send the temporary password.',
    'No se pudo iniciar sesión.': 'Could not sign in.',
    'No se pudo reenviar el código.': 'Could not resend the code.',
    'Nombre, correo, teléfono, empresa…': 'Name, email, phone, company…',
    'Número de documento y archivo (máx. 1 MB).': 'Document number and file (max. 1 MB).',
    'Número, titular, caducidad y CVV.': 'Number, holder, expiry and CVV.',
    'Obligatorio': 'Required',
    'Pon al menos un nombre o un sitio web.': 'Enter at least a name or a website.',
    'Preguntas de seguridad, PIN, observaciones…': 'Security questions, PIN, notes…',
    'Recupera tu cuenta': 'Recover your account',
    'Se cifra con tu contraseña maestra en tu dispositivo antes de enviarla a tu cuenta.': 'It is encrypted with your master password on your device before being sent to your account.',
    'Se guarda cifrada': 'Stored encrypted',
    'Se guarda sin cifrar y se muestra si olvidas la contraseña.': 'Stored unencrypted and shown if you forget the password.',
    'Se moverá a la papelera durante 30 días.': 'It will be moved to the trash for 30 days.',
    'Si ya usabas AsyncVault, inicia sesión y recupera tu bóveda cifrada desde tu cuenta AsyncVault. Si empiezas de cero, crea una cuenta nueva.': 'If you already used AsyncVault, sign in and recover your encrypted vault from your AsyncVault account. If you are starting from scratch, create a new account.',
    'Sitio, usuario e ID de la credencial.': 'Site, username and credential ID.',
    'Solo tú puedes leer tus datos: tu contraseña maestra no se envía y la bóveda viaja cifrada.': 'Only you can read your data: your master password is never sent and the vault travels encrypted.',
    'Tarjeta del banco': 'Bank card',
    'Te enviaremos un código de 6 dígitos al correo': 'We will email you a 6-digit code',
    'Te enviaremos un código de 6 dígitos al correo para verificarlo. La contraseña de la cuenta es distinta de la contraseña maestra que abrirá tu bóveda.': 'We will email you a 6-digit code to verify it. The account password is different from the master password that will open your vault.',
    'terminar de iniciar sesión': 'finish signing in',
    'Texto libre cifrado: notas, PIN, claves…': 'Encrypted free text: notes, PINs, keys…',
    'Título': 'Title',
    'Todo se cifra con AES-256-GCM en tu dispositivo antes de enviarse a tu cuenta: ni el servidor ni el desarrollador pueden leer tus claves o tarjetas.': 'Everything is encrypted with AES-256-GCM on your device before being sent to your account: neither the server nor the developer can read your keys or cards.',
    'Tu nombre': 'Your name',
    'Tus contraseñas se cifran en tu dispositivo y se guardan únicamente en tu cuenta AsyncVault a través de su API. La contraseña maestra nunca sale de aquí ni se puede recuperar.': 'Your passwords are encrypted on your device and stored only in your AsyncVault account through its API. The master password never leaves here and cannot be recovered.',
    'Una última vez para asegurarnos de que no hay erratas. Si la olvidas, no podremos recuperar tu bóveda.': 'One last time to make sure there are no typos. If you forget it, we will not be able to recover your vault.',
    'Usa al menos 10 caracteres.': 'Use at least 10 characters.',
    'Usa la contraseña de tu cuenta (no la maestra). Si aún no tienes cuenta, vuelve y elige «Crear cuenta nueva».': 'Use your account password (not the master password). If you do not have an account yet, go back and choose “Create new account”.',
    'Usuario, contraseña y web. Se rellena sola.': 'Username, password and website. Filled in automatically.',
    'Ya tengo cuenta': 'I already have an account',

    // ---- panel ----
    '¿Borrar toda la bóveda?': 'Delete the entire vault?',
    '¿Olvidaste tu contraseña de la cuenta?': 'Forgot your account password?',
    'Abre DevTools → Red': 'Open DevTools → Network',
    'activa el bloqueo automático y usa «Mantener sesión» solo en un equipo de confianza.': 'enable auto-lock and use “Keep me signed in” only on a trusted computer.',
    'Agrupa claves, notas, tarjetas y demás elementos por tema.': 'Group keys, notes, cards and other items by topic.',
    'Agrupa tus claves, notas, tarjetas… por tema.': 'Group your keys, notes, cards… by topic.',
    'al desbloquear o guardar: no sale ningún dato en claro; con la sincronización activa solo viaja el bloque cifrado.': 'when unlocking or saving: no data leaves in plain text; with sync active only the encrypted block travels.',
    'Algún archivo cambió respecto a integrity.json. Reinstala la extensión desde una copia oficial.': 'Some file changed compared to integrity.json. Reinstall the extension from an official copy.',
    'Analítica, anuncios, rastreo': 'Analytics, ads, tracking',
    'Asyncode Hub orquesta las APIs y guarda la bóveda cifrada en su propia base de datos. La contraseña maestra nunca se envía.': 'Asyncode Hub orchestrates the APIs and stores the encrypted vault in its own database. The master password is never sent.',
    'Banco, teléfono de atención…': 'Bank, support phone…',
    'Borrar todo': 'Delete everything',
    'Buenas prácticas:': 'Best practices:',
    'Categorías': 'Categories',
    'Clave provisoria actual': 'Current temporary password',
    'Clave provisoria: cámbiala en Ajustes → Sincronización': 'Temporary password: change it in Settings → Sync',
    'Clave pública': 'Public key',
    'Código de verificación de 6 dígitos': '6-digit verification code',
    'Código legible:': 'Readable code:',
    'Cómo puedes comprobarlo': 'How you can check it',
    'Comparar con otra huella SHA-256…': 'Compare with another SHA-256 fingerprint…',
    'Contraseña de la cuenta (mín. 8)': 'Account password (min. 8)',
    'Contraseña de la cuenta (no la maestra)': 'Account password (not the master password)',
    'Contraseña de la cuenta actualizada': 'Account password updated',
    'Contraseña sugerida:': 'Suggested password:',
    'Contraseña, passkey, nota, tarjeta, contacto o documento': 'Password, passkey, note, card, contact or document',
    'Contraseñas, tarjetas, notas seguras, contactos, passkeys, documentos, carpetas y la papelera se cifran con': 'Passwords, cards, secure notes, contacts, passkeys, documents, folders and the trash are encrypted with',
    'Copia exportada': 'Exported backup',
    'Crea una contraseña fuerte al instante': 'Create a strong password instantly',
    'Inicia sesión o crea tu cuenta AsyncVault para acceder a tu bóveda cifrada desde cualquier dispositivo. Te enviaremos un código de 6 dígitos al correo para verificarlo. Usa una contraseña de cuenta distinta de la maestra.': 'Sign in or create your AsyncVault account to access your encrypted vault from any device. We will email you a 6-digit code to verify it. Use an account password different from the master password.',
    'Crear cuenta': 'Create account',
    'Credencial de llave de acceso: sitio, usuario e ID de la credencial.': 'Passkey credential: site, username and credential ID.',
    'Cuando rellenes o guardes contraseñas verás aquí lo más reciente.': 'When you fill or save passwords you will see the latest activity here.',
    'Cuenta': 'Account',
    'Cuenta AsyncVault': 'AsyncVault account',
    'dentro de la bóveda.': 'inside the vault.',
    'desconecta la red y desbloquea; verás, copiarás y rellenarás tus datos sin ninguna petición.': 'disconnect the network and unlock; you will view, copy and fill in your data without any requests.',
    'día': 'day',
    'días': 'days',
    'Dispositivo donde se creó, observaciones…': 'Device where it was created, notes…',
    'documento': 'document',
    'elemento': 'item',
    'elementos': 'items',
    'elementos guardados': 'saved items',
    'Entra en una web con inicio de sesión y pulsa en el campo de usuario o contraseña: AsyncVault te dice qué contraseña tienes guardada para ese sitio y la rellena por ti.': 'Go to a website with a login and click the username or password field: AsyncVault tells you which password you have saved for that site and fills it in for you.',
    'Entraste con la clave provisoria enviada a tu correo. Cámbiala por una contraseña propia de la cuenta. Esto no modifica tu contraseña maestra, que sigue siendo la llave de tu bóveda.': 'You signed in with the temporary password sent to your email. Change it for your own account password. This does not change your master password, which remains the key to your vault.',
    'Enviamos un código de 6 dígitos a': 'We sent a 6-digit code to',
    'Enviamos una clave provisoria a tu correo': 'We sent a temporary password to your email',
    'error': 'error',
    'Es la llave de todas las demás. Elígela larga y que solo tú conozcas: no hay forma de recuperarla.': 'It is the key to all the others. Make it long and known only to you: there is no way to recover it.',
    'Esa contraseña maestra es demasiado fácil de adivinar. Prueba con varias palabras o una frase larga.': 'That master password is too easy to guess. Try several words or a long phrase.',
    'Escribe aquí tu nota segura. Se guarda cifrada.': 'Write your secure note here. It is stored encrypted.',
    'Escribe el correo de tu cuenta para recuperarla': 'Enter your account email to recover it',
    'Escribe el correo de tu cuenta y te enviaremos una clave provisoria para iniciar sesión. La contraseña maestra de tu bóveda no cambia: sigue siendo solo tuya y se pide después de entrar.': 'Enter your account email and we will send you a temporary password to sign in. Your vault master password does not change: it is still only yours and is requested after signing in.',
    'Escribe el correo de tu cuenta.': 'Enter your account email.',
    'Escribe el correo y la contraseña de la cuenta': 'Enter the account email and password',
    'Escribe tu clave actual': 'Enter your current password',
    'Escribe un correo válido.': 'Enter a valid email.',
    'Escribe un valor.': 'Enter a value.',
    'Esta copia no incluye integrity.json.': 'This copy does not include integrity.json.',
    'Generar una fuerte': 'Generate a strong one',
    'Guarda contraseñas, passkeys, notas seguras, tarjetas, contactos y documentos. Los elementos que elimines quedan en la papelera 30 días.': 'Store passwords, passkeys, secure notes, cards, contacts and documents. Items you delete stay in the trash for 30 days.',
    'Guarda tus credenciales, rellénalas con un clic y comprueba al instante qué contraseña usas en cada sitio.': 'Store your credentials, fill them in with one click and instantly check which password you use on each site.',
    'guárdala en un lugar seguro y bórrala cuando termines.': 'keep it in a safe place and delete it when you are done.',
    'ID de la credencial': 'Credential ID',
    'Identificador de la passkey (obligatorio)': 'Passkey identifier (required)',
    'Inicia sesión en AsyncVault': 'Sign in to AsyncVault',
    'iniciar sesión': 'sign in',
    'integrity.json no está disponible o no tiene lista de archivos.': 'integrity.json is not available or has no file list.',
    'Introduce tu contraseña maestra para ver y gestionar tus contraseñas.': 'Enter your master password to view and manage your passwords.',
    'La contraseña de la cuenta debe tener al menos 8 caracteres': 'The account password must have at least 8 characters',
    'La copia JSON exportada va en claro:': 'The exported JSON backup is in plain text:',
    'la extensión se distribuye sin ofuscar y no carga código remoto; puedes revisar sus archivos.': 'the extension is distributed unobfuscated and loads no remote code; you can review its files.',
    'La huella se recalcula aquí mismo leyendo los archivos de esta copia instalada (SHA-256 sobre': 'The hash is recomputed right here by reading the files of this installed copy (SHA-256 over',
    'La nueva contraseña de la cuenta debe tener al menos 8 caracteres': 'The new account password must have at least 8 characters',
    'La nueva contraseña debe ser distinta de la actual': 'The new password must be different from the current one',
    'La papelera está vacía': 'The trash is empty',
    'La pista se guarda sin cifrar': 'The hint is stored unencrypted',
    'La URL del servidor no es válida': 'The server URL is not valid',
    'Límites: si olvidas la contraseña maestra no hay recuperación; la pista se guarda sin cifrar; una copia exportada va en claro; y un dispositivo desbloqueado o comprometido puede ver lo que muestra. Más detalles en': 'Limits: if you forget your master password there is no recovery; the hint is stored unencrypted; an exported backup is in plain text; and an unlocked or compromised device can see what it shows. More details in',
    'Mientras la bóveda está desbloqueada puedes ver tus datos. Al bloquearla, la clave de descifrado sale de memoria. La copia de trabajo vive solo en la memoria de sesión del navegador (': 'While the vault is unlocked you can see your data. When you lock it, the decryption key leaves memory. The working copy lives only in the browser\'s session memory (',
    'Modo desarrollo: tu clave provisoria es': 'Development mode: your temporary password is',
    'Modo desarrollo: tu código es': 'Development mode: your code is',
    'Nada. No hay telemetría ni peticiones a dominios de terceros; las fuentes, iconos y estilos van incluidos dentro de la extensión.': 'Nothing. There is no telemetry and no requests to third-party domains; fonts, icons and styles are bundled inside the extension.',
    'Ni el desarrollador ni nadie puede descifrar la bóveda.': 'Neither the developer nor anyone else can decrypt the vault.',
    'Ni el servidor ni el desarrollador pueden leer tu bóveda: el cifrado y tu contraseña maestra se quedan en tu dispositivo.': 'Neither the server nor the developer can read your vault: encryption and your master password stay on your device.',
    'Ni el servidor ni el desarrollador pueden leerla': 'Neither the server nor the developer can read it',
    'ni en una versión modificada de AsyncVault.': 'or in a modified version of AsyncVault.',
    'Ninguna extensión protege datos en un equipo infectado': 'No extension protects data on an infected computer',
    'No coincide con integrity.json': 'Does not match integrity.json',
    'Tu contraseña maestra no se escribe en disco ni se envía al servidor. La bóveda se trae cifrada desde la API y solo se descifra en memoria mientras está desbloqueada; no se guarda ninguna copia de la bóveda en el dispositivo. Si activas': 'Your master password is never written to disk or sent to the server. The vault is fetched encrypted from the API and only decrypted in memory while unlocked; no copy of the vault is stored on the device. If you enable',
    'No se pudo cambiar la contraseña': 'Could not change the password',
    'No se pudo enviar la clave provisoria': 'Could not send the temporary password',
    'No se pudo guardar el servidor': 'Could not save the server',
    'no se pudo leer integrity.json': 'could not read integrity.json',
    'No se pudo leer integrity.json.': 'Could not read integrity.json.',
    'No se pudo reenviar el código': 'Could not resend the code',
    'Nombre, correo, teléfono, dirección y empresa.': 'Name, email, phone, address and company.',
    'Nueva contraseña de la cuenta (mín. 8)': 'New account password (min. 8)',
    'Número de documento o pasaporte y archivo adjunto (máx. 1 MB).': 'Document or passport number and attachment (max. 1 MB).',
    'Número, titular, caducidad y CVV de una tarjeta.': 'Card number, holder, expiry and CVV.',
    'nunca': 'never',
    'passkey': 'passkey',
    'Permisos acotados:': 'Scoped permissions:',
    'Personaliza cómo protege AsyncVault tu bóveda.': 'Customize how AsyncVault protects your vault.',
    'Pon al menos un nombre o un sitio web.': 'Enter at least a name or a website.',
    'puede exponer lo que se muestra en pantalla. Bloquea la bóveda al terminar.': 'can expose what is shown on screen. Lock the vault when you finish.',
    'Qué ve cada parte': 'What each party sees',
    'Quien administra el servicio': 'Whoever runs the service',
    'Quién puede ver tus claves y tarjetas, qué recibe el servidor y cómo comprobarlo tú.': 'Who can see your keys and cards, what the server receives and how you can check it yourself.',
    'Reenviar código': 'Resend code',
    'ruta + NUL + tamaño + NUL + contenido': 'path + NUL + size + NUL + content',
    'Se eliminará la bóveda cifrada de tu cuenta AsyncVault y se borrará de la sesión en este dispositivo. Si no tienes una copia, no hay vuelta atrás.': 'The encrypted vault will be deleted from your AsyncVault account and cleared from the session on this device. If you do not have a backup, there is no going back.',
    'Servidor': 'Server',
    'Servidor AsyncVault': 'AsyncVault server',
    'Servidor configurado': 'Server configured',
    'Servidor desactivado': 'Server disabled',
    'Si el correo tiene una cuenta, enviamos una clave provisoria.': 'If the email has an account, we will send a temporary password.',
    'Si olvidas la contraseña maestra no hay recuperación posible.': 'If you forget your master password there is no possible recovery.',
    'AsyncVault guarda la bóveda cifrada a través de la API de tu cuenta. El servidor custodia también una segunda llave aleatoria por bóveda que se combina con la derivada de tu contraseña maestra en tu dispositivo; sin la maestra, ni el servidor ni el desarrollador pueden leer tus contraseñas, tarjetas o notas.': 'AsyncVault stores the encrypted vault through your account\'s API. The server also holds a random second key per vault that is combined on your device with the one derived from your master password; without the master password, neither the server nor the developer can read your passwords, cards or notes.',
    'Solo las contraseñas se pueden copiar con este botón': 'Only passwords can be copied with this button',
    'Solo si sincronizas': 'Only if you sync',
    'Solo tú.': 'Only you.',
    'solo verás': 'you will only see',
    'Tarjeta del banco, Visa personal…': 'Bank card, personal Visa…',
    'Te enviamos un código de 6 dígitos a tu correo': 'We sent a 6-digit code to your email',
    'Te enviaremos un código de 6 dígitos al correo para verificarlo. Después eliges la contraseña maestra de tu bóveda.': 'We will email you a 6-digit code to verify it. Then you choose your vault master password.',
    'Te reenviamos el código': 'We resent the code',
    'terminar de crear tu cuenta': 'finish creating your account',
    'Texto libre cifrado: notas, claves de recuperación, PIN…': 'Encrypted free text: notes, recovery keys, PIN…',
    'Todo se cifra con AES-256-GCM en tu dispositivo antes de enviarse a tu cuenta AsyncVault. La contraseña maestra no se guarda ni se envía al servidor, y no hay analítica, anuncios ni rastreadores de terceros.': 'Everything is encrypted with AES-256-GCM on your device before being sent to your AsyncVault account. The master password is not stored or sent to the server, and there is no analytics, ads or third-party trackers.',
    'Tu bóveda empieza aquí': 'Your vault starts here',
    'Tu contraseña maestra nunca viaja': 'Your master password never travels',
    'Tu cuenta': 'Your account',
    'Tu dispositivo': 'Your device',
    'Tú tienes el control': 'You are in control',
    'Tus cambios se sincronizan automáticamente con tus otros dispositivos.': 'Your changes sync automatically with your other devices.',
    'Tus claves y tarjetas son solo tuyas.': 'Your keys and cards are yours alone.',
    'Última vez': 'Last used',
    'Un dispositivo desbloqueado o comprometido': 'An unlocked or compromised device',
    'Una contraseña distinta para cada web. Y todas bajo una sola llave.': 'A different password for every website. And all under a single key.',
    'Una última vez para asegurarnos de que no hay erratas. Tu contraseña maestra no se guarda ni se envía a ningún servidor.': 'One last time to make sure there are no typos. Your master password is not stored or sent to any server.',
    'Único lugar donde se descifra': 'The only place where it is decrypted',
    'Usa ahora una contraseña de cuenta distinta de la maestra.': 'Now use an account password different from the master password.',
    'Usuario, contraseña y sitio web. Se rellena sola en las webs.': 'Username, password and website. Filled in automatically on websites.',
    'Verifica tu correo': 'Verify your email',
    'y se muestra en la pantalla de bloqueo: no escribas en ella datos sensibles.': 'and is shown on the lock screen: do not write sensitive data in it.',

    // ---- vault / util / cloud / code-verify / privacy ----
    'Añade al menos un título, un archivo o un número de documento.': 'Add at least a title, a file or a document number.',
    'bienvenido': 'welcome',
    'contraseña': 'password',
    'Configura la URL del servidor de AsyncVault.': 'Configure the AsyncVault server URL.',
    'El archivo adjunto no es válido.': 'The attachment is not valid.',
    'El archivo no es un JSON válido.': 'The file is not valid JSON.',
    'El documento es demasiado grande (máximo 1 MB).': 'The document is too large (maximum 1 MB).',
    'Esa carpeta no existe.': 'That folder does not exist.',
    'Escribe el nombre de la carpeta.': 'Enter the folder name.',
    'Escribe un nombre para la carpeta.': 'Enter a name for the folder.',
    'españa': 'Spain',
    'Formato no reconocido: se esperaba una lista de entradas o { "entries": [...] }.': 'Unrecognized format: expected a list of entries or { "entries": [...] }.',
    'Inicia sesión en AsyncVault para sincronizar.': 'Sign in to AsyncVault to sync.',
    'La bóveda ya está configurada.': 'The vault is already set up.',
    'La contraseña maestra debe tener al menos 10 caracteres.': 'The master password must have at least 10 characters.',
    'La nube no está disponible.': 'The cloud is not available.',
    'No hay bóveda configurada.': 'No vault configured.',
    'No hay bóveda que sincronizar.': 'No vault to sync.',
    'No hay datos de bóveda.': 'No vault data.',
    'Otra': 'Other',
    'passkeys': 'passkeys',
    'Todavía no hay ninguna bóveda configurada.': 'No vault is configured yet.',
    'usuario': 'username',
    'Ya existe una carpeta con ese nombre.': 'A folder with that name already exists.',
    'ayer': 'yesterday',
    'hace un momento': 'a moment ago',
    'La imagen es demasiado grande (máx. 48 KB).': 'The image is too large (max. 48 KB).',
    'Configura la URL del servidor de AsyncVault en Ajustes.': 'Configure the AsyncVault server URL in Settings.',
    'Inicia sesión para sincronizar con AsyncVault.': 'Sign in to sync with AsyncVault.',
    'Escribe el código de 6 dígitos que llegó a tu correo.': 'Enter the 6-digit code sent to your email.',
    'Código incorrecto, inténtalo de nuevo.': 'Incorrect code, try again.',
    'El código venció. Pide uno nuevo.': 'The code expired. Request a new one.',
    'El código ya fue usado. Pide uno nuevo.': 'The code has already been used. Request a new one.',
    'Demasiados intentos con este código. Pide uno nuevo.': 'Too many attempts with this code. Request a new one.',
    'No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.': 'Could not connect to the server. Check your connection and try again.',
    'No se pudo verificar el código. Inténtalo de nuevo.': 'Could not verify the code. Try again.',
    'Confirmar': 'Confirm',
    '✓ Coincide con integrity.json publicado en esta copia.': '✓ Matches the integrity.json published for this copy.',
    '✓ Coincide: esta copia es idéntica a la huella indicada.': '✓ Matches: this copy is identical to the given fingerprint.',
    '✓ Todos los archivos coinciden con la huella mostrada y con la publicada.': '✓ All files match the displayed and published fingerprint.',
    '✗ No coincide con integrity.json: algún archivo cambió después de generar el sello.': '✗ Does not match integrity.json: some file changed after the seal was generated.',
    '✗ Se detectaron cambios en los archivos respecto a la huella. Vuelve a calcularla.': '✗ Changes were detected in the files compared to the fingerprint. Recompute it.',
    'Huella calculada en este navegador a partir de los archivos instalados.': 'Fingerprint computed in this browser from the installed files.',
    'Claves de recuperación, PIN del móvil…': 'Recovery keys, mobile PIN…',
    'Cómo protegemos tus claves, tarjetas y notas: solo tú puedes leerlas.': 'How we protect your keys, cards and notes: only you can read them.',
    'Contraseña maestra de tu bóveda': 'Your vault master password',
    'Elige tu contraseña maestra': 'Choose your master password',
    'Sin claves para este sitio ·': 'No keys for this site ·',
    'Sincronización activa': 'Sync active',
    'API AsyncVault activa': 'AsyncVault API active',
    'Sin sesión de cuenta': 'No account session',
    'Sincronización AsyncVault': 'AsyncVault sync',
    'Passkeys': 'Passkeys',
    'Passkey de google.com': 'Passkey for google.com',
    'Requieren atención': 'Need attention',
    'caracteres': 'characters',
    'PBKDF2 · 310 000 iteraciones': 'PBKDF2 + HKDF · 2 keys',
    'PBKDF2-SHA256 · 310 000 iteraciones': 'PBKDF2-SHA256 + HKDF · 2 keys',
    'PBKDF2-SHA256 · 310 000': 'PBKDF2-SHA256 + HKDF · 2 keys',
    'PBKDF2 · 310 000': 'PBKDF2 + HKDF · 2 keys',
    'El servidor solo ve datos cifrados': 'The server only sees encrypted data',
    'Si ya usabas AsyncVault, inicia sesión con tu correo y la contraseña de tu cuenta. Te enviaremos un código de 6 dígitos al correo y, cuando confirmes el acceso, te pediremos tu contraseña maestra para abrir tu bóveda cifrada. Si empiezas de cero, crea una cuenta nueva: te enviaremos un código de 6 dígitos al correo para verificarla.': 'If you already used AsyncVault, sign in with your email and your account password. We will email you a 6-digit code and, once you confirm access, we will ask for your master password to open your encrypted vault. If you are starting from scratch, create a new account: we will email you a 6-digit code to verify it.',
    'Accede a tu bóveda cifrada desde cualquier dispositivo. Te enviaremos un código de 6 dígitos al correo para confirmar el acceso. Cuando lo verifiques, te pediremos tu contraseña maestra para abrir la bóveda; nunca se envía al servidor.': 'Access your encrypted vault from any device. We will email you a 6-digit code to confirm access. Once you verify it, we will ask for your master password to open the vault; it is never sent to the server.',
    'Tu cuenta está confirmada. Escribe tu contraseña maestra para descifrar tu bóveda en este dispositivo.': 'Your account is confirmed. Enter your master password to decrypt your vault on this device.',
    'Accede a tu bóveda cifrada desde cualquier dispositivo. Te enviaremos un código de 6 dígitos al correo para confirmar el acceso. Cuando lo verifiques, te pediremos la contraseña maestra para abrir tu bóveda; nunca se envía al servidor.': 'Access your encrypted vault from any device. We will email you a 6-digit code to confirm access. Once you verify it, we will ask for the master password to open your vault; it is never sent to the server.',
    'Después del código de 6 dígitos te pediremos la contraseña maestra de la bóveda.': 'After the 6-digit code we will ask for your vault master password.',
    'Cuenta confirmada. Escribe tu contraseña maestra para abrir tu bóveda.': 'Account confirmed. Enter your master password to open your vault.',
    'Dominios sugeridos': 'Suggested domains',
    'Idioma de la interfaz': 'Interface language',
    'Elige el idioma de AsyncVault. Se aplica a todas sus vistas en este navegador.': 'Choose the AsyncVault language. It applies to all views in this browser.',
    'Página de transparencia': 'Transparency page',
    'AsyncVault cifra todo en tu dispositivo antes de enviarlo a tu cuenta AsyncVault. Tu contraseña maestra no se envía ni se guarda en ningún servidor: sin ella, la bóveda es un bloque de datos ilegible para cualquier persona, incluido el desarrollador.': 'AsyncVault encrypts everything on your device before sending it to your AsyncVault account. Your master password is never sent to or stored on any server: without it, the vault is an unreadable block of data for anyone, including the developer.',
    'Datos siempre desde la API': 'Data always from the API',
    'Siempre (API de tu cuenta)': 'Always (your account API)',
    'La bóveda vive en tu cuenta AsyncVault y se consulta a través de su API, por lo que necesitas conexión para abrirla o guardar cambios. Puedes bloquearla cuando quieras, ajustar el bloqueo automático, exportar una copia solo cuando lo pidas y borrar la bóveda (y su copia en el servidor) desde Ajustes. El relleno en webs solo se envía a la pestaña activa cuando tú lo pides.': 'The vault lives in your AsyncVault account and is accessed through its API, so you need a connection to unlock it or save changes. You can lock it whenever you want, adjust auto-lock, export a backup only when you ask and delete the vault (and its copy on the server) from Settings. Web autofill is only sent to the active tab when you ask for it.',
    'Sello de integridad': 'Integrity seal',
    'Verificar de nuevo': 'Verify again',
    ', ordenados por ruta) y se compara con': ', sorted by path) and compared with',
    '. Es un sello de integridad, no una firma digital: si alguien modificara un archivo, el rastro dejaría de coincidir.': '. It is an integrity seal, not a digital signature: if someone modified a file, the trace would no longer match.',
    ', solo quedan en el almacenamiento local de este dispositivo la sesión de tu cuenta y la clave final de la sesión (nunca la bóveda), y se borran al pulsar': ', only your account session and the final session key (never the vault) remain in this device\'s local storage, and they are erased when you press',
    ', al desactivar la opción o al cerrar sesión. Úsalo solo en equipos de confianza.': ', when you turn the option off or sign out. Use it only on trusted computers.',
    'y metadatos mínimos (sal, verificador, pista opcional, nombre, contador y fechas). No recibe tu contraseña maestra ni tus claves, tarjetas o documentos en claro; sin tu maestra, quien administre la base de datos vería texto cifrado y la segunda llave, que por sí sola no descifra nada.': 'and minimal metadata (salt, verifier, optional hint, name, counter and dates). It does not receive your master password or your keys, cards or documents in plain text; without your master password, whoever administers the database would see encrypted text and the second key, which on its own cannot decrypt anything.',
    'Sin bóveda en disco:': 'No vault on disk:',
    'la bóveda cifrada se trae de la API y solo vive en la memoria de sesión mientras el navegador está abierto; en disco únicamente quedan la sesión de tu cuenta y la clave final de la sesión si activas «Mantener sesión»; si no, nada.': 'the encrypted vault is fetched from the API and only lives in session memory while the browser is open; on disk only your account session and the final session key remain if you enable “Keep me signed in”; otherwise nothing.',
    'al desbloquear o guardar: no sale ningún dato en claro; solo viaja el bloque cifrado.': 'when unlocking or saving: no data leaves in plain text; only the encrypted block travels.',
    ', segunda llave aleatoria de la bóveda (server_key, que solo se entrega a una sesión autenticada), sal, verificador, pista opcional, nombre de la bóveda, contador y fechas. Además, los datos de tu cuenta: correo, nombre y hash bcrypt de la contraseña de cuenta (distinta de la maestra). Nunca tus claves, tarjetas ni documentos en claro.': ', the vault\'s random second key (server_key, only returned to an authenticated session), salt, verifier, optional hint, vault name, counter and dates. Plus your account data: email, name and bcrypt hash of the account password (different from the master password). Never your keys, cards or documents in plain text.',
    'Como mucho, lo mismo que hay en la base de datos: un bloque cifrado, la segunda llave aleatoria y metadatos. No tiene tu contraseña maestra y la segunda llave por sí sola no descifra la bóveda. Instala siempre la versión oficial: una extensión modificada o una actualización con permisos nuevos podría hacer otra cosa.': 'At most the same as what is in the database: an encrypted block, the random second key and metadata. They do not have your master password and the second key alone does not decrypt the vault. Always install the official version: a modified extension or an update with new permissions could do something else.',
    '(opcional)': '(optional)',
    '(opcional, máx. 1 MB)': '(optional, max. 1 MB)',
    'DNI, Pasaporte, Seguro…': 'ID card, Passport, Insurance…',
    'DNI, Pasaporte…': 'ID card, Passport…',
    '¿Quién puede ver mis claves y tarjetas?': 'Who can see my keys and cards?',
    '¿Otro dispositivo? Inicia sesión en AsyncVault': 'Another device? Sign in to AsyncVault',
    'Eliminar contraseña': 'Delete password',
    'Eliminar elemento': 'Delete item',
    'Sincronizar': 'Sync',
    'Las contraseñas viajan cifradas': 'Passwords travel encrypted',
    'Selecciona el correo para rellenar el campo': 'Select the email to fill the field',
    'Generada en tu dispositivo': 'Generated on your device',
    'Correos guardados': 'Saved emails',
    'Credenciales guardadas': 'Saved credentials',
    'PBKDF2 + HKDF · 2 llaves': 'PBKDF2 + HKDF · 2 keys',
    'PBKDF2-SHA256 + HKDF · 2 llaves': 'PBKDF2-SHA256 + HKDF · 2 keys',
    'Ni el servidor ni el desarrollador pueden leer tu bóveda: tu contraseña maestra y la clave combinada se quedan en tu dispositivo.': 'Neither the server nor the developer can read your vault: your master password and the combined key stay on your device.',
    'AsyncVault cifra todo en tu dispositivo antes de enviarlo a tu cuenta AsyncVault. Tu contraseña maestra no se envía ni se guarda en ningún servidor: aquí se combina con una segunda llave aleatoria que custodia el servidor y, sin tu maestra, ni siquiera esa llave permite leer la bóveda, incluido el desarrollador.': 'AsyncVault encrypts everything on your device before sending it to your AsyncVault account. Your master password is never sent to or stored on any server: here it is combined with a random second key held by the server and, without your master password, not even that key can read the vault, including the developer.',
    'La segunda llave no sustituye a tu contraseña maestra:': 'The second key does not replace your master password:',
    'si alguien conoce tu maestra y además accede a tu cuenta o a la base de datos, podría descifrar la bóveda. Dos cuentas con la misma maestra usan llaves y cifrados distintos.': 'if someone knows your master password and also accesses your account or the database, they could decrypt the vault. Two accounts with the same master password use different keys and ciphertexts.',
     'Exportar copia o hoja': 'Export backup or sheet',
    'Descarga tus elementos': 'Download your items',
    'en claro': 'in plain text',
    'para guardarlos o pasarlos a otro gestor. JSON conserva todo (tipos, carpetas, papelera y adjuntos); Excel y CSV usan las columnas de NordPass. Guárdalos en un lugar seguro y bórralos al terminar.': 'to keep them or move them to another manager. JSON keeps everything (types, folders, trash and attachments); Excel and CSV use NordPass columns. Keep them in a safe place and delete them when you are done.',
    'Sube un Excel (.xlsx), CSV o una copia JSON de AsyncVault. Reconoce exportaciones de NordPass, Chrome, Bitwarden, LastPass, 1Password y KeePass, o rellena la plantilla descargable. Se fusiona sin duplicar.': 'Upload an Excel (.xlsx), CSV or an AsyncVault JSON backup. Recognizes exports from NordPass, Chrome, Bitwarden, LastPass, 1Password and KeePass, or fill in the downloadable template. It is merged without duplicates.',
    'Importar datos': 'Import data',
    'Sube un Excel (.xlsx), CSV o una copia JSON de AsyncVault. Te guiamos para indicar qué contiene cada columna y qué campos quieres cargar.': 'Upload an Excel (.xlsx), CSV or an AsyncVault JSON backup. We will guide you to tell us what each column contains and which fields you want to load.',
    'Elige qué columnas cargar': 'Choose which columns to load',
    'Marca los campos que necesitas': 'Mark the fields you need',
    'Revisa y confirma': 'Review and confirm',
    'Puedes subir tu archivo tal cual, aunque tenga encabezados propios de otro gestor (NordPass, Chrome, Bitwarden, LastPass, 1Password, KeePass, Dashlane…). En el paso 1 marca qué columna es cada cosa y en el paso 2 revisa los campos que AsyncVault necesita. Lo que no tengas o no quieras cargar, déjalo como «No se carga».': 'You can upload your file as it is, even if it uses another manager\'s own headers (NordPass, Chrome, Bitwarden, LastPass, 1Password, KeePass, Dashlane…). In step 1 mark what each column is and in step 2 review the fields AsyncVault needs. Anything you do not have or do not want to load, leave it as “Do not import”.',
    'Importar 1 elemento': 'Import 1 item',
    'Sube un Excel (.xlsx), CSV o una copia JSON de AsyncVault. Se fusiona con lo que ya tienes y omite duplicados exactos.': 'Upload an Excel (.xlsx), CSV or an AsyncVault JSON backup. It is merged with what you already have and exact duplicates are skipped.',
    'Formato de la hoja': 'Sheet format',
    'Usa las columnas de NordPass para pasar contraseñas, tarjetas, notas y contactos de otro gestor. Una fila por elemento; también se aceptan encabezados habituales en español e inglés y exportaciones de Chrome, Bitwarden, LastPass, 1Password, KeePass o Dashlane.': 'Use the NordPass columns to move passwords, cards, notes and contacts from another manager. One row per item; common Spanish and English headers and exports from Chrome, Bitwarden, LastPass, 1Password, KeePass or Dashlane are also accepted.',
    'password → contraseña; cardnumber → tarjeta; full_name, email o teléfono → contacto; solo note → nota segura.': 'password → password; cardnumber → card; full_name, email or phone → contact; note alone → secure note.',
    'La columna folder crea o respeta la carpeta; si falta, se guarda sin carpeta. totp y campos extra se conservan en la nota.': 'The folder column creates or keeps the folder; if missing, the item is saved without a folder. totp and extra fields are kept in the note.',
    'Las tarjetas necesitan entre 12 y 19 dígitos en cardnumber; la caducidad admite MM/AAAA, MM/AA o AAAA-MM.': 'Cards need 12 to 19 digits in cardnumber; expiry accepts MM/YYYY, MM/YY or YYYY-MM.',
    'Las tarjetas necesitan entre 12 y 19 dígitos válidos (Luhn) en cardnumber; CVC de 3–4 dígitos y caducidad MM/AAAA, MM/AA o AAAA-MM.': 'Cards need 12 to 19 valid digits (Luhn) in cardnumber; a 3–4 digit CVC and expiry MM/YYYY, MM/YY or YYYY-MM.',
    'Se validan encabezados (sin columnas duplicadas ni desconocidas con datos), tipos, URL, correo, teléfono, tarjetas y longitudes antes de importar. Si una fila tiene un error, se muestra el detalle y no se importa nada hasta corregir el archivo.': 'Headers (no duplicate or unknown columns with data), types, URL, email, phone, cards and lengths are validated before importing. If a row has an error, details are shown and nothing is imported until the file is fixed.',
    'Corrige los errores de validación antes de importar.': 'Fix the validation errors before importing.',
    'El archivo no contiene elementos para importar.': 'The file contains no items to import.',
    'Errores de validación': 'Validation errors',
    'Advertencias': 'Warnings',
    'más': 'more',
    'No se pudo cargar el lector de JSON.': 'Could not load the JSON reader.',
    'Las copias JSON de AsyncVault conservan todos los tipos, adjuntos y la papelera.': 'AsyncVault JSON backups keep all types, attachments and trash.',
    'Descarga una plantilla lista para rellenar:': 'Download a ready-to-fill template:',
    'Plantilla Excel': 'Excel template',
    'Plantilla CSV': 'CSV template',
    'Elegir archivo…': 'Choose file…',
    'Borrar lo que tengo ahora y reemplazar la bóveda': 'Delete what I have now and replace the vault',
    'Importar': 'Import',
    'No se pudo preparar el Excel': 'Could not prepare the Excel file',
    'No se pudo preparar el CSV': 'Could not prepare the CSV file',
    'No se pudo preparar la plantilla': 'Could not prepare the template',
    'Excel exportado': 'Excel exported',
    'CSV exportado': 'CSV exported',
    'Plantilla descargada': 'Template downloaded',
    'Leyendo archivo…': 'Reading file…',
    'No se pudo cargar el lector de Excel.': 'Could not load the Excel reader.',
    'No se pudo cargar el lector de CSV.': 'Could not load the CSV reader.',
    'No se pudo leer el CSV.': 'Could not read the CSV file.',
    'El CSV tiene comillas sin cerrar.': 'The CSV has an unclosed quote.',
    'El Excel descomprimido supera el límite de 64 MB.': 'The decompressed Excel file exceeds the 64 MB limit.',
    'Formato no compatible. Usa un archivo Excel .xlsx, CSV o JSON.': 'Unsupported format. Use an Excel .xlsx, CSV or JSON file.',
    '(sin nombre)': '(unnamed)',
    'Reemplazar e importar': 'Replace and import',
    '¿Reemplazar la bóveda actual?': 'Replace the current vault?',
    'El archivo supera el tamaño máximo de 15 MB.': 'The file exceeds the 15 MB maximum size.',
    'El formato .xls antiguo no es compatible. Guarda el archivo como Excel .xlsx o CSV.': 'The old .xls format is not supported. Save the file as Excel .xlsx or CSV.',
    'El archivo no es un Excel .xlsx válido.': 'The file is not a valid Excel .xlsx file.',
    'Tu navegador no puede descomprimir archivos Excel.': 'Your browser cannot decompress Excel files.',
    'El archivo Excel está vacío o incompleto.': 'The Excel file is empty or incomplete.',
    'El archivo no es un Excel .xlsx válido (ZIP dañado).': 'The file is not a valid Excel .xlsx file (damaged ZIP).',
    'El Excel usa un formato ZIP64 no compatible. Vuelve a guardarlo como .xlsx estándar o CSV.': 'The Excel file uses an unsupported ZIP64 format. Save it again as standard .xlsx or CSV.',
    'El archivo Excel está dañado.': 'The Excel file is damaged.',
    'El archivo Excel está dañado (directorio ZIP).': 'The Excel file is damaged (ZIP directory).',
    'El archivo Excel está dañado (cabecera ZIP).': 'The Excel file is damaged (ZIP header).',
    'El archivo Excel está dañado (datos ZIP).': 'The Excel file is damaged (ZIP data).',
    'El archivo Excel está dañado (CRC).': 'The Excel file is damaged (CRC).',
    'No se reconoció la fila de encabezados. Descarga la plantilla e incluye columnas como name, url, username, password, note o folder.': 'The header row was not recognized. Download the template and include columns such as name, url, username, password, note or folder.',
    'Se omitieron las hojas sin encabezados reconocibles.': 'Sheets without recognizable headers were skipped.',
    'El Excel no contiene ninguna hoja de cálculo legible.': 'The Excel file contains no readable worksheet.',
  });

  // Patrones para textos con valores dinámicos (fechas, contadores, nombres…).
  // Cada entrada es [regex sobre el texto normalizado, reemplazo o función].
  const EN_PATTERNS = [
    [/^hace (\d+) min$/, 'ago $1 min'],
    [/^hace (\d+) h$/, 'ago $1 h'],
    [/^hace (\d+) días$/, 'ago $1 days'],
    [/^(\d+) día$/, '$1 day'],
    [/^(\d+) días$/, '$1 days'],
    [/^(\d+) elemento$/, '$1 item'],
    [/^(\d+) elementos$/, '$1 items'],
    [/^(\d+) contraseñas$/, '$1 passwords'],
    [/^· (\d+) correos?$/, '· $1 emails'],
    [/^· (\d+) guardadas?$/, '· $1 saved'],
    [/^usada (.+)$/, 'used $1'],
    [/^editado (.+)$/, 'edited $1'],
    [/^Eliminado (.+)$/, 'Deleted $1'],
    [/^quedan (\d+) días$/, '$1 days left'],
    [/^queda 1 día$/, '1 day left'],
    [/^(\d+) elemento guardado$/, '$1 saved item'],
    [/^(\d+) elementos guardados$/, '$1 saved items'],
    [/^(\d+) archivos$/, '$1 files'],
    [/^(\d+) elementos? de este tipo$/, '$1 items of this type'],
    [/^(\d+) elementos? en esta carpeta$/, '$1 items in this folder'],
    [/^(\d+) elementos? · espera (\d+) s$/, '$1 items · wait $2 s'],
    [/^(\d+) de (\d+) seleccionados$/, '$1 of $2 selected'],
    [/^Demasiados intentos · espera (\d+) s$/, 'Too many attempts · wait $1 s'],
    [/^Demasiados intentos fallidos\. Espera (\d+) s\.$/, 'Too many failed attempts. Wait $1 s.'],
    [/^Espera (\d+) s$/, 'Wait $1 s'],
    [/^Rellenada en (.+)$/, 'Filled on $1'],
    [/^Contraseña copiada · (.+)$/, 'Password copied · $1'],
    [/^Guardado en la papelera · (\d+) días? para recuperarlo$/, (m, n) => `Moved to trash · ${n} ${Number(n) === 1 ? 'day' : 'days'} to restore it`],
    [/^«(.+)» restaurado$/, '“$1” restored'],
    [/^"(.+)" restaurado$/, '“$1” restored'],
    [/^«(.+)» se borrará para siempre\. No se puede deshacer\.$/, '“$1” will be deleted forever. This can\'t be undone.'],
    [/^«(.+)» se guardará en la papelera (\d+) días?\. Podrás recuperarlo o eliminarlo definitivamente antes\.$/, (m, name, n) => `“${name}” will be moved to the trash for ${n} ${Number(n) === 1 ? 'day' : 'days'}. You can restore it or delete it permanently before then.`],
    [/^Carpeta «(.+)» creada$/, 'Folder “$1” created'],
    [/^Carpeta: (.+)$/, 'Folder: $1'],
    [/^¿Eliminar la carpeta «(.+)»\?$/, 'Delete folder “$1”?'],
    [/^La carpeta contiene (\d+) elementos?\. No se borrarán: se quedarán sin carpeta\.$/, (m, n) => `The folder contains ${n} ${Number(n) === 1 ? 'item' : 'items'}. They won't be deleted: they'll be left without a folder.`],
    [/^La carpeta está vacía\.$/, 'The folder is empty.'],
    [/^Se eliminarán definitivamente los (\d+) elementos de la papelera\. No se puede deshacer\.$/, (m, n) => `${n} items will be permanently deleted from the trash. This can't be undone.`],
    [/^Importados (\d+) elementos?$/, (m, n) => `Imported ${n} ${Number(n) === 1 ? 'item' : 'items'}`],
    [/^Importados (\d+) elementos? · (\d+) omitidos$/, (m, a, b) => `Imported ${a} items · ${b} skipped`],
    [/^Nada coincide con «(.+)»\. Prueba con otro término\.$/, 'Nothing matches “$1”. Try another search.'],
    [/^Sin resultados para «(.+)»$/, 'No results for “$1”'],
    [/^Aún no hay (.+)$/, 'No $1 yet'],
    [/^Aún no hay contraseñas que analizar\.$/, 'No passwords to analyze yet.'],
    [/^Añadir (.+)$/, 'Add $1'],
    [/^Nuevo (.+)$/, 'New $1'],
    [/^Editar (.+)$/, 'Edit $1'],
    [/^Guardar (.+)$/, 'Save $1'],
    [/^(.+) actualizad[oa]$/, '$1 updated'],
    [/^(.+) enviado a la papelera$/, '$1 moved to trash'],
    [/^Passkey de (.+)$/, 'Passkey for $1'],
    [/^Guardar contraseña para (.+)$/, 'Save password for $1'],
    [/^Eliminar carpeta (.+)$/, 'Delete folder $1'],
    [/^Renombrar carpeta (.+)$/, 'Rename folder $1'],
    [/^Eliminar (.+)$/, 'Delete $1'],
    [/^Copiar (.+)$/, 'Copy $1'],
    [/^Usar (.+)$/, 'Use $1'],
    [/^Credencial para (.+)$/, 'Credential for $1'],
    [/^Credenciales guardadas para (.+)$/, 'Saved credentials for $1'],
    [/^Ir a (.+)$/, 'Go to $1'],
    [/^Ver detalle$/, 'View details'],
    [/^Ver y editar$/, 'View and edit'],
    [/^(.+) guardad[oa]a?$/, '$1 saved'],
    [/^(\d+) guardadas?$/, '$1 saved'],
    [/^(.+) · (\d+) correos?$/, '$1 · $2 emails'],
    [/^(.+) · (\d+) guardadas?$/, '$1 · $2 saved'],
    [/^(.+) · (\d+) contraseñas$/, '$1 · $2 passwords'],
    [/^(.+) · (\d+) elementos?$/, '$1 · $2 items'],
    [/^No hay credenciales para (.+)$/, 'No credentials for $1'],
    [/^Política de la página: (.+)$/, 'Page policy: $1'],
    [/^(\d+) caracteres, (.+)$/, '$1 characters, $2'],
    [/^(\d+) caracteres$/, '$1 characters'],
    [/^Modificada el (.+)$/, 'Modified on $1'],
    [/^Creada (.+)$/, 'Created $1'],
    [/^Última vez (.+)$/, 'Last used $1'],
    [/^Usos (.+)$/, 'Uses $1'],
    [/^Copias (.+)$/, 'Copies $1'],
    [/^(\d+) passwords?$/, '$1 passwords'],
    [/^Tienes (\d+) elementos?\.?$/, 'You have $1 items.'],
    [/^Tienes (\d+) (.+)$/, 'You have $1 $2'],
    [/^Recupera lo eliminado durante 30 días(.*)$/, 'Recover deleted items for 30 days$1'],
    [/^Puedes restaurar cualquier elemento antes de que pasen (\d+) días\. Al llegar a ese plazo se elimina automáticamente\.$/, 'You can restore any item for up to $1 days. Once that period ends it is deleted automatically.'],
    [/^Cuando elimines un elemento, se guardará aquí (\d+) días por si quieres recuperarlo\.$/, 'When you delete an item, it will be kept here for $1 days in case you want to recover it.'],
    [/^Los elementos eliminados se conservan (\d+) días y después se borran definitivamente\.$/, 'Deleted items are kept for $1 days and then permanently erased.'],
    [/^(\d+) días y después se borran definitivamente\.$/, '$1 days and then permanently erased.'],
    [/^Número de tarjeta (.+)$/, 'Card number $1'],
    [/^Carpeta (.+)$/, 'Folder $1'],
    [/^(.+) en la papelera$/, '$1 in trash'],
    [/^Sin claves para este sitio · (.+)$/, 'No keys for this site · $1'],
    [/^Hola(.*)\. Este es el estado de tu bóveda\.$/, 'Hello$1. This is your vault status.'],
    [/^Ya tienes una entrada para (.+)$/, 'You already have an entry for $1'],
    [/^Se guardará para (.+)$/, 'It will be saved for $1'],
    [/^No se pudo leer (.+) \((\d+)\)$/, 'Could not read $1 ($2)'],
    [/^✗ No coincide\. Huella de esta copia: (.+)$/, '✗ It does not match. Hash of this copy: $1'],
    [/^Error (.+)$/, 'Error $1'],
    [/^([^:]+): (\d+)$/, (m, label, n) => `${Object.prototype.hasOwnProperty.call(EN, label) ? EN[label] : label}: ${n}`],
    [/^Copia JSON lista: (\d+) elementos?( y (\d+) en la papelera)?\.$/, (m, n, all, t) => `JSON backup ready: ${n} ${Number(n) === 1 ? 'item' : 'items'}${t ? ` and ${t} in trash` : ''}.`],
    [/^Importar (\d+) elementos?$/, (m, n) => `Import ${n} ${Number(n) === 1 ? 'item' : 'items'}`],
    [/^(\d+) elementos? listos? para importar(?: · (\d+) filas? omitidas?)?(?: · (\d+) en la papelera)?(?: · (\d+) advertencias?)?\.$/, (m, n, k, t, w) => `${n} ${Number(n) === 1 ? 'item' : 'items'} ready to import${k ? ` · ${k} ${Number(k) === 1 ? 'row' : 'rows'} skipped` : ''}${t ? ` · ${t} in trash` : ''}${w ? ` · ${w} ${Number(w) === 1 ? 'warning' : 'warnings'}` : ''}.`],
    [/^(\d+) errores? de validación · no se importará nada hasta corregir el archivo\.$/, (m, n) => `${n} validation ${Number(n) === 1 ? 'error' : 'errors'} · nothing will be imported until the file is fixed.`],
    [/^(\d+) filas? no tenían? datos válidos o le faltaba un campo obligatorio y se omitirán\.$/, (m, n) => `${n} ${Number(n) === 1 ? 'row had invalid data or was missing a required field' : 'rows had invalid data or were missing a required field'} and will be skipped.`],
    [/^Se borrarán los elementos actuales y se importarán (\d+) elementos?\. Esta acción no se puede deshacer\.$/, (m, n) => `Current items will be deleted and ${n} ${Number(n) === 1 ? 'item' : 'items'} will be imported. This can't be undone.`],
    [/^… (\d+) más$/, '… $1 more'],
    [/^El archivo tiene demasiadas filas \(máximo (\d+)\)\.$/, 'The file has too many rows (maximum $1).'],
    [/^El archivo tiene demasiados elementos \(máximo (\d+)\)\.$/, 'The file has too many items (maximum $1).'],
    [/^El archivo tiene demasiadas filas \(máximo (\d+)\)\.$/, 'The file has too many rows (maximum $1).'],
    [/^Tu navegador no puede descomprimir archivos Excel\.$/, 'Your browser cannot decompress Excel files.'],
    [/^El Excel descomprimido supera el límite de 64 MB\.$/, 'The decompressed Excel exceeds the 64 MB limit.'],
    [/^El archivo Excel está vacío o incompleto\.$/, 'The Excel file is empty or incomplete.'],
    [/^El archivo no es un Excel \.xlsx válido \(ZIP dañado\)\.$/, 'The file is not a valid .xlsx Excel file (corrupt ZIP).'],
    [/^El Excel usa un formato ZIP64 no compatible\. Vuelve a guardarlo como \.xlsx estándar o CSV\.$/, 'The Excel uses an unsupported ZIP64 format. Save it again as standard .xlsx or CSV.'],
    [/^El archivo Excel está dañado\.$/, 'The Excel file is corrupt.'],
    [/^El archivo Excel está dañado \(directorio ZIP\)\.$/, 'The Excel file is corrupt (ZIP directory).'],
    [/^El archivo Excel está dañado \(cabecera ZIP\)\.$/, 'The Excel file is corrupt (ZIP header).'],
    [/^El archivo Excel está dañado \(datos ZIP\)\.$/, 'The Excel file is corrupt (ZIP data).'],
    [/^El archivo Excel está dañado \(CRC\)\.$/, 'The Excel file is corrupt (CRC).'],
    [/^El Excel no contiene ninguna hoja de cálculo legible\.$/, 'The Excel file does not contain any readable worksheet.'],
    [/^El Excel usa una compresión no compatible \((\d+)\)\.$/, 'The Excel uses an unsupported compression ($1).'],
    [/^No se pudo cargar el lector de Excel\.$/, 'Could not load the Excel reader.'],
    [/^No se pudo cargar el lector de CSV\.$/, 'Could not load the CSV reader.'],
    [/^No se pudo cargar el lector de JSON\.$/, 'Could not load the JSON reader.'],
    [/^No se pudo leer el Excel\.$/, 'Could not read the Excel file.'],
    [/^No se pudo leer el CSV\.$/, 'Could not read the CSV file.'],
    [/^No se pudo preparar el Excel\.$/, 'Could not prepare the Excel file.'],
    [/^No se pudo preparar la plantilla\.$/, 'Could not prepare the template.'],
    [/^Importar (\d+) elementos?$/, (m, n) => `Import ${n} ${Number(n) === 1 ? 'item' : 'items'}`],
    [/^(\d+) elementos? listos? para importar\.$/, (m, n) => `${n} ${Number(n) === 1 ? 'item' : 'items'} ready to import.`],
    [/^(\d+) elementos? listos? para importar · (\d+) en la papelera\.$/, (m, n, t) => `${n} ${Number(n) === 1 ? 'item' : 'items'} ready to import · ${t} in trash.`],
    [/^(\d+) elementos? listos? para importar · (\d+) advertencias?\.$/, (m, n, w) => `${n} ${Number(n) === 1 ? 'item' : 'items'} ready to import · ${w} ${Number(w) === 1 ? 'warning' : 'warnings'}.`],
    [/^(\d+) elementos? listos? para importar · (\d+) en la papelera · (\d+) advertencias?\.$/, (m, n, t, w) => `${n} ${Number(n) === 1 ? 'item' : 'items'} ready to import · ${t} in trash · ${w} ${Number(w) === 1 ? 'warning' : 'warnings'}.`],
    [/^Se borrarán los elementos actuales y se importarán (\d+) elementos?\. Esta acción no se puede deshacer\.$/, (m, n) => `Current items will be deleted and ${n} ${Number(n) === 1 ? 'item' : 'items'} will be imported. This action cannot be undone.`],
    [/^El Excel usa una compresión no compatible \((\d+)\)\.$/, 'The Excel file uses an unsupported compression ($1).'],
    [/^El archivo no es un JSON válido\.$/, 'The file is not valid JSON.'],
    [/^El archivo no es un Excel \.xlsx válido\.$/, 'The file is not a valid .xlsx Excel file.'],
    [/^El formato \.xls antiguo no es compatible\. Guarda el archivo como Excel \.xlsx o CSV\.$/, 'The old .xls format is not supported. Save the file as Excel .xlsx or CSV.'],
    [/^Formato no compatible\. Usa un archivo Excel \.xlsx, CSV o JSON\.$/, 'Unsupported format. Use an Excel .xlsx, CSV or JSON file.'],
    [/^No se pudo leer el archivo\.$/, 'Could not read the file.'],
    [/^No se pudo preparar el Excel$/, 'Could not prepare the Excel file'],
    [/^No se pudo preparar el CSV$/, 'Could not prepare the CSV'],
    [/^El archivo no contiene elementos para importar\.$/, 'The file contains no items to import.'],
    [/^No se pudo preparar la plantilla$/, 'Could not prepare the template'],
    [/^Plantilla descargada$/, 'Template downloaded'],
    [/^Copia exportada$/, 'Backup exported'],
    [/^CSV exportado$/, 'CSV exported'],
    [/^Excel exportado$/, 'Excel exported'],
    [/^No se pudo exportar$/, 'Could not export'],
    [/^El archivo tiene demasiados elementos \(máximo (\d+)\)\.$/, 'The file has too many items (maximum $1).'],
    [/^El archivo supera el tamaño máximo de 15 MB\.$/, 'The file exceeds the 15 MB maximum size.'],
    [/^Formato no reconocido: se esperaba una lista de entradas o \{ \"entries\": \[\.\.\.\] \}\.$/, 'Unrecognized format: expected a list of items or { "entries": [...] }.'],
    [/^El archivo JSON contiene errores de validación\. Corrígelo antes de importar\.$/, 'The JSON file contains validation errors. Fix it before importing.'],
    [/^El archivo contiene errores de validación\. Corrígelo antes de importar\.$/, 'The file contains validation errors. Fix it before importing.'],
    [/^El CSV tiene comillas sin cerrar\.$/, 'The CSV has an unclosed quote.'],
    [/^No se reconoció la fila de encabezados\. Descarga la plantilla e incluye columnas como name, url, username, password, note o folder\.$/, 'The header row was not recognized. Download the template and include columns such as name, url, username, password, note or folder.'],
    [/^No se pudo importar$/, 'Could not import'],
    [/^No se pudo validar el JSON\.$/, 'Could not validate the JSON.'],
    [/^No se pudo validar la importación\.$/, 'Could not validate the import.'],
    [/^No se pudo cargar el validador de importación\.$/, 'Could not load the import validator.'],
  ];

  /* --------------------------- estado / detección -------------------------- */
  let current = 'es';
  let needsChoice = false;
  let resolved = false;
  const readyQueue = [];
  const listeners = new Set();

  function normalizeLang(v) {
    const s = String(v || '').trim().toLowerCase().replace(/_/g, '-');
    if (!s) return null;
    if (s === 'es' || s.startsWith('es-')) return 'es';
    if (s === 'en' || s.startsWith('en-')) return 'en';
    return null;
  }

  function detectLang() {
    // El idioma de la interfaz del navegador manda; si no es ES/EN, se pide elegir.
    try {
      if (root.chrome && root.chrome.i18n && typeof root.chrome.i18n.getUILanguage === 'function') {
        const ui = root.chrome.i18n.getUILanguage();
        if (ui) return normalizeLang(ui);
      }
    } catch { /* sin chrome.i18n */ }
    try {
      const list = (root.navigator && (root.navigator.languages || [root.navigator.language])) || [];
      for (const l of list) {
        const n = normalizeLang(l);
        if (n) return n;
      }
    } catch { /* sin navigator */ }
    return null;
  }

  function finishReady() {
    if (resolved) return;
    resolved = true;
    if (isPage) {
      try { document.documentElement.lang = current; } catch { /* noop */ }
    }
    const info = { lang: current, needsChoice };
    while (readyQueue.length) readyQueue.shift()(info);
    onDomReady(() => { applyPageLanguage(); });
  }

  const ready = new Promise((resolve) => {
    readyQueue.push(resolve);
    if (!hasChromeStorage || !isPage && !root.chrome) {
      // Entorno sin extensión (pruebas Node): español por defecto.
      current = 'es'; needsChoice = false;
      finishReady();
      return;
    }
    const applySaved = (raw) => {
      const saved = normalizeLang(raw);
      if (saved) { current = saved; needsChoice = false; }
      else {
        const det = detectLang();
        if (det) { current = det; needsChoice = false; }
        else { current = 'es'; needsChoice = true; }
      }
      finishReady();
    };
    try {
      if (hasSessionStorage) {
        root.chrome.storage.session.get(STORAGE_KEY, (resS) => applySaved(resS && resS[STORAGE_KEY]));
      } else {
        applySaved(null);
      }
    } catch {
      current = 'es'; needsChoice = false;
      finishReady();
    }
  });

  function onDomReady(fn) {
    if (!isPage) return;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  /* ------------------------------- t() / locale ---------------------------- */
  function t(key, vars) {
    let s = key;
    if (current === 'en' && Object.prototype.hasOwnProperty.call(EN, key)) s = EN[key];
    if (vars && typeof s === 'string') {
      s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? '' : String(vars[k])));
    }
    return s;
  }

  function locale() { return current === 'en' ? 'en' : 'es'; }
  function getLang() { return current; }
  function needsChoiceNow() { return needsChoice; }

  /* --------------------------- traducción de textos ------------------------ */
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE_EDITOR']);
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'aria-description', 'aria-placeholder'];

  function translateCore(core) {
    if (!core) return core;
    if (Object.prototype.hasOwnProperty.call(EN, core)) return EN[core];
    for (const [re, rep] of EN_PATTERNS) {
      if (re.test(core)) {
        if (typeof rep === 'function') return core.replace(re, rep);
        return core.replace(re, rep);
      }
    }
    return core;
  }

  function translateTextValue(val) {
    if (typeof val !== 'string' || !val) return val;
    if (current !== 'en') return val;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(val);
    if (!m) return val;
    const lead = m[1], body = m[2], trail = m[3];
    if (!body) return val;
    const norm = body.replace(/\s+/g, ' ').trim();
    if (!norm) return val;
    const out = translateCore(norm);
    return out === norm ? val : lead + out + trail;
  }

  const srcText = new WeakMap();
  const appliedText = new WeakMap();
  const trackedText = new Set();
  const srcAttr = new WeakMap();
  const appliedAttr = new WeakMap();
  const trackedAttrs = new Set();
  const srcHtml = new WeakMap();
  const trackedHtml = new Set();

  let observer = null;
  const observedTargets = new WeakSet();
  const extraRoots = new Set();

  function isSkippedElement(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hasAttribute && n.hasAttribute('data-i18n-skip')) return true;
      if (n.classList && n.classList.contains('notranslate')) return true;
      if (n.tagName && n.tagName.toUpperCase() === 'TEXTAREA') return true;
      if (n.isContentEditable) return true;
      if (n.tagName && SKIP_TAGS.has(n.tagName.toUpperCase())) return true;
      if (n.hasAttribute && n.hasAttribute('data-i18n-html') && n !== el) return true;
    }
    return false;
  }

  function insideI18nHtml(node) {
    if (!node || node.nodeType !== 1) return false;
    for (let n = node.parentElement; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hasAttribute && n.hasAttribute('data-i18n-html')) return true;
    }
    return false;
  }

  function translateHtmlBlock(el) {
    const key = el.getAttribute('data-i18n-html');
    const dict = EN_HTML;
    if (!key || !Object.prototype.hasOwnProperty.call(dict, key)) return;
    if (!srcHtml.has(el)) srcHtml.set(el, el.innerHTML);
    const next = dict[key];
    if (el.innerHTML !== next) el.innerHTML = next;
    trackedHtml.add(el);
  }

  function processTextNode(node) {
    if (!node || node.nodeType !== 3) return;
    const parent = node.parentElement;
    if (parent && (isSkippedElement(parent) || insideI18nHtml(parent))) return;
    const val = node.nodeValue;
    if (typeof val !== 'string' || !val.trim()) return;
    const last = appliedText.get(node);
    if (last !== undefined && last === val) return;
    const hasApplied = last !== undefined;
    if (hasApplied && val !== last) {
      // El texto cambió tras la traducción: es una fuente nueva.
      srcText.delete(node);
    }
    const out = translateTextValue(val);
    if (out === val) return;
    srcText.set(node, val);
    appliedText.set(node, out);
    trackedText.add(node);
    node.nodeValue = out;
  }

  function processAttr(el, attr) {
    if (!el || el.nodeType !== 1) return;
    if (isSkippedElement(el)) return;
    if (attr === 'content' && !(el.tagName && el.tagName.toUpperCase() === 'META' && /description/i.test(el.getAttribute('name') || ''))) return;
    const val = el.getAttribute(attr);
    if (val == null || !val.trim()) return;
    let lastMap = appliedAttr.get(el);
    if (lastMap && lastMap[attr] === val) return;
    const out = translateTextValue(val);
    if (out === val) return;
    if (!srcAttr.has(el)) srcAttr.set(el, {});
    const srcs = srcAttr.get(el);
    if (srcs[attr] === undefined) srcs[attr] = val;
    if (!lastMap) { lastMap = {}; appliedAttr.set(el, lastMap); }
    lastMap[attr] = out;
    trackedAttrs.add(el);
    el.setAttribute(attr, out);
  }

  function processElement(el, deep) {
    if (!el || el.nodeType !== 1) return;
    if (isSkippedElement(el) || insideI18nHtml(el)) return;
    for (const a of ATTRS) {
      if (el.hasAttribute(a)) processAttr(el, a);
    }
    if (el.tagName === 'META' && /description/i.test(el.getAttribute('name') || '')) processAttr(el, 'content');
    if (el.hasAttribute && el.hasAttribute('data-i18n-html')) {
      translateHtmlBlock(el);
      return;
    }
    if (!deep) return;
    const kids = el.childNodes;
    for (let i = 0; i < kids.length; i++) {
      const n = kids[i];
      if (n.nodeType === 3) processTextNode(n);
      else if (n.nodeType === 1) processElement(n, true);
    }
  }

  function localizeTree(node) {
    if (!node) return;
    if (node.nodeType === 3) { processTextNode(node); return; }
    if (node.nodeType === 9) { // Document
      if (node.documentElement) processElement(node.documentElement, true);
      return;
    }
    if (node.nodeType === 1) processElement(node, true);
    else if (node.nodeType === 11) {
      for (const n of node.childNodes) localizeTree(n);
    }
  }

  function handleMutations(mutations) {
    for (const m of mutations) {
      if (m.type === 'childList') {
        for (const n of m.addedNodes) {
          if (n.nodeType === 3) processTextNode(n);
          else if (n.nodeType === 1) {
            if (insideI18nHtml(n)) continue;
            processElement(n, true);
          }
        }
      } else if (m.type === 'characterData') {
        processTextNode(m.target);
      } else if (m.type === 'attributes') {
        const el = m.target;
        if (m.attributeName === 'data-i18n-html') { processElement(el, false); continue; }
        processAttr(el, m.attributeName);
      }
    }
  }

  function flushPending() {
    if (!observer) return;
    try { handleMutations(observer.takeRecords()); } catch { /* noop */ }
  }

  function observeTarget(target) {
    if (!observer || !target || observedTargets.has(target)) return;
    try {
      observer.observe(target, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ATTRS.concat(['content', 'data-i18n-html']),
      });
      observedTargets.add(target);
    } catch { /* nodo no observable */ }
  }

  function ensureObserver() {
    if (!isPage || !("MutationObserver" in root)) return;
    if (!observer) {
      observer = new MutationObserver(handleMutations);
    }
    if (isExtensionPage()) observeTarget(document.documentElement);
    for (const r of extraRoots) {
      if (r) {
        observeTarget(r);
        localizeTree(r);
      }
    }
  }

  function disableObserver() {
    if (observer) {
      try { observer.disconnect(); } catch { /* noop */ }
      observer = null;
    }
  }

  function scanAll() {
    if (isExtensionPage()) localizeTree(document);
    for (const r of extraRoots) { if (r) localizeTree(r); }
  }

  function restoreAll() {
    for (const node of [...trackedText]) {
      if (!node) continue;
      if (node.isConnected !== false && srcText.has(node)) {
        node.nodeValue = srcText.get(node);
      }
      appliedText.delete(node);
    }
    trackedText.clear();
    for (const el of [...trackedAttrs]) {
      if (!el || el.isConnected === false) continue;
      const srcs = srcAttr.get(el);
      if (!srcs) continue;
      for (const a of Object.keys(srcs)) {
        try { el.setAttribute(a, srcs[a]); } catch { /* noop */ }
      }
      appliedAttr.delete(el);
    }
    trackedAttrs.clear();
    for (const el of [...trackedHtml]) {
      if (!el || el.isConnected === false) continue;
      if (srcHtml.has(el)) el.innerHTML = srcHtml.get(el);
    }
    trackedHtml.clear();
  }

  function isExtensionPage() {
    try {
      return /^(chrome-extension|moz-extension|file):$/.test(root.location.protocol);
    } catch { return false; }
  }

  function applyPageLanguage() {
    if (!isPage) return;
    try { document.documentElement.lang = current; } catch { /* noop */ }
    if (current === 'en') {
      ensureObserver();
      scanAll();
    } else {
      restoreAll();
      disableObserver();
    }
  }

  function observe(target) {
    if (!target) return;
    extraRoots.add(target);
    if (current === 'en') {
      ensureObserver();
      localizeTree(target);
    }
  }

  function localize(target) {
    if (!target) return;
    if (current === 'en') {
      ensureObserver();
      flushPending();
      localizeTree(target);
    }
  }

  /* ------------------------------ eventos / cambio ------------------------ */
  function notify() {
    for (const fn of [...listeners]) {
      try { fn(current); } catch (err) { /* un listener no debe romper la UI */ }
    }
  }

  function applyLanguage(next) {
    if (next === current) return;
    current = next;
    needsChoice = false;
    if (isPage) {
      try { document.documentElement.lang = current; } catch { /* noop */ }
    }
    if (current === 'en') {
      ensureObserver();
      scanAll();
    } else {
      disableObserver();
      restoreAll();
    }
    notify();
  }

  function setLanguage(lang, opts = {}) {
    const next = normalizeLang(lang);
    if (!next) return Promise.resolve(current);
    const previous = current;
    current = next;
    needsChoice = false;
    if (isPage) {
      try { document.documentElement.lang = current; } catch { /* noop */ }
    }
    let stored = Promise.resolve();
    if (opts.persist !== false && hasChromeStorage) {
      stored = new Promise((resolve) => {
        try {
          langArea().set({ [STORAGE_KEY]: current }, () => resolve());
        } catch { resolve(); }
      });
    }
    if (previous !== next) {
      if (next === 'en') { ensureObserver(); scanAll(); }
      else { disableObserver(); restoreAll(); }
      notify();
    }
    return stored.then(() => current);
  }

  function onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  if (root.chrome && root.chrome.storage && root.chrome.storage.onChanged) {
    try {
      root.chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'session' || !changes || !changes[STORAGE_KEY]) return;
        const next = normalizeLang(changes[STORAGE_KEY].newValue);
        if (!next || next === current) return;
        applyLanguage(next);
      });
    } catch { /* noop */ }
  }

  /* ------------------------------ selector de idioma ---------------------- */
  function showChooser() {
    if (!isPage) return;
    if (document.querySelector('.vp-lang-chooser')) return;
    const el = document.createElement('div');
    el.className = 'vp-lang-chooser';
    el.setAttribute('data-i18n-skip', '');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Elige tu idioma / Choose your language');
    el.innerHTML = `
      <div class="vp-lang-card">
        <div class="vp-lang-brand">AsyncVault</div>
        <h2 class="vp-lang-title">Elige tu idioma<br><span lang="en">Choose your language</span></h2>
        <p class="vp-lang-sub">No pudimos detectar el idioma de tu navegador.<br><span lang="en">We couldn't detect your browser language.</span></p>
        <div class="vp-lang-opts">
          <button type="button" data-lang="es">Español</button>
          <button type="button" data-lang="en">English</button>
        </div>
      </div>`;
    const parent = document.body || document.documentElement;
    parent.appendChild(el);
    el.querySelectorAll('button[data-lang]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const lang = btn.getAttribute('data-lang');
        el.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        await setLanguage(lang, { persist: true });
        try { root.location.reload(); } catch { el.remove(); }
      });
    });
  }

  const api = {
    ready, t, locale, getLang, needsChoice: needsChoiceNow, onChange,
    setLanguage, showChooser, observe, localize, applyPageLanguage,
    translateTextValue, _EN: EN, _EN_PATTERNS: EN_PATTERNS, _EN_HTML: EN_HTML,
  };
  root.VPI18N = api;
  if (root.VP && typeof root.VP === 'object') root.VP.i18n = api;
})(typeof window !== 'undefined' ? window : globalThis);
