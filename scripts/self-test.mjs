import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  WPS_EXTS,
  WIN_PATH_RE,
  isSupportedFileExt,
  extractSafeBaseName,
  isPathInsideRoot,
  fileUriToLocalPath,
  normalizePath,
  sanitizeIngestFileName,
  validateIngestPayload,
} from '../server/helpers.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SERVER_PATH = path.join(ROOT, 'dist', 'server.mjs');
const DATA_DIR = process.argv[2] || path.join(os.tmpdir(), 'wps-embed-selftest');

function runJsPureUnitTests() {
  // 1. Extension whitelist (23 supported formats)
  assert.equal(WPS_EXTS.length, 23);
  for (const ok of ['a.docx', 'b.XLSX', 'c.pptx', 'd.pdf', 'e.ofd', 'f.wps', 'g.et', 'h.dps', 'i.csv', 'j.tsv']) {
    assert.equal(isSupportedFileExt(ok), true, `Expected supported: ${ok}`);
  }
  for (const bad of ['a.md', 'b.txt', 'c.exe', 'd.bat', 'e.ini', 'f.png', 'noext', '']) {
    assert.equal(isSupportedFileExt(bad), false, `Expected rejected: ${bad}`);
  }

  // 2. Basename & traversal guards
  assert.equal(extractSafeBaseName('..\\..\\..\\Windows\\win.ini'), 'win.ini');
  assert.equal(extractSafeBaseName('../../dir/report.docx'), 'report.docx');
  assert.equal(extractSafeBaseName('..'), '');
  assert.equal(extractSafeBaseName('.'), '');
  assert.equal(extractSafeBaseName('   '), '');

  assert.equal(isPathInsideRoot('C:\\Users\\demo\\Desktop\\report.docx', 'C:\\Users\\demo\\Desktop'), true);
  assert.equal(isPathInsideRoot('C:\\Users\\demo\\Desktop2\\report.docx', 'C:\\Users\\demo\\Desktop'), false);
  assert.equal(isPathInsideRoot('C:\\Windows\\win.ini', 'C:\\Users\\demo\\Desktop'), false);
  assert.equal(isPathInsideRoot('D:\\report.docx', 'C:\\Users\\demo\\Desktop'), false);

  // 3. URI / path normalization & regex extraction
  assert.equal(fileUriToLocalPath('file:///C:/tmp/a.docx'), path.resolve('C:\\tmp\\a.docx'));
  assert.equal(fileUriToLocalPath('file:///C%3A/tmp/my%20doc.pdf'), path.resolve('C:\\tmp\\my doc.pdf'));
  assert.equal(fileUriToLocalPath('antigravity-file://opaque-id'), '');
  assert.equal(normalizePath('"C:\\tmp\\demo.xlsx"'), path.resolve('C:\\tmp\\demo.xlsx'));

  const sampleText = '打开 C:\\work\\季度报告 2027.docx 和 file:///D:/docs/plan.pdf，忽略 C:\\work\\notes.txt';
  WIN_PATH_RE.lastIndex = 0;
  const matches = [];
  let m;
  while ((m = WIN_PATH_RE.exec(sampleText)) !== null) matches.push(m[1]);
  assert.deepEqual(matches, ['C:\\work\\季度报告 2027.docx', 'D:/docs/plan.pdf']);

  // 4. Ingest filename sanitization & payload cap
  assert.deepEqual(sanitizeIngestFileName('report.docx').safeName, 'report.docx');
  assert.deepEqual(sanitizeIngestFileName('..\\..\\escape.pdf').safeName, 'escape.pdf');
  assert.deepEqual(sanitizeIngestFileName('CON.docx').safeName, '_CON.docx');
  assert.deepEqual(sanitizeIngestFileName('nul.extra.pdf').safeName, '_nul.extra.pdf');
  assert.deepEqual(sanitizeIngestFileName('COM1.xlsx').safeName, '_COM1.xlsx');
  assert.deepEqual(sanitizeIngestFileName('LPT9.pptx').safeName, '_LPT9.pptx');
  assert.equal(sanitizeIngestFileName('evil.exe').ok, false);
  assert.equal(sanitizeIngestFileName('script.bat').ok, false);
  assert.equal(sanitizeIngestFileName('notes.txt').ok, false);
  assert.equal(sanitizeIngestFileName('..').ok, false);

  const validPayload = validateIngestPayload('demo.pdf', Buffer.from('%PDF-1.4\n').toString('base64'), 1024);
  assert.equal(validPayload.ok, true);
  assert.equal(validPayload.safeName, 'demo.pdf');
  const hugePayload = validateIngestPayload('demo.pdf', Buffer.alloc(64, 0x41).toString('base64'), 16);
  assert.equal(hugePayload.ok, false);
  console.log('✓ pure JS unit tests (whitelist / traversal / URI / ingest sanitizer)');
}

