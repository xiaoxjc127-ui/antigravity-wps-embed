---
name: wps-embed
description: >-
  Embed real native WPS Office (priority) or Microsoft Office windows into the
  Antigravity App right side pane on Windows via borderless Win32 owner docking.
  Supports all native WPS formats: Word (.docx/.doc/.wps/.rtf/.odt/.dotx/.dot),
  Excel (.xlsx/.xls/.xlsm/.xlsb/.et/.ods/.csv/.tsv), PowerPoint
  (.pptx/.ppt/.ppsx/.pps/.dps/.odp), and PDF/OFD (.pdf/.ofd), while leaving
  Markdown, code, and images to Antigravity's native viewer.
---

# WPS / Office Side-Pane Embed Skill

Use server `wps-embed_wps_embed` when the user wants to open, preview, or edit WPS-supported documents inside the right side pane:

- **Supported formats** (claimed via `type: "file"` for direct click-to-open in chat):
  - Word: `.docx`, `.doc`, `.wps`, `.rtf`, `.odt`, `.dotx`, `.dot`
  - Excel: `.xlsx`, `.xls`, `.xlsm`, `.xlsb`, `.et`, `.ods`, `.csv`, `.tsv`
  - PowerPoint: `.pptx`, `.ppt`, `.ppsx`, `.pps`, `.dps`, `.odp`
  - PDF / 版式: `.pdf`, `.ofd`
- **Antigravity-native formats** (`.md`, `.txt`, `.json`, `.yaml`, code, images) are intentionally left to Antigravity's built-in viewer.
- Call `open_wps` (with `filePath`) when creating, inspecting, or discussing a WPS-supported document so the side pane opens and docks it directly.
- Rebuilding after edits under `%USERPROFILE%\.gemini\config\plugins\wps-embed` (or source repo):
  - Run `node scripts/build.mjs` to regenerate self-contained `dist/app.html` and `dist/server.mjs`.
  - Refresh `wps-embed_wps_embed` in MCP Servers settings after server changes.
