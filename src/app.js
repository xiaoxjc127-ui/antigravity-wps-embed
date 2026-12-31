import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'WPS Embed', version: '1.5.5' }, {});

const state = {
  prefer: 'wps',
  attached: false,
  visible: false,
  userHidden: false,
  pickerOpen: false,
  tuneOpen: false,
  busy: false,
  suite: '',
  filePath: '',
  fileName: '',
  isCachedCopy: false,
  ambiguousCandidates: [],
  onHostExit: 'close',
  margins: { right: 2, bottom: 2, topExtra: 0 },
  probe: null,
  conversationDocs: [],
  recent: [],
  listing: null,
  quickDirs: [],
  lastEntrypointUri: '',
  pendingEntrypointTimer: null,
  pendingAttachPath: '',
  pendingAutoMount: false,
  pendingEntrypoint: null,
};

const $ = (id) => document.getElementById(id);

const els = {
  topbar: $('topbar'),
  cacheBadge: $('cache-badge'),
  cacheBar: $('cache-bar'),
  btnRevealCache: $('btn-reveal-cache'),
  ambiguousBar: $('ambiguous-bar'),
  ambiguousText: $('ambiguous-text'),
  btnAmbiguousPick: $('btn-ambiguous-pick'),
  btnAmbiguousDismiss: $('btn-ambiguous-dismiss'),
  tuneBar: $('tune-bar'),
  btnExitClose: $('btn-exit-close'),
  btnExitRestore: $('btn-exit-restore'),
  suiteBadge: $('suite-badge'),
  statusDot: $('status-dot'),
  fileTitle: $('file-title'),
  btnPicker: $('btn-picker'),
  btnRefresh: $('btn-refresh'),
  btnToggleVis: $('btn-toggle-vis'),
  btnTune: $('btn-tune'),
  btnDockToggle: $('btn-dock-toggle'),
  valRight: $('val-right'),
  valBottom: $('val-bottom'),
  valTop: $('val-top'),
  btnTuneReset: $('btn-tune-reset'),
  banner: $('banner'),
  dockedCard: $('docked-card'),
  dockedStateText: $('docked-state-text'),
  dockedMeta: $('docked-meta'),
  dockedHint: $('docked-hint'),
  btnCardDock: $('btn-card-dock'),
  btnCardShow: $('btn-card-show'),
  btnCardRefresh: $('btn-card-refresh'),
  btnCardRestore: $('btn-card-restore'),
  btnCardForceClose: $('btn-card-force-close'),
  browserPanel: $('browser-panel'),
  envWps: $('env-wps'),
  envOffice: $('env-office'),
  envHost: $('env-host'),
  prefWps: $('pref-wps'),
  prefOffice: $('pref-office'),
  pathInput: $('path-input'),
  btnOpenPath: $('btn-open-path'),
  convSection: $('conv-section'),
  convList: $('conv-list'),
  recentSection: $('recent-section'),
  recentList: $('recent-list'),
  btnClearRecent: $('btn-clear-recent'),
  dirDetails: $('dir-details'),
  dirSummaryHint: $('dir-summary-hint'),
  quickDirs: $('quick-dirs'),
  btnUpDir: $('btn-up-dir'),
  curDir: $('cur-dir'),
  dirList: $('dir-list'),
};

function getTopBarCss() {
  const h1 = els.topbar ? els.topbar.offsetHeight || 40 : 40;
  const hCache = state.isCachedCopy && els.cacheBar ? els.cacheBar.offsetHeight || 30 : 0;
  const hAmbig = state.ambiguousCandidates.length > 1 && els.ambiguousBar ? els.ambiguousBar.offsetHeight || 30 : 0;
  const hTune = state.tuneOpen && els.tuneBar ? els.tuneBar.offsetHeight || 34 : 0;
  return h1 + hCache + hAmbig + hTune;
}

let paneIntersecting = false;
let hasPaintedFrame = false;

function isPaneActuallyVisible() {
  if (document.hidden || !paneIntersecting || !hasPaintedFrame) return false;
  const root = document.getElementById('root');
  if (!root) return false;
  const r = root.getBoundingClientRect();
  return r.width >= 140 && r.height >= 120;
}

