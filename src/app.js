import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: 'WPS Embed', version: '1.6.1' }, {});

// Lightweight built-in zh/en i18n dictionary synced with Antigravity hostContext.locale
const I18N = {
  zh: {
    cacheBadge: '缓存副本',
    cacheBadgeTitle: '当前为插件临时缓存副本，Ctrl+S 不会回写原文件',
    btnFile: '文件',
    btnBackDoc: '返回文档',
    btnFileTitle: '打开或切换本地文档',
    btnRefresh: '刷新',
    btnRefreshTitle: '重新校准贴合位置',
    btnHide: '隐藏',
    btnShow: '显示',
    btnHideTitle: '临时隐藏/显示吸附窗口',
    btnTune: '微调',
    btnTuneTitle: '实时微调边缘贴合像素与宿主退出策略',
    dockOn: '吸附: 开',
    dockOff: '吸附: 关',
    dockOnTitle: '点击关闭吸附（恢复为桌面独立窗口）',
    dockOffTitle: '点击开启吸附（将当前文档重新吸回侧边栏）',
    dockOffEmptyTitle: '请先打开一个文档',
    noDoc: '未打开文档',
    cacheBarText: '⚠ 当前打开的是对话临时缓存副本，Ctrl+S 仅保存到缓存目录、不会回写原文件',
    btnRevealCache: '打开缓存目录',
    btnRevealCacheTitle: '在资源管理器中定位该缓存副本',
    btnSwitchDup: '切换同名文件',
    btnDismissTitle: '关闭提示',
    dupNotice: '检测到 {count} 个同名文件，当前打开：{path}',
    marginRight: '右边距',
    marginBottom: '底边距',
    marginTop: '顶留白',
    btnReset: '重置',
    btnResetTitle: '恢复默认边距',
    hostExitLabel: '宿主退出',
    hostExitClose: '同步关闭',
    hostExitRestore: '仅还原',
    hostExitTitle: 'WPS 多标签合一模式下，「同步关闭」会向整个 WPS 窗口发送 WM_CLOSE（有未保存修改仍会弹出保存提示）；若桌面常开其他文档，建议改为「仅还原」',
    onboardTitle: '检测到本机同时安装了 WPS Office 与 Microsoft Office',
    onboardDesc: '请选择默认优先使用的办公套件（随时可在「文件」面板中切换）：',
    tagRecommended: '全格式推荐',
    tagSdi: '独立文档窗',
    onboardWpsDesc: '原生支持全部 23 种格式（Word / Excel / PPT / PDF / OFD / .wps/.et/.dps）',
    onboardOfficeDesc: 'Word / Excel / PowerPoint 各自独立窗口，不牵连桌面其他标签页',
    onboardPdfOpt: '选择 Office 优先时，.pdf 与 WPS 专属格式（.wps/.et/.dps/.ofd）仍自动交给 WPS 打开',
    btnEnableDock: '开启吸附',
    btnShowDocked: '显示吸附窗口',
    btnRefreshDock: '刷新吸附',
    btnDetachDesktop: '关闭吸附（独立窗口）',
    btnForceClose: '彻底关闭窗口',
    suiteSwitchTitle: '优先使用的办公软件',
    prefWps: 'WPS 优先',
    prefOffice: 'Office 优先',
    pdfWpsLabel: 'PDF 走 WPS',
    pdfWpsTitle: 'Office 优先模式下，打开 .pdf 时仍自动使用本机 WPS（更快且不转格式）',
    pathPlaceholder: '粘贴本地 Word / Excel / PPT / PDF / OFD / CSV 路径后回车...',
    btnEmbedOpen: '嵌入打开',
    secConvDocs: '当前对话中的文档（点击直开）',
    secRecent: '最近打开',
    btnClear: '清空',
    secFolderBrowser: '文件夹目录浏览（备选）',
    clickExpand: '点击展开',
    clickCollapse: '点击收起',
    btnUpDir: '↑ 上级',
    btnUpDirTitle: '上一级目录',
    emptyDir: '该目录下没有支持的文档（Word / Excel / PPT / PDF / OFD / CSV）',
    dotBusy: '正在唤起并吸附窗口...',
    dotOk: '已吸附显示',
    dotHidden: '已吸附（当前临时隐藏）',
    dotIdle: '未吸附',
    cardHiddenTitle: '吸附窗口已临时隐藏',
    cardDockedTitle: '{suite} 窗口已吸附在下方区域',
    cardDockedHint: '如果窗口未显示或边缘略有偏差，可点击右上角「刷新」或「微调」；点击「吸附: 开」随时放回桌面独立窗口。',
    cardDetachedTitle: '当前已关闭吸附（独立窗口模式）',
    cardDetachedHint: '文档当前以独立桌面窗口运行（可自由最大化/最小化）；随时点击「开启吸附」或右上角「吸附: 关」即可一键吸回侧边栏。',
    envWpsOk: '✓ WPS 已就绪',
    envWpsNo: '✕ 未检测到 WPS',
    envOfficeOk: '✓ Office 已就绪',
    envOfficeNo: '未检测到 Office',
    envHostOk: '✓ 已识别主窗口',
    envHostWarn: '⚠ 待识别主窗口',
    openingWith: '正在用 {suite} 直接打开并吸附 {name}...',
    openingChat: '正在读取对话中的 {name} 并打开...',
    preparingOpen: '正在准备打开 {name}...',
    directOpen: '正在直接打开 {name}...',
    attachFailed: '吸附失败，请检查 WPS / Office 是否正常启动。',
    callFailed: '调用失败: {err}',
    hostNoContent: '宿主未返回文件内容',
    cacheFailed: '缓存文件失败',
    directOpenFailed: '直接打开 {name} 失败: {err}（可在下方手动选择）',
    browseFailed: '浏览目录失败: {err}',
    windowClosedBanner: '吸附的 WPS / Office 窗口已被关闭。',
    maximizedBanner: '已顺势将窗口弹出最大化为独立桌面窗口，随时点击右上角「吸附: 关」或下方「开启吸附」一键吸回。',
    detachedBanner: '已关闭吸附并还原为桌面独立窗口，随时可点「吸附: 关」重新吸回侧边栏。',
    closedBanner: '已发送关闭指令并退出文档窗口。',
    initFailed: '初始化失败: {err}',
    quickWorkspace: '工作区',
    quickCurDir: '当前目录',
    quickDesktop: '桌面',
    quickDocs: '文档',
    quickDownloads: '下载',
  },
  en: {
    cacheBadge: 'Cached Copy',
    cacheBadgeTitle: 'Temporary plugin cache copy — Ctrl+S does NOT overwrite the original file',
    btnFile: 'Files',
    btnBackDoc: 'Back to Doc',
    btnFileTitle: 'Open or switch local document',
    btnRefresh: 'Refresh',
    btnRefreshTitle: 'Recalibrate dock alignment',
    btnHide: 'Hide',
    btnShow: 'Show',
    btnHideTitle: 'Temporarily hide or show the docked window',
    btnTune: 'Tune',
    btnTuneTitle: 'Fine-tune edge margins and host-exit behavior',
    dockOn: 'Dock: ON',
    dockOff: 'Dock: OFF',
    dockOnTitle: 'Turn dock OFF (detach to independent desktop window)',
    dockOffTitle: 'Turn dock ON (re-dock this document into the side pane)',
    dockOffEmptyTitle: 'Open a document first',
    noDoc: 'No document open',
    cacheBarText: '⚠ Viewing a temporary cached copy — Ctrl+S saves to the cache folder, not the original file',
    btnRevealCache: 'Reveal Folder',
    btnRevealCacheTitle: 'Locate this cached copy in File Explorer',
    btnSwitchDup: 'Switch File',
    btnDismissTitle: 'Dismiss',
    dupNotice: '{count} files share this name — opened: {path}',
    marginRight: 'Right',
    marginBottom: 'Bottom',
    marginTop: 'Top',
    btnReset: 'Reset',
    btnResetTitle: 'Reset margins to default',
    hostExitLabel: 'On Exit',
    hostExitClose: 'Close Window',
    hostExitRestore: 'Restore Only',
    hostExitTitle: 'In multi-tab WPS, Close Window sends WM_CLOSE to the whole WPS window (still prompting if unsaved). Choose Restore Only to keep other desktop tabs untouched.',
    onboardTitle: 'Both WPS Office and Microsoft Office Detected',
    onboardDesc: 'Choose your preferred default suite (switchable anytime in Files):',
    tagRecommended: 'All 23 Formats',
    tagSdi: 'Per-Doc Window',
    onboardWpsDesc: 'Native support for all 23 formats (Word, Excel, PPT, PDF, OFD, .wps/.et/.dps)',
    onboardOfficeDesc: 'Independent windows for Word, Excel, and PowerPoint without sharing tabs',
    onboardPdfOpt: 'When Office is preferred, still route .pdf and WPS-only formats (.wps/.et/.dps/.ofd) to WPS',
    btnEnableDock: 'Enable Dock',
    btnShowDocked: 'Show Docked Window',
    btnRefreshDock: 'Refresh Dock',
    btnDetachDesktop: 'Detach to Desktop',
    btnForceClose: 'Close Window',
    suiteSwitchTitle: 'Preferred office suite',
    prefWps: 'WPS First',
    prefOffice: 'Office First',
    pdfWpsLabel: 'PDF via WPS',
    pdfWpsTitle: 'Keep opening .pdf in WPS even when Microsoft Office is preferred',
    pathPlaceholder: 'Paste local Word / Excel / PPT / PDF / OFD / CSV path and press Enter...',
    btnEmbedOpen: 'Embed',
    secConvDocs: 'Documents in This Conversation',
    secRecent: 'Recent Files',
    btnClear: 'Clear',
    secFolderBrowser: 'Local Folder Browser',
    clickExpand: 'Expand',
    clickCollapse: 'Collapse',
    btnUpDir: '↑ Up',
    btnUpDirTitle: 'Parent directory',
    emptyDir: 'No supported documents in this folder (Word / Excel / PPT / PDF / OFD / CSV)',
    dotBusy: 'Launching and docking window...',
    dotOk: 'Docked and visible',
    dotHidden: 'Docked (temporarily hidden)',
    dotIdle: 'Not docked',
    cardHiddenTitle: 'Docked window is temporarily hidden',
    cardDockedTitle: '{suite} window is docked below',
    cardDockedHint: 'Use Refresh or Tune in the top bar to adjust alignment, or click Dock: ON anytime to detach to desktop.',
    cardDetachedTitle: 'Docking is OFF (independent desktop window)',
    cardDetachedHint: 'Your document is running in a normal desktop window. Click Enable Dock or Dock: OFF in the top bar to re-dock.',
    envWpsOk: '✓ WPS Ready',
    envWpsNo: '✕ WPS Not Found',
    envOfficeOk: '✓ Office Ready',
    envOfficeNo: 'Office Not Found',
    envHostOk: '✓ Host Window Ready',
    envHostWarn: '⚠ Host Window Pending',
    openingWith: 'Opening and docking {name} with {suite}...',
    openingChat: 'Loading {name} from conversation...',
    preparingOpen: 'Preparing to open {name}...',
    directOpen: 'Opening {name}...',
    attachFailed: 'Failed to dock window. Check that WPS / Office launched cleanly.',
    callFailed: 'Call failed: {err}',
    hostNoContent: 'Host returned no file contents',
    cacheFailed: 'Failed to cache file',
    directOpenFailed: 'Failed to open {name}: {err} (you can pick manually below)',
    browseFailed: 'Failed to browse folder: {err}',
    windowClosedBanner: 'The docked WPS / Office window was closed.',
    maximizedBanner: 'Detached into a maximized desktop window. Click Dock: OFF or Enable Dock anytime to re-dock.',
    detachedBanner: 'Detached to an independent desktop window. Click Dock: OFF anytime to re-dock.',
    closedBanner: 'Sent close command to the document window.',
    initFailed: 'Initialization failed: {err}',
    quickWorkspace: 'Workspace',
    quickCurDir: 'Current',
    quickDesktop: 'Desktop',
    quickDocs: 'Documents',
    quickDownloads: 'Downloads',
  },
};

