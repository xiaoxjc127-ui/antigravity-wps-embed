import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import {
  WPS_EXTS,
  WPS_EXT_SET,
  WIN_PATH_RE,
  isSupportedFileExt,
  extractSafeBaseName,
  isPathInsideRoot,
  fileUriToLocalPath,
  normalizePath,
  validateIngestPayload,
} from './helpers.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const PY_WORKER = path.join(PLUGIN_ROOT, 'server', 'win_embed.py');
const APP_HTML_PATH = path.join(PLUGIN_ROOT, 'dist', 'app.html');
const APP_URI = 'ui://wps-embed/app.html';
const VERSION = '1.6.1';

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', '.nuxt', '.cache',
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let _sqliteDatabaseSyncPromise = null;
async function loadDatabaseSync() {
  if (!_sqliteDatabaseSyncPromise) {
    _sqliteDatabaseSyncPromise = import('node:sqlite')
      .then((mod) => mod?.DatabaseSync || null)
      .catch(() => null);
  }
  return _sqliteDatabaseSyncPromise;
}

function getDataDir() {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val && !val.includes('${PLUGIN_DATA}')) return val;
    }
  }
  return path.join(os.homedir(), '.gemini', 'data', 'wps-embed');
}

function getAppDataDir() {
  if (process.env.ANTIGRAVITY_APP_DATA_DIR) {
    return path.resolve(process.env.ANTIGRAVITY_APP_DATA_DIR);
  }
  return path.join(os.homedir(), '.gemini', 'antigravity');
}

const DATA_DIR = getDataDir();
const APP_DATA_DIR = getAppDataDir();
const BRAIN_ROOT = path.join(APP_DATA_DIR, 'brain');
const ANNOTATIONS_DIR = path.join(APP_DATA_DIR, 'annotations');
const SUMMARIES_DB_PATH = path.join(APP_DATA_DIR, 'conversation_summaries.db');
const PREFS_PATH = path.join(DATA_DIR, 'prefs.json');
const RECENT_PATH = path.join(DATA_DIR, 'recent.json');
const INGEST_DIR = path.join(DATA_DIR, 'ingested');

async function ensureDataDir() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.mkdir(INGEST_DIR, { recursive: true });
}

// ---------------------------------------------------------------------------
// Conversation Context & Original Local File Locator
// (Ensures clicking a chat link with opaque antigravity-file:// opens the REAL disk file!)
// ---------------------------------------------------------------------------
function parseWorkspaceUris(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || !arr.length) return '';
    const local = fileUriToLocalPath(String(arr[0] || ''));
    if (local && fs.existsSync(local)) return path.resolve(local);
  } catch {
    // ignore
  }
  return '';
}

