# AsyncVault · gestor de contraseñas para Chrome

Extensión de Chrome (Manifest V3) hecha en HTML, CSS y JavaScript **sin build**. Cifra tus contraseñas en tu dispositivo antes de enviarlas y las guarda en tu cuenta AsyncVault a través de la API que orquesta **Asyncode Hub** (Rust/axum) y su base PostgreSQL propia `AsyncVault`, que es la única fuente de verdad. La clave de cifrado combina tu contraseña maestra con una segunda llave aleatoria por bóveda que custodia el servidor: hacen falta las dos. Las rellena en los formularios de login y, cuando enfocas el campo de usuario o contraseña de una web, te muestra qué credenciales tienes guardadas para ese sitio.

## Instalación

1. Abre `chrome://extensions` en Chrome (o en un navegador Chromium compatible).
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y selecciona esta carpeta (`vaultpass/`).
4. Se abrirá la página de bienvenida. Pulsa **Crear mi bóveda**, crea tu cuenta AsyncVault, verifica el código de 6 dígitos y elige tu contraseña maestra.

Al instalar se muestra un resumen de privacidad: tus contraseñas y tarjetas se cifran en tu dispositivo y solo tú puedes leerlas; ni el servidor ni el desarrollador pueden descifrarlas. La pantalla de bloqueo incluye «¿Quién puede ver mis claves y tarjetas?» y la bóveda un nuevo apartado **Seguridad** (también accesible en `panel.html#security`).

No requiere `npm install` ni compilación: todo lo necesario está en la carpeta.

## Uso

### Crear la bóveda
La contraseña maestra es tu llave para la bóveda; además, cada bóveda tiene una **segunda llave aleatoria** que custodia el servidor y se combina con la derivada de la maestra en tu dispositivo (HKDF-SHA256). Se pide una confirmación y, opcionalmente, una **pista** (se muestra en la pantalla de bloqueo y no se cifra: no pongas en ella la contraseña). Si olvidas la contraseña maestra, no hay forma de recuperar la bóveda.

### Panel (bóveda completa)
Se abre desde el icono de la extensión → **Gestionar**, o desde el botón **Abrir bóveda** de la tarjeta. Incluye:

- **Inicio**: sitio de la última pestaña web activa, salud de la bóveda, tarjetas por tipo de elemento, acceso a la papelera y elementos recientes.
- **Todos los elementos**: buscar por nombre, web, usuario, nota o campos del elemento; filtrar por tipo (*Contraseñas, Passkeys, Notas seguras, Tarjetas, Contactos, Documentos*), *Favoritos / Débiles / Repetidas* (estos dos últimos solo contraseñas) o carpeta; ordenar, copiar, revelar, editar y eliminar. Teclas: `/` para buscar, `Ctrl+Shift+N` para abrir el selector de tipo.
- **Carpetas**: crea, renombra y elimina carpetas desde la barra lateral para agrupar cualquier tipo de elemento; al eliminar una carpeta sus elementos se conservan sin carpeta.
- **Papelera**: los elementos eliminados se guardan cifrados **30 días**; se pueden restaurar, eliminar definitivamente o vaciar la papelera. Pasado ese plazo se purgan automáticamente (al abrir/descifrar la bóveda y en la alarma periódica).
- **Generador**: longitud 8–64, mayúsculas, minúsculas, números y símbolos; genera con `crypto.getRandomValues` y muestra la fortaleza.
- **Actividad**: últimos usos y copias.
- **Seguridad y privacidad**: centro de transparencia con el modelo de cifrado, quién ve cada dato (dispositivo, servidor, desarrollador, terceros), cómo comprobarlo y los límites honestos (olvido de la maestra —la recuperación de cuenta no la sustituye—, pista sin cifrar, copia en claro, dispositivo comprometido).
- **Ajustes**: bloqueo automático (1–15 min), **Mantener sesión** (desactiva el bloqueo por inactividad y conserva la sesión al reabrir el navegador), borrado del portapapeles, pista, **sincronización AsyncVault** (URL del servidor, crear cuenta/iniciar sesión, sincronizar ahora, cerrar sesión), **exportar e importar JSON, Excel (.xlsx) y CSV** con plantillas descargables y compatibilidad con NordPass y otros gestores, borrar la bóveda.
- **Cuenta AsyncVault y verificación por código**: al elegir **Crear cuenta nueva** (popup o panel) se pide nombre, correo y contraseña de la cuenta, se envía un código de 6 dígitos al correo y se verifica con una animación de casillas antes de crear la bóveda; **Ya tengo cuenta** hace login y pide el mismo código. La cuenta AsyncVault es obligatoria: no existe un modo solo local. El código se guarda hasheado, vence a los 15 minutos y admite 5 intentos; los mensajes distinguen código incorrecto, vencido, ya usado, demasiados intentos y error de red, y la animación respeta «reducir movimiento». Demo aislada en `tests/verify-demo.html`.
- **Acceso desde cualquier dispositivo y recuperación de cuenta**: la cuenta AsyncVault no está atada a un equipo: en cualquier navegador se inicia sesión con correo, contraseña de la cuenta y contraseña maestra (más el código de 6 dígitos); la bóveda cifrada se sincroniza automáticamente y se abre directamente con la contraseña maestra, sin pasos de descarga. Cada token guarda el nombre del dispositivo. Si olvidas la contraseña de la **cuenta**, «¿Olvidaste tu contraseña de la cuenta?» (login del panel, popup o ajustes) pide el correo y envía por Resend una **clave provisoria** legible que permite iniciar sesión; al entrar con ella se pide cambiarla por una propia en Ajustes → Sincronización. La recuperación nunca toca la contraseña maestra ni permite al servidor descifrar la bóveda: la clave provisoria solo da acceso a la cuenta, y las sesiones anteriores se cierran al recuperar.