function detectLang(locale) {
  const s = String(locale || navigator.language || 'zh-CN').toLowerCase();
  return s.startsWith('zh') ? 'zh' : 'en';
}

const state = {
  lang: detectLang(''),
  prefer: 'wps',
  pdfPreferWps: true,
  onboardingDone: true,
  needsOnboarding: false,
  onboardingPendingOpen: null,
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
  inFlightEntrypointUri: '',
  pendingEntrypointTimer: null,
  pendingAttachPath: '',
  pendingAutoMount: false,
  pendingEntrypoint: null,
  attachSeq: 0,
};

function t(key, vars = null) {
  const dict = I18N[state.lang] || I18N.zh;
  let str = dict[key] ?? I18N.zh[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v ?? ''));
    }
  }
  return str;
}

function applyStaticI18n() {
  document.documentElement.lang = state.lang === 'en' ? 'en' : 'zh-CN';
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.title = t(key);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.placeholder = t(key);
  });
}

function localizeQuickLabel(label) {
  const map = {
    '工作区': 'quickWorkspace',
    '当前目录': 'quickCurDir',
    '桌面': 'quickDesktop',
    '文档': 'quickDocs',
    '下载': 'quickDownloads',
  };
  return map[label] ? t(map[label]) : label;
}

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
  onboardingCard: $('onboarding-card'),
  btnOnboardWps: $('btn-onboard-wps'),
  btnOnboardOffice: $('btn-onboard-office'),
  chkOnboardPdfWps: $('chk-onboard-pdf-wps'),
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
  pdfWpsWrap: $('pdf-wps-wrap'),
  chkPdfWps: $('chk-pdf-wps'),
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
      : state.attached && !state.userHidden && !state.pickerOpen && !state.needsOnboarding && actuallyVisible;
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
  if (status.preferredSuite === 'wps' || status.preferredSuite === 'office') {
    state.prefer = status.preferredSuite;
  }
  if (typeof status.onboardingDone === 'boolean') {
    state.onboardingDone = status.onboardingDone;
    if (status.onboardingDone) state.needsOnboarding = false;
  }
  if (typeof status.pdfPreferWps === 'boolean') {
    state.pdfPreferWps = status.pdfPreferWps;
  }
}

