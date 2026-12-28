<div align="center">

<img src="assets/logo.svg" width="84" height="84" alt="wps-embed logo" />

# Antigravity WPS / Office Side-Pane Embed (`wps-embed`)

**在 Windows 上将本机真实的 WPS Office（优先）或 Microsoft Office 窗口，以 Win32 无边框 Owner 吸附方式无缝嵌入 Google Antigravity App 右侧栏。**

[中文](README.md) · [English](README_EN.md) · [架构设计](docs/architecture.md) · [下载 v1.5.0 绿色安装包](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest)

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?logo=windows)](https://github.com/xiaoxjc127-ui/antigravity-wps-embed)
[![License](https://img.shields.io/badge/License-MIT-22c55e)](LICENSE)
[![Formats](https://img.shields.io/badge/WPS%20Formats-23%20Native-ef4444)](#支持格式23-种-wps-原生格式)
[![Python Deps](https://img.shields.io/badge/Python%20Deps-Zero%20pip%20(stdlib)-3776AB?logo=python&logoColor=white)](#零外部运行时依赖)
[![Release](https://img.shields.io/github/v/release/xiaoxjc127-ui/antigravity-wps-embed?color=f97316)](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases)

</div>

---

## 效果演示

<p align="center">
  <img src="docs/demo.gif" alt="Antigravity WPS Embed Demo" width="100%" />
</p>

<p align="center">
  <sub>对话内点击 <code>demo_report.docx</code> 直接吸附真实 WPS → 侧边栏直接编辑 → 拖动分栏实时跟手缩放 → 一键「还原」独立桌面窗口（<a href="docs/demo-preview.png">查看高清静图</a>）</sub>
</p>

---

## 为什么做这个插件？（对比传统前端文档预览）

在 Antigravity 侧边栏里看 Word / Excel / PPT / PDF，传统的纯前端 JS 渲染插件（`docx-preview` / SheetJS / PDF.js）往往首次解析慢、复杂排版/公式/页眉页脚容易跑版，而且**只能看不能改**。

`wps-embed` 直接调用你电脑里本机安装的 **真实 WPS Office（优先）或 Microsoft Office**，通过 Win32 无边框 Owner 吸附贴合进 Antigravity 右侧栏：

| 对比维度 | 传统前端 JS 解析查看器 | **`wps-embed`（本机原生 WPS / Office 吸附）** |
| :--- | :--- | :--- |
| **排版还原度** | 模拟渲染，复杂公式、修订批注、PPT 母版易跑版 | **100% 原生引擎渲染**，与桌面打开完全一致 |
| **直接编辑保存** | 只读预览，想改必须切出软件再找文件 | **侧边栏内直接编辑**，`Ctrl+S` 存回磁盘原文件 |
| **支持格式广度** | 通常仅部分支持 OOXML | **23 种 WPS 全格式**（Word / Excel / PPT / PDF / OFD / CSV） |
| **运行时依赖** | 需维护庞大的前端解析库或 Headless 转 PDF | **零 `pip` 依赖（纯 Python 标准库 `ctypes`）+ 单文件打包 `dist/`** |
| **多标签与切对话体验** | 原生 Webview 内部隔离 | `EVENT_OBJECT_NAMECHANGE` + `IntersectionObserver` + `rAF` 帧心跳防闪现 |

---

## 核心特性

- **对话点击直开（3 级路径解析）**：在 Antigravity 对话中点击可点击文件直接嵌入打开，不闪目录树：
  1. `file://` URI 直接转本地路径；
  2. 不透明 `antigravity-file://` URI 自动检索当前对话与工作区，优先定位磁盘**真实原文件**（编辑可直接存回）；
  3. 临时对话附件等磁盘未命中时，自动通过宿主资源代理缓存后直开。
- **零外部运行时依赖**：
  - Python 端仅使用标准库 `ctypes` + `winreg`（**无需安装 `pywin32` 或任何第三方 pip 包**），自动探测 `python` / `py -3` / `python3`；
  - Node 端通过 `esbuild` 打包为独立单文件 `dist/server.mjs` 与 `dist/app.html`（运行期无需 `node_modules`）。
- **针对 Windows 10/11 与 WPS 的深度打磨**：
  - **动态注册表启动模板**：自动读取本机 WPS 注册的 `shell\open\command` 模板，兼容不同版本 WPS；
  - **彻底消除阴影竖线残留**：自动识别并随宿主状态同步隐藏/恢复 WPS 独立阴影边框窗口（`KLiteMainWindowShadowBorder`）；
  - **保留 WPS 原生自绘完整度**：不对 WPS 强行剥离 `WS_CAPTION`，避免 Qt/DWM 顶部功能区变透明，同时显示时强制 `RedrawWindow` 首帧实色出图；
  - **拖动防穿帮 & 分栏跟手缩放**：拖动 Antigravity 主窗口（含 Win11 顶部分屏贴靠）期间自动临时隐藏 WPS、松手瞬间精准贴合；侧边栏内部分栏线拖动采用前沿 `requestAnimationFrame` + `SWP_ASYNCWINDOWPOS` 实时跟手缩放；
  - **切对话与同侧边栏多标签 0 闪现**：`EVENT_OBJECT_NAMECHANGE`（含通知前缀清洗）+ `IntersectionObserver` + `rAF` 帧心跳 + 非激活后台 Tab 延迟挂载；
  - **高分屏与安全兜底**：Per-Monitor DPI v2、最大化工作区裁剪（`rcWork`）、顶栏实时「微调」像素边距持久化、宿主退出/异常自动 `restore` 还原原窗口边框。

---

## 支持格式（23 种 WPS 原生格式）

| 类别 | 支持后缀 |
| :--- | :--- |
| **文字文档 (Word)** | `.docx` `.doc` `.wps` `.rtf` `.odt` `.dotx` `.dot` |
| **电子表格 (Excel)** | `.xlsx` `.xls` `.xlsm` `.xlsb` `.et` `.ods` `.csv` `.tsv` |
| **演示文稿 (PPT)** | `.pptx` `.ppt` `.ppsx` `.pps` `.dps` `.odp` |
| **版式文档 (PDF / OFD)** | `.pdf` `.ofd` |

> Markdown（`.md`）、代码文件、纯文本、JSON/YAML 与常规图片（`.png`/`.jpg`/`.svg` 等）刻意排除在接管列表外，保留给 Antigravity 自带查看器秒开。

---

## 环境要求

- **操作系统**：Windows 10 / Windows 11
- **宿主**：Google Antigravity App（桌面版）
- **办公软件**：WPS Office（优先推荐）或 Microsoft Office（自动兜底，支持顶栏一键切换偏好）
- **运行时**：Node.js `>= 22` + Python `>= 3.9`（仅需标准库）

---

## 快速安装

### 方式一：下载绿色安装包（推荐，免 `npm install`）

1. 前往 [Releases 页面](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest) 下载 **`wps-embed-v1.5.0-windows.zip`** 并解压；
2. 在解压目录打开 PowerShell 运行一键安装脚本：

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### 方式二：PowerShell 一行在线安装

```powershell
$zip="$env:TEMP\wps-embed.zip"; $dir="$env:TEMP\wps-embed-install"; Invoke-WebRequest -Uri "https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest/download/wps-embed-v1.5.0-windows.zip" -OutFile $zip; Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue; Expand-Archive -Path $zip -DestinationPath $dir -Force; & "$dir\install.ps1"
```

### 方式三：从源码构建安装

```powershell
git clone https://github.com/xiaoxjc127-ui/antigravity-wps-embed.git
cd antigravity-wps-embed
npm install
npm run build
.\install.ps1
```

### 安装后启用步骤

1. 打开 Antigravity → **Plugins / Customizations** → 启用 **`wps-embed`**（首次安装如未刷出，重启一次 Antigravity 即可）。
2. 如之前安装过其他接管 `.docx`/`.xlsx`/`.pptx`/`.pdf` 的查看器插件，建议先禁用它们，避免抢占对话里的点击入口。
3. 直接点击对话里的文档链接，或点击右侧栏顶部 **`+`** 选择 **「WPS 嵌入」** 即可体验。

---

## 本地调试与自测

```powershell
# 运行 MCP 协议与工具链端到端自测
npm test

# 脱离 Antigravity 单独测试本机 WPS/Office 探测与窗口吸附
python server/win_embed.py --probe
python server/win_embed.py --dock "C:\path\to\sample.docx" --seconds=15
```

---

## 常见顾虑与透明声明（性能 / 隐私 / 适用场景 / 已知边界）

### 1. 内存与 CPU 占用（同时开 Antigravity 和 WPS 会很重吗？）
- **桥接插件本身极轻（约 `50–80 MB` 内存，CPU 占用接近 `0%`）**：
  - Node MCP 服务（`dist/server.mjs`，零 `node_modules`）待机约 `30–50 MB`；
  - Python Win32 引擎（`win_embed.py`，纯标准库 `ctypes`）采用**懒加载机制**——平时不点开文档时**完全不启动（`0 MB`）**，启动后仅占约 `15–25 MB`；
  - 工作原理是纯 Win32 窗口位置同步（`SetWindowPos` + `GWLP_HWNDPARENT`），**不做截屏推流、不做像素转发、也不在 Electron 内二次解析文档**，几乎零额外 CPU / GPU 开销。
- **真正吃内存的是两个宿主本体，并非桥接层**：Antigravity（Electron）与 WPS 本体确实各自需要数百 MB 内存，但本插件面向的是**原本就要边聊 AI 边看/改 Office 文档**的工作流——无论是否安装本插件，打开文档时 WPS 迟早都要运行，吸附进侧边栏的总内存与「单独开 WPS + 反复 `Alt+Tab` 切窗」几乎持平。
- **适用人群说明**：如果你是纯写代码用户（例如习惯使用 Zed / Neovim 等极轻编辑器、几乎不接触 Word/Excel/PPT），完全没有必要安装本插件；本插件专为**高频读写、修改 Office / PDF 文档的 AI 协作场景**设计。

### 2. 隐私、安全与防误关保障
- **100% 纯本地离线运行**：插件零外网请求、零数据遥测、不上传任何文档内容；文档始终直接交由你本机的 WPS / Office 打开。
- **无注入、无敏感全局钩子**：不使用 DLL 注入，不挂全局键盘钩子（`WH_KEYBOARD_LL`），仅调用标准用户态 Win32 窗口管理 API（`SetWinEventHook` / `SetWindowPos`）。
- **防止留下“无边框孤儿窗口”**：吸附前会自动保存目标窗口的原始样式与坐标；一旦 Antigravity 退出或插件异常重启，看门狗会自动执行 `restore` 还原 WPS / Office 的边框和桌面独立状态。
- **不强杀进程，保护未保存文档**：新版 WPS 默认多标签合一。顶栏随时提供 **「还原」** 一键放回桌面独立窗口；点 **`✕`** 关闭默认仅解除吸附还原，**不强杀 WPS 进程**，避免误关你在桌面打开的其他文档标签。

### 3. 平台与系统已知边界
1. **仅支持 Windows 10 / 11**：底层依赖 Win32 Owner 窗口吸附与 DWM API，暂不支持 macOS / Linux。
2. **必须保持同级权限（UAC / UIPI）**：Antigravity App 与 WPS / Office 需同为普通用户权限启动。若单独为 WPS 开启了“以管理员身份运行”，Windows UIPI 会拦截跨权限窗口控制。
3. **边缘像素对齐微调**：不同显示器 DPI 或主题下若边缘略有几像素偏差，可点击顶栏 **「微调」** 实时增减右/底/顶边距，调整结果会自动持久化保存。
4. **极窄半屏 / 四分之一分屏下的宽度说明**：WPS 自身通过 `WM_GETMINMAXINFO` 限制了最小窗口宽度（约 600–700px）。在极窄分屏右侧栏下 WPS 可能略宽于右侧栏并向右溢出少许；拉宽窗口或点击「还原」即可。拖动主窗口或使用 Win11 顶部分屏条时，WPS 会自动临时隐藏并在松手瞬间贴回。
5. **为什么不用 `SetParent` 真嵌入？**：Electron 单主窗口与 WPS/Office 强行 `SetParent` 极易导致焦点错乱、输入法失效、画面闪烁和 DPI 错位；改用无边框 Owner（`GWLP_HWNDPARENT`）+ 事件驱动位置同步是 Windows 下最稳定的工程方案。详见 [docs/architecture.md](docs/architecture.md)。

---

## License

[MIT](LICENSE)