### Tipos de elemento
Todos se cifran en el cliente con la misma bóveda (AES-256-GCM) y se pueden organizar en carpetas, marcar como favoritos, exportar e importar:

- **Contraseña**: nombre, sitio web, usuario, contraseña y nota. Se rellena en webs y aparece en la tarjeta del navegador.
- **Passkey**: dominio (RP), usuario, ID de credencial y, opcionalmente, claves pública/privada y nota.
- **Nota segura**: título y contenido libre cifrado.
- **Tarjeta**: titular, número, caducidad (MM/AAAA), CVV y nota. El número se enmascara en listas y detalle hasta pulsar el ojo.
- **Contacto**: nombre, correo, teléfono, empresa, dirección y nota.
- **Documento**: tipo, número, titular, caducidad, organismo emisor, nota y archivo adjunto opcional (hasta 1 MB; PDF, imagen, texto…). El archivo se guarda cifrado dentro de la bóveda y se puede descargar desde el detalle.

### Papelera y retención
- Al eliminar cualquier elemento se mueve a la **Papelera** (no se borra de inmediato) y se muestra cuántos días quedan de los 30 de retención.
- Desde la Papelera se puede **Restaurar** (vuelve con su tipo y carpeta) o **Eliminar definitivamente**; también se puede vaciar por completo.
- La purga automática elimina los elementos con más de 30 días al descifrar la bóveda y en la alarma del service worker; la importación de copias conserva la papelera.

### Popup
Pulsa el icono de AsyncVault en cualquier web:
- Muestra tu bóveda (todos los tipos, con chips de tipo y carpeta) y, si estás en un sitio con credenciales guardadas, una sección **Para `<sitio>`**.
- Botón **Añadir** con selector de tipo (contraseña, passkey, nota, tarjeta, contacto o documento) y editor completo; editar abre el panel en la pestaña correspondiente.
- Detalle por tipo: revelar/copiar contraseña, tarjeta, nota, contacto o credencial; en documentos se muestra el archivo adjunto.
- Con la bóveda bloqueada pide la contraseña maestra ahí mismo.
- Botón de relleno directo sobre la pestaña activa (solo para contraseñas del sitio).

