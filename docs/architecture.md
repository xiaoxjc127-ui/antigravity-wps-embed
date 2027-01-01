# Architecture & Design Notes (`antigravity-wps-embed`)

## Overview

`antigravity-wps-embed` embeds real native Windows **WPS Office** (priority) or **Microsoft Office** (fallback) windows into the **Google Antigravity App** right side pane using borderless Win32 Owner docking (`GWLP_HWNDPARENT`) rather than `SetParent`.

```text
[Side-Pane MCP App (dist/app.html)]
  ├─ Fixed 40px top control bar (File / Refresh / Hide / Fine-tune / Dock: ON-OFF) + 20×3px micro-beacon
  ├─ Leading-edge rAF ResizeObserver + IntersectionObserver + 150ms rAF visibility heartbeat
  └─ MCP Apps SDK (app.callServerTool)
        ▼
[Node.js MCP Server (dist/server.mjs)]
  ├─ File entrypoint (`type: "file"`, 23 WPS formats) & side-pane entrypoint (`type: "aux_pane"`)
  ├─ 3-tier path resolution (file:// -> active conversation/workspace scan -> host resource blob)
  └─ Manages persistent Python Win32 worker over stdin/stdout JSON-lines
        ▼
[Python stdlib Win32 Worker (server/win_embed.py)]
  ├─ Dynamic WPS registry shell\open\command detection (fallback to Microsoft Office)
  ├─ Per-Monitor DPI Awareness v2 + DWMWA_EXTENDED_FRAME_BOUNDS + ~1ms GDI micro-beacon pane-origin lock
  ├─ Owner docking (GWLP_HWNDPARENT), hides WPS shadow companions, SetWindowPlacement atomic re-dock
  ├─ Host & Target SetWinEventHook (LOCATIONCHANGE / NAMECHANGE / MOVESIZE / MINIMIZE / DESTROY)
  └─ Detached-state persistence across conversation switches & clean WM_CLOSE on host exit
```

## Key Engineering Solutions

1. **Pixel-Exact Pane Origin Locking (`find_topbar_beacon`)**
   When Antigravity's far-right Files sidebar is toggled open, the aux pane is no longer flush with the right edge of the host window. A tiny `20×3 CSS px` 4-color micro-beacon at `(0, 0)` of `#topbar` is located via pure-`ctypes` GDI `BitBlt` (~1ms) on a narrow strip, giving exact physical `(x, y)` coordinates across any DPI and pane layout.
2. **WPS Shadow Companion Cleanup (`KLiteMainWindowShadowBorder`)**
   Modern WPS spawns an owned top-level layered drop-shadow window around `OpusApp`. Hiding only the main window leaves a visible vertical shadow line on screen. The worker tracks shadow/border windows owned by `target_hwnd` (or matching `KLiteMainWindowShadowBorder` on the same PID), hides them during dock/hide, and restores them on detach.
3. **Zero-Glitch Window Drag, Tab Switch, Native Menu & Conversation Switch**
   - **Host Drag / Win11 Snap**: On `EVENT_SYSTEM_MOVESIZESTART` (or live left-button host rect movement), WPS hides immediately so Win11 Snap Layouts and window dragging never clip or lag; on `EVENT_SYSTEM_MOVESIZEEND` / mouse-up, WPS snaps crisply into the new bounds.
   - **Native `⋮` Dropdown Auto-Avoidance**: Clicking Antigravity's native vertical-dots menu button immediately above `#topbar` temporarily hides WPS so the HTML menu (`Copy path` / `Download` / `Reveal`) is 100% visible, restoring automatically once dismissed.
   - **Sibling Tabs & Conversation Switch**: Antigravity destroys side-pane iframes without sending `ui/resource-teardown` and hides sibling tabs in-DOM. The worker hooks `EVENT_OBJECT_NAMECHANGE` (normalizing notification prefixes), while the frontend pairs `IntersectionObserver` + `requestAnimationFrame` heartbeats (0Hz when hidden) + deferred background attach + server-side detached-state persistence (`autoMount`) to eliminate sibling-tab blinking and unwanted re-docking.
4. **Native WPS Minimize, Maximize & Host-Exit Lifecycle**
   - A dedicated target `SetWinEventHook` catches `EVENT_SYSTEM_MINIMIZESTART` at 0ms and cleanly hides (`SW_HIDE` without `SW_RESTORE`), avoiding Windows' `160×28px` minimized owned-window stub and flash; clicking WPS Maximize (`IsZoomed`) smoothly detaches it as a real maximized desktop window; re-docking clears `WPF_RESTORETOMAXIMIZED` via `SetWindowPlacement` for zero fullscreen flash.
   - Hooking `EVENT_OBJECT_DESTROY` on the Antigravity host window applies the user-configured `onHostExit` policy (`"close"` default via `WM_CLOSE` or `"restore"` to detach safely and preserve multi-tab WPS sessions), while plugin hot-reloads always restore safely.
5. **Safe Cached-Copy & Ambiguous-Filename Handling**
   - Tier 3 host-resource blobs are stored in `${PLUGIN_DATA}/ingested/` and explicitly tagged `isCachedCopy: true`, activating a persistent top warning strip (`#cache-bar`) and Explorer reveal button so users never confuse a cached copy with an on-disk original.
   - `locateLocalFileWithMeta()` detects duplicate filename matches across active conversation/workspace scopes and surfaces a non-blocking switcher strip (`#ambiguous-bar`).
6. **Microsoft Office 16+ Native Support & Smart Format Routing**
   - Uses per-app isolated launch flags (`WINWORD.EXE /n /q`, `EXCEL.EXE /x`, `POWERPNT.EXE`) and strict top-level window class matching (`OpusApp`, `XLMAIN`, `PPTFrameClass`) to reject splash screens (`MsoSplash`) and dialogs.
   - Keeps Office 16+ `GWL_STYLE` intact (preventing NetUI/DWM ribbon corruption) and compensates invisible DWM resize borders via `get_dwm_frame_insets()` (`DWMWA_EXTENDED_FRAME_BOUNDS` vs `GetWindowRect`) during `SetWindowPos`.
   - Routes WPS-only formats (`.wps`/`.et`/`.dps`/`.ofd`) and optional `.pdf` (`pdfPreferWps`) to WPS automatically when Office is preferred.
7. **Smooth Side-Pane Divider Resizing & Registry Launch Templates**
   Frontend uses leading-edge `requestAnimationFrame` single-slot coalescing (zero trailing debounce), backend uses `SWP_ASYNCWINDOWPOS`, and `detect_wps()` parses dynamic `shell\open\command` registry templates via `shlex.split` + `subprocess.Popen(..., shell=False)` for safe, forward-compatible launching across WPS versions.