function resolvePythonBin() {
  if (process.env.WPS_EMBED_PYTHON) return { cmd: process.env.WPS_EMBED_PYTHON, args: [] };
  for (const c of [{ cmd: 'python', args: [] }, { cmd: 'py', args: ['-3'] }, { cmd: 'python3', args: [] }]) {
    const r = spawnSync(c.cmd, [...c.args, '--version'], { stdio: 'ignore', windowsHide: true });
    if (r.status === 0) return c;
  }
  return { cmd: 'python', args: [] };
}

function runPythonPureUnitTests() {
  if (process.platform !== 'win32') {
    console.log('✓ pure Python unit tests (skipped on non-Windows)');
    return;
  }
  const py = resolvePythonBin();
  const pyCode = `
import sys, os
sys.path.insert(0, os.path.join(${JSON.stringify(ROOT)}, "server"))
import win_embed as we

# 1. Extension parity
assert len(we.EXT_TO_APP) == 23, f"expected 23 exts, got {len(we.EXT_TO_APP)}"
assert we.is_supported_ext("C:/a/report.docx") is True
assert we.is_supported_ext("C:/a/book.OFD") is True
assert we.is_supported_ext("C:/a/notes.txt") is False
assert we.is_supported_ext("C:/a/run.exe") is False
assert we.is_supported_ext("C:/a/noext") is False

# 2. Suite routing
assert we.resolve_suite_order(".wps", "office", False, True, True)[0] == []
assert we.resolve_suite_order(".wps", "office", True, True, True) == (["wps"], "")
assert we.resolve_suite_order(".ofd", "office", True, True, True) == (["wps"], "")
assert we.resolve_suite_order(".pdf", "office", True, True, True) == (["wps", "office"], "")
assert we.resolve_suite_order(".pdf", "office", True, True, False) == (["office", "wps"], "")
assert we.resolve_suite_order(".docx", "office", True, True, True) == (["office", "wps"], "")
assert we.resolve_suite_order(".docx", "wps", True, True, True) == (["wps", "office"], "")
assert we.resolve_suite_order(".exe", "wps", True, True, True)[0] == []

# 3. Strict title matching (exact filename + bounded stem + short-stem protection)
true_cases = [
    ("report.docx - WPS Office", "report.docx"),
    ("[只读] report.docx (兼容模式) - Word", "report.docx"),
    ("WPS Office - report.docx", "report.docx"),
    ("report - Word", "report.docx"),
    ("report (兼容模式) - Word", "report.docx"),
    ("[只读] report - WPS Office", "report.docx"),
    ("1.xlsx - Excel", "1.xlsx"),
    ("a.docx - Word", "a.docx"),
]
for title, fname in true_cases:
    assert we.title_matches_document(title, fname) is True, f"expected True for ({title!r}, {fname!r})"

false_cases = [
    ("annual_report_2024.docx - Word", "report.docx"),
    ("my-report.docx - Word", "report.docx"),
    ("report_v2.docx - WPS Office", "report.docx"),
    ("report.docx.bak - Word", "report.docx"),
    ("report.pdf - WPS Office", "report.docx"),
    ("Annual report - Word", "report.docx"),
    ("report 2027 - Word", "report.docx"),
    ("1季度总结.xlsx - Excel", "1.xlsx"),
    ("11.xlsx - Excel", "1.xlsx"),
    ("2027-1.xlsx - Excel", "1.xlsx"),
    ("1 - Excel", "1.xlsx"),
    ("a - Word", "a.docx"),
    ("alpha.docx - Word", "a.docx"),
]
for title, fname in false_cases:
    assert we.title_matches_document(title, fname) is False, f"expected False for ({title!r}, {fname!r})"

# 4. Host title normalization & registry template command builder
assert we.normalize_host_title("(2) • My Project - Antigravity") == "• My Project - Antigravity"
assert we.normalize_host_title("• My Project - Antigravity") == "My Project - Antigravity"
exe = sys.executable
assert we._build_cmd_from_template(f'"{exe}" /flag "%1"', "C:\\\\doc.docx") == [exe, "/flag", "C:\\\\doc.docx"]
assert we._build_cmd_from_template(f'"{exe}" /flag', "C:\\\\doc.docx") == [exe, "/flag", "C:\\\\doc.docx"]
print("PYTHON_PURE_TESTS_OK")
`;
  const r = spawnSync(py.cmd, [...py.args, '-c', pyCode], {
    encoding: 'utf-8',
    windowsHide: true,
    timeout: 15000,
  });
  if (r.status !== 0 || !(r.stdout || '').includes('PYTHON_PURE_TESTS_OK')) {
    throw new Error(`Python pure unit tests failed:\nstdout: ${r.stdout}\nstderr: ${r.stderr}`);
  }
  console.log('✓ pure Python unit tests (23-ext whitelist / suite routing / strict title match / template)');
}