function applyProbeFromServer(probe) {
  if (!probe) return;
  state.probe = probe;
  if (probe.prefs) {
    if (probe.prefs.preferredSuite === 'wps' || probe.prefs.preferredSuite === 'office') {
      state.prefer = probe.prefs.preferredSuite;
    }
    if (typeof probe.prefs.onboardingDone === 'boolean') {
      state.onboardingDone = probe.prefs.onboardingDone;
    }
    if (typeof probe.prefs.pdfPreferWps === 'boolean') {
      state.pdfPreferWps = probe.prefs.pdfPreferWps;
    }
    if (probe.prefs.onHostExit === 'close' || probe.prefs.onHostExit === 'restore') {
      state.onHostExit = probe.prefs.onHostExit;
    }
  } else if (probe.preferredSuite === 'wps' || probe.preferredSuite === 'office') {
    state.prefer = probe.preferredSuite;
  }
  if (typeof probe.needsOnboarding === 'boolean') {
    state.needsOnboarding = probe.needsOnboarding && !state.onboardingDone;
  }
  if (probe.docked) applyStatusFromServer(probe.docked);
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
    els.statusDot.title = t('dotBusy');
  } else if (state.attached && state.visible) {
    els.statusDot.className = 'dot dot-ok';
    els.statusDot.title = t('dotOk');
  } else if (state.attached) {
    els.statusDot.className = 'dot dot-hidden';
    els.statusDot.title = t('dotHidden');
  } else {
    els.statusDot.className = 'dot dot-idle';
    els.statusDot.title = t('dotIdle');
  }

  els.fileTitle.textContent = state.fileName || t('noDoc');
  els.fileTitle.title = state.filePath || '';

  // Cache-copy warning & duplicate-filename strip
  els.cacheBadge.classList.toggle('hidden', !state.isCachedCopy);
  els.cacheBar.classList.toggle('hidden', !state.isCachedCopy);
  const showAmbig = state.ambiguousCandidates.length > 1;
  els.ambiguousBar.classList.toggle('hidden', !showAmbig);
  if (showAmbig) {
    els.ambiguousText.textContent = t('dupNotice', {
      count: state.ambiguousCandidates.length,
      path: state.filePath,
    });
    els.ambiguousText.title = state.ambiguousCandidates.join('\n');
  }

  // Buttons
  const hasDoc = Boolean(state.filePath);
  els.btnPicker.classList.toggle('active', state.pickerOpen && (state.attached || hasDoc));
  els.btnPicker.textContent = (state.attached || hasDoc) && state.pickerOpen ? t('btnBackDoc') : t('btnFile');
  els.btnRefresh.disabled = !state.attached || state.busy;
  els.btnToggleVis.disabled = !state.attached || state.busy;
  els.btnToggleVis.textContent = state.userHidden ? t('btnShow') : t('btnHide');
  els.btnTune.classList.toggle('active', state.tuneOpen);
  els.btnDockToggle.disabled = (!state.attached && !hasDoc) || state.busy || state.needsOnboarding;
  if (state.attached) {
    els.btnDockToggle.textContent = t('dockOn');
    els.btnDockToggle.className = 'btn btn-dock-on';
    els.btnDockToggle.title = t('dockOnTitle');
  } else {
    els.btnDockToggle.textContent = t('dockOff');
    els.btnDockToggle.className = 'btn btn-dock-off';
    els.btnDockToggle.title = hasDoc ? t('dockOffTitle') : t('dockOffEmptyTitle');
  }

  // Tune bar & host-exit policy
  els.tuneBar.classList.toggle('hidden', !state.tuneOpen);
  els.valRight.textContent = String(state.margins.right ?? 2);
  els.valBottom.textContent = String(state.margins.bottom ?? 2);
  els.valTop.textContent = String(state.margins.topExtra ?? 0);
  els.btnExitClose.classList.toggle('active', state.onHostExit !== 'restore');
  els.btnExitRestore.classList.toggle('active', state.onHostExit === 'restore');

  // Panels: onboarding takes priority once when both WPS and Office are installed
  const showOnboarding = state.needsOnboarding && !state.attached;
  const showBrowser = !showOnboarding && state.pickerOpen && !state.busy;
  const showCard = !showOnboarding && (state.attached || hasDoc) && !showBrowser;
  els.onboardingCard.classList.toggle('hidden', !showOnboarding);
  els.dockedCard.classList.toggle('hidden', !showCard);
  els.browserPanel.classList.toggle('hidden', !showBrowser);

  if (showOnboarding) {
    els.chkOnboardPdfWps.checked = Boolean(state.pdfPreferWps);
  }

  if (state.attached) {
    els.dockedStateText.textContent = state.userHidden
      ? t('cardHiddenTitle')
      : t('cardDockedTitle', { suite: state.suite === 'office' ? 'Microsoft Office' : 'WPS Office' });
    els.dockedMeta.textContent = state.fileName;
    els.dockedHint.textContent = t('cardDockedHint');
    els.btnCardDock.classList.add('hidden');
    els.btnCardShow.classList.toggle('hidden', !state.userHidden);
    els.btnCardRefresh.classList.remove('hidden');
    els.btnCardRestore.classList.remove('hidden');
  } else if (hasDoc) {
    els.dockedStateText.textContent = t('cardDetachedTitle');
    els.dockedMeta.textContent = state.fileName;
    els.dockedHint.textContent = t('cardDetachedHint');
    els.btnCardDock.classList.remove('hidden');
    els.btnCardShow.classList.add('hidden');
    els.btnCardRefresh.classList.add('hidden');
    els.btnCardRestore.classList.add('hidden');
  }

  // Env pills
  const p = state.probe;
  if (p) {
    els.envWps.textContent = p.wps ? t('envWpsOk') : t('envWpsNo');
    els.envWps.className = `pill ${p.wps ? 'pill-ok' : 'pill-warn'}`;
    els.envOffice.textContent = p.office ? t('envOfficeOk') : t('envOfficeNo');
    els.envOffice.className = `pill ${p.office ? 'pill-ok' : ''}`;
    els.envHost.textContent = p.hostWindow ? t('envHostOk') : t('envHostWarn');
    els.envHost.className = `pill ${p.hostWindow ? 'pill-ok' : 'pill-warn'}`;
  }

  els.prefWps.classList.toggle('active', state.prefer === 'wps');
  els.prefOffice.classList.toggle('active', state.prefer === 'office');
  const showPdfWpsOpt = state.prefer === 'office' && Boolean(state.probe?.wps);
  els.pdfWpsWrap.classList.toggle('hidden', !showPdfWpsOpt);
  els.chkPdfWps.checked = Boolean(state.pdfPreferWps);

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
  els.dirSummaryHint.textContent = els.dirDetails.open ? t('clickCollapse') : t('clickExpand');

  // Quick dirs
  els.quickDirs.innerHTML = '';
  for (const qd of state.quickDirs || []) {
    const b = document.createElement('button');
    b.className = 'btn-mini';
    b.textContent = localizeQuickLabel(qd.label);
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
      els.dirList.innerHTML = `<div class="empty-hint">${escapeHtml(t('emptyDir'))}</div>`;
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
  const seq = ++state.attachSeq;
  const targetPath = filePath.trim();
  const targetName = targetPath.split(/[\\/]/).pop() || targetPath;
  const nextAmbiguous = Array.isArray(ambiguousCandidates)
    ? ambiguousCandidates
    : (autoMount ? state.ambiguousCandidates : []);
  const prevConfirmed = {
    attached: state.attached,
    filePath: state.filePath,
    fileName: state.fileName,
    isCachedCopy: state.isCachedCopy,
    ambiguousCandidates: state.ambiguousCandidates,
  };

  // If first-run onboarding is pending (both WPS & Office detected), let user pick suite first
  if (state.needsOnboarding && !state.attached) {
    state.onboardingPendingOpen = {
      type: 'file',
      filePath: targetPath,
      autoMount,
      isCachedCopy: Boolean(isCachedCopy),
      ambiguousCandidates: nextAmbiguous,
    };
    state.busy = false;
    render();
    return;
  }

  // Defer if mounted inside an inactive background side-pane tab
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
    showBanner(t('openingWith', { suite: state.prefer === 'office' ? 'Office' : 'WPS', name: targetName }), 'info');
  }
  render();

  try {
    const bounds = getBoundsPayload(true);
    if (!bounds.visible || bounds.paneWidthCss < 140 || bounds.paneHeightCss < 120) {
      if (seq === state.attachSeq) {
        state.pendingAttachPath = targetPath;
        state.pendingAutoMount = autoMount;
      }
      return;
    }
    const data = await callTool('app_attach_file', {
      filePath: targetPath,
      paneWidthCss: bounds.paneWidthCss,
      paneHeightCss: bounds.paneHeightCss,
      topBarCss: bounds.topBarCss,
      dpr: bounds.dpr,
      prefer: state.prefer,
      autoMount,
    });
    if (seq !== state.attachSeq) return;
    if (data.deferred) {
      state.pendingAttachPath = targetPath;
      state.pendingAutoMount = autoMount;
      return;
    }
    if (data.detachedByUser) {
      const committedPath = data.filePath || targetPath;
      state.filePath = committedPath;
      state.fileName = committedPath.split(/[\\/]/).pop() || targetName;
      state.isCachedCopy = typeof data.isCachedCopy === 'boolean' ? data.isCachedCopy : Boolean(isCachedCopy);
      state.ambiguousCandidates = nextAmbiguous;
      state.attached = false;
      state.visible = false;
      state.userHidden = false;
      state.pickerOpen = false;
      if (data.status) applyStatusFromServer(data.status);
      showBanner('', 'info');
      return;
    }
    if (data.recent) state.recent = data.recent;
    if (data.ok) {
      const committedPath = data.filePath || targetPath;
      state.filePath = committedPath;
      state.fileName = committedPath.split(/[\\/]/).pop() || targetName;
      state.isCachedCopy = typeof data.isCachedCopy === 'boolean' ? data.isCachedCopy : Boolean(isCachedCopy);
      state.ambiguousCandidates = nextAmbiguous;
      if (data.status) applyStatusFromServer(data.status);
      showBanner('', 'info');
      state.pickerOpen = false;
    } else {
      // Preserve last confirmed document state on attach failure (do not mix old HWND with failed path/cache flag)
      state.filePath = prevConfirmed.filePath;
      state.fileName = prevConfirmed.fileName;
      state.isCachedCopy = prevConfirmed.isCachedCopy;
      state.ambiguousCandidates = prevConfirmed.ambiguousCandidates;
      state.lastEntrypointUri = '';
      if (data.status) applyStatusFromServer(data.status);
      state.pickerOpen = true;
      showBanner(data.error || t('attachFailed'), 'error');
    }
  } catch (err) {
    if (seq !== state.attachSeq) return;
    state.filePath = prevConfirmed.filePath;
    state.fileName = prevConfirmed.fileName;
    state.isCachedCopy = prevConfirmed.isCachedCopy;
    state.ambiguousCandidates = prevConfirmed.ambiguousCandidates;
    state.lastEntrypointUri = '';
    state.pickerOpen = true;
    showBanner(t('callFailed', { err: err?.message || err }), 'error');
  } finally {
    if (seq === state.attachSeq) {
      state.busy = false;
      render();
    }
  }
}

