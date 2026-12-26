# AsyncVault · textos listos para Chrome Web Store

Copia estos textos en la pestaña **Store listing** y en **Privacy practices** del
[Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole).

## Datos del elemento

- **Nombre** (manifest): `AsyncVault · gestor de contraseñas`
- **Resumen / descripción corta** (117 caracteres, manifest):
  `Bóveda cifrada con AES-256-GCM: ni el servidor ni terceros pueden leer tus contraseñas, tarjetas, notas y documentos.`
- **Categoría**: Productividad
- **Idioma**: Español (Latinoamérica) o Español
- **Política de privacidad (URL pública)**:
  `https://hub.asyncode.cl/asyncvault/privacidad`
- **Página principal**: `https://hub.asyncode.cl/hub` (opcional)
- **Soporte / contacto**: `contacto@asyncode.cl`
- **Precio**: Gratis
- **Versión**: `1.0.0`
- **ZIP para subir**: `store/asyncvault-1.0.0.zip` (generado localmente; no versionado)

## Descripción detallada

```text
AsyncVault es un gestor de contraseñas que cifra tu bóveda en tu propio dispositivo antes de enviarla a tu cuenta. Tu contraseña maestra nunca se envía ni se guarda en un servidor: ni el servidor ni el desarrollador pueden leer tus contraseñas, tarjetas, notas, contactos, passkeys ni documentos.

CIFRADO EN TU DISPOSITIVO
- Cifrado AES-256-GCM con clave derivada de tu contraseña maestra mediante PBKDF2-SHA256 (310 000 iteraciones y sal aleatoria) y combinada con una segunda llave aleatoria de 32 bytes por bóveda que custodia el servidor mediante HKDF-SHA256: hacen falta ambas.
- La bóveda se guarda cifrada en tu cuenta AsyncVault a través de su API; tu contraseña maestra nunca sale de tu dispositivo. Dos cuentas con la misma contraseña maestra usan llaves y cifrados distintos.
- Sin analítica, sin publicidad, sin rastreadores de terceros y sin código remoto: fuentes, iconos y estilos van incluidos en la extensión.

GUARDA TODO EN UN SOLO LUGAR
- Contraseñas, passkeys, notas seguras, tarjetas, contactos y documentos cifrados, cada tipo en su propia sección.
- Carpetas, favoritos, papelera con recuperación durante 30 días y generador de contraseñas seguras.
- Adjunta documentos cifrados y expórtalos solo cuando tú lo pidas.
- Importa y exporta en JSON, Excel (.xlsx) o CSV: plantillas descargables, formato NordPass y compatibilidad con exportaciones de Chrome, Bitwarden, LastPass, 1Password, KeePass y Dashlane. Un asistente en 2 pasos te guía para elegir qué contiene cada columna y qué campos cargar, con opción «No se carga» para lo que no quieras importar. Antes de importar se validan encabezados, campos y datos (URL, correo, teléfono, tarjeta con Luhn, CVC, caducidad y longitudes): cualquier error se muestra con detalle y bloquea la importación completa.

RELLENA TUS INICIOS DE SESIÓN
- Cuando enfocas un campo de usuario o contraseña en una web, AsyncVault te muestra las credenciales guardadas para ese sitio y las rellena únicamente cuando pulsas «Rellenar».
- También sugiere correos guardados y contraseñas nuevas en formularios de registro.
- Limpia el portapapeles tras copiar una contraseña.

CUENTA Y SINCRONIZACIÓN ENTRE DISPOSITIVOS
- Tu cuenta AsyncVault es la fuente de verdad: accede a tu bóveda cifrada desde cualquier dispositivo con la misma cuenta.
- El servidor solo recibe bloques cifrados, la segunda llave aleatoria de cada bóveda (que solo se entrega a una sesión autenticada) y metadatos mínimos; nunca tu contraseña maestra ni datos en claro.
- La bóveda no se guarda en disco: vive en la memoria de sesión del navegador mientras está abierta. En disco solo quedan la sesión de cuenta y la clave final de la sesión si activas «Mantener sesión»; sin esa opción, no queda nada local.
- Recuperación de cuenta por correo: envía una contraseña temporal de cuenta (nunca la contraseña maestra de la bóveda). Debes cambiarla al ingresar.

SEGURIDAD VERIFICABLE
- Sello de integridad SHA-256 de los archivos de la extensión, verificable desde la propia extensión y en https://hub.asyncode.cl/asyncvault/privacidad.
- Código legible y sin ofuscar.

LÍMITES HONESTOS
- Si olvidas tu contraseña maestra, no hay recuperación posible.
- La segunda llave no sustituye a tu contraseña maestra: si alguien conoce tu maestra y además accede a tu cuenta o a la base de datos, podría descifrar la bóveda.
- La pista opcional se guarda sin cifrar.
- Las copias y hojas exportadas (JSON, Excel, CSV) van en claro y no se suben a ningún servidor; guárdalas en un lugar seguro y bórralas al terminar. Excel/CSV no incluyen adjuntos, passkeys ni papelera: para una copia fiel usa JSON.
- Un dispositivo desbloqueado o comprometido puede exponer lo que muestre en pantalla.
```

## Capturas y recursos gráficos

