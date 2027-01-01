import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SERVER_PATH = path.join(ROOT, 'dist', 'server.mjs');
const DATA_DIR = process.argv[2] || path.join(os.tmpdir(), 'wps-embed-selftest');

const proc = spawn('node', [SERVER_PATH, `--data-dir=${DATA_DIR}`], {
  stdio: ['pipe', 'pipe', 'pipe'],
});

let stderrBuf = '';
proc.stderr.on('data', (d) => { stderrBuf += d.toString(); });

const rl = readline.createInterface({ input: proc.stdout });
const pending = new Map();
let nextId = 1;

rl.on('line', (line) => {
  const s = line.trim();
  if (!s) return;
  try {
    const msg = JSON.parse(s);
    if (msg.id && pending.has(msg.id)) {
      const { resolve } = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    }
  } catch {
    // ignore
  }
});

function rpc(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timeout waiting for ${method}. stderr: ${stderrBuf}`));
    }, 15000);
    pending.set(id, {
      resolve: (v) => { clearTimeout(t); resolve(v); },
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

async function run() {
  const init = await rpc('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'self-test', version: '1.1.0' },
  });
  if (!init.result?.serverInfo) throw new Error('initialize failed');
  console.log('✓ initialize:', init.result.serverInfo.name, init.result.serverInfo.version);

  const tools = await rpc('tools/list');
  const toolList = tools.result?.tools || [];
  const names = toolList.map((t) => t.name);
  console.log('✓ tools/list:', names.join(', '));
  for (const req of ['view_office_file', 'open_wps', 'probe_wps_embed', 'app_attach_file', 'app_ingest_blob', 'app_locate_file', 'app_set_prefs']) {
    if (!names.includes(req)) throw new Error(`Missing tool: ${req}`);
  }

  const viewTool = toolList.find((t) => t.name === 'view_office_file');
  const exts = viewTool?._meta?.['com.google.antigravity/ui']?.entrypoints?.[0]?.extensions || [];
  for (const mustHave of ['.docx', '.xlsx', '.pptx', '.pdf', '.ofd', '.csv', '.wps', '.et', '.dps']) {
    if (!exts.includes(mustHave)) throw new Error(`Missing extension in type:file entrypoint: ${mustHave}`);
  }
  for (const mustNotHave of ['.md', '.txt', '.json', '.py', '.png', '.svg']) {
    if (exts.includes(mustNotHave)) throw new Error(`Native extension should NOT be claimed: ${mustNotHave}`);
  }
  console.log(`✓ file entrypoint extensions (${exts.length}):`, exts.join(' '));

  const resRead = await rpc('resources/read', { uri: 'ui://wps-embed/app.html' });
  const content = resRead.result?.contents?.[0];
  if (!content?.text || !content.text.includes('dir-details')) throw new Error('Invalid app.html content');
  console.log(`✓ resources/read: ${content.mimeType} (${(Buffer.byteLength(content.text) / 1024).toFixed(1)} KiB)`);

  const probeRes = await rpc('tools/call', { name: 'probe_wps_embed', arguments: {} });
  const sc = probeRes.result?.structuredContent;
  if (!sc?.ok || !sc?.wps?.pdf) throw new Error(`probe failed or missing wps.pdf: ${JSON.stringify(probeRes)}`);
  console.log('✓ probe_wps_embed:', {
    dpiMode: sc.dpiMode,
    preferredSuite: sc.preferredSuite,
    wpsPdf: sc.wps.pdf,
    extCount: sc.supportedExtensions?.length,
  });

  // Test direct file_entrypoint with opaque URI + app_ingest_blob
  const viewRes = await rpc('tools/call', {
    name: 'view_office_file',
    arguments: { file: { name: 'demo.pdf', resourceUri: 'antigravity-file://opaque-test' } },
  });
  if (viewRes.result?.structuredContent?.mode !== 'file_entrypoint') {
    throw new Error('view_office_file did not return file_entrypoint mode');
  }
  console.log('✓ view_office_file (opaque URI): mode=file_entrypoint');

  const ingestRes = await rpc('tools/call', {
    name: 'app_ingest_blob',
    arguments: { fileName: 'demo.pdf', base64: Buffer.from('%PDF-1.4\n').toString('base64') },
  });
  const ingestedPath = ingestRes.result?.structuredContent?.filePath;
  if (!ingestedPath || !fs.existsSync(ingestedPath) || !ingestRes.result?.structuredContent?.isCachedCopy) {
    throw new Error('app_ingest_blob failed or missing isCachedCopy flag');
  }
  console.log('✓ app_ingest_blob (isCachedCopy=true):', ingestedPath);

  const prefsRes = await rpc('tools/call', {
    name: 'app_set_prefs',
    arguments: { onHostExit: 'restore', preferredSuite: 'office', onboardingDone: true, pdfPreferWps: false },
  });
  const st1 = prefsRes.result?.structuredContent?.status;
  if (st1?.onHostExit !== 'restore' || st1?.preferredSuite !== 'office' || st1?.onboardingDone !== true || st1?.pdfPreferWps !== false) {
    throw new Error(`app_set_prefs failed: ${JSON.stringify(st1)}`);
  }
  const prefsRes2 = await rpc('tools/call', {
    name: 'app_set_prefs',
    arguments: { onHostExit: 'close', preferredSuite: 'wps', onboardingDone: true, pdfPreferWps: true },
  });
  const st2 = prefsRes2.result?.structuredContent?.status;
  if (st2?.onHostExit !== 'close' || st2?.preferredSuite !== 'wps' || st2?.pdfPreferWps !== true) {
    throw new Error(`app_set_prefs restore failed: ${JSON.stringify(st2)}`);
  }
  console.log('✓ app_set_prefs: onHostExit / preferredSuite / onboardingDone / pdfPreferWps persisted');

  proc.stdin.end();
  await new Promise((r) => proc.once('exit', r));
  console.log('ALL SELF-TESTS PASSED');
}

run().catch((err) => {
  console.error('SELF-TEST FAILED:', err);
  proc.kill();
  process.exit(1);
});