async function openFromFileEntrypoint(fileEntry, verifiedLocalPath = '', extraMeta = {}) {
  if (!fileEntry?.resourceUri && !verifiedLocalPath) {
    state.busy = false;
    state.pickerOpen = true;
    render();
    return;
  }
  const uri = fileEntry?.resourceUri || verifiedLocalPath;
  // Deduplicate ONLY genuinely in-flight identical URI; never strand busy=true on retry
  if (state.inFlightEntrypointUri === uri) {
    return;
  }
  if (state.attached && state.lastEntrypointUri === uri && !state.pickerOpen) {
    state.busy = false;
    render();
    return;
  }

  // First-run onboarding: ask suite choice before launching on the very first open
  if (state.needsOnboarding && !state.attached) {
    state.onboardingPendingOpen = { type: 'entrypoint', fileEntry, verifiedLocalPath, extraMeta };
    state.busy = false;
    showBanner('', 'info');
    render();
    return;
  }

  if (!isPaneActuallyVisible()) {
    state.pendingEntrypoint = { fileEntry, verifiedLocalPath, extraMeta };
    state.busy = false;
    state.pickerOpen = false;
    render();
    return;
  }

  state.pendingEntrypoint = null;
  state.inFlightEntrypointUri = uri;
  state.lastEntrypointUri = uri;

  try {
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
    showBanner(t('openingChat', { name: fileName }), 'info');
    render();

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

    const res = await app.readServerResource({ uri: fileEntry.resourceUri });
    const item = res?.contents?.[0];
    let base64 = '';
    if (item?.blob) {
      base64 = item.blob;
    } else if (typeof item?.text === 'string') {
      base64 = arrayBufferToBase64(new TextEncoder().encode(item.text).buffer);
    } else {
      throw new Error(t('hostNoContent'));
    }

    const ingested = await callTool('app_ingest_blob', { fileName, base64 });
    if (!ingested?.ok || !ingested.filePath) {
      throw new Error(ingested?.error || t('cacheFailed'));
    }
    els.pathInput.value = ingested.filePath;
    await openAndAttach(ingested.filePath, { autoMount: true, isCachedCopy: true, ambiguousCandidates: [] });
  } catch (err) {
    state.busy = false;
    state.pickerOpen = true;
    state.lastEntrypointUri = '';
    showBanner(t('directOpenFailed', { name: fileEntry?.name || 'document', err: err?.message || err }), 'error');
    render();
  } finally {
    if (state.inFlightEntrypointUri === uri) {
      state.inFlightEntrypointUri = '';
    }
  }
}

