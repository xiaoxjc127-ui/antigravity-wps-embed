<div align="center">

<img src="assets/logo.svg" width="84" height="84" alt="wps-embed logo" />

# Antigravity WPS / Office Side-Pane Embed (`wps-embed`)

**在 Windows 上将本机真实的 WPS Office 或 Microsoft Office（Word / Excel / PowerPoint）窗口，以 Win32 Owner 窗口吸附方式贴合进 Google Antigravity App 右侧栏。**

[中文](README.md) · [English](README_EN.md) · [架构与实现细节](docs/architecture.md) · [下载绿色安装包](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest)

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?logo=windows)](https://github.com/xiaoxjc127-ui/antigravity-wps-embed)
[![License](https://img.shields.io/badge/License-MIT-22c55e)](LICENSE)
[![Formats](https://img.shields.io/badge/WPS%20Formats-23%20Native-ef4444)](#支持格式23-种-wps-原生格式)
[![Deps](https://img.shields.io/badge/Package%20Deps-No%20pip%20%2F%20No%20node__modules-3776AB?logo=python&logoColor=white)](#环境要求)
[![Release](https://img.shields.io/github/v/release/xiaoxjc127-ui/antigravity-wps-embed?color=f97316)](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases)

</div>

> [!NOTE]
> **项目初创阶段声明 & 问题反馈**：本项目目前仍处于早期快速迭代阶段，不同 Windows 版本、显示器 DPI 缩放、WPS / Microsoft Office 版本及多窗布局下可能会遇到较多边界 Bug。如在使用中发现任何异常，欢迎直接提交 [GitHub Issues](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/issues)，或发邮件反馈至 **[xiaoxjc127@gmail.com](mailto:xiaoxjc127@gmail.com)**（附上复现步骤或简短录屏将极大帮助快速修复）。

---

## 效果演示

<p align="center">
  <img src="docs/demo.gif" alt="Antigravity WPS Embed Demo" width="100%" />
</p>

<p align="center">
  <sub>对话内点击 <code>demo_report.docx</code> 直接吸附真实 WPS → 侧边栏直接编辑 → 拖动分栏实时跟手缩放 → 一键切回独立桌面窗口（<a href="docs/demo-preview.png">查看高清静图</a>）</sub>
</p>

---

## 为什么做这个插件？（对比传统前端文档预览）

在 Antigravity 侧边栏里看 Word / Excel / PPT / PDF，传统的纯前端 JS 渲染插件（`docx-preview` / SheetJS / PDF.js）往往首次解析慢、复杂排版/公式/页眉页脚易跑版，而且**只能看不能改**。

`wps-embed` 直接借用你电脑里本机安装的 **真实 WPS Office 或 Microsoft Office**（支持开局自选优先套件），通过 Win32 Owner 窗口吸附贴合进 Antigravity 右侧栏：

| 对比维度 | 传统前端 JS 解析查看器 | **`wps-embed`（本机原生 WPS / Office 吸附）** |
| :--- | :--- | :--- |
| **排版还原度** | 网页模拟渲染，复杂公式、修订批注、PPT 母版易跑版 | **本机原生引擎渲染**，与桌面直接打开一致 |
| **直接编辑保存** | 只读预览，想改必须切出软件再找文件 | **侧边栏内直接编辑**，`Ctrl+S` 直接存回原文件（缓存副本会显式提醒） |
| **支持格式广度** | 通常仅部分支持 OOXML / PDF | **WPS 端支持 23 种格式**（Word / Excel / PPT / PDF / OFD / CSV） |
| **第三方包依赖** | 需维护庞大的前端解析库或 Headless 转 PDF | **免 `pip`、免运行时 `node_modules`**（仍需本机 Node + Python 运行时） |
| **已知代价** | 原生 Webview 内部隔离，无遮挡问题 | 受限于 Win32 外部窗口物理边界（极窄屏宽度溢出、拖动时临时隐藏等） |

---

## 核心特性

- **双套件开局自选 & 智能格式分流**：
  - 首次打开且检测到本机同时安装 **WPS Office** 与 **Microsoft Office** 时，弹出极简开局卡片一键选择默认优先套件（持久化保存，随时可在「文件」面板切换）；
  - 选择 **Microsoft Office 优先** 时，Word（`OpusApp`）、Excel（`XLMAIN`）、PowerPoint（`PPTFrameClass`）均以各自独立文档窗吸附并自动补偿 DWM 隐形边框，不牵连桌面其他文档；遇到 `.wps` / `.et` / `.dps` / `.ofd`（以及默认开启的「PDF 走 WPS」）时自动智能回退 WPS。
- **自动跟随 Antigravity 系统语言（中 / 英双语 UI）**：读取宿主 `hostContext.locale`，中文环境显示简体中文，其他语言环境自动切换为英文界面，无需任何外部 i18n 库。
- **对话点击直开 & 原文件防改错保护**：
  - 点击对话里的文档链接时，优先定位磁盘上的**真实原文件**（按 `file://` → 当前对话 → 最近对话/记录 → 工作区检索顺序；检出多个同名文件时顶栏主动提示切换）；
  - 仅当磁盘找不到原文件（如临时对话附件）时，才拉取并打开插件缓存副本，并在顶栏弹出醒目的 **`[缓存副本]`** 提示条与一键 **「打开缓存目录」** 按钮，明确告知 `Ctrl+S` 不会回写原文件。
- **免第三方包安装（零 `pip` / 免 `node_modules`）**：
  - Python 端仅调用标准库 `ctypes` + `winreg`，无需安装 `pywin32` 等任何 pip 包；
  - Node MCP 服务与侧边栏 UI 已预先打包为独立文件 `dist/server.mjs` 和 `dist/app.html`。
- **贴合真实使用习惯的窗口协同**（技术细节见 [docs/architecture.md](docs/architecture.md)）：
  - **兼容最右侧「文件」目录栏**：自动锁定侧边栏真实 `(x, y)` 起点，开关或拖动最右侧「文件」栏时自动避让；
  - **顶栏一键「吸附: 开 / 关」**：随时在侧边栏吸附与独立桌面窗口间切换，且切对话再切回时保持独立状态不强行重吸；
  - **WPS 原生按钮与顶栏菜单协同**：点击 WPS 自身最小化平滑转入隐藏态；点击 WPS 最大化顺势弹出为全屏独立窗口；点击 Antigravity 顶栏原生 `⋮` 菜单自动临时避让；
  - **拖动防穿帮 & 像素级边距微调**：拖动 Antigravity 主窗口（含 Win11 顶部分屏条）期间自动临时隐藏、松手贴回；支持顶栏实时微调右/底/顶边距并持久化；
  - **宿主退出策略可配置**：关闭 Antigravity 时默认向吸附窗口发送标准 `WM_CLOSE`（可在顶栏 **「微调」→「宿主退出」** 切为 **「仅还原」**，保护 WPS 多标签里的其他桌面文档）。

---

## 支持格式（23 种 WPS 原生格式）

| 类别 | 支持后缀 | 说明 |
| :--- | :--- | :--- |
| **文字文档 (Word)** | `.docx` `.doc` `.wps` `.rtf` `.odt` `.dotx` `.dot` | `.wps` 需本机安装 WPS |
| **电子表格 (Excel)** | `.xlsx` `.xls` `.xlsm` `.xlsb` `.et` `.ods` `.csv` `.tsv` | `.et` 需本机安装 WPS |
| **演示文稿 (PPT)** | `.pptx` `.ppt` `.ppsx` `.pps` `.dps` `.odp` | `.dps` 需本机安装 WPS |
| **版式文档 (PDF / OFD)** | `.pdf` `.ofd` | `.ofd` 需本机安装 WPS |

> Markdown（`.md`）、代码文件、纯文本、JSON/YAML 与常规图片（`.png`/`.jpg`/`.svg` 等）刻意排除在接管列表外，保留给 Antigravity 自带查看器秒开。

---

## 环境要求

- **操作系统**：Windows 10 / Windows 11
- **宿主**：Google Antigravity App（桌面版）
- **办公软件**：
  - **WPS Office**：完整支持上述全部 23 种格式（已真机实测 WPS 12.1）；
  - **Microsoft Office**：完整支持 Word / Excel / PowerPoint 独立文档窗吸附（已真机实测 Office 16）；同时装有 WPS 时支持开局自选优先套件，并可开启“PDF 与 WPS 专属格式自动走 WPS”。
- **本机运行时**：Node.js `>= 22`（推荐 `>= 22.13` 以启用原生 `node:sqlite` 对话索引；`22.0–22.12` 自动降级为目录扫描，不影响启动）+ Python `>= 3.9`（仅使用标准库，无需 `pip install`）

---

## 已验证兼容性矩阵

以下为作者实测验证过的环境（其他版本与多屏/混合 DPI 组合欢迎通过 Issues 反馈实测结果）：

| 项目 | 已实测环境 | 验证状态 |
| :--- | :--- | :--- |
| **操作系统** | Windows 11 (x64) | 已实测 |
| **Antigravity App** | Desktop Electron 版（单屏 2560×1528，150% DPI） | 已实测 |
| **WPS Office** | WPS Office 12.1（Word / Excel / PPT / PDF） | 主测通过 |
| **Microsoft Office** | Office 16 (`WINWORD` / `EXCEL` / `POWERPNT`) | Word / Excel / PPT 三套件真机实测通过（DWM 边框补偿 + 干净销毁） |
| **混合多屏 DPI / HDR / 夜间模式** | 尚未覆盖全组合真机回归 | 欢迎反馈 |

---

## 快速安装

### 方式一：下载绿色安装包（推荐，免 `npm install`，支持 SHA-256 校验）

1. 前往 [Releases 页面](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest) 下载 **`wps-embed-windows.zip`** 与校验文件 **`SHA256SUMS.txt`**；
2. （推荐）在 PowerShell 中核对压缩包哈希是否与 `SHA256SUMS.txt` 一致：

```powershell
Get-FileHash .\wps-embed-windows.zip -Algorithm SHA256
```

3. 解压并在解压目录运行安装脚本（`install.ps1` 为明文脚本，仅将插件文件复制到 `%USERPROFILE%\.gemini\config\plugins\wps-embed`）：

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### 方式二：PowerShell 一行在线安装

```powershell
$zip="$env:TEMP\wps-embed-windows.zip"; $dir="$env:TEMP\wps-embed-install"; Invoke-WebRequest -Uri "https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest/download/wps-embed-windows.zip" -OutFile $zip; Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue; Expand-Archive -Path $zip -DestinationPath $dir -Force; & "$dir\install.ps1"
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
# 运行自测（无本机 WPS 硬依赖；覆盖纯函数路径/安全清洗/标题匹配/格式路由单测 + MCP 协议与工具契约）
npm test

# 脱离 Antigravity 单独测试本机 WPS/Office 探测与窗口吸附
python server/win_embed.py --probe
python server/win_embed.py --dock "C:\path\to\sample.docx" --seconds=15
```

*(说明：`npm test` 仅验证 MCP 协议层与数据契约，真实的 Win32 窗口贴合与多屏/DPI 交互依赖真机桌面手动验证。)*

---

## 常见顾虑与透明声明（性能 / 隐私 / 适用场景 / 已知边界）

### 1. 内存与 CPU 占用（同时开 Antigravity 和 WPS 会很重吗？）
- **桥接插件本身较轻（实测估算约 `50–80 MB` 内存，待机 CPU 接近 `0%`）**：
  - Node MCP 服务（单文件 `dist/server.mjs`，免 `node_modules`）常驻约 `30–50 MB`；
  - Python Win32 引擎（`win_embed.py`，纯标准库 `ctypes`）采用**懒加载机制**——平时不点开文档时不启动（`0 MB`），启动后约 `15–25 MB`；
  - 工作原理是纯 Win32 窗口位置同步，**不做截屏推流、不做像素转发、也不在 Electron 内二次解析文档**。
- **真正吃内存的是两个宿主本体，并非桥接层**：同时运行 Antigravity（Electron）与 WPS 本体，两者加起来的内存占用**通常会达到 `1 GB` 以上（且大头在 Antigravity 宿主本身，WPS 视文档体积额外占数百 MB）**。本插件面向的是**原本就要边聊 AI 边看/改 Office 文档**的工作流——与「单独开 WPS + 反复 `Alt+Tab` 切窗」的总内存基本接近。
- **适用人群说明**：如果你是纯写代码用户（例如习惯使用 Zed / Neovim 等极轻编辑器、几乎不接触 Word/Excel/PPT），完全没有必要安装本插件；本插件专为**高频读写、修改 Office / PDF 文档的 AI 协作场景**设计。

### 2. 隐私、安全与生命周期说明
- **纯本地离线运行**：插件本身不发起外网请求、无遥测上报、不上传文档内容；文档直接交由本机 WPS / Office 打开。
- **无注入、无全局键盘钩子**：不使用 DLL 注入，不挂全局键盘钩子（`WH_KEYBOARD_LL`），仅调用标准用户态 Win32 窗口管理 API。
- **宿主退出 vs 插件重载行为（统一说明）**：
  - **关闭 Antigravity 时**：默认策略为 **「同步关闭」**（向吸附窗口发送标准 `WM_CLOSE`，若有未保存修改 WPS 仍会弹出保存提示）；若你习惯在桌面 WPS 多标签同时开着其他工作文档，建议在顶栏 **「微调」→「宿主退出」** 切为 **「仅还原」**，关闭 Antigravity 时将只解除吸附并放回桌面，绝不关掉你的其他文档标签。
  - **插件热重启 / 异常退出时**：后台看门狗会自动执行 `restore` 还原目标窗口原始样式与位置，避免留下无边框孤儿窗口。
- **日常解除吸附不杀进程**：顶栏点击 **「吸附: 开」** 切换为 **「吸附: 关」** 仅安全放回桌面独立窗口，不强杀 WPS 进程；如需主动关闭文档窗口，可点击状态卡中的「彻底关闭窗口」。

### 3. 平台与系统已知边界
1. **仅支持 Windows 10 / 11**：底层依赖 Win32 Owner 窗口吸附与 DWM API，暂不支持 macOS / Linux。
2. **必须保持同级权限（UAC / UIPI）**：Antigravity App 与 WPS / Office 需同为普通用户权限启动。若单独为 WPS 开启了“以管理员身份运行”，Windows UIPI 会拦截跨权限窗口控制。
3. **Owner 浮层层级限制**：原生 WPS 窗口层级高于 Electron 网页 DOM；插件已针对顶栏原生 `⋮` 菜单做了自动避让，但 Antigravity 内部其他临时弹层（如右键菜单/弹窗）落在右侧栏区域时仍可能被 WPS 覆盖，可随时点「隐藏」或「吸附: 开」切回独立窗口。
4. **极窄半屏 / 四分之一分屏下的宽度说明**：WPS 自身通过 `WM_GETMINMAXINFO` 限制了最小窗口宽度（约 600–700px）。在极窄分屏右侧栏或小屏笔记本下，WPS 可能宽于右侧栏并向右溢出少许；拉宽窗口或点击顶栏 **「吸附: 开」** 切为独立窗口即可。
5. **边缘像素对齐微调**：不同显示器 DPI 或主题下若边缘略有几像素偏差，可点击顶栏 **「微调」** 实时增减右/底/顶边距，调整结果会自动持久化保存。
6. **界面语言说明**：侧边栏 UI 已内置简体中文 / 英文双语字典，自动跟随 Antigravity 的系统语言（`hostContext.locale`）切换。
7. **为什么不用 `SetParent` 真嵌入？**：Electron 单主窗口与 WPS/Office 强行 `SetParent` 极易导致焦点错乱、输入法失效、画面闪烁和 DPI 错位；改用 Owner 窗口（`GWLP_HWNDPARENT`）+ 事件驱动位置同步是 Windows 下更稳妥的工程取舍。详见 [docs/architecture.md](docs/architecture.md)。

---

## License

[MIT](LICENSE)