function readAnnotationMeta(convId) {
  try {
    const raw = fs.readFileSync(path.join(ANNOTATIONS_DIR, `${convId}.pbtxt`), 'utf-8');
    let lastViewMs = 0;
    const vm = raw.match(/last_user_view_time:\s*\{\s*seconds:\s*(\d+)(?:\s+nanos:\s*(\d+))?/);
    if (vm) lastViewMs = Number(vm[1]) * 1000 + (vm[2] ? Math.floor(Number(vm[2]) / 1e6) : 0);
    return { lastViewMs };
  } catch {
    return { lastViewMs: 0 };
  }
}

async function listRecentConversations() {
  const results = [];
  if (fs.existsSync(SUMMARIES_DB_PATH)) {
    const DatabaseSync = await loadDatabaseSync();
    if (DatabaseSync) {
      let db;
      try {
        db = new DatabaseSync(SUMMARIES_DB_PATH, { readOnly: true });
        const rows = db.prepare(
          `SELECT conversation_id, workspace_uris, last_modified_time
           FROM conversation_summaries
           WHERE parent_conversation_id = ''
           ORDER BY last_modified_time DESC
           LIMIT 15`
        ).all();
        for (const r of rows) {
          const id = String(r.conversation_id || '');
          if (!id) continue;
          const ann = readAnnotationMeta(id);
          const workspaceDir = parseWorkspaceUris(r.workspace_uris);
          const updateMs = Date.parse(String(r.last_modified_time || '')) || 0;
          results.push({ id, workspaceDir, updateMs, lastViewMs: ann.lastViewMs || 0 });
        }
      } catch {
        // ignore db read errors and fall back to BRAIN_ROOT scan
      } finally {
        try { db?.close(); } catch { /* ignore */ }
      }
    }
  }

  if (!results.length && fs.existsSync(BRAIN_ROOT)) {
    try {
      for (const ent of fs.readdirSync(BRAIN_ROOT, { withFileTypes: true })) {
        if (!ent.isDirectory() || !UUID_RE.test(ent.name)) continue;
        const tPath = path.join(BRAIN_ROOT, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
        if (!fs.existsSync(tPath)) continue;
        const st = fs.statSync(tPath);
        const ann = readAnnotationMeta(ent.name);
        results.push({ id: ent.name, workspaceDir: '', updateMs: Math.floor(st.mtimeMs), lastViewMs: ann.lastViewMs || 0 });
      }
    } catch {
      // ignore
    }
  }

  results.sort((a, b) => (b.lastViewMs || b.updateMs) - (a.lastViewMs || a.updateMs));
  return results.slice(0, 12);
}

function walkStrings(val, out, depth = 0) {
  if (depth > 4 || val == null) return;
  if (typeof val === 'string') { out.push(val); return; }
  if (Array.isArray(val)) { for (const x of val) walkStrings(x, out, depth + 1); return; }
  if (typeof val === 'object') { for (const k of Object.keys(val)) walkStrings(val[k], out, depth + 1); }
}

async function extractDocsFromConversation(convId) {
  if (!convId) return [];
  const tPath = path.join(BRAIN_ROOT, convId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(tPath)) return [];
  try {
    const raw = await fsp.readFile(tPath, 'utf-8');
    const lines = raw.split('\n').slice(-300);
    const found = new Map();
    let order = 0;
    for (const line of lines) {
      if (!line.trim()) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      const texts = [];
      if (obj.type === 'USER_INPUT' && typeof obj.content === 'string') {
        texts.push(obj.content);
      } else if (obj.type === 'PLANNER_RESPONSE') {
        if (typeof obj.content === 'string') texts.push(obj.content);
        if (Array.isArray(obj.tool_calls)) {
          for (const tc of obj.tool_calls) {
            if (!tc) continue;
            walkStrings(tc.args, texts);
          }
        }
      }
      for (const txt of texts) {
        WIN_PATH_RE.lastIndex = 0;
        let m;
        while ((m = WIN_PATH_RE.exec(txt)) !== null) {
          let p = m[1];
          try { p = decodeURIComponent(p); } catch { /* ignore */ }
          p = p.replace(/\//g, '\\');
          const norm = path.resolve(p);
          const low = norm.toLowerCase();
          if (low.includes('\\.gemini\\config\\plugins\\')) continue;
          order++;
          found.set(low, { path: norm, order });
        }
      }
    }
    const sorted = Array.from(found.values()).sort((a, b) => b.order - a.order);
    const out = [];
    for (const it of sorted) {
      if (!fs.existsSync(it.path)) continue;
      const st = await fsp.stat(it.path).catch(() => null);
      if (!st || !st.isFile()) continue;
      out.push({
        filePath: it.path,
        fileName: path.basename(it.path),
        dir: path.dirname(it.path),
        ext: path.extname(it.path).toLowerCase(),
        size: st.size,
      });
      if (out.length >= 25) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function resolveConversationContext() {
  const convs = await listRecentConversations();
  const active = convs[0] || null;
  const workspaceDir = active?.workspaceDir || '';
  const docs = active ? await extractDocsFromConversation(active.id) : [];
  return { convs, workspaceDir, docs };
}

function isCachedIngestPath(p) {
  if (!p || typeof p !== 'string') return false;
  const norm = path.resolve(p).toLowerCase();
  const root = path.resolve(INGEST_DIR).toLowerCase();
  return norm === root || norm.startsWith(root + path.sep);
}

async function searchFilesInDir(rootDir, targetLower, maxDepth = 3, maxVisited = 250, maxHits = 5) {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  let visited = 0;
  const hits = [];
  const queue = [{ dir: rootDir, depth: 0 }];
  while (queue.length > 0 && visited < maxVisited && hits.length < maxHits) {
    const { dir, depth } = queue.shift();
    visited++;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isFile() && ent.name.toLowerCase() === targetLower) {
        hits.push(path.join(dir, ent.name));
        if (hits.length >= maxHits) break;
      }
      if (ent.isDirectory() && depth < maxDepth && !ent.name.startsWith('.') && !SKIP_DIRS.has(ent.name)) {
        queue.push({ dir: path.join(dir, ent.name), depth: depth + 1 });
      }
    }
  }
  return hits;
}

async function locateLocalFileWithMeta(fileName, convCtx = null) {
  const safeName = extractSafeBaseName(fileName);
  if (!safeName || !isSupportedFileExt(safeName)) {
    return { filePath: '', ambiguousCandidates: [] };
  }
  const target = safeName.toLowerCase();

  const dedupe = (arr) => {
    const seen = new Set();
    const out = [];
    for (const p of arr) {
      if (!p || !isSupportedFileExt(p) || !fs.existsSync(p)) continue;
      const norm = path.resolve(p);
      const key = norm.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(norm);
      }
    }
    return out;
  };

  // 1. Check active conversation docs first (highest accuracy for clicked chat links!)
  const ctx = convCtx || await resolveConversationContext();
  const activeHits = dedupe(
    (ctx.docs || []).filter((d) => d.fileName.toLowerCase() === target).map((d) => d.filePath)
  );
  if (activeHits.length > 0) {
    return { filePath: activeHits[0], ambiguousCandidates: activeHits.length > 1 ? activeHits : [] };
  }

  // 2. Check other recent conversations' transcripts
  const otherConvHits = [];
  for (const c of (ctx.convs || []).slice(1, 5)) {
    const cDocs = await extractDocsFromConversation(c.id);
    for (const d of cDocs) {
      if (d.fileName.toLowerCase() === target && fs.existsSync(d.filePath)) {
        otherConvHits.push(d.filePath);
      }
    }
  }
  const uniqueOtherHits = dedupe(otherConvHits);
  if (uniqueOtherHits.length > 0) {
    return { filePath: uniqueOtherHits[0], ambiguousCandidates: uniqueOtherHits.length > 1 ? uniqueOtherHits : [] };
  }

  // 3. Check recent opened files
  const recent = await readRecent();
  const recentHits = dedupe(
    recent.filter((r) => r.fileName.toLowerCase() === target).map((r) => r.filePath)
  );
  if (recentHits.length > 0) {
    return { filePath: recentHits[0], ambiguousCandidates: recentHits.length > 1 ? recentHits : [] };
  }

  // 4. Direct check & shallow search in active workspace + common user folders
  const searchRoots = [
    ctx.workspaceDir,
    path.join(os.homedir(), 'Desktop'),
    path.join(os.homedir(), 'Documents'),
    path.join(os.homedir(), 'Downloads'),
    path.join(APP_DATA_DIR, 'scratch'),
  ].filter(Boolean);

  const found = [];
  for (const d of searchRoots) {
    const direct = path.join(d, safeName);
    if (isPathInsideRoot(direct, d) && isSupportedFileExt(direct) && fs.existsSync(direct)) {
      found.push(direct);
    }
  }
  for (const d of searchRoots) {
    const hits = await searchFilesInDir(d, target, d === ctx.workspaceDir ? 4 : 2, 220, 5);
    found.push(...hits);
    if (found.length >= 5) break;
  }
  const uniqueFound = dedupe(found);
  if (uniqueFound.length > 0) {
    return { filePath: uniqueFound[0], ambiguousCandidates: uniqueFound.length > 1 ? uniqueFound : [] };
  }
  return { filePath: '', ambiguousCandidates: [] };
}

async function locateLocalFile(fileName, convCtx = null) {
  const { filePath } = await locateLocalFileWithMeta(fileName, convCtx);
  return filePath;
}

async function readRecent() {
  try {
    const raw = await fsp.readFile(RECENT_PATH, 'utf-8');
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((it) => it && it.filePath && fs.existsSync(it.filePath)).slice(0, 20);
  } catch {
    return [];
  }
}

async function recordRecent(filePath) {
  await ensureDataDir();
  const norm = normalizePath(filePath);
  if (!norm || !fs.existsSync(norm)) return readRecent();
  const st = await fsp.stat(norm).catch(() => null);
  const item = {
    filePath: norm,
    fileName: path.basename(norm),
    dir: path.dirname(norm),
    ext: path.extname(norm).toLowerCase(),
    size: st ? st.size : 0,
    openedAt: Date.now(),
  };
  const prev = await readRecent();
  const next = [item, ...prev.filter((x) => x.filePath.toLowerCase() !== norm.toLowerCase())].slice(0, 20);
  await fsp.writeFile(RECENT_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

async function removeRecent(filePath) {
  await ensureDataDir();
  if (!filePath) {
    await fsp.writeFile(RECENT_PATH, '[]', 'utf-8');
    return [];
  }
  const norm = normalizePath(filePath).toLowerCase();
  const prev = await readRecent();
  const next = prev.filter((x) => x.filePath.toLowerCase() !== norm);
  await fsp.writeFile(RECENT_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

function getQuickDirs(extraDir = '', workspaceDir = '') {
  const home = os.homedir();
  const candidates = [
    workspaceDir ? { label: '工作区', path: workspaceDir } : null,
    extraDir ? { label: '当前目录', path: extraDir } : null,
    { label: '桌面', path: path.join(home, 'Desktop') },
    { label: '文档', path: path.join(home, 'Documents') },
    { label: '下载', path: path.join(home, 'Downloads') },
  ].filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const c of candidates) {
    const p = path.resolve(c.path);
    const key = p.toLowerCase();
    if (!seen.has(key) && fs.existsSync(p)) {
      seen.add(key);
      out.push({ label: c.label, path: p });
    }
  }
  return out;
}

async function listDirectory(dirPath) {
  const target = dirPath && fs.existsSync(dirPath) ? path.resolve(dirPath) : path.join(os.homedir(), 'Desktop');
  const entries = await fsp.readdir(target, { withFileTypes: true });
  const folders = [];
  const files = [];
  for (const ent of entries) {
    if (ent.name.startsWith('.') || ent.name.startsWith('~$')) continue;
    const full = path.join(target, ent.name);
    if (ent.isDirectory()) {
      folders.push({ name: ent.name, path: full });
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      if (WPS_EXT_SET.has(ext)) {
        const st = await fsp.stat(full).catch(() => null);
        files.push({
          name: ent.name,
          path: full,
          ext,
          size: st ? st.size : 0,
          mtimeMs: st ? Math.floor(st.mtimeMs) : 0,
        });
      }
    }
  }
  folders.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name, 'zh-CN'));
  const parent = path.dirname(target);
  return {
    directory: target,
    parent: parent !== target ? parent : '',
    folders: folders.slice(0, 80),
    files: files.slice(0, 150),
  };
}

// ---------------------------------------------------------------------------
// Persistent Python Win32 Worker Bridge
// ---------------------------------------------------------------------------
function resolvePythonCommand() {
  if (process.env.WPS_EMBED_PYTHON) {
    return { cmd: process.env.WPS_EMBED_PYTHON, prefixArgs: [] };
  }
  const candidates = [
    { cmd: 'python', prefixArgs: [] },
    { cmd: 'py', prefixArgs: ['-3'] },
    { cmd: 'python3', prefixArgs: [] },
  ];
  for (const c of candidates) {
    try {
      const r = spawnSync(c.cmd, [...c.prefixArgs, '--version'], {
        stdio: 'ignore',
        timeout: 3000,
        windowsHide: true,
      });
      if (r.status === 0) return c;
    } catch {
      // try next candidate
    }
  }
  return { cmd: 'python', prefixArgs: [] };
}

class PyWinWorker {
  constructor() {
    this.proc = null;
    this.rl = null;
    this.nextId = 1;
    this.pending = new Map();
    this.stopping = false;
    this.pySpec = null;
    this.stderrTail = '';
  }

  _settleAllPending(errorMsg) {
    for (const [, cb] of this.pending.entries()) {
      clearTimeout(cb.timer);
      cb.resolve({ ok: false, error: errorMsg });
    }
    this.pending.clear();
  }

  _cleanupChild(child, errorMsg) {
    if (this.proc === child) {
      try { this.rl?.close(); } catch { /* ignore */ }
      this.proc = null;
      this.rl = null;
      this._settleAllPending(errorMsg);
    }
  }

  _ensureStarted() {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return { ok: true };
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!this.pySpec) this.pySpec = resolvePythonCommand();
    this.stderrTail = '';
    let child;
    try {
      child = spawn(this.pySpec.cmd, [...this.pySpec.prefixArgs, PY_WORKER, `--prefs=${PREFS_PATH}`], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      return { ok: false, error: `无法启动 Python Win32 worker (${this.pySpec.cmd}): ${err?.message || err}` };
    }
    this.proc = child;
    const rl = readline.createInterface({ input: child.stdout });
    this.rl = rl;

    rl.on('line', (line) => {
      if (this.proc !== child) return;
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed);
        const cb = this.pending.get(msg.id);
        if (cb) {
          this.pending.delete(msg.id);
          clearTimeout(cb.timer);
          cb.resolve(msg.result);
        }
      } catch {
        // Ignore stray non-JSON stdout
      }
    });

    child.stderr?.on('data', (chunk) => {
      this.stderrTail = (this.stderrTail + String(chunk)).slice(-2048);
    });
    child.stderr?.on('error', () => { /* ignore stderr pipe errors */ });
    child.stdout?.on('error', () => { /* ignore stdout pipe errors */ });
    child.stdin?.on('error', (err) => {
      this._cleanupChild(child, `Python Win32 worker 管道错误: ${err?.message || err}`);
    });
    child.on('error', (err) => {
      this._cleanupChild(child, `Python Win32 worker 启动失败 (${this.pySpec.cmd}): ${err?.message || err}`);
    });
    child.on('exit', (code, sig) => {
      const detail = this.stderrTail.trim();
      const suffix = detail ? ` (${detail.split(/\r?\n/).slice(-2).join(' | ')})` : '';
      this._cleanupChild(
        child,
        `Python Win32 worker exited unexpectedly (code=${code ?? 'null'}, signal=${sig ?? 'none'})${suffix}`
      );
    });
    return { ok: true };
  }

  call(action, params = {}, timeoutMs = 25000) {
    if (process.platform !== 'win32') {
      return Promise.resolve({ ok: false, error: 'WPS / Office 窗口吸附仅支持 Windows 系统。' });
    }
    const started = this._ensureStarted();
    if (!started.ok || !this.proc || !this.proc.stdin || this.proc.stdin.destroyed) {
      return Promise.resolve({ ok: false, error: started.error || 'Python Win32 worker 不可用。' });
    }
    const child = this.proc;
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: `操作超时 (${action})` });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      try {
        child.stdin.write(JSON.stringify({ id, action, params }) + '\n', (err) => {
          if (err) {
            const cb = this.pending.get(id);
            if (cb) {
              this.pending.delete(id);
              clearTimeout(cb.timer);
              cb.resolve({ ok: false, error: `写入 worker 失败: ${err?.message || err}` });
            }
          }
        });
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        resolve({ ok: false, error: String(err?.message || err) });
      }
    });
  }

  async shutdown() {
    if (this.stopping || !this.proc) return;
    this.stopping = true;
    try {
      await this.call('shutdown', {}, 2000);
    } catch {
      // ignore
    }
    try {
      this.proc?.kill();
    } catch {
      // ignore
    }
  }
}

