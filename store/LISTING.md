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
AsyncVault es un gestor de contraseñas que cifra tu bóveda en tu propio dispositivo antes de guardarla. Tu contraseña maestra nunca se envía ni se guarda en un servidor: ni el servidor ni el desarrollador pueden leer tus contraseñas, tarjetas, notas, contactos, passkeys ni documentos.

CIFRADO EN TU EQUIPO
- Cifrado AES-256-GCM con clave derivada de tu contraseña maestra mediante PBKDF2-SHA256 (310 000 iteraciones y sal aleatoria).
- La bóveda se guarda cifrada localmente y funciona sin conexión.
- Sin analítica, sin publicidad, sin rastreadores de terceros y sin código remoto: fuentes, iconos y estilos van incluidos en la extensión.

GUARDA TODO EN UN SOLO LUGAR
- Contraseñas, passkeys, notas seguras, tarjetas, contactos y documentos cifrados, cada tipo en su propia sección.
- Carpetas, favoritos, papelera con recuperación durante 30 días y generador de contraseñas seguras.
- Adjunta documentos cifrados y expórtalos solo cuando tú lo pidas.

RELLENA TUS INICIOS DE SESIÓN
- Cuando enfocas un campo de usuario o contraseña en una web, AsyncVault te muestra las credenciales guardadas para ese sitio y las rellena únicamente cuando pulsas «Rellenar».
- También sugiere correos guardados y contraseñas nuevas en formularios de registro.
- Limpia el portapapeles tras copiar una contraseña.

SINCRONIZACIÓN OPCIONAL ENTRE DISPOSITIVOS
- Con una cuenta AsyncVault puedes sincronizar tu bóveda cifrada entre equipos.
- El servidor solo recibe bloques cifrados y metadatos mínimos; nunca tu contraseña maestra ni datos en claro.
- Puedes usar AsyncVault sin cuenta y sin sincronización.
- Recuperación de cuenta por correo: envía una contraseña temporal de cuenta (nunca la contraseña maestra de la bóveda). Debes cambiarla al ingresar.

SEGURIDAD VERIFICABLE
- Sello de integridad SHA-256 de los archivos de la extensión, verificable desde la propia extensión y en https://hub.asyncode.cl/asyncvault/privacidad.
- Código legible y sin ofuscar.

LÍMITES HONESTOS
- Si olvidas tu contraseña maestra, no hay recuperación posible.
- La pista opcional se guarda sin cifrar.
- Las copias exportadas van en claro; guárdalas en un lugar seguro.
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
AsyncVault es una bóveda de contraseñas y datos sensibles que cifra todo en el dispositivo del usuario, rellena formularios de inicio de sesión cuando el usuario lo pide y, de forma opcional, sincroniza la bóveda cifrada entre dispositivos mediante una cuenta AsyncVault.
```

## Privacy practices · justificación de permisos

| Permiso | Justificación |
| --- | --- |
| `storage` | Guardar localmente la bóveda cifrada, la sesión y los ajustes del usuario. |
| `unlimitedStorage` | La bóveda puede incluir documentos y archivos cifrados adjuntos que superan la cuota estándar de almacenamiento local. |
| `tabs` | Localizar la pestaña activa para ofrecer y rellenar credenciales en el sitio actual cuando el usuario lo solicita. |
| `alarms` | Programar el bloqueo automático de la bóveda tras inactividad. |
| `clipboardRead` | Solo se usa para comparar el portapapeles con la contraseña recién copiada y vaciarlo tras el tiempo configurado. El contenido leído no se transmite ni se almacena. |
| Host `https://hub.asyncode.cl/*` | Comunicación con el servicio opcional de cuenta y sincronización AsyncVault; la bóveda viaja cifrada. |
| Content script en `http://*/*` y `https://*/*` | Detectar campos de usuario/contraseña y mostrar la tarjeta de relleno en la página. Solo rellena tras una acción del usuario. No recopila ni transmite el historial de navegación ni el contenido de las páginas. |

## Privacy practices · código remoto

- **¿Usa código remoto?** No. Todo el JavaScript, CSS, fuentes e iconos están incluidos en el paquete de la extensión. No hay `eval`, `new Function` ni scripts remotos.

## Privacy practices · uso de datos (declaración orientativa)

Declara en el dashboard únicamente lo que realmente se trata, sin marcar «vender» ni «fines no relacionados»:

- **Información personal**: nombre y correo electrónico de la cuenta (solo si el usuario activa la sincronización).
- **Información de autenticación**: contraseña de cuenta (hash bcrypt en el servidor) y credenciales de la bóveda (cifradas en el cliente).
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
AsyncVault funciona sin cuenta ni conexión: al abrir la extensión, crea una contraseña maestra y pruebe a guardar una credencial, generar una contraseña o rellenar un formulario de acceso. La sincronización con cuenta es opcional y requiere un correo propio para recibir el código de verificación. No se necesita ninguna cuenta para probar las funciones locales de la bóveda.
```

Si se quiere que el revisor pruebe la sincronización, crear una cuenta de prueba en producción y añadir sus credenciales en este campo (el código de verificación se envía al correo de esa cuenta).

## Pendientes externos (no están en el repositorio)

1. Cuenta de desarrollador de Chrome Web Store registrada y verificada (pago único de USD 5 si es nueva) con verificación en dos pasos.
2. Subir `store/asyncvault-1.0.0.zip` y completar la pestaña Store listing.
3. Completar Privacy practices con los textos de arriba (propósito único, justificaciones, uso de datos, código remoto).
4. Publicar la política de privacidad en `https://hub.asyncode.cl/asyncvault/privacidad` (ya incluida en Asyncode Hub).
5. Tras el primer upload, copiar el **ID de la extensión** que asigne Chrome Web Store, ponerlo en `ASYNCVAULT_EXTENSION_IDS` del `.env` de producción y reiniciar la API del Hub (defensa en profundidad CORS; la extensión ya puede sincronizar gracias a `host_permissions`).
6. Enviar a revisión. La primera revisión suele tardar de horas a varios días.