### Tarjeta en las webs
Al enfocar el campo de **usuario o contraseña** de un formulario de login:
- Aparece una tarjeta junto al formulario con las credenciales guardadas para ese sitio (o un aviso si no hay ninguna).
- Pulsar una credencial (o **Rellenar**) completa usuario y contraseña sin que la contraseña llegue al DOM de la página hasta ese momento.
- Si escribes una contraseña nueva y envías el formulario, AsyncVault ofrece **guardarla** (o actualizarla si ya existía).
- En formularios de **registro** (alta de cuenta, dos campos de contraseña):
  - Al enfocar el campo de correo aparece la lista de **correos guardados** en tu bóveda (únicos, sin contraseñas); pulsar uno rellena el campo.
  - Al enfocar la contraseña sugiere una **contraseña generada** que respeta las reglas declaradas en la página (`minlength`, `maxlength`, `pattern`, textos de ayuda: p. ej. mínimo 8 caracteres → longitud 8; si prohíbe símbolos, solo alfanumérica; si exige mayúscula/minúscula/número, los incluye). Se puede regenerar y, al pulsar **Usar esta contraseña**, se rellena también la confirmación.
  - También ofrece **usar una contraseña ya guardada** de la bóveda; al pulsarla se descifra solo en ese momento y se rellena en ambos campos.
- La tarjeta se cierra con `Esc`, al hacer clic fuera o cuando la bóveda se bloquea.

### Bloqueo
- La bóveda se bloquea al pulsar **Bloquear** en el panel/popup, al vencer el **bloqueo automático** por inactividad o al reiniciar el navegador (la sesión no sobrevive al cierre).
- La opción **Mantener sesión** (en Ajustes o en la pantalla de desbloqueo) evita el bloqueo por inactividad y conserva la sesión al reabrir el navegador al día siguiente. Solo entonces quedan en `chrome.storage.local` de ese dispositivo la sesión de cuenta (`vpCloud`) y la clave final de la sesión (`vpKeepSession`, nunca la bóveda); se borran al pulsar **Bloquear**, al desactivar la opción, al cerrar sesión o al borrar la bóveda. Sin esa opción no queda nada en disco: todo vive en `chrome.storage.session`. Úsala solo en un equipo de confianza.
- Tras 5 intentos fallidos seguidos de contraseña maestra se aplica una pausa de 30 s; durante la pausa no entra ni la contraseña correcta.

## Seguridad

