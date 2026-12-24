# Artefactos para Chrome Web Store

Esta carpeta **no forma parte del paquete de la extensión** ni del sello de
integridad (ver `scripts/build-sello.mjs` y `privacy.js`).

- `LISTING.md`: textos listos para copiar en el dashboard.
- `screenshots/`: 5 capturas 1280×800.
- `promo-440x280.png` y `marquee-1400x560.png`: imágenes promocionales opcionales.
- `icon-128.png`: icono de tienda 128×128.
- `asyncvault-1.0.0.zip`: paquete para subir (generado localmente, ignorado por git).

## Generar el ZIP de nuevo

Solo se incluyen los archivos que se cargan en la extensión más `integrity.json`
(necesario para que `privacy.html` verifique el sello). Se excluyen `tests/`,
`scripts/`, `store/`, `README.md`, `logo.png`, `.git`, `node_modules` y
`.DS_Store`.

```bash
cd AsyncVault
node scripts/build-sello.mjs
python3 - <<'PY'
import json, os, zipfile
manifest = json.load(open('manifest.json'))
integrity = json.load(open('integrity.json'))
files = sorted(set(integrity['files']) | {'integrity.json'})
out = f"store/asyncvault-{manifest['version']}.zip"
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in files:
        z.write(f, f)
print(out, len(files), 'archivos')
PY
```
