import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// All formats WPS Office natively renders & edits cleanly (23 extensions).
// Strictly excludes Antigravity-native formats (.md, .txt, .json, .yaml, code, images, etc.).
export const WPS_EXTS = [
  // Word
  '.docx', '.doc', '.wps', '.rtf', '.odt', '.dotx', '.dot',
  // Excel / Spreadsheet
  '.xlsx', '.xls', '.xlsm', '.xlsb', '.et', '.ods', '.csv', '.tsv',
  // PowerPoint / Presentation
  '.pptx', '.ppt', '.ppsx', '.pps', '.dps', '.odp',
  // PDF & Layout
  '.pdf', '.ofd',
];

export const WPS_EXT_SET = new Set(WPS_EXTS);

const EXT_GROUP = WPS_EXTS.map((e) => e.slice(1)).join('|');
export const WIN_PATH_RE = new RegExp(
  `(?:file:\\/\\/\\/)?([A-Za-z]:[\\\\/][^"'\`<>\\r\\n|*?\\t]+?\\.(?:${EXT_GROUP}))(?=$|[\\s"'\`<>()\\[\\]{},;：，。！？])`,
  'gi'
);

export const MAX_INGEST_BYTES = 100 * 1024 * 1024; // 100 MiB decoded cap

const WIN_RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)?$/;
const ALLOW_EMPTY_EXTS = new Set(['.csv', '.tsv']);

export function isSupportedFileExt(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  const ext = path.extname(filePath.trim()).toLowerCase();
  return WPS_EXT_SET.has(ext);
}

export function extractSafeBaseName(fileName) {
  if (!fileName || typeof fileName !== 'string') return '';
  const normalizedSlashes = fileName.trim().replace(/\\/g, '/');
  const base = path.posix.basename(normalizedSlashes).trim();
  if (!base || base === '.' || base === '..') return '';
  return base;
}

export function isPathInsideRoot(candidatePath, rootDir) {
  if (!candidatePath || !rootDir) return false;
  const normRoot = path.resolve(rootDir);
  const normCand = path.resolve(candidatePath);
  const rel = path.relative(normRoot.toLowerCase(), normCand.toLowerCase());
  if (!rel) return true;
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return false;
  }
  return true;
}

export function fileUriToLocalPath(uri) {
  if (!uri || typeof uri !== 'string') return '';
  if (!/^file:\/\//i.test(uri)) {
    if (/^[a-zA-Z]:[\\/]/.test(uri)) return path.resolve(uri);
    return '';
  }
  try {
    const normalized = uri.replace(/^file:\/\/\/([A-Za-z])%3A/i, 'file:///$1:');
    return fileURLToPath(normalized);
  } catch {
    try {
      let p = decodeURIComponent(uri.replace(/^file:\/\/(?:localhost)?\/?/i, ''));
      p = p.replace(/\//g, '\\');
      if (/^\\[A-Za-z]:/.test(p)) p = p.slice(1);
      return path.resolve(p);
    } catch {
      return '';
    }
  }
}

export function normalizePath(p) {
  if (!p || typeof p !== 'string') return '';
  let s = p.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  if (/^file:\/\//i.test(s)) {
    const local = fileUriToLocalPath(s);
    if (local) s = local;
  }
  if (s.startsWith('~')) {
    s = path.join(os.homedir(), s.slice(1));
  }
  return path.resolve(s);
}

export function sanitizeIngestFileName(fileName) {
  const rawBase = extractSafeBaseName(fileName || '');
  if (!rawBase) {
    return { ok: false, safeName: '', ext: '', error: '文件名无效。' };
  }
  let cleaned = rawBase.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').trim();
  const ext = path.extname(cleaned).toLowerCase();
  if (!ext || !WPS_EXT_SET.has(ext)) {
    return {
      ok: false,
      safeName: '',
      ext,
      error: `不支持的文件格式: ${ext || '(无扩展名)'}（仅支持 ${WPS_EXTS.length} 种 Office / PDF / OFD / CSV 格式）。`,
    };
  }
  let stem = cleaned.slice(0, cleaned.length - ext.length).replace(/[. ]+$/g, '').trim();
  if (!stem) stem = 'document';

  const firstSeg = stem.split('.')[0];
  if (WIN_RESERVED_DEVICE_RE.test(stem) || WIN_RESERVED_DEVICE_RE.test(firstSeg)) {
    stem = `_${stem}`;
  }
  if (stem.length > 160) {
    stem = stem.slice(0, 160).replace(/[. ]+$/g, '') || 'document';
  }
  return { ok: true, safeName: `${stem}${ext}`, ext, error: '' };
}

export function validateIngestPayload(fileName, base64, maxBytes = MAX_INGEST_BYTES) {
  const nameCheck = sanitizeIngestFileName(fileName);
  if (!nameCheck.ok) {
    return { ok: false, safeName: '', buf: null, error: nameCheck.error };
  }
  if (typeof base64 !== 'string') {
    return { ok: false, safeName: '', buf: null, error: '无效的文件内容载荷。' };
  }
  const maxEncodedLen = Math.ceil(maxBytes / 3) * 4;
  // Reject absurdly large raw strings (e.g. megabytes of whitespace) before stripping
  const maxRawLen = Math.ceil(maxEncodedLen * 1.15) + 4096;
  if (base64.length > maxRawLen) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(0);
    return { ok: false, safeName: '', buf: null, error: `缓存文件体积超过上限（最大 ${mb} MB）。` };
  }
  const compact = base64.replace(/\s+/g, '');
  if (compact.length > maxEncodedLen) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(0);
    return { ok: false, safeName: '', buf: null, error: `缓存文件体积超过上限（最大 ${mb} MB）。` };
  }
  if (compact.length === 0) {
    if (!ALLOW_EMPTY_EXTS.has(nameCheck.ext)) {
      return { ok: false, safeName: '', buf: null, error: '文件内容为空或无效 Base64 载荷。' };
    }
    return { ok: true, safeName: nameCheck.safeName, buf: Buffer.alloc(0), error: '' };
  }
  if (compact.length % 4 !== 0 || !STRICT_BASE64_RE.test(compact)) {
    return { ok: false, safeName: '', buf: null, error: '无效的 Base64 文件内容编码。' };
  }
  const buf = Buffer.from(compact, 'base64');
  if (buf.length > maxBytes) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(0);
    return { ok: false, safeName: '', buf: null, error: `缓存文件体积超过上限（最大 ${mb} MB）。` };
  }
  return { ok: true, safeName: nameCheck.safeName, buf, error: '' };
}