- **Cifrado**: AES-256-GCM con clave final derivada en el dispositivo: PBKDF2-SHA256 (310 000 iteraciones, sal aleatoria de 16 bytes) sobre la contraseña maestra y combinación con una segunda llave aleatoria de 32 bytes por bóveda que custodia el servidor mediante HKDF-SHA256. Hacen falta la maestra y esa segunda llave para descifrar; dos cuentas con la misma maestra usan llaves y cifrados distintos. Todo con WebCrypto. Las bóvedas antiguas sin segunda llave se migran solas al desbloquearse (se genera la llave, se recifra todo y se sube completa; si no hay red, se reintenta en el siguiente desbloqueo).
- **Almacenamiento y API**: la API de AsyncVault es la única fuente de verdad y almacenamiento de la bóveda cifrada. La bóveda, sus metadatos, los ajustes y el idioma viven únicamente en `chrome.storage.session` (memoria del navegador, nunca en disco) y se descargan de la API al iniciar sesión; cada cambio se guarda primero en la API. En disco no queda nada por defecto; únicamente si el usuario activa **Mantener sesión** se conservan en `chrome.storage.local` la sesión de cuenta (`vpCloud`) y la clave final de la sesión (`vpKeepSession`), que se borran al bloquear, desactivar la opción, cerrar sesión o borrar la bóveda. La contraseña maestra nunca se guarda. Sin conexión no se puede abrir la bóveda ni guardar cambios.
- **Qué ve el servidor AsyncVault**: el JSONB v4 con **cada campo cifrado por separado** (AES-256-GCM con AAD por bóveda/sección/id/campo), la segunda llave aleatoria de la bóveda (`server_key`, 64 hex = 32 bytes, que solo se entrega a una sesión autenticada con contraseña de cuenta y código de correo), la sal, el verificador, la pista y metadatos no sensibles (nombre, contador, `updated_at`). Cada tipo de elemento tiene su propia sección (`passwords`, `passkeys`, `notes`, `cards`, `contacts`, `documents`) y `folders`; así un cambio en un tipo nunca pisa a otro. `type`, `cardBrand`, `mimeType` y `fileSize` son derivados y no se guardan; `deletedAt` es un campo cifrado dentro de la sección de cada elemento. Ni la contraseña maestra ni los datos en claro viajan a la API. La contraseña de la **cuenta** (login de la API, distinta de la maestra) se guarda como hash bcrypt en la base `AsyncVault`, junto con `password_provisional`. La segunda llave por sí sola no descifra la bóveda sin la maestra. Si alguien conoce la maestra y además accede a la misma cuenta o a la base de datos, sí podría descifrarla; no hay rotación de contraseña maestra.
- **Privacidad por diseño**: no hay analítica, publicidad ni rastreadores de terceros; las fuentes, iconos y estilos van incluidos en la extensión y no se carga código remoto. Quien administra el servidor solo puede ver un bloque cifrado ilegible, la segunda llave aleatoria y metadatos; sin tu contraseña maestra no puede descifrar la bóveda. Instala siempre la versión oficial: una extensión modificada o un dispositivo desbloqueado/infectado puede exponer lo que muestre. El código de la extensión no va ofuscado para que cualquiera pueda revisarlo.
- **API**: `POST /api/vault/auth/register|register/verify|login|login/verify|recover|password|logout`, `GET /api/vault/auth/me`, `GET|PUT|PATCH|DELETE /api/vault/vault`, `PATCH /api/vault/vault/settings`, `GET /api/vault/health`. `PUT /api/vault/vault` guarda `server_key` (64 hex) al crear o migrar la bóveda; una vez fijada, rechaza con `409` cualquier intento de cambiarla. El `GET` solo devuelve `server_key` a una sesión Bearer válida. El `PATCH /api/vault/vault` aplica solo rutas `[sección, id, f, campo]` (o `folders`) con `jsonb_set`/`#-` atómicos, valida que todo valor sea un cifrado `{iv,data}` y admite `base_updated_at` optimista (`409` → el cliente fusiona y reintenta). El servidor acepta bóvedas v3 mientras los dispositivos antiguos se migran solos a v4. CORS de `/api/vault/*` solo acepta los orígenes web permitidos y los ids de extensión de `ASYNCVAULT_EXTENSION_IDS`.
- **Integridad**: el blob cifrado se autentica con AAD que incluye el identificador de la bóveda; mover el blob a otra instalación no sirve para descifrarlo. La contraseña maestra se verifica con un verificador cifrado con IV aleatorio.
- **Aislamiento del contenido**: la tarjeta se renderiza en un Shadow DOM propio con estilos en línea en la raíz, para que las páginas no puedan alterarla ni leer sus estilos. Las sugerencias de correos (`vp:known-emails`) y de credenciales guardadas para un alta (`vp:saved-credentials`) solo devuelven resúmenes sin contraseña; la contraseña solo se descifra y se envía cuando el usuario pulsa **Rellenar** o **Usar** sobre una credencial guardada.
- **Tipos y papelera**: cada tipo vive en su propia sección cifrada del JSONB v4 (la sección determina el tipo) y la papelera se marca con el campo cifrado `deletedAt` dentro de esa misma sección; la API no ve tipos ni secretos en claro. Las vistas de lista y papelera usan resúmenes sin secretos (`listTrash` nunca devuelve números de tarjeta, CVV, contraseñas ni archivos).
- **Permisos**: `storage` (sesión de cuenta y, si se activa «Mantener sesión», la clave final de la sesión; el resto vive en memoria de sesión), `unlimitedStorage` (documentos cifrados adjuntos), `tabs` (pestaña activa para rellenar), `alarms` (bloqueo automático) y `clipboardRead` (solo para vaciar el portapapeles tras copiar una contraseña; nunca se envía); `host_permissions` solo para el Hub (`https://hub.asyncode.cl/*`). El content script solo se inyecta en `http://` y `https://` para detectar y rellenar formularios de acceso cuando el usuario lo pide. Para probar sincronización contra un Hub local en desarrollo hay que añadir temporalmente `http://127.0.0.1:8080/*` a `host_permissions`.
- **Chrome Web Store**: la política de privacidad pública está en `https://hub.asyncode.cl/asyncvault/privacidad`. Los textos para el panel de la tienda y las capturas (1280×800) están en `store/` (excluida del sello y del ZIP).
- **Copia de seguridad**: exportar JSON, Excel o CSV descarga los datos **en claro**; guárdalos en un lugar seguro y bórralos al terminar.

### Importar y exportar datos (JSON, Excel y CSV)

