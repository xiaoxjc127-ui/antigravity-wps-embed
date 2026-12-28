# Antigravity WPS / Office Side-Pane Embed (`wps-embed`)

> 在 Windows 上将本机真实的 **WPS Office（优先）** 或 **Microsoft Office（备选）** 窗口以 **Win32 无边框 Owner 吸附（伪嵌入）** 方式嵌入 **Google Antigravity App** 右侧栏。
>
> **Zero external Python dependencies (`ctypes` stdlib only) · Self-contained MCP App bundle · 23 native WPS formats · 100% native rendering & editing.**

---

## 核心特性

- **原生排版与直接编辑**：调用本机真实 WPS Office（优先）或 Microsoft Office 窗口，复杂公式、修订批注、透视表、PPT 母版与 PDF/OFD 100% 原生还原，编辑后直接保存回原文件。
- **对话点击直开（3 级路径解析）**：在 Antigravity 对话中点击 `.docx` / `.xlsx` / `.pptx` / `.pdf` 等可点击文件时直接嵌入打开（不闪目录树）：
  1. `file://` URI 直接转本地路径；
  2. 不透明 `antigravity-file://` URI 自动检索当前对话与工作区，优先定位磁盘上的**真实原文件**；
  3. 临时附件等磁盘未命中时自动通过宿主资源代理缓存后直开。
- **零外部运行时依赖**：
  - Python 端仅使用标准库 `ctypes` + `winreg`（**无需安装 `pywin32` 或任何第三方 pip 包**）；
  - Node 端打包为单文件 `dist/server.mjs` 与 `dist/app.html`（运行期无需 `node_modules`）。
- **针对 Windows / WPS 的深度打磨**：
  - **动态读取注册表启动模板**：自动读取 WPS 注册的 `shell\open\command` 模板，兼容不同版本的 WPS Office；
  - **消除阴影竖线残留**：自动识别并随宿主状态同步隐藏/恢复 WPS 伴随阴影边框窗口（如 `KLiteMainWindowShadowBorder`）；
  - **拖动防穿帮与跟手缩放**：拖动 Antigravity 主窗口（含 Win11 顶部分屏贴靠）期间自动临时隐藏 WPS、松手瞬间精准贴合；侧边栏内部分栏线拖动采用前沿 `requestAnimationFrame` + `SWP_ASYNCWINDOWPOS` 实时跟手缩放；
  - **切换对话与多标签 0 闪现**：监听 `EVENT_OBJECT_NAMECHANGE` + `IntersectionObserver` + `rAF` 帧心跳，切对话或切同侧边栏其他 Tab 时不闪现、不闪烁；
  - **高分屏与安全兜底**：Per-Monitor DPI v2、最大化工作区裁剪（`rcWork`）、顶栏实时「微调」像素边距持久化、宿主退出/异常自动 `restore` 还原窗口边框。

---

## 支持格式（23 种 WPS 原生格式）

| 类别 | 支持后缀 |
| :--- | :--- |
| **文字文档 (Word)** | `.docx` `.doc` `.wps` `.rtf` `.odt` `.dotx` `.dot` |
| **电子表格 (Excel)** | `.xlsx` `.xls` `.xlsm` `.xlsb` `.et` `.ods` `.csv` `.tsv` |
| **演示文稿 (PPT)** | `.pptx` `.ppt` `.ppsx` `.pps` `.dps` `.odp` |
| **版式文档 (PDF/OFD)** | `.pdf` `.ofd` |

> Markdown（`.md`）、代码文件、纯文本、JSON/YAML 与常规图片（`.png`/`.jpg`/`.svg` 等）刻意排除在接管列表外，保留给 Antigravity 自带查看器秒开。

---

## 环境要求

- **操作系统**：Windows 10 / Windows 11
- **宿主**：Google Antigravity App（桌面版）
- **办公软件**：WPS Office（推荐，优先使用）或 Microsoft Office
- **运行时**：Node.js `>= 22` + Python `>= 3.9`（仅需标准库，自动探测 `python` / `py -3` / `python3`）

---

## 安装与使用

### 方式一：一键脚本安装（推荐）

在仓库根目录执行 PowerShell：

```powershell
.\install.ps1
```

脚本会自动检测是否已有 `dist/` 产物（若无则自动 `npm install && npm run build`），并将插件安装到：

```text
%USERPROFILE%\.gemini\config\plugins\wps-embed
```

安装完成后：
1. 在 Antigravity 的 **Plugins / Customizations** 中启用 **`wps-embed`**（首次安装如未自动出现，重启一次 Antigravity 即可）。
2. 如之前装过其他接管 `.docx`/`.xlsx`/`.pptx`/`.pdf` 的查看器插件，请先禁用它们或移除对应后缀，避免抢占点击入口。
3. 直接点击对话中的文档链接，或点击右侧栏顶部 **`+`** 选择 **「WPS 嵌入」** 即可使用。

### 方式二：手动开发与自测

```powershell
npm install
npm run build
npm test
```

也可以脱离 Antigravity 单独测试本机 Win32 探测与窗口吸附：

```powershell
python server/win_embed.py --probe
python server/win_embed.py --dock "C:\path\to\sample.docx" --seconds=15
```

---

## 常见问题与注意事项

1. **必须保持同级权限（UAC / UIPI）**
   Antigravity App 与 WPS / Office 需同为普通用户权限启动。若单独为 WPS 开启了“以管理员身份运行”，Windows UIPI 会拦截跨权限窗口控制。
2. **WPS 多标签合一特性**
   新版 WPS 默认将所有文档合并到同一主窗口的不同标签页。吸附期间如果你从桌面双击打开了另一个文档，WPS 可能会将其合入侧边栏标签页。顶部控制条随时提供 **「还原」** 按钮一键放回桌面；点 **`✕`** 关闭默认仅解除吸附还原，不会强杀 WPS 进程，避免误关外部文档。
3. **边缘像素对齐微调**
   不同显示器 DPI 或窗口主题下若边缘略有几像素偏差，可点击顶栏 **「微调」** 实时增减右/底/顶边距，调整结果会自动持久化保存。
4. **极窄半屏 / 四分之一分屏下的宽度说明**
   WPS 自身通过 `WM_GETMINMAXINFO` 限制了窗口最小宽度（约 600–700px）。在极窄的四分之一屏或窄半屏右侧栏下，WPS 可能会略微宽于右侧栏并向右溢出少许；适当拉宽窗口或点击「还原」即可。拖动主窗口移动或使用 Windows 11 顶部分屏贴靠（Snap Bar）时，WPS 会自动临时隐藏，松手瞬间立刻精准贴回新位置。
5. **为什么不用 `SetParent` 真嵌入？**
   Electron 单主窗口与 WPS/Office 强行 `SetParent` 极易导致焦点错乱、输入法失效、画面闪烁和 DPI 错位；改用无边框 + `GWLP_HWNDPARENT`（Owner）绑定 + 事件驱动位置同步是 Windows 下最稳定的工程方案。详细设计见 [docs/architecture.md](docs/architecture.md)。

---

## License

[MIT](LICENSE)