async function completeOnboarding(chosenSuite) {
  const pdfPreferWps = Boolean(els.chkOnboardPdfWps.checked);
  state.prefer = chosenSuite;
  state.pdfPreferWps = pdfPreferWps;
  state.onboardingDone = true;
  state.needsOnboarding = false;
  const data = await callTool('app_set_prefs', {
    preferredSuite: chosenSuite,
    pdfPreferWps,
    onboardingDone: true,
  });
  if (data.status) applyStatusFromServer(data.status);

  const pending = state.onboardingPendingOpen;
  state.onboardingPendingOpen = null;
  if (pending?.type === 'entrypoint') {
    await openFromFileEntrypoint(pending.fileEntry, pending.verifiedLocalPath, pending.extraMeta || {});
  } else if (pending?.type === 'file' && pending.filePath) {
    await openAndAttach(pending.filePath, {
      autoMount: pending.autoMount,
      isCachedCopy: pending.isCachedCopy,
      ambiguousCandidates: pending.ambiguousCandidates,
    });
  } else {
    state.pickerOpen = !state.attached;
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
    showBanner(t('browseFailed', { err: err?.message || err }), 'error');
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
      showBanner(t('maximizedBanner'), 'info');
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
        showBanner(t('windowClosedBanner'), 'info');
        render();
      }
    } else if (data.fast && data.attached === false && state.attached) {
      state.attached = false;
      state.visible = false;
      state.pickerOpen = true;
      showBanner(t('windowClosedBanner'), 'info');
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
els.btnOnboardWps.addEventListener('click', () => completeOnboarding('wps'));
els.btnOnboardOffice.addEventListener('click', () => completeOnboarding('office'));

els.dirDetails.addEventListener('toggle', () => {
  els.dirDetails.dataset.userToggled = '1';
  els.dirSummaryHint.textContent = els.dirDetails.open ? t('clickCollapse') : t('clickExpand');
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
    if (data.ok === false) showBanner(data.error || t('attachFailed'), 'error');
    render();
  });
});

