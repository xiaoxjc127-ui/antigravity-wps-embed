<div align="center">

<img src="assets/logo.svg" width="84" height="84" alt="wps-embed logo" />

# Antigravity WPS / Office Side-Pane Embed (`wps-embed`)

**Embed real native WPS Office (priority) or Microsoft Office windows directly into the Google Antigravity App right side pane on Windows via borderless Win32 Owner docking.**

[中文](README.md) · [English](README_EN.md) · [Architecture](docs/architecture.md) · [Download v1.5.4 Portable Zip](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest)

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?logo=windows)](https://github.com/xiaoxjc127-ui/antigravity-wps-embed)
[![License](https://img.shields.io/badge/License-MIT-22c55e)](LICENSE)
[![Formats](https://img.shields.io/badge/WPS%20Formats-23%20Native-ef4444)](#supported-formats-23-native-wps-formats)
[![Python Deps](https://img.shields.io/badge/Python%20Deps-Zero%20pip%20(stdlib)-3776AB?logo=python&logoColor=white)](#key-features)
[![Release](https://img.shields.io/github/v/release/xiaoxjc127-ui/antigravity-wps-embed?color=f97316)](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases)

</div>

> [!NOTE]
> **Early-Stage Project Notice & Bug Reports**: This project is in active early-stage development. Because Win32 window docking interacts with diverse Windows builds, HiDPI scales, and WPS / Microsoft Office versions, you may encounter edge-case bugs. If anything behaves unexpectedly, please open a [GitHub Issue](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/issues) or email **[xiaoxjc127@gmail.com](mailto:xiaoxjc127@gmail.com)** with reproduction steps or a short screen recording — every report helps!

---

## Live Demo

<p align="center">
  <img src="docs/demo.gif" alt="Antigravity WPS Embed Demo" width="100%" />
</p>

<p align="center">
  <sub>Click <code>demo_report.docx</code> in chat → instant native WPS side-pane dock → live editing → smooth divider resizing → one-click "Restore" to desktop (<a href="docs/demo-preview.png">full-resolution screenshot</a>)</sub>
</p>

---

## Why `wps-embed`?

Web-based Office viewers (`docx-preview`, SheetJS, PDF.js) inside Electron side panes often struggle with slow initial parsing, broken math formulas/layouts, and read-only limitations.

`wps-embed` docks your **real locally installed WPS Office (priority) or Microsoft Office** window into Antigravity's right side pane using Win32 Owner docking (`GWLP_HWNDPARENT`), giving you **100% native rendering and full editing** right next to your AI conversation.

| Feature | Web / JS Document Viewers | **`wps-embed` (Native WPS / Office Dock)** |
| :--- | :--- | :--- |
| **Rendering Fidelity** | Simulated HTML/Canvas; complex formulas & slides drift | **100% native WPS / Office engine** |
| **Live Editing** | Read-only preview | **Full native editing**, `Ctrl+S` saves straight to original file |
| **Format Coverage** | Partial OOXML / PDF | **23 native WPS formats** (Word, Excel, PPT, PDF, OFD, CSV) |
| **Runtime Dependencies** | Heavy JS parsers or headless PDF converters | **Zero `pip` deps (`ctypes` stdlib) + single-file `dist/` bundle** |
| **Tab & Conversation Switching** | Native Webview isolation | `EVENT_OBJECT_NAMECHANGE` + `IntersectionObserver` + `rAF` heartbeat |

---

## Key Features

- **Click-to-Open Directly from Chat (3-Tier Path Resolution)**:
  1. Direct `file://` URI decoding;
  2. Automatic original-disk path lookup from active conversation transcripts & workspace for opaque `antigravity-file://` URIs (so edits save straight back to the original file);
  3. Automatic host resource proxy (`readServerResource`) cache fallback for temporary attachments.
- **Zero External Runtime Dependencies**:
  - Python worker uses only standard library `ctypes` + `winreg` (**no `pywin32` or `pip install` needed**), auto-detecting `python` / `py -3` / `python3`;
  - Node MCP Server and MCP App UI are bundled into standalone `dist/server.mjs` and `dist/app.html` (**no runtime `node_modules` needed**).
- **Engineered for Real-World Windows 10/11 & WPS Quirks**:
  - **Dynamic Registry Launch Templates**: Reads WPS's registered `shell\open\command` templates so future WPS versions work automatically.
  - **WPS Shadow Border Cleanup**: Automatically tracks and hides/restores WPS's companion shadow window (`KLiteMainWindowShadowBorder`) so no ghost vertical lines remain.
  - **Intact Custom-Chrome Repaint**: Preserves WPS's native Qt5/DWM `GWL_STYLE` (preventing transparent ribbon glitches) and forces `RedrawWindow` on reveal.
  - **Zero-Glitch Drag & Smooth Side-Pane Resizing**: Automatically hides WPS while dragging Antigravity (including Windows 11 Snap Layouts) and snaps back crisply on drop; internal side-pane divider resizing uses leading-edge `requestAnimationFrame` + non-blocking `SWP_ASYNCWINDOWPOS`.
  - **Zero Blinking on Sibling Tabs & Conversation Switch**: Combines `EVENT_OBJECT_NAMECHANGE`, `IntersectionObserver`, `rAF` heartbeats (0Hz when hidden), and deferred background-tab mounting.
  - **Exact Pane-Origin Locking (Right Files Sidebar Ready)**: Uses a tiny `20×3px` top-bar micro-beacon + ~1ms pure-`ctypes` GDI strip scan so opening/resizing Antigravity's far-right Files sidebar never causes overlap.
  - **One-Click `Dock: ON / OFF` & Native Button Harmony**: Toggle smoothly between docked side-pane and independent desktop window (detached state persists across conversation switches); clicking WPS Minimize cleanly hides without leaving a Win32 stub, clicking WPS Maximize detaches cleanly into a fullscreen desktop window, and clicking Antigravity's native `⋮` menu auto-hides WPS until dismissed.
  - **HiDPI & Clean Lifecycle**: Per-Monitor DPI Awareness v2, maximized monitor work-area clamping (`rcWork`), live pixel margin fine-tuning persisted across restarts, clean `WM_CLOSE` when Antigravity exits (still respecting unsaved-change prompts), and automatic border restoration on plugin reload.

---

## Supported Formats (23 Native WPS Formats)

| Suite Module | Supported Extensions |
| :--- | :--- |
| **Word** | `.docx` `.doc` `.wps` `.rtf` `.odt` `.dotx` `.dot` |
| **Excel / Spreadsheets** | `.xlsx` `.xls` `.xlsm` `.xlsb` `.et` `.ods` `.csv` `.tsv` |
| **PowerPoint / Slides** | `.pptx` `.ppt` `.ppsx` `.pps` `.dps` `.odp` |
| **PDF / Fixed Layout** | `.pdf` `.ofd` |

> Markdown (`.md`), source code, plain text, JSON/YAML, and standard images (`.png`, `.jpg`, `.svg`, etc.) are intentionally excluded so Antigravity's fast built-in viewer handles them natively.

---

## Requirements

- **OS**: Windows 10 / Windows 11
- **Host**: Google Antigravity App (Desktop)
- **Office Suite**: WPS Office (recommended, priority 1) or Microsoft Office (automatic fallback, switchable in UI)
- **Runtime**: Node.js `>= 22` and Python `>= 3.9` (standard library only)

---

## Quick Install

### Option 1: Portable Release Zip (Recommended, No Build Needed)

1. Download **`wps-embed-v1.5.4-windows.zip`** from [Releases](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest) and extract it.
2. Run the installer in PowerShell from the extracted folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### Option 2: One-Line PowerShell Install

```powershell
$zip="$env:TEMP\wps-embed.zip"; $dir="$env:TEMP\wps-embed-install"; Invoke-WebRequest -Uri "https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest/download/wps-embed-v1.5.4-windows.zip" -OutFile $zip; Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue; Expand-Archive -Path $zip -DestinationPath $dir -Force; & "$dir\install.ps1"
```

### Option 3: Build from Source

```powershell
git clone https://github.com/xiaoxjc127-ui/antigravity-wps-embed.git
cd antigravity-wps-embed
npm install
npm run build
.\install.ps1
```

### Enable in Antigravity

1. Open Antigravity → **Plugins / Customizations** → enable **`wps-embed`** (restart Antigravity once if newly installed).
2. If another viewer plugin claims `.docx` / `.xlsx` / `.pptx` / `.pdf`, disable it so chat links open directly in `wps-embed`.
3. Click any supported file link in chat, or click **`+`** in the right side pane and choose **WPS 嵌入**.

---

## FAQ, Resource Overhead & Design Trade-offs

### 1. Memory & CPU Overhead (Is running Antigravity + WPS too heavy?)
- **The bridge layer itself is tiny (~50–80 MB RAM, ~0% idle CPU)**:
  - The single-file Node MCP server (`dist/server.mjs`, zero runtime `node_modules`) uses ~`30–50 MB`.
  - The pure-stdlib Python Win32 worker (`win_embed.py`, `ctypes` only) is **lazily spawned** — it uses **`0 MB` until you actually open a document**, and ~`15–25 MB` once active.
  - Because docking uses native Win32 window positioning (`SetWindowPos` + `GWLP_HWNDPARENT`), there is **no screen-capture streaming, no pixel forwarding, and no duplicate JS document parsing inside Electron**.
- **The real footprint comes from the two host apps, with virtually zero net increase**: Running Antigravity (Electron) and WPS together can easily exceed **`1 GB+` RAM combined** (with the majority coming from Antigravity itself and several hundred MB from WPS depending on document size). However, that is virtually identical to opening WPS in a separate desktop window and `Alt+Tab`-ing back and forth.
- **Who this is (and isn't) for**: If you are a pure-code user running ultra-lightweight editors like Zed or Neovim and rarely touch Word/Excel/PPT, you don't need this plugin. `wps-embed` is built specifically for **AI-assisted document workflows** where WPS/Office would be open anyway.

### 2. Privacy, Safety & Crash Recovery
- **100% Local & Offline**: Zero telemetry, zero outbound network requests, and zero cloud uploads. Your documents are opened directly by your local WPS/Office installation.
- **No DLL Injection / No Global Keyboard Hooks**: Uses only standard user-mode Win32 window APIs (`SetWinEventHook`, `SetWindowPos`, `GWLP_HWNDPARENT`).
- **No "Orphaned Frameless Windows"**: Original window styles and coordinates are saved before docking. If Antigravity closes or crashes, the watchdog automatically calls `restore` to put WPS/Office back on your desktop cleanly.
- **Safe Detach Without Killing WPS**: Because modern WPS merges documents into one tabbed window, toggling **Dock: ON → OFF (`吸附: 开 / 关`)** detaches cleanly to your desktop without force-killing WPS or risking unsaved tabs. Standard `WM_CLOSE` is only sent when closing Antigravity or explicitly clicking "Close Window" (WPS still prompts if you have unsaved edits).

### 3. Platform & Known Limitations
- **Windows 10 / 11 Only**: Relies on Win32 Owner docking (`GWLP_HWNDPARENT`) and DWM APIs; macOS and Linux are not supported.
- **Same Privilege Level (UAC / UIPI)**: Run Antigravity and WPS/Office at the same standard user privilege level (do not run WPS elevated as Administrator).
- **Live Pixel Margin Fine-Tuning**: If DPI scaling or themes leave a few pixels of offset, use the top-bar **Tune (`微调`)** control; offsets persist automatically.
- **Narrow Quarter-Screen Snap**: WPS enforces a minimum window width (~600–700px via `WM_GETMINMAXINFO`). In very narrow split panes, WPS may slightly exceed the pane width.
- **UI Language**: The side-pane control bar UI is currently in Simplified Chinese (while repository docs are bilingual). Automatic locale syncing via Antigravity's `hostContext.locale` (English / Chinese) is planned for an upcoming release.
- **Why Owner Docking Instead of `SetParent`?** Forcing `SetParent` across Electron and WPS/Office causes focus/IME breakage, flickering, and HiDPI glitches. See [docs/architecture.md](docs/architecture.md) for details.

---

## License

[MIT](LICENSE)