function getBoundsPayload(visibleOverride) {
  const actuallyVisible = isPaneActuallyVisible();
  const shouldShow =
    typeof visibleOverride === 'boolean'
      ? visibleOverride && actuallyVisible
      : state.attached && !state.userHidden && !state.pickerOpen && actuallyVisible;
  return {
    paneWidthCss: Math.round(window.innerWidth || document.documentElement.clientWidth || 0),
    paneHeightCss: Math.round(window.innerHeight || document.documentElement.clientHeight || 0),
    topBarCss: getTopBarCss(),
    dpr: window.devicePixelRatio || 1,
    visible: shouldShow,
  };
}

function showBanner(msg, type = 'info') {
  if (!msg) {
    els.banner.classList.add('hidden');
    els.banner.textContent = '';
    return;
  }
  els.banner.className = `banner banner-${type}`;
  els.banner.textContent = msg;
}

function formatSize(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extClass(ext) {
  if (['.doc', '.docx', '.rtf', '.odt', '.wps', '.dotx', '.dot'].includes(ext)) return 'ext-word';
  if (['.xls', '.xlsx', '.xlsm', '.xlsb', '.ods', '.et', '.csv', '.tsv'].includes(ext)) return 'ext-excel';
  if (['.pdf', '.ofd'].includes(ext)) return 'ext-pdf';
  return 'ext-ppt';
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function applyStatusFromServer(status) {
  if (!status) return;
  state.attached = Boolean(status.attached);
  state.visible = Boolean(status.visible);
  state.suite = status.suite || state.suite;
  if (status.filePath) {
    state.filePath = status.filePath;
    state.fileName = status.filePath.split(/[\\/]/).pop() || state.fileName;
  }
  if (status.margins) {
    state.margins = { ...state.margins, ...status.margins };
  }
  if (status.onHostExit === 'close' || status.onHostExit === 'restore') {
    state.onHostExit = status.onHostExit;
  }
}

function renderFileList(container, items) {
  container.innerHTML = '';
  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'file-row';
    const fPath = item.filePath || item.path || '';
    const fName = item.fileName || item.name || fPath.split(/[\\/]/).pop() || '';
    const fExt = item.ext || '';
    row.innerHTML = `
      <div class="file-row-main">
        <span class="ext-tag ${extClass(fExt)}">${fExt.replace('.', '')}</span>
        <span class="file-name" title="${escapeAttr(fPath)}">${escapeHtml(fName)}</span>
      </div>
      <span class="file-meta">${formatSize(item.size)}</span>
    `;
    row.addEventListener('click', () => openAndAttach(fPath));
    container.appendChild(row);
  }
}

function render() {
  // Badge
  if (state.attached && state.suite === 'wps') {
    els.suiteBadge.textContent = 'WPS';
    els.suiteBadge.className = 'badge badge-wps';
  } else if (state.attached && state.suite === 'office') {
    els.suiteBadge.textContent = 'Office';
    els.suiteBadge.className = 'badge badge-office';
  } else {
    els.suiteBadge.textContent = state.prefer === 'office' ? 'Office' : 'WPS';
    els.suiteBadge.className = 'badge badge-idle';
  }

  // Dot
  if (state.busy) {
    els.statusDot.className = 'dot dot-busy';
    els.statusDot.title = '正在唤起并吸附窗口...';
  } else if (state.attached && state.visible) {
    els.statusDot.className = 'dot dot-ok';
    els.statusDot.title = '已吸附显示';
  } else if (state.attached) {
    els.statusDot.className = 'dot dot-hidden';
    els.statusDot.title = '已吸附（当前临时隐藏）';
  } else {
    els.statusDot.className = 'dot dot-idle';
    els.statusDot.title = '未吸附';
  }

  els.fileTitle.textContent = state.fileName || '未打开文档';
  els.fileTitle.title = state.filePath || '';

  // Cache-copy warning & duplicate-filename strip
  els.cacheBadge.classList.toggle('hidden', !state.isCachedCopy);
  els.cacheBar.classList.toggle('hidden', !state.isCachedCopy);
  const showAmbig = state.ambiguousCandidates.length > 1;
  els.ambiguousBar.classList.toggle('hidden', !showAmbig);
  if (showAmbig) {
    els.ambiguousText.textContent = `检测到 ${state.ambiguousCandidates.length} 个同名文件，当前打开：${state.filePath}`;
    els.ambiguousText.title = state.ambiguousCandidates.join('\n');
  }

  // Buttons
  const hasDoc = Boolean(state.filePath);
  els.btnPicker.classList.toggle('active', state.pickerOpen && (state.attached || hasDoc));
  els.btnPicker.textContent = (state.attached || hasDoc) && state.pickerOpen ? '返回文档' : '文件';
  els.btnRefresh.disabled = !state.attached || state.busy;
  els.btnToggleVis.disabled = !state.attached || state.busy;
  els.btnToggleVis.textContent = state.userHidden ? '显示' : '隐藏';
  els.btnTune.classList.toggle('active', state.tuneOpen);
  els.btnDockToggle.disabled = (!state.attached && !hasDoc) || state.busy;
  if (state.attached) {
    els.btnDockToggle.textContent = '吸附: 开';
    els.btnDockToggle.className = 'btn btn-dock-on';
    els.btnDockToggle.title = '点击关闭吸附（恢复为桌面独立窗口）';
  } else {
    els.btnDockToggle.textContent = '吸附: 关';
    els.btnDockToggle.className = 'btn btn-dock-off';
    els.btnDockToggle.title = hasDoc ? '点击开启吸附（将当前文档重新吸回侧边栏）' : '请先打开一个文档';
  }

  // Tune bar & host-exit policy
  els.tuneBar.classList.toggle('hidden', !state.tuneOpen);
  els.valRight.textContent = String(state.margins.right ?? 2);
  els.valBottom.textContent = String(state.margins.bottom ?? 2);
  els.valTop.textContent = String(state.margins.topExtra ?? 0);
  els.btnExitClose.classList.toggle('active', state.onHostExit !== 'restore');
  els.btnExitRestore.classList.toggle('active', state.onHostExit === 'restore');

  // Panels: keep status card visible when attached OR detached with a remembered doc (unless user opened file picker)
  const showBrowser = state.pickerOpen && !state.busy;
  const showCard = (state.attached || hasDoc) && !showBrowser;
  els.dockedCard.classList.toggle('hidden', !showCard);
  els.browserPanel.classList.toggle('hidden', !showBrowser);

  if (state.attached) {
    els.dockedStateText.textContent = state.userHidden
      ? '吸附窗口已临时隐藏'
      : `${state.suite === 'office' ? 'Microsoft Office' : 'WPS Office'} 窗口已吸附在下方区域`;
    els.dockedMeta.textContent = state.fileName;
    els.dockedHint.textContent = '如果窗口未显示或边缘略有偏差，可点击右上角「刷新」或「微调」；点击「吸附: 开」随时放回桌面独立窗口。';
    els.btnCardDock.classList.add('hidden');
    els.btnCardShow.classList.toggle('hidden', !state.userHidden);
    els.btnCardRefresh.classList.remove('hidden');
    els.btnCardRestore.classList.remove('hidden');
  } else if (hasDoc) {
    els.dockedStateText.textContent = '当前已关闭吸附（独立窗口模式）';
    els.dockedMeta.textContent = state.fileName;
    els.dockedHint.textContent = '文档当前以独立桌面窗口运行（可自由最大化/最小化）；随时点击「开启吸附」或右上角「吸附: 关」即可一键吸回侧边栏。';
    els.btnCardDock.classList.remove('hidden');
    els.btnCardShow.classList.add('hidden');
    els.btnCardRefresh.classList.add('hidden');
    els.btnCardRestore.classList.add('hidden');
  }

  // Env pills
  const p = state.probe;
  if (p) {
    els.envWps.textContent = p.wps ? '✓ WPS 已就绪' : '✕ 未检测到 WPS';
    els.envWps.className = `pill ${p.wps ? 'pill-ok' : 'pill-warn'}`;
    els.envOffice.textContent = p.office ? '✓ Office 备选就绪' : '未检测到 Office';
    els.envOffice.className = `pill ${p.office ? 'pill-ok' : ''}`;
    els.envHost.textContent = p.hostWindow ? '✓ 已识别主窗口' : '⚠ 待识别主窗口';
    els.envHost.className = `pill ${p.hostWindow ? 'pill-ok' : 'pill-warn'}`;
  }

  els.prefWps.classList.toggle('active', state.prefer === 'wps');
  els.prefOffice.classList.toggle('active', state.prefer === 'office');

  // Conversation docs (Priority 1)
  if (state.conversationDocs && state.conversationDocs.length > 0) {
    els.convSection.classList.remove('hidden');
    renderFileList(els.convList, state.conversationDocs.slice(0, 8));
  } else {
    els.convSection.classList.add('hidden');
  }

  // Recent list (Priority 2)
  if (state.recent && state.recent.length > 0) {
    els.recentSection.classList.remove('hidden');
    renderFileList(els.recentList, state.recent.slice(0, 8));
  } else {
    els.recentSection.classList.add('hidden');
  }

  // Auto-open directory browser only when there are neither conversation docs nor recent files
  const hasQuickItems = (state.conversationDocs?.length || 0) > 0 || (state.recent?.length || 0) > 0;
  if (!hasQuickItems && !els.dirDetails.dataset.userToggled) {
    els.dirDetails.open = true;
  }
  els.dirSummaryHint.textContent = els.dirDetails.open ? '点击收起' : '点击展开';

  // Quick dirs
  els.quickDirs.innerHTML = '';
  for (const qd of state.quickDirs || []) {
    const b = document.createElement('button');
    b.className = 'btn-mini';
    b.textContent = qd.label;
    b.title = qd.path;
    b.addEventListener('click', () => browseDir(qd.path));
    els.quickDirs.appendChild(b);
  }

  // Dir listing
  if (state.listing) {
    els.curDir.textContent = state.listing.directory || '';
    els.curDir.title = state.listing.directory || '';
    els.btnUpDir.disabled = !state.listing.parent;
    els.dirList.innerHTML = '';

    for (const f of state.listing.folders || []) {
      const row = document.createElement('div');
      row.className = 'file-row';
      row.innerHTML = `
        <div class="file-row-main">
          <span class="ext-tag ext-dir">DIR</span>
          <span class="file-name">${escapeHtml(f.name)}</span>
        </div>
      `;
      row.addEventListener('click', () => browseDir(f.path));
      els.dirList.appendChild(row);
    }

    for (const f of state.listing.files || []) {
      const row = document.createElement('div');
      row.className = 'file-row';
      row.innerHTML = `
        <div class="file-row-main">
          <span class="ext-tag ${extClass(f.ext)}">${(f.ext || '').replace('.', '')}</span>
          <span class="file-name" title="${escapeAttr(f.path)}">${escapeHtml(f.name)}</span>
        </div>
        <span class="file-meta">${formatSize(f.size)}</span>
      `;
      row.addEventListener('click', () => openAndAttach(f.path));
      els.dirList.appendChild(row);
    }

    if ((state.listing.folders?.length || 0) === 0 && (state.listing.files?.length || 0) === 0) {
      els.dirList.innerHTML = '<div class="empty-hint">该目录下没有 WPS 支持的文档（Word / Excel / PPT / PDF / OFD / CSV）</div>';
    }
  }
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, '&quot;');
}