const worker = new PyWinWorker();

async function cleanExit() {
  await worker.shutdown();
  process.exit(0);
}
process.on('SIGINT', cleanExit);
process.on('SIGTERM', cleanExit);
process.stdin.on('end', () => {
  worker.shutdown().finally(() => process.exit(0));
});

// ---------------------------------------------------------------------------
// MCP Server & Tools
// ---------------------------------------------------------------------------
const server = new McpServer({
  name: 'wps-embed',
  version: VERSION,
});

// 1. Native File Entrypoint (click ANY WPS-supported file link in chat/workspace -> direct open!)
registerAppTool(
  server,
  'view_office_file',
  {
    title: 'WPS 嵌入',
    description: 'Opens Word, Excel, PowerPoint, PDF, OFD, and CSV/TSV files directly in the right side pane using native WPS Office (priority) or Microsoft Office window docking.',
    inputSchema: z.object({
      file: z.object({
        name: z.string().optional(),
        resourceUri: z.string().optional(),
      }).passthrough().optional(),
    }),
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          {
            type: 'file',
            title: 'WPS 嵌入',
            extensions: WPS_EXTS,
            hideFloatingComposer: true,
          },
        ],
      },
    },
  },
  async ({ file } = {}) => {
    const name = file?.name || '';
    const resourceUri = file?.resourceUri || '';
    const convCtx = await resolveConversationContext();

    // 1. Direct file:// URI -> local path; 2. Else locate real path via active conversation/workspace
    let localPath = fileUriToLocalPath(resourceUri);
    if (localPath && (!fs.existsSync(localPath) || !isSupportedFileExt(localPath))) {
      localPath = '';
    }
    let ambiguousCandidates = [];
    if (!localPath) {
      const located = await locateLocalFileWithMeta(name, convCtx);
      localPath = located.filePath;
      ambiguousCandidates = located.ambiguousCandidates;
    }

    const probe = await worker.call('probe', {}, 8000);
    const recent = await readRecent();
    const dir = localPath ? path.dirname(localPath) : (convCtx.workspaceDir || '');
    const listing = await listDirectory(dir || undefined).catch(() => null);

    return {
      content: [
        {
          type: 'text',
          text: localPath
            ? `正在右侧栏用 WPS 直接嵌入打开: ${path.basename(localPath)}`
            : `正在从宿主读取 ${name || '文件'} 并用 WPS 直接嵌入打开...`,
        },
      ],
      structuredContent: {
        mode: 'file_entrypoint',
        fileEntry: file || null,
        localPath: localPath && fs.existsSync(localPath) ? localPath : '',
        filePath: localPath && fs.existsSync(localPath) ? localPath : '',
        fileName: localPath ? path.basename(localPath) : name,
        isCachedCopy: isCachedIngestPath(localPath),
        ambiguousCandidates,
        prefer: probe?.preferredSuite === 'office' ? 'office' : 'wps',
        probe,
        conversationDocs: convCtx.docs,
        recent,
        listing,
        quickDirs: getQuickDirs(dir, convCtx.workspaceDir),
      },
    };
  }
);

