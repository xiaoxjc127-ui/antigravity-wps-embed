<div align="center">

<img src="assets/logo.svg" width="84" height="84" alt="wps-embed logo" />

# Antigravity WPS / Office Side-Pane Embed (`wps-embed`)

**Dock real native WPS Office or Microsoft Office (Word / Excel / PowerPoint) windows into the Google Antigravity App right side pane on Windows via Win32 Owner window docking.**

[中文](README.md) · [English](README_EN.md) · [Architecture & Internals](docs/architecture.md) · [Download Portable Zip](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest)

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?logo=windows)](https://github.com/xiaoxjc127-ui/antigravity-wps-embed)
[![License](https://img.shields.io/badge/License-MIT-22c55e)](LICENSE)
[![Formats](https://img.shields.io/badge/WPS%20Formats-23%20Native-ef4444)](#supported-formats-23-native-wps-formats)
[![Deps](https://img.shields.io/badge/Package%20Deps-No%20pip%20%2F%20No%20node__modules-3776AB?logo=python&logoColor=white)](#requirements)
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
  <sub>Click <code>demo_report.docx</code> in chat → dock native WPS into the side pane → live editing → divider resizing → one-click detach to desktop (<a href="docs/demo-preview.png">full-resolution screenshot</a>)</sub>
</p>

---

## Why `wps-embed`?

Web-based Office viewers (`docx-preview`, SheetJS, PDF.js) inside Electron side panes often struggle with slow initial parsing, broken math formulas/layouts, and read-only limitations.

`wps-embed` docks your **real locally installed WPS Office or Microsoft Office** window (with a first-run preferred-suite selector) into Antigravity's right side pane via Win32 Owner docking (`GWLP_HWNDPARENT`), giving you **native rendering and full editing** right next to your AI conversation.

| Aspect | Web / JS Document Viewers | **`wps-embed` (Native WPS / Office Dock)** |
| :--- | :--- | :--- |
| **Rendering Fidelity** | Simulated HTML/Canvas; complex formulas & slides drift | **Native local WPS / Office engine** |
| **Live Editing** | Read-only preview | **Full native editing**, `Ctrl+S` saves to original file (with explicit warning on cached copies) |
| **Format Coverage** | Partial OOXML / PDF | **23 native WPS formats** (Word, Excel, PPT, PDF, OFD, CSV) |
| **Third-Party Packages** | Heavy JS parsers or headless PDF converters | **No `pip` packages, no runtime `node_modules`** (requires local Node + Python runtimes) |
| **Known Trade-off** | Clean Webview isolation | Subject to external Win32 window limits (narrow-pane min-width overflow, hide-on-drag) |

---

## Key Features

- **First-Run Suite Picker & Smart Format Routing**:
  - When both **WPS Office** and **Microsoft Office** are detected on first launch, presents a clean onboarding picker to choose your default preferred suite (persisted to `prefs.json`, switchable anytime);
  - In **Microsoft Office** mode, Word (`OpusApp`), Excel (`XLMAIN`), and PowerPoint (`PPTFrameClass`) each dock as independent per-document windows with automatic DWM invisible-border compensation, while WPS-only formats (`.wps`/`.et`/`.dps`/`.ofd`) and optionally `.pdf` auto-route to WPS when available.
- **Automatic Bilingual UI (`zh` / `en`)**: Reads Antigravity's `hostContext.locale` to switch the entire side-pane UI seamlessly between Simplified Chinese and English with zero external dependencies.
- **Click-to-Open from Chat & Safe Original-File Protection**:
  - Resolves clickable chat links back to the **real file on disk** first (`file://` → active conversation → recent conversations/history → workspace scan; displays a top-bar switcher banner if duplicate filenames are detected);
  - When a temporary chat attachment has no on-disk original and falls back to an ingested cached copy, displays a prominent amber **`[缓存副本]` (Cached Copy)** badge & warning bar clarifying that `Ctrl+S` only saves to the cache folder, with a one-click button to reveal it in Explorer.
- **No Third-Party Package Installs (Zero `pip` / Zero Runtime `node_modules`)**:
  - Python Win32 engine uses only standard library `ctypes` + `winreg` (no `pywin32` required);
  - Node MCP Server and side-pane UI are pre-bundled into standalone `dist/server.mjs` and `dist/app.html`.
- **Practical Windows 10/11 & WPS Ergonomics** (see [docs/architecture.md](docs/architecture.md) for Win32 internals):
  - **Right Files Sidebar Compatible**: Locks to the true `(x, y)` origin of the side pane so toggling or resizing Antigravity's far-right Files sidebar avoids overlap;
  - **One-Click `Dock: ON / OFF` Toggle**: Switch freely between docked side pane and independent desktop window (detached state persists across conversation switches without forced re-docking);
  - **Native Button & Menu Harmony**: Clicking WPS Minimize cleanly hides without leaving a Win32 stub; clicking WPS Maximize smoothly detaches into a fullscreen desktop window; clicking Antigravity's native `⋮` menu auto-hides WPS until dismissed;
  - **Clean Drag & Live Margin Fine-Tuning**: Automatically hides during Antigravity host drag / Win11 Snap Layouts and snaps back on drop; top-bar margin offsets persist across restarts;
  - **Configurable Host-Exit Policy**: Defaults to closing the docked window cleanly via `WM_CLOSE` when Antigravity exits, or switchable in **Tune → Host Exit** to **Restore Only** (recommended if you keep other desktop tabs open in multi-tab WPS).

---

## Supported Formats (23 Native WPS Formats)

| Suite Module | Supported Extensions | Notes |
| :--- | :--- | :--- |
| **Word** | `.docx` `.doc` `.wps` `.rtf` `.odt` `.dotx` `.dot` | `.wps` requires WPS Office |
| **Excel / Spreadsheets** | `.xlsx` `.xls` `.xlsm` `.xlsb` `.et` `.ods` `.csv` `.tsv` | `.et` requires WPS Office |
| **PowerPoint / Slides** | `.pptx` `.ppt` `.ppsx` `.pps` `.dps` `.odp` | `.dps` requires WPS Office |
| **PDF / Fixed Layout** | `.pdf` `.ofd` | `.ofd` requires WPS Office |

> Markdown (`.md`), source code, plain text, JSON/YAML, and standard images (`.png`, `.jpg`, `.svg`, etc.) are intentionally excluded so Antigravity's fast built-in viewer handles them natively.

---

## Requirements

- **OS**: Windows 10 / Windows 11
- **Host**: Google Antigravity App (Desktop)
- **Office Suite**:
  - **WPS Office**: Full support for all 23 formats (verified on WPS 12.1);
  - **Microsoft Office**: Full per-document window docking for Word, Excel, and PowerPoint (verified on Office 16); when both suites are installed, choose your preferred default on first launch with optional WPS routing for `.pdf` and WPS-only formats.
- **Local Runtimes**: Node.js `>= 22` (`>= 22.13` recommended for built-in `node:sqlite` conversation indexing; `22.0–22.12` automatically falls back to directory scanning) and Python `>= 3.9` (standard library only — no `pip install` needed)

---

## Verified Compatibility Matrix

| Component | Tested Configuration | Status |
| :--- | :--- | :--- |
| **OS** | Windows 11 (x64) | Verified |
| **Antigravity App** | Desktop Electron App (2560×1528 single display, 150% DPI) | Verified |
| **WPS Office** | WPS Office 12.1 (Word / Excel / PPT / PDF) | Primary verified |
| **Microsoft Office** | Office 16 (`WINWORD` / `EXCEL` / `POWERPNT`) | Verified across Word, Excel, and PowerPoint (DWM inset compensation + clean close) |
| **Mixed Multi-Monitor DPI / HDR / Night Light** | Not exhaustively tested | Feedback welcome via Issues |

---

## Quick Install

### Option 1: Portable Release Zip (Recommended, No Build Needed, SHA-256 Verified)

1. Download **`wps-embed-windows.zip`** and **`SHA256SUMS.txt`** from [Releases](https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest).
2. *(Recommended)* Verify the archive hash against `SHA256SUMS.txt`:

```powershell
Get-FileHash .\wps-embed-windows.zip -Algorithm SHA256
```

3. Extract and run the plain-text installer (`install.ps1` only copies plugin files into `%USERPROFILE%\.gemini\config\plugins\wps-embed`):

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### Option 2: One-Line PowerShell Install

```powershell
$zip="$env:TEMP\wps-embed-windows.zip"; $dir="$env:TEMP\wps-embed-install"; Invoke-WebRequest -Uri "https://github.com/xiaoxjc127-ui/antigravity-wps-embed/releases/latest/download/wps-embed-windows.zip" -OutFile $zip; Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue; Expand-Archive -Path $zip -DestinationPath $dir -Force; & "$dir\install.ps1"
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
- **The bridge layer itself is lightweight (~50–80 MB RAM estimated, ~0% idle CPU)**:
  - The single-file Node MCP server (`dist/server.mjs`, no runtime `node_modules`) uses ~`30–50 MB`.
  - The pure-stdlib Python Win32 worker (`win_embed.py`, `ctypes` only) is **lazily spawned** — **`0 MB` until you open a document**, and ~`15–25 MB` once active.
  - Docking uses native Win32 window positioning — **no screen-capture streaming, no pixel forwarding, and no duplicate JS document parsing inside Electron**.
- **The real footprint comes from the two host apps**: Running Antigravity (Electron) and WPS together can easily exceed **`1 GB+` RAM combined** (with the majority coming from Antigravity itself and several hundred MB from WPS depending on document size). However, that is virtually the same footprint as opening WPS in a separate desktop window and `Alt+Tab`-ing back and forth.
- **Who this is (and isn't) for**: If you are a pure-code user running ultra-lightweight editors like Zed or Neovim and rarely touch Word/Excel/PPT, you don't need this plugin. `wps-embed` is built specifically for **AI-assisted Office/PDF workflows** where WPS/Office would be open anyway.

### 2. Privacy, Safety & Exit Behavior
- **Local & Offline**: Zero telemetry, zero outbound network requests, and zero cloud uploads. Documents are opened directly by your local WPS/Office installation.
- **No DLL Injection / No Global Keyboard Hooks**: Uses only standard user-mode Win32 window APIs.
- **Host Exit vs. Plugin Reload**:
  - **Closing Antigravity**: Defaults to **Sync Close** (sends standard `WM_CLOSE` to the docked window; WPS still prompts if you have unsaved edits). Because modern WPS merges documents into a single tabbed window, if you keep other desktop documents open in WPS, switch **Tune → Host Exit** to **Restore Only** so closing Antigravity simply detaches WPS back to your desktop.
  - **Plugin Reload / Unexpected Exit**: The watchdog restores original window styles and bounds (`restore`) to prevent orphaned frameless windows.
- **Safe Detach Anytime**: Toggling **Dock: ON → OFF** always detaches cleanly without killing WPS.

### 3. Platform & Known Limitations
- **Windows 10 / 11 Only**: Relies on Win32 Owner docking (`GWLP_HWNDPARENT`) and DWM APIs; macOS and Linux are not supported.
- **Same Privilege Level (UAC / UIPI)**: Run Antigravity and WPS/Office at the same standard user privilege level (do not run WPS elevated as Administrator).
- **Z-Order Above Electron DOM Overlays**: Native owned windows always render above Electron HTML overlays. Antigravity's native `⋮` menu is auto-avoided, but other transient host popups over the right pane may still be covered — click **Hide** or **Dock: ON** to detach anytime.
- **Narrow Split / Laptop Screen Width**: WPS enforces a minimum window width (~600–700px via `WM_GETMINMAXINFO`). In very narrow split panes, WPS may slightly exceed the pane width; widen the pane or toggle **Dock: ON** to detach.
- **UI Language**: Built-in Simplified Chinese & English UI automatically syncs with Antigravity's `hostContext.locale`.
- **Why Owner Docking Instead of `SetParent`?** See [docs/architecture.md](docs/architecture.md).

---

## License

[MIT](LICENSE)