async function callTool(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  return res?.structuredContent || {};
}

async function openAndAttach(filePath, { autoMount = false, isCachedCopy = false, ambiguousCandidates = null } = {}) {
  if (!filePath || !filePath.trim()) return;
  const targetPath = filePath.trim();
  state.filePath = targetPath;
  state.fileName = targetPath.split(/[\\/]/).pop() || targetPath;
  state.isCachedCopy = Boolean(isCachedCopy);
  if (Array.isArray(ambiguousCandidates)) {
    state.ambiguousCandidates = ambiguousCandidates;
  } else if (!autoMount) {
    state.ambiguousCandidates = [];
  }

  // CRITICAL: If Antigravity re-mounted this iframe in an INACTIVE background side-pane tab
  // (e.g. when switching back to a conversation whose active tab is "+" New Tab),
  // defer docking until the user actually switches to this tab!
  if (!isPaneActuallyVisible()) {
    state.pendingAttachPath = targetPath;
    state.pendingAutoMount = autoMount;
    state.busy = false;
    state.pickerOpen = false;
    render();
    return;
  }

  state.pendingAttachPath = '';
  state.pendingAutoMount = false;
  state.busy = true;
  state.userHidden = false;
  state.pickerOpen = false;
  if (!autoMount) {
    showBanner(`正在用 ${state.prefer === 'office' ? 'Office' : 'WPS'} 直接打开并吸附 ${state.fileName}...`, 'info');
  }
  render();

  try {
    const bounds = getBoundsPayload(true);
    if (!bounds.visible || bounds.paneWidthCss < 140 || bounds.paneHeightCss < 120) {
      state.pendingAttachPath = targetPath;
      state.pendingAutoMount = autoMount;
      return;
    }
    const data = await callTool('app_attach_file', {
      filePath: state.filePath,
      paneWidthCss: bounds.paneWidthCss,
      paneHeightCss: bounds.paneHeightCss,
      topBarCss: bounds.topBarCss,
      dpr: bounds.dpr,
      prefer: state.prefer,
      autoMount,
    });
    if (data.deferred) {
      state.pendingAttachPath = targetPath;
      state.pendingAutoMount = autoMount;
      return;
    }
    if (data.detachedByUser) {
      // User had previously detached this document (Dock: OFF or Maximized); respect it with ZERO flash!
      state.attached = false;
      state.visible = false;
      state.userHidden = false;
      state.pickerOpen = false;
      if (data.status) applyStatusFromServer(data.status);
      showBanner('', 'info');
      return;
    }
    if (data.recent) state.recent = data.recent;
    if (typeof data.isCachedCopy === 'boolean') state.isCachedCopy = data.isCachedCopy;
    if (data.status) applyStatusFromServer(data.status);
    if (data.ok) {
      showBanner('', 'info');
      state.pickerOpen = false;
    } else {
      state.pickerOpen = true;
      showBanner(data.error || '吸附失败，请检查 WPS 是否正常启动。', 'error');
    }
  } catch (err) {
    state.pickerOpen = true;
    showBanner(`调用失败: ${err?.message || err}`, 'error');
  } finally {
    state.busy = false;
    render();
  }
}