- `screenshots/01-inicio.png` — Inicio: sitio actual y salud de la bóveda
- `screenshots/02-contrasenas.png` — Todos los elementos: contraseñas guardadas
- `screenshots/03-tipos.png` — Passkeys, tarjetas, notas seguras y carpetas
- `screenshots/04-seguridad-sello.png` — Seguridad, privacidad y sello de integridad
- `screenshots/05-generador.png` — Generador de contraseñas
- `promo-440x280.png` — Imagen promocional pequeña (opcional)
- `marquee-1400x560.png` — Imagen promocional grande (opcional)
- `icon-128.png` — Icono de la tienda (128×128; también está en el manifest)

Las capturas están a 1280×800 (PNG), el tamaño exigido por Chrome Web Store.

## Privacy practices · propósito único

```text
AsyncVault es una bóveda de contraseñas y datos sensibles que cifra todo en el dispositivo del usuario, guarda la bóveda cifrada en su cuenta AsyncVault a través de la API y rellena formularios de inicio de sesión cuando el usuario lo pide.
```

## Privacy practices · justificación de permisos

| Permiso | Justificación |
| --- | --- |
| `storage` | Mantener en la memoria de sesión del navegador la sesión de cuenta, la bóveda, los ajustes y el idioma. Solo si el usuario activa «Mantener sesión» se guardan en disco la sesión de cuenta y la clave final de la sesión (nunca la bóveda). |
| `unlimitedStorage` | La bóveda puede incluir documentos y archivos cifrados adjuntos grandes. |
| `tabs` | Localizar la pestaña activa para ofrecer y rellenar credenciales en el sitio actual cuando el usuario lo solicita. |
| `alarms` | Programar el bloqueo automático de la bóveda tras inactividad. |
| `clipboardRead` | Solo se usa para comparar el portapapeles con la contraseña recién copiada y vaciarlo tras el tiempo configurado. El contenido leído no se transmite ni se almacena. |
| Host `https://hub.asyncode.cl/*` | Comunicación con la API de cuenta y almacenamiento cifrado de AsyncVault; la bóveda viaja cifrada y la API custodia la segunda llave aleatoria de la bóveda, que solo entrega a una sesión autenticada. |
| Content script en `http://*/*` y `https://*/*` | Detectar campos de usuario/contraseña y mostrar la tarjeta de relleno en la página. Solo rellena tras una acción del usuario. No recopila ni transmite el historial de navegación ni el contenido de las páginas. |

## Privacy practices · código remoto

- **¿Usa código remoto?** No. Todo el JavaScript, CSS, fuentes e iconos están incluidos en el paquete de la extensión. No hay `eval`, `new Function` ni scripts remotos.

## Privacy practices · uso de datos (declaración orientativa)

Declara en el dashboard únicamente lo que realmente se trata, sin marcar «vender» ni «fines no relacionados»:

- **Información personal**: nombre y correo electrónico de la cuenta AsyncVault.
- **Información de autenticación**: contraseña de cuenta (hash bcrypt en el servidor), segunda llave aleatoria de la bóveda (64 hex en el servidor, combinada en el cliente con la contraseña maestra) y credenciales de la bóveda (cifradas en el cliente).
- **Información financiera y de pago**: tarjetas que el usuario decida guardar en su bóveda (cifradas en el cliente; el servidor solo ve texto cifrado).
- **Contenido del usuario**: notas, contactos, passkeys y documentos que el usuario guarde (cifrados en el cliente).
- **Contenido del sitio web**: se procesa localmente en la página para rellenar credenciales; no se envía al servidor ni se usa para otra finalidad.

Certificaciones que aplican:

- No se venden datos a terceros.
- No se usan ni transfieren datos para fines no relacionados con el propósito único.
- No se usan datos para evaluar solvencia o crédito.
- Todos los datos en tránsito van por HTTPS y el contenido de la bóveda va cifrado de extremo a extremo desde el cliente.

## Instrucciones para el revisor (opcional, recomendado)

```text
AsyncVault requiere una cuenta AsyncVault: al abrir la extensión, crea una cuenta (se envía un código de 6 dígitos al correo), elige una contraseña maestra y guarda una credencial de prueba. La bóveda se guarda cifrada en la cuenta a través de la API; en el dispositivo solo queda la sesión de cuenta mientras está iniciada. Para probar el relleno, visita un formulario de inicio de sesión y usa la tarjeta de AsyncVault.
```

Si se quiere que el revisor pruebe la sincronización, crear una cuenta de prueba en producción y añadir sus credenciales en este campo (el código de verificación se envía al correo de esa cuenta).

## Pendientes externos (no están en el repositorio)

1. Cuenta de desarrollador de Chrome Web Store registrada y verificada (pago único de USD 5 si es nueva) con verificación en dos pasos.
2. Subir `store/asyncvault-1.0.0.zip` y completar la pestaña Store listing.
3. Completar Privacy practices con los textos de arriba (propósito único, justificaciones, uso de datos, código remoto).
4. Publicar la política de privacidad en `https://hub.asyncode.cl/asyncvault/privacidad` (ya incluida en Asyncode Hub).
5. Tras el primer upload, copiar el **ID de la extensión** que asigne Chrome Web Store, ponerlo en `ASYNCVAULT_EXTENSION_IDS` del `.env` de producción y reiniciar la API del Hub (defensa en profundidad CORS; la extensión ya puede sincronizar gracias a `host_permissions`).
6. Enviar a revisión. La primera revisión suele tardar de horas a varios días.
