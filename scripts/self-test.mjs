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

  // 4. Ingest filename sanitization & strict Base64 + size cap (P1-01)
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
  assert.equal(validateIngestPayload('empty.csv', '', 1024).ok, true);
  assert.equal(validateIngestPayload('empty.pdf', '', 1024).ok, false);
  assert.equal(validateIngestPayload('demo.pdf', '!!!!', 1024).ok, false);
  assert.equal(validateIngestPayload('demo.pdf', 'Y!Q==', 1024).ok, false);
  assert.equal(validateIngestPayload('demo.pdf', 'YQ==AA', 1024).ok, false);
  assert.equal(validateIngestPayload('demo.pdf', 'YQ=', 1024).ok, false);
  assert.equal(validateIngestPayload('demo.pdf', 'YR==', 1024).ok, false);
  assert.equal(validateIngestPayload('demo.pdf', '   ', 1024).ok, false);
  const hugePayload = validateIngestPayload('demo.pdf', Buffer.alloc(64, 0x41).toString('base64'), 16);
  assert.equal(hugePayload.ok, false);
  console.log('✓ pure JS unit tests (whitelist / traversal / URI / strict Base64 / ingest sanitizer)');
}

function resolvePythonBin() {
  if (process.env.WPS_EMBED_PYTHON) return { cmd: process.env.WPS_EMBED_PYTHON, args: [] };
  for (const c of [{ cmd: 'python', args: [] }, { cmd: 'py', args: ['-3'] }, { cmd: 'python3', args: [] }]) {
    const r = spawnSync(c.cmd, [...c.args, '--version'], { stdio: 'ignore', windowsHide: true });
    if (r.status === 0) return c;
  }
  return { cmd: 'python', args: [] };
}

function runPythonPureUnitTests(runTmpDir) {
  if (process.platform !== 'win32') {
    console.log('✓ pure Python unit tests (skipped on non-Windows)');
    return;
  }
  const py = resolvePythonBin();
  const blockedPrefsDir = path.join(runTmpDir, 'prefs-as-dir');
  fs.mkdirSync(blockedPrefsDir, { recursive: true });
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

# 3. Strict title matching (exact filename + clean document segment + CJK 2-char + P1-03 edge cases)
true_cases = [
    ("report.docx - WPS Office", "report.docx"),
    ("[只读] report.docx (兼容模式) - Word", "report.docx"),
    ("WPS Office - report.docx", "report.docx"),
    ("*report.docx - WPS Office", "report.docx"),
    ("report - Word", "report.docx"),
    ("report (兼容模式) - Word", "report.docx"),
    ("[只读] report - WPS Office", "report.docx"),
    ("1.xlsx - Excel", "1.xlsx"),
    ("a.docx - Word", "a.docx"),
    ("【部门】预算表 - Excel", "【部门】预算表.xlsx"),
    ("预算 - Excel", "预算.xlsx"),
    ("计划（定稿） - Word", "计划（定稿）.docx"),
    ("A+B.[终稿]（一）.docx - Word", "A+B.[终稿]（一）.docx"),
]
for title, fname in true_cases:
    assert we.title_matches_document(title, fname) is True, f"expected True for ({title!r}, {fname!r})"

false_cases = [
    ("Annual report.docx - Word", "report.docx"),
    ("report（修订）.docx - Word", "report.docx"),
    ("report - old.docx - Word", "report.docx"),
    ("【部门】预算表 - Excel", "预算表.xlsx"),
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
    ("ab - Word", "ab.docx"),
    ("alpha.docx - Word", "a.docx"),
]
for title, fname in false_cases:
    assert we.title_matches_document(title, fname) is False, f"expected False for ({title!r}, {fname!r})"

# 4. Atomic prefs save failure must NOT return ok=True (P1-12)
ctrl = we.DockController(prefs_path=${JSON.stringify(blockedPrefsDir)})
try:
    res = ctrl.set_prefs(on_host_exit="restore")
    assert res.get("ok") is False, f"expected ok=False when prefs_path is unwritable dir, got {res}"
    assert res.get("persisted") is False
    assert ctrl.on_host_exit == "close", "in-memory pref should roll back on disk failure"
finally:
    ctrl.shutdown()

# 5. Host title normalization & registry template command builder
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
  console.log('✓ pure Python unit tests (23-ext whitelist / routing / strict P1-03 title match / P1-12 prefs write check)');
}