async function openFromFileEntrypoint(fileEntry, verifiedLocalPath = '', extraMeta = {}) {
  if (!fileEntry?.resourceUri && !verifiedLocalPath) {
    state.pickerOpen = true;
    render();
    return;
  }
  const uri = fileEntry?.resourceUri || verifiedLocalPath;
  if (state.lastEntrypointUri === uri && (state.busy || state.attached)) {
    return;
  }

  // Defer if mounted inside an inactive background side-pane tab
  if (!isPaneActuallyVisible()) {
    state.pendingEntrypoint = { fileEntry, verifiedLocalPath, extraMeta };
    state.fileName = fileEntry?.name || verifiedLocalPath.split(/[\\/]/).pop() || state.fileName;
    state.busy = false;
    state.pickerOpen = false;
    render();
    return;
  }

  state.pendingEntrypoint = null;
  state.lastEntrypointUri = uri;

  // Tier 1 & 2: Server already located the real local file on disk (best: edits save directly back!)
  if (verifiedLocalPath) {
    els.pathInput.value = verifiedLocalPath;
    await openAndAttach(verifiedLocalPath, {
      autoMount: true,
      isCachedCopy: Boolean(extraMeta?.isCachedCopy),
      ambiguousCandidates: extraMeta?.ambiguousCandidates || [],
    });
    return;
  }

  const fileName = fileEntry?.name || 'document';
  state.busy = true;
  state.pickerOpen = false;
  state.fileName = fileName;
  showBanner(`正在读取对话中的 ${fileName} 并用 WPS 打开...`, 'info');
  render();

  try {
    // Try server-side locate one more time first (prefers real original path over cached copy)
    const loc = await callTool('app_locate_file', { fileName });
    if (loc?.ok && loc.filePath) {
      els.pathInput.value = loc.filePath;
      await openAndAttach(loc.filePath, {
        autoMount: true,
        isCachedCopy: false,
        ambiguousCandidates: loc.ambiguousCandidates || [],
      });
      return;
    }

    // Tier 3: Fetch file bytes from opaque antigravity-file:// URI via host resource proxy
    const res = await app.readServerResource({ uri: fileEntry.resourceUri });
    const item = res?.contents?.[0];
    let base64 = '';
    if (item?.blob) {
      base64 = item.blob;
    } else if (typeof item?.text === 'string') {
      base64 = arrayBufferToBase64(new TextEncoder().encode(item.text).buffer);
    } else {
      throw new Error('宿主未返回文件内容');
    }

    const ingested = await callTool('app_ingest_blob', { fileName, base64 });
    if (!ingested?.ok || !ingested.filePath) {
      throw new Error(ingested?.error || '缓存文件失败');
    }
    els.pathInput.value = ingested.filePath;
    await openAndAttach(ingested.filePath, { autoMount: true, isCachedCopy: true, ambiguousCandidates: [] });
  } catch (err) {
    state.busy = false;
    state.pickerOpen = true;
    state.lastEntrypointUri = '';
    showBanner(`直接打开 ${fileName} 失败: ${err?.message || err}（可在下方手动选择）`, 'error');
    render();
  }
}