els.btnTuneReset.addEventListener('click', async () => {
  const data = await callTool('app_set_margins', { right: 2, bottom: 2, topExtra: 0 });
  if (data.status) applyStatusFromServer(data.status);
  if (data.ok === false) showBanner(data.error || t('attachFailed'), 'error');
  render();
});

async function updatePrefs(patch) {
  const data = await callTool('app_set_prefs', patch);
  if (data.status) applyStatusFromServer(data.status);
  if (data.ok === false) showBanner(data.error || t('attachFailed'), 'error');
  render();
}

els.btnExitClose.addEventListener('click', () => updatePrefs({ onHostExit: 'close' }));
els.btnExitRestore.addEventListener('click', () => updatePrefs({ onHostExit: 'restore' }));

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
    const data = await callTool('app_restore_window', {});
    if (data.status) applyStatusFromServer(data.status);
    state.attached = false;
    state.visible = false;
    state.pickerOpen = false;
    state.userHidden = false;
    showBanner(t('detachedBanner'), 'info');
    render();
  } else if (state.filePath) {
    await openAndAttach(state.filePath, { autoMount: false, isCachedCopy: state.isCachedCopy });
  }
}

els.btnDockToggle.addEventListener('click', toggleDock);
els.btnCardDock.addEventListener('click', () => {
  if (state.filePath) openAndAttach(state.filePath, { autoMount: false, isCachedCopy: state.isCachedCopy });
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
  showBanner(t('closedBanner'), 'info');
  render();
});