En **Ajustes → Tu bóveda** se exportan los elementos y se abre el diálogo **Importar datos**, que explica el formato, ofrece plantillas descargables y muestra una vista previa antes de confirmar:

- **JSON** (`asyncvault-copia-AAAA-MM-DD.json`): copia completa de AsyncVault (todos los tipos, carpetas, papelera y archivos adjuntos cifrados) para restaurar en otro dispositivo. Al importarla se puede fusionar o reemplazar la bóveda.
- **Excel** (`asyncvault-AAAA-MM-DD.xlsx`) y **CSV** (`asyncvault-AAAA-MM-DD.csv`): hojas en claro con las columnas de la plantilla de NordPass, para pasarlas a otro gestor o editarlas en Excel/Calc. No incluyen adjuntos, passkeys ni papelera; para conservarlos usa JSON. En Excel/CSV los documentos y passkeys quedan como notas con sus datos.
- **Plantillas**: **Plantilla Excel** incluye una hoja `Elementos` con la cabecera y otra hoja `Formato` con la explicación de cada columna; **Plantilla CSV** incluye la misma cabecera.
- **Formato de la plantilla (NordPass)**: `name, url, username, password, note, cardholdername, cardnumber, cvc, expirydate, zipcode, folder, full_name, phone_number, email, address1, address2, city, country, state, totp, shared_folder`. Una fila por elemento. El tipo se deduce así: con `password` es contraseña; con `cardnumber` (12–19 dígitos), `cardholdername`, `cvc` o `expirydate` es tarjeta; con `full_name`, `email`, `phone_number` o dirección es contacto; solo con `note` es nota segura. `folder` crea o respeta la carpeta (si falta, queda sin carpeta); `totp` y campos extra se guardan en la nota; `expirydate` admite `MM/AAAA`, `MM/AA`, `AAAA-MM` o fecha de Excel.
- **Asistente de mapeo en 2 pasos (Excel/CSV)**: si el archivo tiene columnas propias o desconocidas, el **paso 1** muestra cada columna con valores de ejemplo y permite elegir qué contiene (título, URL, usuario, contraseña, notas, carpeta, campos de tarjeta, contacto, passkey o documento, columna de tipo, o «No se carga»). El **paso 2** muestra los campos que necesita AsyncVault para cada tipo, marca los obligatorios y recomendados, permite asignar la columna de cada campo y dejar «No se carga» en lo que no exista o no quieras importar. La vista previa y la validación se actualizan en cada cambio; si una hoja está dividida en bloques por tipo, se indica la columna de tipo. Los encabezados reconocidos se preseleccionan automáticamente y las hojas de instrucciones se desactivan solas.
- **Otros gestores**: el importador reconoce alias habituales en español e inglés (`nombre`, `usuario`, `contraseña`, `sitio web`, `nota`, `carpeta`, `cvv`, `fecha_caducidad`…) y exportaciones de Chrome, Bitwarden, LastPass (incluidas notas seguras `http://sn`), 1Password, KeePass y Dashlane, separadas por coma, punto y coma o tabulador. Fusiona sin duplicar elementos exactos (mismo título, usuario, contraseña, URL y carpeta).
- **Validación estricta antes de importar**: se revisan encabezados duplicados, columnas desconocidas con datos, celdas sin encabezado, tipos declarados, campos que no corresponden al tipo, longitudes máximas, URL, correo, teléfono, tarjetas (12–19 dígitos y Luhn), CVC (3–4 dígitos), caducidad y coherencia `expirydate`/`exp_month`/`exp_year`; en JSON también la estructura de `entries`, `trash` y `folders`. Cualquier error se lista con hoja/fila/campo, bloquea el botón **Importar** y el service worker vuelve a validar el lote antes de escribir, de modo que no se importa nada ni se omiten filas en silencio. Las advertencias (como una columna desconocida vacía) se muestran sin bloquear.
- **Privacidad**: la lectura de `.xlsx`/`.csv`/`.json` y la generación de Excel/CSV/plantillas ocurren por completo en el dispositivo con `lib/import.js`, sin librerías externas, sin subir el archivo a ningún servidor y sin código remoto. No se admiten `.xls` antiguos ni ZIP64.

## Limitaciones conocidas