function runInstallScriptTests(runTmpDir) {
  if (process.platform !== 'win32') {
    console.log('✓ install.ps1 tests (skipped on non-Windows)');
    return;
  }
  const installPs1 = path.join(ROOT, 'install.ps1');

  // 1. In-place install MUST fail cleanly without deleting plugin.json (P1-17)
  const inPlace = spawnSync('powershell', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', installPs1, '-TargetDir', ROOT,
  ], { encoding: 'utf-8', windowsHide: true, timeout: 15000 });
  assert.notEqual(inPlace.status, 0, 'In-place install must fail');
  assert.equal(fs.existsSync(path.join(ROOT, 'plugin.json')), true, 'plugin.json must remain intact after in-place guard');

  // 2. Clean install + repeated overwrite install into bracketed path (P1-14)
  const targetDir = path.join(runTmpDir, 'target[v1.6.1]');
  for (let pass = 1; pass <= 2; pass++) {
    const r = spawnSync('powershell', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', installPs1, '-TargetDir', targetDir,
    ], { encoding: 'utf-8', windowsHide: true, timeout: 20000 });
    assert.equal(r.status, 0, `install.ps1 pass ${pass} failed: ${r.stdout}\n${r.stderr}`);
  }
  for (const rel of ['plugin.json', 'mcp_config.json', 'dist/server.mjs', 'dist/app.html', 'server/win_embed.py', 'server/helpers.mjs']) {
    assert.equal(fs.existsSync(path.join(targetDir, rel)), true, `Missing installed file: ${rel}`);
  }
  console.log('✓ install.ps1 tests (P1-17 in-place guard + P1-14 bracket-safe overwrite install)');
}