async function browseDir(directory) {
  try {
    const data = await callTool('app_browse_dir', { directory });
    if (data.ok && data.listing) {
      state.listing = data.listing;
      render();
    } else if (data.error) {
      showBanner(data.error, 'error');
    }
  } catch (err) {
    showBanner(`浏览目录失败: ${err?.message || err}`, 'error');
  }
}

// Serialized bounds sync + leading-edge resize tracking + heartbeat
let syncInFlight = false;
let pendingSync = false;
let pendingFast = true;

async function syncBounds(visibleOverride, fast = false) {
  if (!state.attached || state.busy) return;
  if (syncInFlight) {
    pendingSync = true;
    pendingFast = pendingFast && fast;
    return;
  }
  syncInFlight = true;
  try {
    const payload = { ...getBoundsPayload(visibleOverride), fast };
    const data = await callTool('app_sync_bounds', payload);
    if (data.userMaximized) {
      state.attached = false;
      state.visible = false;
      state.userHidden = false;
      state.pickerOpen = false;
      showBanner('已顺势将窗口弹出最大化为独立桌面窗口，随时点击右上角「吸附: 关」或下方「开启吸附」一键吸回。', 'info');
      render();
      return;
    }
    if (data.userMinimized) {
      state.userHidden = true;
      state.visible = false;
      render();
      return;
    }
    if (data.status) {
      const wasAttached = state.attached;
      applyStatusFromServer(data.status);
      if (wasAttached && !state.attached) {
        state.pickerOpen = true;
        showBanner('吸附的 WPS/Office 窗口已被关闭。', 'info');
        render();
      }
    } else if (data.fast && data.attached === false && state.attached) {
      state.attached = false;
      state.visible = false;
      state.pickerOpen = true;
      showBanner('吸附的 WPS/Office 窗口已被关闭。', 'info');
      render();
    }
  } catch {
    // ignore transient heartbeat errors
  } finally {
    syncInFlight = false;
    if (pendingSync) {
      const nextFast = pendingFast;
      pendingSync = false;
      pendingFast = true;
      syncBounds(undefined, nextFast);
    }
  }
}