- Solo se rellena el formulario principal de la página (`all_frames: false`), no iframes de otros dominios.
- Extensiones cargadas descomprimidas no se actualizan solas; hay que recargarlas desde `chrome://extensions`.
- La importación de hojas (Excel/CSV) deduce el tipo y la carpeta de cada fila y no conserva adjuntos, passkeys ni papelera; para una copia fiel usa JSON. No admite el formato `.xls` antiguo (guárdalo como `.xlsx` o CSV) ni archivos ZIP64. El secreto `totp` se conserva como texto en la nota, no se usa para generar códigos.
- AsyncVault requiere una cuenta y conexión con la API para abrir la bóveda o guardar cambios; no hay modo local ni funcionamiento sin conexión. No hay compartición de bóvedas.
- La segunda llave aleatoria del servidor separa el cifrado entre cuentas aunque usen la misma contraseña maestra, pero no protege si alguien conoce la maestra y además tiene acceso autenticado a esa cuenta (o a la base de datos con `server_key` y el bloque cifrado). No hay rotación de contraseña maestra.

## Iconografía

Toda la interfaz usa el componente `AppIcon(nombre, { size, stroke, label })` de `lib/icons.js`, inspirado en SF Symbols: iconos de contorno con extremos y uniones redondeados, trazo único de `1.75`, rejilla de 24×24 y color `currentColor` (se adapta al tema claro u oscuro). El azul de sistema queda para la selección y la acción principal; las acciones secundarias usan gris (`--muted`).

