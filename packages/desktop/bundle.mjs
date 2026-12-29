// Builds everything the desktop app needs into out/: the two Node bundles, the web UI and the star catalogs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const out = path.join(here, 'out');
const DATA = ['stars.json', 'star-names.json', 'dso.json', 'constellations.json', 'milkyway.json', 'cities.json', 'SOURCES.md'];

const missing = DATA.filter((f) => !fs.existsSync(path.join(root, 'data', f)));
if (missing.length) throw new Error(`missing data/${missing.join(', ')}: run \`npm run fetch-data\` first`);

fs.rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: { main: path.join(here, 'src/main.ts'), server: path.join(here, 'src/server.ts') },
  outdir: out, outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'],
  // config.ts derives its (unused here) default paths from import.meta.url, which CommonJS doesn't have
  banner: { js: "const __metaUrl = require('node:url').pathToFileURL(__filename).href;" }, define: { 'import.meta.url': '__metaUrl' },
  logLevel: 'warning',
});
execFileSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], { cwd: path.join(root, 'packages/web'), stdio: 'inherit' });
fs.cpSync(path.join(root, 'packages/web/dist'), path.join(out, 'resources/web'), { recursive: true });
fs.mkdirSync(path.join(out, 'resources/data'));
for (const f of DATA) fs.copyFileSync(path.join(root, 'data', f), path.join(out, 'resources/data', f));
console.log(`desktop bundle ready in ${path.relative(root, out)}`);