els.prefWps.addEventListener('click', () => {
  state.prefer = 'wps';
  render();
  updatePrefs({ preferredSuite: 'wps', onboardingDone: true });
});
els.prefOffice.addEventListener('click', () => {
  state.prefer = 'office';
  render();
  updatePrefs({ preferredSuite: 'office', onboardingDone: true });
});
els.chkPdfWps.addEventListener('change', () => {
  state.pdfPreferWps = Boolean(els.chkPdfWps.checked);
  updatePrefs({ pdfPreferWps: state.pdfPreferWps });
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

// Leading-edge rAF ResizeObserver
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
  if (!isPaneActuallyVisible() || state.busy || state.needsOnboarding) return;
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
    openAndAttach(p, { autoMount: am, isCachedCopy: state.isCachedCopy });
  }
}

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
      !state.needsOnboarding &&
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
  if (ctx.locale) {
    const nextLang = detectLang(ctx.locale);
    if (nextLang !== state.lang) {
      state.lang = nextLang;
      applyStaticI18n();
      render();
    }
  }
}

app.onhostcontextchanged = (ctx) => applyHostContext(ctx);

app.ontoolinput = ({ arguments: args }) => {
  if (args?.file?.resourceUri) {
    const incomingName = args.file.name || 'document';
    state.busy = true;
    state.pickerOpen = false;
    showBanner(t('directOpen', { name: incomingName }), 'info');
    render();
    if (state.pendingEntrypointTimer) clearTimeout(state.pendingEntrypointTimer);
    const incoming = args.file;
    state.pendingEntrypointTimer = setTimeout(() => {
      state.pendingEntrypointTimer = null;
      openFromFileEntrypoint(incoming, '');
    }, 550);
    return;
  }
  if (args?.filePath) {
    const incomingName = args.filePath.split(/[\\/]/).pop() || args.filePath;
    state.busy = true;
    state.pickerOpen = false;
    els.pathInput.value = args.filePath;
    showBanner(t('preparingOpen', { name: incomingName }), 'info');
    render();
  }
};