- **Tamaños por rol**: `action` 16 px (botones, filas, avisos), `nav` 18 px (navegación lateral y cabeceras), `heading` 20 px (encabezados y estados destacados) y `hero` 24 px (estados vacíos).
- **Accesibilidad**: los iconos decorativos llevan `aria-hidden="true"`; los botones que solo muestran un icono tienen `aria-label` y `title`, y los estados alternables (ojo mostrar/ocultar, favorita) actualizan su etiqueta.
- **Licencia**: la geometría SVG procede de [Lucide](https://lucide.dev) v0.577.0 (licencia ISC). No se usan logos de Apple ni recursos extraídos de SF Symbols.

Uso en plantillas:

```js
AppIcon('keyRound', { size: 'nav' })                 // <svg class="app-icon" width="18" …>
AppIcon('star', { size: 'action', label: 'Favorita' }) // role="img" + aria-label
```

## Estructura

```
vaultpass/
├── manifest.json        Manifest V3 (service worker en módulo ES)
├── background.js        Service worker autocontenido (generado por scripts/build-background.mjs)
├── background.core.js   Lógica del service worker: mensajes vp:*, sesión, alarma de auto-bloqueo
├── scripts/             build-background.mjs (Fusiona lib/*.js + background.core.js en background.js) y build-sello.mjs (genera integrity.json)
├── content.js           Content script: tarjeta, detección de campos, relleno y guardado
├── popup.html/.js       Popup 420×600
├── panel.html/.js       Panel completo (pestaña de la extensión)
├── welcome.html/.js     Onboarding
├── privacy.html/.js     Página pública de transparencia y verificación del sello
├── integrity.json       Sello SHA-256 de los archivos de la extensión (generado por scripts/build-sello.mjs)
├── lib/
│   ├── util.js          Utilidades compartidas (hosts, formato, tipos de elemento, debounce…)
│   ├── crypto.js        PBKDF2 + AES-GCM (cifrado por campo en JSONB v4)
│   ├── vault.js         Lógica de la bóveda (setup, unlock, CRUD multipropósito, carpetas, papelera 30 días, import/export, salud, sincronización)
│   ├── cloud.js         Cliente HTTP de la API AsyncVault y sesión de cuenta
│   ├── import.js        Lectura/escritura de CSV y XLSX, plantillas y mapeo de otros gestores (sin dependencias)
│   └── icons.js         AppIcon: catálogo SVG (geometría Lucide, ISC) y helpers de UI
├── styles/              common.css, popup.css, panel.css, content.css, privacy.css
├── assets/fonts/        Sora y Manrope (woff2 locales)
├── icons/               Iconos PNG/SVG
└── tests/
    ├── vault.test.mjs   Pruebas unitarias de lib/vault.js (Node, sin red)
    ├── cloud.test.mjs   Integración contra la API AsyncVault (requiere API + Postgres)
    ├── e2e.mjs          Prueba E2E con Playwright + Chromium real y extensión cargada
    └── fixtures/        Páginas HTML de prueba (login, registro, sin login)
```

## Sello de integridad y página de transparencia

La extensión incluye `integrity.json`, un sello SHA-256 de todos los archivos que se cargan en el navegador (se excluyen `tests/`, `scripts/`, `README.md` e `integrity.json`). La regla es reproducible a mano: para cada archivo en orden de ruta se concatena `ruta + NUL + tamaño_en_bytes + NUL + contenido`, y del conjunto se calcula un SHA-256.

- **En el panel** (`Ajustes → Seguridad y privacidad` o la barra lateral **Seguridad**): el bloque **Sello de integridad** muestra la versión, el número de archivos y la huella; al abrir la vista recalcula la huella leyendo los archivos instalados y la compara con `integrity.json`. Incluye botón para copiar, comparar con otra huella y abrir la página de transparencia.
- **Página pública `privacy.html`** (también accesible desde `chrome-extension://<id>/privacy.html`): explica el modelo de cifrado, quién ve cada dato y los límites honestos; calcula la huella en el propio navegador y permite compararla con otra publicación o verificar de nuevo los archivos.
- **Al cambiar cualquier archivo de la extensión**: ejecuta `node scripts/build-background.mjs` (si tocaste `lib/` o `background.core.js`) y después `node scripts/build-sello.mjs` para regenerar `integrity.json`, y vuelve a pasar `node tests/vault.test.mjs`.

```bash
node scripts/build-background.mjs   # solo si cambian lib/*.js o background.core.js
node scripts/build-sello.mjs        # actualiza integrity.json (siempre que cambie un archivo)
node tests/vault.test.mjs           # incluye la comprobación de que el sello coincide con los archivos
```

El sello es un mecanismo de **integridad verificable**, no una firma digital ni una garantía contra un atacante con control total del equipo: si alguien modifica un archivo y regenera el sello, la comparación con una huella publicada por un canal de confianza (o con la que apuntaste antes) es la que delata el cambio.

## Pruebas

```bash
# unitarias (34 pruebas): cifrado, bloqueo, mantener sesión, fuerza bruta, CRUD, tipos de elemento,
# papelera/restauración/purga a 30 días, carpetas, import/export v2, reglas de contraseña y sello de integridad…
node tests/vault.test.mjs

# E2E (33 pasos): carga la extensión en Chromium contra una API AsyncVault simulada local,
# crea la cuenta y la bóveda, guarda y rellena en una página real, popup, panel, bloqueo,
# sincronización/logout/login, tipos de elemento, carpetas, papelera, i18n, centro de
# seguridad, sello de integridad/página de transparencia y desbloqueo.
# Capturas en tests/shots/.
node tests/e2e.mjs

# Integración directa extensión ↔ API real o de staging (requiere la API y PostgreSQL del Hub)
ASYNCVAULT_TEST_URL=http://127.0.0.1:18081 node tests/cloud.test.mjs
```

### Servidor de sincronización (Asyncode Hub)

El backend vive en `../asyncodehub` (Rust/axum). La extensión habla con `https://hub.asyncode.cl` por defecto; la URL se puede cambiar en **Ajustes → Sincronización AsyncVault**. En el servidor hay que activar:

1. Crear la base y sus tablas con `db/asyncvault.sql` (en Docker se aplica como `02-asyncvault.sql` al inicializar un volumen nuevo; si el volumen ya existe, ejecutarlo a mano con `psql` como superusuario).
2. Definir `ASYNCVAULT_DATABASE_URL` (p. ej. `postgres://asyncode:<pass>@127.0.0.1:5432/asyncvault`). Si falta, el Hub arranca igual y `/api/vault/*` responde `503`.
3. Añadir el id de la extensión a `ASYNCVAULT_EXTENSION_IDS` (separados por comas) para que CORS permita su `Origin: chrome-extension://<id>` solo en `/api/vault/*`.

El E2E usa por defecto un Playwright y un Chromium locales; se pueden indicar otras rutas con `PW_PATH=...` y `CHROME=...`. Con `HEADLESS=0` se ve la ventana.