// 2. Aux Pane & Model Tool (side pane "+" menu + direct agent call)
registerAppTool(
  server,
  'open_wps',
  {
    title: 'WPS 嵌入',
    description: 'Open the WPS / Office native window docking side pane and optionally embed a specific Word, Excel, PowerPoint, PDF, OFD, or CSV file.',
    inputSchema: z.object({
      filePath: z.string().optional().describe('Absolute local path to a WPS-supported file (Word/Excel/PPT/PDF/OFD/CSV) to embed immediately.'),
      prefer: z.enum(['wps', 'office']).optional().describe('Preferred suite (default: wps).'),
      directory: z.string().optional().describe('Optional directory to browse for documents.'),
    }),
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          {
            type: 'aux_pane',
            title: 'WPS 嵌入',
            hideFloatingComposer: true,
          },
        ],
      },
    },
  },
  async (args = {}) => {
    const convCtx = await resolveConversationContext();
    const norm = args.filePath ? normalizePath(args.filePath) : '';
    const exists = Boolean(norm && fs.existsSync(norm));
    const supported = Boolean(exists && isSupportedFileExt(norm));
    const probe = await worker.call('probe', {}, 8000);
    const recent = await readRecent();
    const dir = supported ? path.dirname(norm) : (args.directory || convCtx.workspaceDir || '');
    const listing = await listDirectory(dir || undefined).catch(() => null);
    let errorMsg = '';
    if (args.filePath && !exists) {
      errorMsg = `文件不存在: ${args.filePath}`;
    } else if (exists && !supported) {
      errorMsg = `不支持的文件格式: ${path.extname(norm) || '(无扩展名)'}（仅支持 ${WPS_EXTS.length} 种 Office / PDF / OFD / CSV 格式）`;
    }
    return {
      content: [
        {
          type: 'text',
          text: supported
            ? `已在右侧栏打开 WPS 嵌入面板并直接加载 ${path.basename(norm)}。`
            : (errorMsg || '已在右侧栏打开 WPS 嵌入面板，可选择本地文档进行吸附预览与编辑。'),
        },
      ],
      structuredContent: {
        mode: supported ? 'file' : 'browse',
        filePath: supported ? norm : '',
        fileName: supported ? path.basename(norm) : '',
        isCachedCopy: supported ? isCachedIngestPath(norm) : false,
        prefer: args.prefer || (probe?.preferredSuite === 'office' ? 'office' : 'wps'),
        probe,
        conversationDocs: convCtx.docs,
        recent,
        listing,
        quickDirs: getQuickDirs(dir, convCtx.workspaceDir),
        error: errorMsg,
      },
    };
  }
);