app.ontoolresult = (result) => {
  const sc = result?.structuredContent;
  if (!sc) {
    if (state.pendingEntrypointTimer) {
      clearTimeout(state.pendingEntrypointTimer);
      state.pendingEntrypointTimer = null;
    }
    if (!state.inFlightEntrypointUri) {
      state.busy = false;
      render();
    }
    return;
  }
  if (sc.probe) applyProbeFromServer(sc.probe);
  if (sc.conversationDocs) state.conversationDocs = sc.conversationDocs;
  if (sc.recent) state.recent = sc.recent;
  if (sc.listing) state.listing = sc.listing;
  if (sc.quickDirs) state.quickDirs = sc.quickDirs;
  if (sc.prefer && (sc.prefer === 'wps' || sc.prefer === 'office')) state.prefer = sc.prefer;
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
    openAndAttach(sc.filePath, { autoMount: true, isCachedCopy: Boolean(sc.isCachedCopy) });
    return;
  }

  state.busy = false;
  state.pickerOpen = !state.attached;
  render();
};

async function init() {
  applyStaticI18n();
  render();
  await app.connect();
  applyHostContext(app.getHostContext());
  applyStaticI18n();
  render();
}

init().catch((err) => {
  state.pickerOpen = true;
  showBanner(t('initFailed', { err: err?.message || err }), 'error');
  render();
});