async function setVisibility(visible) {
  if (!state.attached) return;
  try {
    const data = await callTool('app_set_visibility', { visible });
    if (data.status) applyStatusFromServer(data.status);
  } catch {
    // ignore
  }
  render();
}

// UI Events
els.dirDetails.addEventListener('toggle', () => {
  els.dirDetails.dataset.userToggled = '1';
  els.dirSummaryHint.textContent = els.dirDetails.open ? '点击收起' : '点击展开';
});

els.btnPicker.addEventListener('click', async () => {
  if (!state.attached && !state.filePath) {
    state.pickerOpen = true;
    render();
    return;
  }
  state.pickerOpen = !state.pickerOpen;
  render();
  if (state.attached) {
    if (state.pickerOpen) {
      await setVisibility(false);
    } else if (!state.userHidden) {
      await syncBounds(true);
      render();
    }
  }
});

els.btnRefresh.addEventListener('click', async () => {
  state.userHidden = false;
  state.pickerOpen = false;
  const data = await callTool('app_refresh_dock', {});
  if (data.status) applyStatusFromServer(data.status);
  if (!data.ok && data.error) showBanner(data.error, 'error');
  else showBanner('', 'info');
  render();
  await syncBounds(true);
});

els.btnToggleVis.addEventListener('click', async () => {
  state.userHidden = !state.userHidden;
  if (!state.userHidden) state.pickerOpen = false;
  render();
  await setVisibility(!state.userHidden);
});

els.btnTune.addEventListener('click', async () => {
  state.tuneOpen = !state.tuneOpen;
  render();
  if (state.attached && !state.userHidden && !state.pickerOpen) {
    await syncBounds(true);
  }
});

document.querySelectorAll('[data-margin]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const key = btn.getAttribute('data-margin');
    const delta = Number(btn.getAttribute('data-delta') || 0);
    const nextVal = (state.margins[key] ?? 0) + delta;
    const data = await callTool('app_set_margins', { [key]: nextVal });
    if (data.status) applyStatusFromServer(data.status);
    render();
  });
});

els.btnTuneReset.addEventListener('click', async () => {
  const data = await callTool('app_set_margins', { right: 2, bottom: 2, topExtra: 0 });
  if (data.status) applyStatusFromServer(data.status);
  render();
});

async function setHostExitPolicy(mode) {
  const data = await callTool('app_set_prefs', { onHostExit: mode });
  if (data.status) applyStatusFromServer(data.status);
  render();
}

els.btnExitClose.addEventListener('click', () => setHostExitPolicy('close'));
els.btnExitRestore.addEventListener('click', () => setHostExitPolicy('restore'));

els.btnRevealCache.addEventListener('click', () => {
  if (state.filePath) {
    callTool('app_reveal_in_explorer', { filePath: state.filePath }).catch(() => {});
  }
});

