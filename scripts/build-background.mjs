// Genera background.js autocontenido (sin importScripts ni módulos ES):
// concatena lib/util.js, lib/crypto.js, lib/import.js, lib/vault.js, lib/cloud.js y background.core.js.
// Ejecutar tras cambiar lib/*.js o background.core.js:  node scripts/build-background.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const parts = ['lib/util.js', 'lib/crypto.js', 'lib/import.js', 'lib/vault.js', 'lib/cloud.js', 'background.core.js'];
const header = `/* AsyncVault · service worker autocontenido.
 * GENERADO por scripts/build-background.mjs: no editar a mano; editar
 * background.core.js o lib/*.js y volver a ejecutar el script.
 * Se concatena todo en un solo archivo para que Chrome registre el service
 * worker sin depender de importScripts ni de módulos ES.
 */
`;
const body = parts.map((f) => `/* ---- ${f} ---- */\n` + readFileSync(path.join(root, f), 'utf8').trimEnd() + '\n').join('\n');
writeFileSync(path.join(root, 'background.js'), header + '\n' + body);
console.log('background.js actualizado (' + parts.length + ' partes)');