function createMcpClient(dataDir, extraEnv = {}) {
  const proc = spawn('node', [SERVER_PATH, `--data-dir=${dataDir}`], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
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

  async function close() {
    proc.stdin.end();
    await new Promise((r) => {
      if (proc.exitCode !== null) { r(); return; }
      proc.once('exit', r);
    });
  }

  return { proc, rpc, close };
}

async function runMcpIntegrationTests(runTmpDir) {
  const dataDir = path.join(runTmpDir, 'data');
  const tmpTxt = path.join(runTmpDir, 'disallowed.txt');
  fs.writeFileSync(tmpTxt, 'not an office file', 'utf-8');

  const client = createMcpClient(dataDir);
  try {
    const init = await client.rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'self-test', version: '1.6.1' },
    });
    if (!init.result?.serverInfo) throw new Error('initialize failed');
    assert.equal(init.result.serverInfo.version, '1.6.1');
    console.log('✓ initialize:', init.result.serverInfo.name, init.result.serverInfo.version);

    const tools = await client.rpc('tools/list');
    const toolList = tools.result?.tools || [];
    const names = toolList.map((t) => t.name);
    console.log('✓ tools/list:', names.join(', '));
    for (const req of ['view_office_file', 'open_wps', 'probe_wps_embed', 'app_attach_file', 'app_ingest_blob', 'app_locate_file', 'app_set_prefs']) {
      if (!names.includes(req)) throw new Error(`Missing tool: ${req}`);
    }

    const viewTool = toolList.find((t) => t.name === 'view_office_file');
    const exts = viewTool?._meta?.['com.google.antigravity/ui']?.entrypoints?.[0]?.extensions || [];
    assert.deepEqual([...exts].sort(), [...WPS_EXTS].sort(), 'MCP entrypoint extensions must match WPS_EXTS exactly');
    console.log(`✓ file entrypoint extensions (${exts.length}): exact parity verified`);

    const resRead = await client.rpc('resources/read', { uri: 'ui://wps-embed/app.html' });
    const content = resRead.result?.contents?.[0];
    if (!content?.text || !content.text.includes('dir-details')) throw new Error('Invalid app.html content');
    console.log(`✓ resources/read: ${content.mimeType} (${(Buffer.byteLength(content.text) / 1024).toFixed(1)} KiB)`);

    // Environment-independent probe check: do NOT fail on Office-only or headless machines without WPS
    const probeRes = await client.rpc('tools/call', { name: 'probe_wps_embed', arguments: {} });
    const sc = probeRes.result?.structuredContent;
    if (!sc?.ok || !Array.isArray(sc.supportedExtensions) || sc.supportedExtensions.length !== 23) {
      throw new Error(`probe failed: ${JSON.stringify(probeRes)}`);
    }
    if (sc.wps) {
      if (!sc.wps.pdf && !sc.wps.word && !sc.wps.excel && !sc.wps.ppt && !sc.wps.ksolaunch) {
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
    const locTrav = await client.rpc('tools/call', {
      name: 'app_locate_file',
      arguments: { fileName: '..\\..\\..\\Windows\\win.ini' },
    });
    assert.equal(locTrav.result?.structuredContent?.ok, false);
    assert.equal(locTrav.result?.structuredContent?.filePath, '');
    console.log('✓ app_locate_file: path traversal & disallowed extension blocked');

    // Extension whitelist in app_attach_file & open_wps
    const attachBad = await client.rpc('tools/call', {
      name: 'app_attach_file',
      arguments: { filePath: tmpTxt },
    });
    assert.equal(attachBad.result?.structuredContent?.ok, false);
    const openBad = await client.rpc('tools/call', {
      name: 'open_wps',
      arguments: { filePath: tmpTxt },
    });
    assert.equal(openBad.result?.structuredContent?.mode, 'browse');
    assert.equal(openBad.result?.structuredContent?.filePath, '');
    console.log('✓ app_attach_file & open_wps: unsupported extension (.txt) rejected');

    // Test direct file_entrypoint with opaque URI
    const viewRes = await client.rpc('tools/call', {
      name: 'view_office_file',
      arguments: { file: { name: 'demo.pdf', resourceUri: 'antigravity-file://opaque-test' } },
    });
    assert.equal(viewRes.result?.structuredContent?.mode, 'file_entrypoint');
    console.log('✓ view_office_file (opaque URI): mode=file_entrypoint');

    // P0-01 + P1-01: Exclusive ingest subdirs prevent same-name overwrite + strict Base64 rejection
    const ingest1 = await client.rpc('tools/call', {
      name: 'app_ingest_blob',
      arguments: { fileName: '预算.xlsx', base64: Buffer.from('v1-content').toString('base64') },
    });
    const path1 = ingest1.result?.structuredContent?.filePath;
    assert.equal(ingest1.result?.structuredContent?.ok, true);
    assert.equal(ingest1.result?.structuredContent?.isCachedCopy, true);
    assert.equal(fs.existsSync(path1), true);
    // Simulate user editing and pressing Ctrl+S on cached copy #1
    fs.writeFileSync(path1, 'user-saved-edit-v1', 'utf-8');

    const ingest2 = await client.rpc('tools/call', {
      name: 'app_ingest_blob',
      arguments: { fileName: '预算.xlsx', base64: Buffer.from('v2-content').toString('base64') },
    });
    const path2 = ingest2.result?.structuredContent?.filePath;
    assert.equal(ingest2.result?.structuredContent?.ok, true);
    assert.notEqual(path1, path2, 'Same-name ingest must allocate a distinct path');
    assert.equal(fs.readFileSync(path1, 'utf-8'), 'user-saved-edit-v1', 'First saved cached copy must NOT be overwritten');

    const ingestReserved = await client.rpc('tools/call', {
      name: 'app_ingest_blob',
      arguments: { fileName: 'CON.docx', base64: Buffer.from('PK\x03\x04').toString('base64') },
    });
    const reservedPath = ingestReserved.result?.structuredContent?.filePath || '';
    assert.equal(ingestReserved.result?.structuredContent?.ok, true);
    assert.equal(path.basename(reservedPath), '_CON.docx');

    const ingestInvalidB64 = await client.rpc('tools/call', {
      name: 'app_ingest_blob',
      arguments: { fileName: 'demo.pdf', base64: 'Y!Q==' },
    });
    assert.equal(ingestInvalidB64.result?.structuredContent?.ok, false);

    const ingestDisallowed = await client.rpc('tools/call', {
      name: 'app_ingest_blob',
      arguments: { fileName: 'payload.exe', base64: Buffer.from('MZ').toString('base64') },
    });
    assert.equal(ingestDisallowed.result?.structuredContent?.ok, false);
    console.log('✓ app_ingest_blob: P0-01 no-overwrite verified, P1-01 bad Base64 rejected, CON.docx -> _CON.docx, .exe rejected');

    // P1-12: Verify prefs actually persist to prefs.json on disk
    const prefsRes = await client.rpc('tools/call', {
      name: 'app_set_prefs',
      arguments: { onHostExit: 'restore', preferredSuite: 'office', onboardingDone: true, pdfPreferWps: false },
    });
    assert.equal(prefsRes.result?.structuredContent?.ok, true);
    assert.equal(prefsRes.result?.structuredContent?.persisted, true);
    const st1 = prefsRes.result?.structuredContent?.status;
    assert.equal(st1?.onHostExit, 'restore');
    assert.equal(st1?.preferredSuite, 'office');
    assert.equal(st1?.onboardingDone, true);
    assert.equal(st1?.pdfPreferWps, false);
    const onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'prefs.json'), 'utf-8'));
    assert.equal(onDisk.onHostExit, 'restore');
    assert.equal(onDisk.preferredSuite, 'office');
    assert.equal(onDisk.pdfPreferWps, false);
    console.log('✓ app_set_prefs: atomic persistence verified on disk (prefs.json)');
  } finally {
    await client.close();
  }

  // P1-13: Missing/broken Python interpreter must NOT crash MCP server
  const badPyClient = createMcpClient(path.join(runTmpDir, 'data-badpy'), {
    WPS_EMBED_PYTHON: path.join(runTmpDir, 'nonexistent-python-binary.exe'),
  });
  try {
    const init2 = await badPyClient.rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'self-test-badpy', version: '1.6.1' },
    });
    assert.ok(init2.result?.serverInfo);
    const probeFail = await badPyClient.rpc('tools/call', { name: 'probe_wps_embed', arguments: {} });
    assert.equal(probeFail.result?.structuredContent?.ok, false);
    // Server must still respond normally after child spawn error!
    const toolsAfter = await badPyClient.rpc('tools/list');
    assert.ok((toolsAfter.result?.tools || []).length > 0);
    console.log('✓ PyWinWorker P1-13 resilience: spawn error returns ok=false without crashing MCP server');
  } finally {
    await badPyClient.close();
  }
}

async function run() {
  const baseTmp = process.argv[2] ? path.resolve(process.argv[2]) : os.tmpdir();
  fs.mkdirSync(baseTmp, { recursive: true });
  const runTmpDir = fs.mkdtempSync(path.join(baseTmp, 'wps-embed-selftest-'));
  try {
    runJsPureUnitTests();
    runPythonPureUnitTests(runTmpDir);
    runInstallScriptTests(runTmpDir);
    await runMcpIntegrationTests(runTmpDir);
    console.log('ALL SELF-TESTS PASSED');
  } finally {
    try { fs.rmSync(runTmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

run().catch((err) => {
  console.error('SELF-TEST FAILED:', err);
  process.exit(1);
});