els.btnAmbiguousPick.addEventListener('click', async () => {
  state.pickerOpen = true;
  render();
  if (state.attached) await setVisibility(false);
});

els.btnAmbiguousDismiss.addEventListener('click', async () => {
  state.ambiguousCandidates = [];
  render();
  if (state.attached && !state.userHidden && !state.pickerOpen) {
    await syncBounds(true);
  }
});

async function toggleDock() {
  if (state.busy) return;
  if (state.attached) {
    // Dock: ON -> OFF (cleanly restore to independent desktop window, keeping filePath for 1-click re-dock!)
    const data = await callTool('app_restore_window', {});
    if (data.status) applyStatusFromServer(data.status);
    state.attached = false;
    state.visible = false;
    state.pickerOpen = false;
    state.userHidden = false;
    showBanner('已关闭吸附并还原为桌面独立窗口，随时可点「吸附: 关」重新吸回侧边栏。', 'info');
    render();
  } else if (state.filePath) {
    // Dock: OFF -> ON (1-click re-dock directly into side pane!)
    await openAndAttach(state.filePath, { autoMount: false });
  }
}

els.btnDockToggle.addEventListener('click', toggleDock);
els.btnCardDock.addEventListener('click', () => {
  if (state.filePath) openAndAttach(state.filePath, { autoMount: false });
});

els.btnCardShow.addEventListener('click', async () => {
  state.userHidden = false;
  state.pickerOpen = false;
  render();
  await setVisibility(true);
  await syncBounds(true);
});
els.btnCardRefresh.addEventListener('click', () => els.btnRefresh.click());
els.btnCardRestore.addEventListener('click', toggleDock);
els.btnCardForceClose.addEventListener('click', async () => {
  const data = await callTool('app_close_window', { forceClose: true });
  if (data.status) applyStatusFromServer(data.status);
  state.attached = false;
  state.visible = false;
  state.pickerOpen = true;
  state.userHidden = false;
  showBanner('已发送关闭指令并退出文档窗口。', 'info');
  render();
});

els.prefWps.addEventListener('click', () => {
  state.prefer = 'wps';
  render();
});
els.prefOffice.addEventListener('click', () => {
  state.prefer = 'office';
  render();
});

els.btnOpenPath.addEventListener('click', () => openAndAttach(els.pathInput.value));
els.pathInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') openAndAttach(els.pathInput.value);
});

els.btnClearRecent.addEventListener('click', async () => {
  const data = await callTool('app_remove_recent', {});
  state.recent = data.recent || [];
  render();
});

els.btnUpDir.addEventListener('click', () => {
  if (state.listing?.parent) browseDir(state.listing.parent);
});

// Leading-edge rAF ResizeObserver (zero trailing debounce -> smooth continuous drag tracking!)
let resizeRaf = 0;
let settleTimer = 0;
function scheduleFastResizeSync() {
  if (!state.attached || state.busy) return;
  if (!resizeRaf) {
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      syncBounds(undefined, true);
    });
  }
  // Final synchronous accuracy pass right after drag finishes
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => syncBounds(undefined, false), 140);
}

const ro = new ResizeObserver(scheduleFastResizeSync);
ro.observe(document.documentElement);
window.addEventListener('resize', scheduleFastResizeSync);

document.addEventListener('visibilitychange', () => {
  if (!state.attached) return;
  if (document.hidden) {
    setVisibility(false);
  } else if (!state.userHidden && !state.pickerOpen) {
    syncBounds(true, false);
  }
});

const hideOnUnload = () => {
  if (state.attached) {
    callTool('app_set_visibility', { visible: false }).catch(() => {});
  }
};
window.addEventListener('pagehide', hideOnUnload);
window.addEventListener('beforeunload', hideOnUnload);

function flushDeferredAttachIfVisible() {
  if (!isPaneActuallyVisible() || state.busy) return;
  if (state.pendingEntrypoint) {
    const { fileEntry, verifiedLocalPath, extraMeta } = state.pendingEntrypoint;
    state.pendingEntrypoint = null;
    openFromFileEntrypoint(fileEntry, verifiedLocalPath, extraMeta || {});
    return;
  }
  if (state.pendingAttachPath) {
    const p = state.pendingAttachPath;
    const am = Boolean(state.pendingAutoMount);
    state.pendingAttachPath = '';
    state.pendingAutoMount = false;
    openAndAttach(p, { autoMount: am });
  }
}