async function runMcpIntegrationTests() {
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

  const tmpTxt = path.join(os.tmpdir(), 'wps-embed-selftest-disallowed.txt');
  fs.writeFileSync(tmpTxt, 'not an office file', 'utf-8');

  try {
    const init = await rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'self-test', version: '1.6.1' },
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
    assert.equal(exts.length, 23, `Expected 23 extensions, got ${exts.length}`);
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

    // Environment-independent probe check: do NOT fail on Office-only or headless machines without WPS
    const probeRes = await rpc('tools/call', { name: 'probe_wps_embed', arguments: {} });
    const sc = probeRes.result?.structuredContent;
    if (!sc?.ok || !Array.isArray(sc.supportedExtensions) || sc.supportedExtensions.length !== 23) {
      throw new Error(`probe failed: ${JSON.stringify(probeRes)}`);
    }
    if (sc.wps) {
      if (!sc.wps.pdf && !sc.wps.word && !sc.wps.ksolaunch) {
        throw new Error(`wps object present but missing binaries: ${JSON.stringify(sc.wps)}`);
      }
    }
    if (sc.office) {
      if (!sc.office.word && !sc.office.excel && !sc.office.ppt) {
        throw new Error(`office object present but missing binaries: ${JSON.stringify(sc.office)}`);
      }
    }
    console.log('✓ probe_wps_embed:', {
      dpiMode: sc.dpiMode,
      preferredSuite: sc.preferredSuite,
      hasWps: Boolean(sc.wps),
      hasOffice: Boolean(sc.office),
      extCount: sc.supportedExtensions.length,
    });

    // Traversal check in app_locate_file
    const locTrav = await rpc('tools/call', {
      name: 'app_locate_file',
      arguments: { fileName: '..\\..\\..\\Windows\\win.ini' },
    });
    if (locTrav.result?.structuredContent?.ok || locTrav.result?.structuredContent?.filePath) {
      throw new Error(`Path traversal was not blocked: ${JSON.stringify(locTrav.result?.structuredContent)}`);
    }
    console.log('✓ app_locate_file: path traversal & disallowed extension blocked');

    // Extension whitelist in app_attach_file & open_wps
    const attachBad = await rpc('tools/call', {
      name: 'app_attach_file',
      arguments: { filePath: tmpTxt },
    });
    if (attachBad.result?.structuredContent?.ok !== false) {
      throw new Error(`app_attach_file failed to reject .txt: ${JSON.stringify(attachBad.result?.structuredContent)}`);
    }
    const openBad = await rpc('tools/call', {
      name: 'open_wps',
      arguments: { filePath: tmpTxt },
    });
    if (openBad.result?.structuredContent?.mode !== 'browse' || openBad.result?.structuredContent?.filePath) {
      throw new Error(`open_wps failed to reject .txt: ${JSON.stringify(openBad.result?.structuredContent)}`);
    }
    console.log('✓ app_attach_file & open_wps: unsupported extension (.txt) rejected');

    // Test direct file_entrypoint with opaque URI + app_ingest_blob safety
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

    const ingestReserved = await rpc('tools/call', {
      name: 'app_ingest_blob',
      arguments: { fileName: 'CON.docx', base64: Buffer.from('PK\x03\x04').toString('base64') },
    });
    const reservedPath = ingestReserved.result?.structuredContent?.filePath || '';
    if (!ingestReserved.result?.structuredContent?.ok || path.basename(reservedPath) !== '_CON.docx') {
      throw new Error(`Reserved device name not sanitized: ${JSON.stringify(ingestReserved.result?.structuredContent)}`);
    }

    const ingestDisallowed = await rpc('tools/call', {
      name: 'app_ingest_blob',
      arguments: { fileName: 'payload.exe', base64: Buffer.from('MZ').toString('base64') },
    });
    if (ingestDisallowed.result?.structuredContent?.ok !== false) {
      throw new Error(`Disallowed ingest extension (.exe) was not rejected`);
    }
    console.log('✓ app_ingest_blob: valid PDF cached, reserved CON.docx -> _CON.docx, .exe rejected');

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
  } finally {
    try { fs.unlinkSync(tmpTxt); } catch { /* ignore */ }
    if (proc.exitCode === null) proc.kill();
  }
}

async function run() {
  runJsPureUnitTests();
  runPythonPureUnitTests();
  await runMcpIntegrationTests();
  console.log('ALL SELF-TESTS PASSED');
}

run().catch((err) => {
  console.error('SELF-TEST FAILED:', err);
  process.exit(1);
});
