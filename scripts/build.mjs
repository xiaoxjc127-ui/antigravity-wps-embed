import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const LOCAL_NODE_MODULES = path.join(ROOT, 'node_modules');
const EXTRA_NODE_MODULES = process.env.WPS_EMBED_NODE_MODULES
  ? path.resolve(process.env.WPS_EMBED_NODE_MODULES)
  : '';
const nodePaths = [LOCAL_NODE_MODULES, EXTRA_NODE_MODULES].filter(Boolean);

const req = createRequire(import.meta.url);
let esbuild;
for (const dir of nodePaths) {
  try {
    esbuild = req(path.join(dir, 'esbuild'));
    break;
  } catch {
    // try next search path
  }
}
if (!esbuild) {
  console.error('Could not resolve "esbuild". Please run "npm install" first.');
  process.exit(1);
}

async function buildUi() {
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'app.js')],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2022', 'chrome114'],
    nodePaths,
    write: false,
    define: {
      'process.env.NODE_ENV': '"production"',
      global: 'window',
    },
  });

  const jsCode = result.outputFiles[0].text;
  const cssCode = await fs.readFile(path.join(ROOT, 'src', 'styles.css'), 'utf-8');
  const template = await fs.readFile(path.join(ROOT, 'src', 'template.html'), 'utf-8');

  const safeJs = jsCode.replace(/<\/script>/gi, '<\\/script>');
  const safeCss = cssCode.replace(/<\/style>/gi, '<\\/style>');

  const html = template
    .replace('/*__INLINE_CSS__*/', () => safeCss)
    .replace('/*__INLINE_JS__*/', () => safeJs);

  const distDir = path.join(ROOT, 'dist');
  await fs.mkdir(distDir, { recursive: true });
  const outPath = path.join(distDir, 'app.html');
  await fs.writeFile(outPath, html, 'utf-8');
  console.log(`Built ${outPath} (${(Buffer.byteLength(html, 'utf-8') / 1024).toFixed(1)} KiB)`);
}

async function buildServer() {
  const distDir = path.join(ROOT, 'dist');
  await fs.mkdir(distDir, { recursive: true });
  const outPath = path.join(distDir, 'server.mjs');

  await esbuild.build({
    entryPoints: [path.join(ROOT, 'server', 'index.mjs')],
    bundle: true,
    minify: true,
    platform: 'node',
    format: 'esm',
    target: ['node22'],
    nodePaths,
    outfile: outPath,
    banner: {
      js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
    },
  });
  const stat = await fs.stat(outPath);
  console.log(`Built ${outPath} (${(stat.size / 1024).toFixed(1)} KiB)`);
}

async function main() {
  await buildUi();
  await buildServer();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