// 3. Model Diagnostic Tool
server.registerTool(
  'probe_wps_embed',
  {
    title: 'Probe WPS / Office Embed Environment',
    description: 'Checks installed WPS Office / Microsoft Office binaries, supported extensions, Antigravity window detection, and current docked window status.',
    inputSchema: z.object({}),
  },
  async () => {
    const probe = await worker.call('probe', {}, 8000);
    const result = { ...probe, supportedExtensions: WPS_EXTS };
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      structuredContent: result,
    };
  }
);

// 4. App-only Tools
registerAppTool(
  server,
  'app_probe',
  {
    title: 'Probe Environment',
    description: 'Returns live WPS/Office & Antigravity window probe plus conversation & recent files.',
    inputSchema: z.object({}),
    _meta: { ui: { visibility: ['app'] } },
  },
  async () => {
    const convCtx = await resolveConversationContext();
    const probe = await worker.call('probe', {}, 8000);
    const recent = await readRecent();
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: {
        probe,
        conversationDocs: convCtx.docs,
        recent,
        quickDirs: getQuickDirs('', convCtx.workspaceDir),
      },
    };
  }
);

registerAppTool(
  server,
  'app_locate_file',
  {
    title: 'Locate Local File By Name',
    description: 'Attempts to find the real local file path matching a filename from conversation transcripts, workspace, or user folders.',
    inputSchema: z.object({ fileName: z.string() }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async ({ fileName }) => {
    const { filePath, ambiguousCandidates } = await locateLocalFileWithMeta(fileName);
    return {
      content: [{ type: 'text', text: filePath || 'not found' }],
      structuredContent: { ok: Boolean(filePath), filePath, ambiguousCandidates },
    };
  }
);

registerAppTool(
  server,
  'app_ingest_blob',
  {
    title: 'Ingest Host Resource Blob to Local File',
    description: 'Saves a base64 file blob fetched from an opaque host URI (antigravity-file://) to local cache so WPS can open it directly.',
    inputSchema: z.object({
      fileName: z.string(),
      base64: z.string(),
    }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async ({ fileName, base64 }) => {
    let subDir = '';
    try {
      const checked = validateIngestPayload(fileName, base64);
      if (!checked.ok) {
        return {
          content: [{ type: 'text', text: checked.error }],
          structuredContent: { ok: false, error: checked.error },
        };
      }
      await ensureDataDir();
      // Create an exclusive per-ingest subdirectory + 'wx' write so same-name attachments never overwrite prior cached edits
      subDir = await fsp.mkdtemp(path.join(INGEST_DIR, 'doc-'));
      const outPath = path.join(subDir, checked.safeName);
      if (!isPathInsideRoot(subDir, INGEST_DIR) || !isPathInsideRoot(outPath, subDir)) {
        await fsp.rm(subDir, { recursive: true, force: true }).catch(() => {});
        return {
          content: [{ type: 'text', text: 'Invalid cache target path' }],
          structuredContent: { ok: false, error: '非法缓存路径。' },
        };
      }
      await fsp.writeFile(outPath, checked.buf, { flag: 'wx' });
      return {
        content: [{ type: 'text', text: outPath }],
        structuredContent: { ok: true, filePath: outPath, isCachedCopy: true },
      };
    } catch (err) {
      if (subDir) {
        await fsp.rm(subDir, { recursive: true, force: true }).catch(() => {});
      }
      return {
        content: [{ type: 'text', text: err.message }],
        structuredContent: { ok: false, error: err.message },
      };
    }
  }
);

registerAppTool(
  server,
  'app_attach_file',
  {
    title: 'Attach Office/PDF File in WPS/Office',
    description: 'Launches the file in WPS (priority) or Microsoft Office and docks its window to the right side pane.',
    inputSchema: z.object({
      filePath: z.string(),
      paneWidthCss: z.number().optional(),
      paneHeightCss: z.number().optional(),
      topBarCss: z.number().optional(),
      dpr: z.number().optional(),
      prefer: z.enum(['wps', 'office']).optional(),
      autoMount: z.boolean().optional(),
    }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async (params) => {
    const norm = normalizePath(params.filePath);
    if (!norm || !fs.existsSync(norm)) {
      return {
        content: [{ type: 'text', text: 'File not found' }],
        structuredContent: { ok: false, error: `文件不存在: ${params.filePath}` },
      };
    }
    if (!isSupportedFileExt(norm)) {
      const ext = path.extname(norm) || '(无扩展名)';
      const errMsg = `不支持的文件格式: ${ext}（仅支持 ${WPS_EXTS.length} 种 Office / PDF / OFD / CSV 格式）`;
      return {
        content: [{ type: 'text', text: errMsg }],
        structuredContent: { ok: false, error: errMsg },
      };
    }
    const res = await worker.call('attach', {
      filePath: norm,
      paneWidthCss: params.paneWidthCss,
      paneHeightCss: params.paneHeightCss,
      topBarCss: params.topBarCss ?? 40,
      dpr: params.dpr || 1.0,
      prefer: params.prefer || undefined,
      autoMount: Boolean(params.autoMount),
    }, 25000);
    const isCachedCopy = isCachedIngestPath(norm);
    const recent = res.ok && !isCachedCopy ? await recordRecent(norm) : await readRecent();
    return {
      content: [{ type: 'text', text: res.ok ? 'attached' : (res.error || 'failed') }],
      structuredContent: { ...res, isCachedCopy, recent },
    };
  }
);

registerAppTool(
  server,
  'app_sync_bounds',
  {
    title: 'Sync Side Pane Bounds & Heartbeat',
    description: 'Updates docked window position/size from ResizeObserver and refreshes visibility heartbeat.',
    inputSchema: z.object({
      paneWidthCss: z.number().optional(),
      paneHeightCss: z.number().optional(),
      topBarCss: z.number().optional(),
      dpr: z.number().optional(),
      visible: z.boolean().optional(),
      fast: z.boolean().optional(),
    }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async (params) => {
    const res = await worker.call('sync', params, 5000);
    return { content: [{ type: 'text', text: 'ok' }], structuredContent: res };
  }
);

registerAppTool(
  server,
  'app_set_visibility',
  {
    title: 'Set Docked Window Visibility',
    description: 'Shows or hides the docked WPS/Office window.',
    inputSchema: z.object({ visible: z.boolean() }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async ({ visible }) => {
    const res = await worker.call('visibility', { visible }, 5000);
    return { content: [{ type: 'text', text: visible ? 'shown' : 'hidden' }], structuredContent: res };
  }
);

registerAppTool(
  server,
  'app_set_margins',
  {
    title: 'Adjust Dock Margins',
    description: 'Fine-tunes right, bottom, and extra top margins in CSS pixels and persists them.',
    inputSchema: z.object({
      right: z.number().optional(),
      bottom: z.number().optional(),
      topExtra: z.number().optional(),
    }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async (params) => {
    const res = await worker.call('margins', params, 5000);
    return { content: [{ type: 'text', text: res.ok ? 'ok' : (res.error || 'failed') }], structuredContent: res };
  }
);

registerAppTool(
  server,
  'app_set_prefs',
  {
    title: 'Update Plugin Preferences',
    description: 'Updates persistent suite and lifecycle preferences (preferredSuite, onboardingDone, pdfPreferWps, onHostExit).',
    inputSchema: z.object({
      onHostExit: z.enum(['close', 'restore']).optional(),
      preferredSuite: z.enum(['wps', 'office']).optional(),
      onboardingDone: z.boolean().optional(),
      pdfPreferWps: z.boolean().optional(),
    }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async (params) => {
    const res = await worker.call('prefs', params, 5000);
    return { content: [{ type: 'text', text: res.ok ? 'ok' : (res.error || 'failed') }], structuredContent: res };
  }
);

registerAppTool(
  server,
  'app_refresh_dock',
  {
    title: 'Refresh Dock Alignment',
    description: 'Re-detects Antigravity main window and refreshes docked WPS/Office alignment.',
    inputSchema: z.object({}),
    _meta: { ui: { visibility: ['app'] } },
  },
  async () => {
    const res = await worker.call('refresh', {}, 6000);
    return { content: [{ type: 'text', text: res.ok ? 'refreshed' : 'failed' }], structuredContent: res };
  }
);

registerAppTool(
  server,
  'app_restore_window',
  {
    title: 'Restore Independent Window',
    description: 'Detaches WPS/Office from Antigravity and restores its original borders and window position.',
    inputSchema: z.object({}),
    _meta: { ui: { visibility: ['app'] } },
  },
  async () => {
    const res = await worker.call('restore', {}, 6000);
    return { content: [{ type: 'text', text: 'restored' }], structuredContent: res };
  }
);

registerAppTool(
  server,
  'app_close_window',
  {
    title: 'Close Docked Window',
    description: 'Detaches and optionally closes the docked WPS/Office window.',
    inputSchema: z.object({ forceClose: z.boolean().optional() }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async ({ forceClose = false }) => {
    const res = await worker.call('close', { forceClose }, 6000);
    return { content: [{ type: 'text', text: 'closed' }], structuredContent: res };
  }
);

registerAppTool(
  server,
  'app_browse_dir',
  {
    title: 'Browse WPS-Supported Files in Directory',
    description: 'Lists folders and Word/Excel/PPT/PDF/OFD/CSV files inside a local directory.',
    inputSchema: z.object({ directory: z.string().optional() }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async ({ directory } = {}) => {
    try {
      const listing = await listDirectory(directory);
      return { content: [{ type: 'text', text: listing.directory }], structuredContent: { ok: true, listing } };
    } catch (err) {
      return { content: [{ type: 'text', text: err.message }], structuredContent: { ok: false, error: err.message } };
    }
  }
);

registerAppTool(
  server,
  'app_remove_recent',
  {
    title: 'Remove Recent File',
    description: 'Removes one or all recent files.',
    inputSchema: z.object({ filePath: z.string().optional() }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async ({ filePath } = {}) => {
    const recent = await removeRecent(filePath);
    return { content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true, recent } };
  }
);

registerAppTool(
  server,
  'app_reveal_in_explorer',
  {
    title: 'Reveal File in Explorer',
    description: 'Selects the file in Windows Explorer.',
    inputSchema: z.object({ filePath: z.string() }),
    _meta: { ui: { visibility: ['app'] } },
  },
  async ({ filePath }) => {
    const norm = normalizePath(filePath);
    if (norm && fs.existsSync(norm)) {
      spawn('explorer.exe', [`/select,${norm}`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
    return { content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true } };
  }
);

// UI Resource
registerAppResource(
  server,
  'WPS Embed UI',
  APP_URI,
  {
    description: 'Control bar and file browser for native WPS / Office window docking inside Antigravity side pane.',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: { ui: { prefersBorder: false } },
  },
  async () => {
    const htmlPath = process.env.WPS_EMBED_APP_HTML || APP_HTML_PATH;
    const html = await fsp.readFile(htmlPath, 'utf-8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
