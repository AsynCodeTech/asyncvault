// Calcula el sello de integridad de la extensión y actualiza integrity.json.
// Ejecutar tras CUALQUIER cambio en los archivos que se cargan en la extensión:
//   node scripts/build-background.mjs && node scripts/build-sello.mjs
// El sello es SHA-256 sobre el nombre + contenido de cada archivo, ordenados
// por ruta: así cualquiera puede recalcularlo a mano y comprobar que su copia
// coincide con la publicada (sellos de integridad, no firmas).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Archivos que forman el sello y que se cargan/ejecutan en la extensión.
// privacy.html mantiene esta misma lista (para recalcularlo en el navegador).
export const SEAL_EXCLUDED_DIRS = ['tests', 'scripts', 'store', 'node_modules', '.git'];
// Archivos de la extensión que se cargan/ejecutan. Se excluyen tests, README,
// integrity.json y scripts (no se cargan en el navegador).
const SKIP_DIRS = new Set(SEAL_EXCLUDED_DIRS);
const SKIP_FILES = new Set(['integrity.json', 'README.md', 'logo.png', '.DS_Store']);

export function listFiles(dir = root, rel = '') {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || SKIP_FILES.has(name)) continue;
    const abs = path.join(dir, name);
    const r = rel ? rel + '/' + name : name;
    const st = statSync(abs);
    if (st.isDirectory()) { if (!SKIP_DIRS.has(name)) out.push(...listFiles(abs, r)); }
    else if (st.isFile()) out.push(r);
  }
  return out.sort();
}

export function computeIntegrity(rootDir = root) {
  const manifest = JSON.parse(readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  const files = listFiles(rootDir);
  const h = createHash('sha256');
  const per = {};
  for (const f of files) {
    const buf = readFileSync(path.join(rootDir, f));
    const fh = createHash('sha256').update(buf).digest('hex');
    per[f] = fh;
    h.update(f + '\0' + buf.length + '\0');
    h.update(buf);
  }
  return { name: manifest.name, version: manifest.version, fileCount: files.length, files, sha256: h.digest('hex'), perFile: per };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const res = computeIntegrity(root);
  const out = {
    app: 'AsyncVault',
    schema: 1,
    version: res.version,
    fileCount: res.fileCount,
    sha256: res.sha256,
    generatedAt: new Date().toISOString(),
    algo: 'SHA-256 sobre cada ruta relativa + NUL + tamaño + contenido, ordenado por ruta',
    files: res.perFile,
  };
  writeFileSync(path.join(root, 'integrity.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`integrity.json actualizado · v${res.version} · ${res.fileCount} archivos · ${res.sha256}`);
}