// Detect inactive sibling tabs inside Antigravity's right side pane (0ms hide, zero 1Hz blinking!)
if (typeof IntersectionObserver !== 'undefined') {
  const io = new IntersectionObserver(
    (entries) => {
      const vis = Boolean(entries[0]?.isIntersecting && entries[0]?.boundingClientRect?.width >= 140);
      const changed = vis !== paneIntersecting;
      paneIntersecting = vis;
      if (vis) {
        flushDeferredAttachIfVisible();
      }
      if (!changed || !state.attached || state.busy) return;
      if (!vis) {
        setVisibility(false);
      } else if (!state.userHidden && !state.pickerOpen && !document.hidden) {
        syncBounds(true, false);
      }
    },
    { threshold: 0.05 }
  );
  const rootEl = document.getElementById('root');
  if (rootEl) io.observe(rootEl);
}

// Drive 150ms heartbeat via requestAnimationFrame (NOT setInterval!):
// In Chromium, rAF pauses completely (0Hz) when an iframe is hidden in an inactive side-pane tab,
// eliminating the 1Hz throttled setInterval blink loop on sibling tabs!
let hbTick = 0;
let lastHbTs = 0;
function heartbeatRaf(ts) {
  hasPaintedFrame = true;
  if (isPaneActuallyVisible()) {
    flushDeferredAttachIfVisible();
    if (
      state.attached &&
      !state.busy &&
      !state.userHidden &&
      !state.pickerOpen &&
      ts - lastHbTs >= 150
    ) {
      lastHbTs = ts;
      hbTick++;
      syncBounds(true, hbTick % 8 !== 0);
    }
  }
  requestAnimationFrame(heartbeatRaf);
}
requestAnimationFrame(heartbeatRaf);

// MCP App Lifecycle
function applyHostContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

app.onhostcontextchanged = (ctx) => applyHostContext(ctx);

app.ontoolinput = ({ arguments: args }) => {
  if (args?.file?.resourceUri) {
    state.busy = true;
    state.pickerOpen = false;
    state.fileName = args.file.name || '文档';
    showBanner(`正在直接打开 ${state.fileName}...`, 'info');
    render();
    // Wait briefly for server's ontoolresult (with verified localPath) before falling back to host resource proxy
    if (state.pendingEntrypointTimer) clearTimeout(state.pendingEntrypointTimer);
    const incoming = args.file;
    state.pendingEntrypointTimer = setTimeout(() => {
      state.pendingEntrypointTimer = null;
      openFromFileEntrypoint(incoming, '');
    }, 550);
    return;
  }
  if (args?.filePath) {
    state.busy = true;
    state.pickerOpen = false;
    els.pathInput.value = args.filePath;
    state.fileName = args.filePath.split(/[\\/]/).pop() || args.filePath;
    showBanner(`正在准备打开 ${state.fileName}...`, 'info');
    render();
  }
};

app.ontoolresult = (result) => {
  const sc = result?.structuredContent;
  if (!sc) return;
  if (sc.probe) {
    state.probe = sc.probe;
    if (sc.probe.docked) applyStatusFromServer(sc.probe.docked);
  }
  if (sc.conversationDocs) state.conversationDocs = sc.conversationDocs;
  if (sc.recent) state.recent = sc.recent;
  if (sc.listing) state.listing = sc.listing;
  if (sc.quickDirs) state.quickDirs = sc.quickDirs;
  if (sc.prefer) state.prefer = sc.prefer;
  if (sc.error) showBanner(sc.error, 'error');

  if (sc.mode === 'file_entrypoint') {
    if (state.pendingEntrypointTimer) {
      clearTimeout(state.pendingEntrypointTimer);
      state.pendingEntrypointTimer = null;
    }
    openFromFileEntrypoint(sc.fileEntry, sc.localPath || '', {
      isCachedCopy: Boolean(sc.isCachedCopy),
      ambiguousCandidates: sc.ambiguousCandidates || [],
    });
    return;
  }

  if (sc.mode === 'file' && sc.filePath) {
    els.pathInput.value = sc.filePath;
    openAndAttach(sc.filePath, { autoMount: true });
    return;
  }

  state.busy = false;
  state.pickerOpen = !state.attached;
  render();
};

async function init() {
  render();
  await app.connect();
  applyHostContext(app.getHostContext());
}

init().catch((err) => {
  state.pickerOpen = true;
  showBanner(`初始化失败: ${err?.message || err}`, 'error');
  render();
});
