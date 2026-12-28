# Architecture & Design Notes (`antigravity-wps-embed`)

## Overview

`antigravity-wps-embed` embeds real native Windows **WPS Office** (priority) or **Microsoft Office** (fallback) windows into the **Google Antigravity App** right side pane using borderless Win32 Owner docking (`GWLP_HWNDPARENT`) rather than `SetParent`.

```text
[Side-Pane MCP App (dist/app.html)]
  ├─ Fixed 40px top control bar (File / Refresh / Hide / Fine-tune / Restore / Close)
  ├─ Leading-edge rAF ResizeObserver + 450ms visibility heartbeat
  └─ MCP Apps SDK (app.callServerTool)
        ▼
[Node.js MCP Server (dist/server.mjs)]
  ├─ File entrypoint (`type: "file"`, 23 WPS formats) & side-pane entrypoint (`type: "aux_pane"`)
  ├─ 3-tier path resolution (file:// -> active conversation/workspace scan -> host resource blob)
  └─ Manages persistent Python Win32 worker over stdin/stdout JSON-lines
        ▼
[Python stdlib Win32 Worker (server/win_embed.py)]
  ├─ Dynamic WPS registry shell\open\command detection (fallback to Microsoft Office)
  ├─ Per-Monitor DPI Awareness v2 + DWMWA_EXTENDED_FRAME_BOUNDS + rcWork maximized clamp
  ├─ Strips resizable frame, binds Owner (GWLP_HWNDPARENT), hides WPS shadow companions
  ├─ SetWinEventHook (LOCATIONCHANGE / NAMECHANGE / MINIMIZE) + SWP_ASYNCWINDOWPOS fast sync
  └─ Saves original style snapshot & auto-restores on exit / host termination
```

## Key Engineering Solutions

1. **WPS Shadow Companion Cleanup (`KLiteMainWindowShadowBorder`)**
   Modern WPS spawns an owned top-level layered drop-shadow window around `OpusApp`. Hiding only the main window leaves a visible vertical shadow line on screen. The worker tracks shadow/border windows owned by `target_hwnd` (or matching `KLiteMainWindowShadowBorder` on the same PID), hides them during dock/hide, and restores them on `restore_window`.
2. **Zero-Glitch Window Drag, Tab Switch & Conversation Switch**
   - **Host Drag / Win11 Snap**: On `EVENT_SYSTEM_MOVESIZESTART` (or live left-button host rect movement), WPS hides immediately so Win11 Snap Layouts and window dragging never clip or lag; on `EVENT_SYSTEM_MOVESIZEEND` / mouse-up, WPS snaps crisply into the new bounds.
   - **Sibling Tabs & Conversation Switch**: Antigravity destroys side-pane iframes without sending `ui/resource-teardown` and hides sibling tabs in-DOM. The worker hooks `EVENT_OBJECT_NAMECHANGE` (normalizing notification prefixes), while the frontend pairs `IntersectionObserver` + `requestAnimationFrame` heartbeats (0Hz when hidden) + deferred background attach to eliminate sibling-tab blinking and background-tab flashes.
3. **Smooth Side-Pane Divider Resizing**
   Frontend uses leading-edge `requestAnimationFrame` single-slot coalescing (zero trailing debounce), and the backend fast path uses `SWP_ASYNCWINDOWPOS` so WPS document relayout never stalls side-pane divider resizing.
4. **Native WPS Styling & Repaint Integrity**
   Modern WPS (`OpusApp`) is a Qt5/DWM custom-chrome window with no standard Windows titlebar; keeping its original `GWL_STYLE` intact while binding Owner (`GWLP_HWNDPARENT`), hiding `KLiteMainWindowShadowBorder`, and calling `RedrawWindow` on reveal prevents transparent ribbon glitches.
5. **Registry Command Template Compatibility**
   Instead of hardcoding WPS launch flags, `detect_wps()` reads the registered `shell\open\command` templates (`KWPS.Document.12`, `KET.Sheet.12`, `KWPP.Presentation.12`, `KWPS.PDF.9`, etc.) and substitutes `%1`, keeping compatibility across future WPS versions.
