#!/usr/bin/env python3
"""
WPS / Microsoft Office Win32 Borderless Dock Engine (Zero external pip dependencies).
Uses Windows ctypes (user32 / kernel32 / dwmapi / shcore / winreg) to:
  1. Detect installed WPS Office (priority 1) and Microsoft Office (fallback).
  2. Locate the Antigravity App main window (HWND).
  3. Launch target document in WPS/Office and capture its top-level HWND.
  4. Strip resizable borders, bind GWLP_HWNDPARENT (Owner) to Antigravity (never SetParent),
     and dock cleanly to the right side pane using DWM extended frame bounds + Per-Monitor DPI v2.
  5. Track host window movement/minimize via SetWinEventHook + watchdog, auto-hide on side-pane
     heartbeat timeout (since Antigravity omits ui/resource-teardown), and auto-restore original
     window style/bounds on exit or host termination.

Can run in two modes:
  - Worker mode (default / --worker): JSON-lines RPC over stdin/stdout (used by MCP server).
  - CLI test mode (--probe | --dock <filePath>): standalone verification.
"""

import atexit
import ctypes
from ctypes import wintypes
import json
import os
import re
import shlex
import signal
import subprocess
import sys
import threading
import time
import winreg

# Force UTF-8 stdio on Windows
if sys.platform == "win32":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")

# ---------------------------------------------------------------------------
# Win32 Constants & API Setup
# ---------------------------------------------------------------------------
user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
try:
    dwmapi = ctypes.windll.dwmapi
except Exception:
    dwmapi = None
try:
    shcore = ctypes.windll.shcore
except Exception:
    shcore = None

IS_64BIT = ctypes.sizeof(ctypes.c_void_p) == 8
LONG_PTR = ctypes.c_longlong if IS_64BIT else ctypes.c_long

# DPI Awareness
DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = ctypes.c_void_p(-4)

# Window Styles
GWL_STYLE = -16
GWL_EXSTYLE = -20
GWLP_HWNDPARENT = -8

WS_CAPTION = 0x00C00000
WS_BORDER = 0x00800000
WS_DLGFRAME = 0x00400000
WS_SYSMENU = 0x00080000
WS_THICKFRAME = 0x00040000
WS_MINIMIZEBOX = 0x00020000
WS_MAXIMIZEBOX = 0x00010000
WS_POPUP = 0x80000000
WS_CHILD = 0x40000000
WS_VISIBLE = 0x10000000

WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000

# SetWindowPos Flags
SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_NOZORDER = 0x0004
SWP_NOACTIVATE = 0x0010
SWP_FRAMECHANGED = 0x0020
SWP_SHOWWINDOW = 0x0040
SWP_HIDEWINDOW = 0x0080
SWP_ASYNCWINDOWPOS = 0x4000

HWND_TOP = ctypes.c_void_p(0)
HWND_NOTOPMOST = ctypes.c_void_p(-2)

# ShowWindow commands
SW_HIDE = 0
SW_SHOWNORMAL = 1
SW_SHOWNOACTIVATE = 4
SW_SHOW = 5
SW_RESTORE = 9

# RedrawWindow flags
RDW_INVALIDATE = 0x0001
RDW_ERASE = 0x0004
RDW_ALLCHILDREN = 0x0080
RDW_UPDATENOW = 0x0100
RDW_FRAME = 0x0400

# DWM
DWMWA_EXTENDED_FRAME_BOUNDS = 9
DWMWA_CLOAKED = 14

# WinEventHook
EVENT_SYSTEM_FOREGROUND = 0x0003
EVENT_SYSTEM_MOVESIZESTART = 0x000A
EVENT_SYSTEM_MOVESIZEEND = 0x000B
EVENT_SYSTEM_MINIMIZESTART = 0x0016
EVENT_SYSTEM_MINIMIZEEND = 0x0017
EVENT_OBJECT_LOCATIONCHANGE = 0x800B
EVENT_OBJECT_NAMECHANGE = 0x800C
OBJID_WINDOW = 0
WINEVENT_OUTOFCONTEXT = 0x0000
WINEVENT_SKIPOWNPROCESS = 0x0002

# Virtual keys
VK_LBUTTON = 0x01

# Process Query
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
TH32CS_SNAPPROCESS = 0x00000002
WM_QUIT = 0x0012
WM_CLOSE = 0x0010

# Function signatures
if IS_64BIT:
    GetWindowLongPtrW = user32.GetWindowLongPtrW
    SetWindowLongPtrW = user32.SetWindowLongPtrW
else:
    GetWindowLongPtrW = user32.GetWindowLongW
    SetWindowLongPtrW = user32.SetWindowLongW

GetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int]
GetWindowLongPtrW.restype = LONG_PTR
SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, LONG_PTR]
SetWindowLongPtrW.restype = LONG_PTR

user32.SetWindowPos.argtypes = [
    wintypes.HWND, ctypes.c_void_p,
    ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
    wintypes.UINT,
]
user32.SetWindowPos.restype = wintypes.BOOL

user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
user32.GetWindowRect.restype = wintypes.BOOL

user32.IsWindow.argtypes = [wintypes.HWND]
user32.IsWindow.restype = wintypes.BOOL

user32.IsWindowVisible.argtypes = [wintypes.HWND]
user32.IsWindowVisible.restype = wintypes.BOOL

user32.IsIconic.argtypes = [wintypes.HWND]
user32.IsIconic.restype = wintypes.BOOL

user32.IsZoomed.argtypes = [wintypes.HWND]
user32.IsZoomed.restype = wintypes.BOOL

user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
user32.ShowWindow.restype = wintypes.BOOL

user32.RedrawWindow.argtypes = [wintypes.HWND, ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT]
user32.RedrawWindow.restype = wintypes.BOOL

user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
user32.MonitorFromWindow.restype = wintypes.HMONITOR

user32.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, ctypes.c_void_p]
user32.GetMonitorInfoW.restype = wintypes.BOOL

user32.GetAsyncKeyState.argtypes = [ctypes.c_int]
user32.GetAsyncKeyState.restype = ctypes.c_short

user32.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]
user32.GetCursorPos.restype = wintypes.BOOL

user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
user32.PostMessageW.restype = wintypes.BOOL

user32.GetForegroundWindow.argtypes = []
user32.GetForegroundWindow.restype = wintypes.HWND

user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user32.GetWindowThreadProcessId.restype = wintypes.DWORD

user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
user32.GetWindowTextLengthW.restype = ctypes.c_int

user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.GetWindowTextW.restype = ctypes.c_int

user32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.GetClassNameW.restype = ctypes.c_int

ENUM_WINDOWS_PROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
user32.EnumWindows.argtypes = [ENUM_WINDOWS_PROC, wintypes.LPARAM]
user32.EnumWindows.restype = wintypes.BOOL

WINEVENTPROC = ctypes.WINFUNCTYPE(
    None,
    wintypes.HANDLE,
    wintypes.DWORD,
    wintypes.HWND,
    ctypes.c_long,
    ctypes.c_long,
    wintypes.DWORD,
    wintypes.DWORD,
)
user32.SetWinEventHook.argtypes = [
    wintypes.DWORD, wintypes.DWORD, wintypes.HMODULE, WINEVENTPROC,
    wintypes.DWORD, wintypes.DWORD, wintypes.DWORD,
]
user32.SetWinEventHook.restype = wintypes.HANDLE
user32.UnhookWinEvent.argtypes = [wintypes.HANDLE]
user32.UnhookWinEvent.restype = wintypes.BOOL

kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.CloseHandle.restype = wintypes.BOOL
kernel32.QueryFullProcessImageNameW.argtypes = [
    wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD),
]
kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("cntUsage", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("th32DefaultHeapID", ctypes.c_void_p),
        ("th32ModuleID", wintypes.DWORD),
        ("cntThreads", wintypes.DWORD),
        ("th32ParentProcessID", wintypes.DWORD),
        ("pcPriClassBase", ctypes.c_long),
        ("dwFlags", wintypes.DWORD),
        ("szExeFile", wintypes.WCHAR * 260),
    ]


def enable_dpi_awareness():
    try:
        user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
        user32.SetProcessDpiAwarenessContext.restype = wintypes.BOOL
        if user32.SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2):
            return "per_monitor_v2"
    except Exception:
        pass
    try:
        if shcore is not None:
            shcore.SetProcessDpiAwareness(2)
            return "per_monitor_v1"
    except Exception:
        pass
    try:
        user32.SetProcessDPIAware()
        return "system_aware"
    except Exception:
        return "none"


def get_window_dpi_scale(hwnd):
    try:
        user32.GetDpiForWindow.argtypes = [wintypes.HWND]
        user32.GetDpiForWindow.restype = wintypes.UINT
        dpi = user32.GetDpiForWindow(hwnd)
        if dpi and dpi > 0:
            return dpi / 96.0
    except Exception:
        pass
    return 1.0


def get_window_text(hwnd):
    length = user32.GetWindowTextLengthW(hwnd)
    if length <= 0:
        return ""
    buf = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(hwnd, buf, length + 1)
    return buf.value


def get_window_class(hwnd):
    buf = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, buf, 256)
    return buf.value


def get_window_pid(hwnd):
    pid = wintypes.DWORD(0)
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return int(pid.value)


def get_process_image_path(pid):
    if not pid:
        return ""
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ""
    try:
        size = wintypes.DWORD(1024)
        buf = ctypes.create_unicode_buffer(1024)
        if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return buf.value
        return ""
    finally:
        kernel32.CloseHandle(handle)


class MONITORINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("rcMonitor", wintypes.RECT),
        ("rcWork", wintypes.RECT),
        ("dwFlags", wintypes.DWORD),
    ]


def get_monitor_work_area(hwnd):
    try:
        MONITOR_DEFAULTTONEAREST = 2
        hmon = user32.MonitorFromWindow(wintypes.HWND(hwnd), wintypes.DWORD(MONITOR_DEFAULTTONEAREST))
        if not hmon:
            return None
        mi = MONITORINFO()
        mi.cbSize = ctypes.sizeof(MONITORINFO)
        if user32.GetMonitorInfoW(hmon, ctypes.byref(mi)):
            r = mi.rcWork
            return (r.left, r.top, r.right, r.bottom)
    except Exception:
        pass
    return None


def get_window_rect(hwnd, use_dwm=True):
    rect = wintypes.RECT()
    res = None
    if use_dwm and dwmapi is not None:
        try:
            hr = dwmapi.DwmGetWindowAttribute(
                wintypes.HWND(hwnd),
                wintypes.DWORD(DWMWA_EXTENDED_FRAME_BOUNDS),
                ctypes.byref(rect),
                ctypes.sizeof(rect),
            )
            if hr == 0 and (rect.right - rect.left) > 0 and (rect.bottom - rect.top) > 0:
                res = (rect.left, rect.top, rect.right, rect.bottom)
        except Exception:
            pass
    if res is None and user32.GetWindowRect(hwnd, ctypes.byref(rect)):
        res = (rect.left, rect.top, rect.right, rect.bottom)
    # When a Chromium/Electron window is maximized, Windows extends its frame ~8-11px past monitor edges
    if res is not None and use_dwm and user32.IsZoomed(hwnd):
        work = get_monitor_work_area(hwnd)
        if work:
            res = (
                max(res[0], work[0]),
                max(res[1], work[1]),
                min(res[2], work[2]),
                min(res[3], work[3]),
            )
    return res


def get_ancestor_pids(start_pid=None, max_depth=12):
    """Walk parent PIDs using Toolhelp32 snapshot."""
    if start_pid is None:
        start_pid = os.getpid()
    parent_map = {}
    snap = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if snap == wintypes.HANDLE(-1).value or not snap:
        return []
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        if kernel32.Process32FirstW(snap, ctypes.byref(entry)):
            while True:
                parent_map[int(entry.th32ProcessID)] = int(entry.th32ParentProcessID)
                if not kernel32.Process32NextW(snap, ctypes.byref(entry)):
                    break
    finally:
        kernel32.CloseHandle(snap)

    chain = []
    cur = int(start_pid)
    seen = set()
    for _ in range(max_depth):
        if cur in seen or cur <= 0:
            break
        seen.add(cur)
        chain.append(cur)
        cur = parent_map.get(cur, 0)
    return chain


def list_visible_windows():
    """Return list of dicts for visible top-level windows."""
    results = []

    def cb(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        rect = get_window_rect(hwnd, use_dwm=False)
        if not rect:
            return True
        w = rect[2] - rect[0]
        h = rect[3] - rect[1]
        iconic = bool(user32.IsIconic(hwnd))
        if (w < 120 or h < 80) and not iconic:
            return True
        pid = get_window_pid(hwnd)
        exe_path = get_process_image_path(pid)
        exe_name = os.path.basename(exe_path).lower() if exe_path else ""
        if iconic and "antigravity" not in exe_name:
            return True
        results.append({
            "hwnd": int(hwnd),
            "pid": pid,
            "exe": exe_name,
            "exePath": exe_path,
            "className": get_window_class(hwnd),
            "title": get_window_text(hwnd),
            "rect": rect,
            "width": w,
            "height": h,
            "iconic": iconic,
        })
        return True

    user32.EnumWindows(ENUM_WINDOWS_PROC(cb), 0)
    return results


def find_antigravity_hwnd():
    """Locate the Antigravity App main top-level window HWND."""
    windows = list_visible_windows()
    fg_hwnd = int(user32.GetForegroundWindow() or 0)
    ancestors = set(get_ancestor_pids())
    excluded_exes = {
        "explorer.exe", "chrome.exe", "msedge.exe", "firefox.exe",
        "brave.exe", "opera.exe", "cmd.exe", "powershell.exe", "pwsh.exe",
        "windowsterminal.exe", "wps.exe", "et.exe", "wpp.exe",
    }
    excluded_classes = {"Progman", "WorkerW", "Shell_TrayWnd"}

    candidates = []
    for w in windows:
        iconic = bool(w.get("iconic"))
        if not iconic and (w["width"] < 500 or w["height"] < 350):
            continue
        exe = w["exe"]
        cls = w["className"]
        if exe in excluded_exes or cls in excluded_classes:
            continue
        title_l = w["title"].lower()

        score = 0
        # Executable name contains antigravity (highest confidence)
        if "antigravity" in exe:
            score += 200
            if cls.startswith("Chrome_WidgetWin"):
                score += 40
        # Ancestor process owns this window (excluding shell/explorer)
        if w["pid"] in ancestors and cls.startswith("Chrome_WidgetWin"):
            score += 100
        # Electron / Chromium window class with Antigravity title
        if cls.startswith("Chrome_WidgetWin") and "antigravity" in title_l:
            score += 60
        if score <= 0:
            continue

        if iconic:
            score -= 100
        if w["hwnd"] == fg_hwnd:
            score += 20
        score += min(20, (w["width"] * w["height"]) // 200000)
        candidates.append((score, w))

    if not candidates:
        return None
    candidates.sort(key=lambda x: x[0], reverse=True)
    return candidates[0][1]


# ---------------------------------------------------------------------------
# WPS (Priority 1) & Microsoft Office (Fallback) Detection
# ---------------------------------------------------------------------------
WPS_EXE_NAMES = {"wps.exe", "et.exe", "wpp.exe", "wpsoffice.exe", "ksolaunch.exe"}
OFFICE_EXE_NAMES = {"winword.exe", "excel.exe", "powerpnt.exe"}

EXT_TO_APP = {
    ".doc": "word", ".docx": "word", ".rtf": "word", ".odt": "word", ".wps": "word", ".dotx": "word", ".dot": "word",
    ".xls": "excel", ".xlsx": "excel", ".xlsm": "excel", ".xlsb": "excel", ".ods": "excel", ".et": "excel", ".csv": "excel", ".tsv": "excel",
    ".ppt": "ppt", ".pptx": "ppt", ".ppsx": "ppt", ".pps": "ppt", ".dps": "ppt", ".odp": "ppt",
    ".pdf": "pdf", ".ofd": "pdf",
}


def _read_reg_str(root, subkey, value_name=""):
    for access in (winreg.KEY_READ | winreg.KEY_WOW64_64KEY, winreg.KEY_READ | winreg.KEY_WOW64_32KEY):
        try:
            with winreg.OpenKey(root, subkey, 0, access) as k:
                val, _ = winreg.QueryValueEx(k, value_name)
                if isinstance(val, str) and val.strip():
                    return val.strip()
        except OSError:
            pass
    return ""


def _extract_exe_from_cmd(cmd_str):
    if not cmd_str:
        return ""
    m = re.match(r'^\s*"([^"]+\.exe)"', cmd_str, re.IGNORECASE)
    if m and os.path.isfile(m.group(1)):
        return m.group(1)
    m = re.match(r"^\s*([^\s]+\.exe)", cmd_str, re.IGNORECASE)
    if m and os.path.isfile(m.group(1)):
        return m.group(1)
    return ""


def normalize_host_title(title):
    """Strip transient notification prefixes like '(2) ', '• ', '* ' before comparing conversation titles."""
    s = (title or "").strip()
    s = re.sub(r"^(?:\(\d+\)|\[\d+\]|[•●◦\*])\s*", "", s)
    return re.sub(r"\s+", " ", s).strip()


def _build_cmd_from_template(template, file_path):
    """Parse a Windows registry shell\\open\\command template and substitute %1 with file_path."""
    if not template:
        return None
    try:
        tokens = shlex.split(template, posix=False)
    except ValueError:
        return None
    if not tokens:
        return None
    cleaned = []
    replaced = False
    for tok in tokens:
        if len(tok) >= 2 and ((tok[0] == '"' and tok[-1] == '"') or (tok[0] == "'" and tok[-1] == "'")):
            tok = tok[1:-1]
        if tok in ("%1", "%L", "%l", "%*"):
            cleaned.append(file_path)
            replaced = True
        elif "%1" in tok:
            cleaned.append(tok.replace("%1", file_path))
            replaced = True
        else:
            cleaned.append(tok)
    if not cleaned or not os.path.isfile(cleaned[0]):
        return None
    if not replaced:
        cleaned.append(file_path)
    return cleaned


def detect_wps():
    """Detect WPS Office binaries and registry launch templates. Returns dict or None."""
    info = {
        "ksolaunch": "",
        "word": "",
        "excel": "",
        "ppt": "",
        "pdf": "",
        "installRoot": "",
        "cmdTemplates": {},
    }

    # 1. Registry InstallRoot
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        for sub in (
            r"Software\Kingsoft\Office\6.0\Common",
            r"Software\Kingsoft\Office\6.0\wpsoffice\Application Settings",
        ):
            install_root = _read_reg_str(root, sub, "InstallRoot")
            if install_root and os.path.isdir(install_root):
                info["installRoot"] = install_root
                break
        if info["installRoot"]:
            break

    # 2. Registry shell open command (very reliable on WPS 2019 / WPS 365)
    prog_checks = [
        ("word", [r"KWPS.Document.12\shell\open\command", r"KWPS.Document.8\shell\open\command", r"Applications\wps.exe\shell\open\command"]),
        ("excel", [r"KET.Sheet.12\shell\open\command", r"KET.Sheet.8\shell\open\command", r"Applications\et.exe\shell\open\command"]),
        ("ppt", [r"KWPP.Presentation.12\shell\open\command", r"KWPP.Presentation.8\shell\open\command", r"Applications\wpp.exe\shell\open\command"]),
        ("pdf", [r"KWPS.PDF.9\shell\open\command", r"KWPS.PDF.12\shell\open\command", r"KWPS.OFD\shell\open\command"]),
    ]
    for kind, keys in prog_checks:
        for k in keys:
            raw_cmd = _read_reg_str(winreg.HKEY_CLASSES_ROOT, k)
            exe = _extract_exe_from_cmd(raw_cmd)
            if exe:
                info["cmdTemplates"][kind] = raw_cmd
                if os.path.basename(exe).lower() == "ksolaunch.exe":
                    info["ksolaunch"] = info["ksolaunch"] or exe
                else:
                    info[kind] = info[kind] or exe
                break

    # 3. Standard directories
    local_app = os.environ.get("LOCALAPPDATA", "")
    search_bases = []
    if info["installRoot"]:
        search_bases.append(info["installRoot"])
        search_bases.append(os.path.dirname(info["installRoot"]))
    if local_app:
        search_bases.append(os.path.join(local_app, "Kingsoft", "WPS Office"))
    for pf in (os.environ.get("ProgramFiles", ""), os.environ.get("ProgramFiles(x86)", "")):
        if pf:
            search_bases.append(os.path.join(pf, "Kingsoft", "WPS Office"))

    for base in search_bases:
        if not base or not os.path.isdir(base):
            continue
        kso = os.path.join(base, "ksolaunch.exe")
        if not info["ksolaunch"] and os.path.isfile(kso):
            info["ksolaunch"] = kso
        # Scan versioned subfolders like 12.1.0.xxxx\office6\wps.exe
        candidates = [base, os.path.join(base, "office6")]
        try:
            for entry in sorted(os.listdir(base), reverse=True):
                sub = os.path.join(base, entry)
                if os.path.isdir(sub):
                    candidates.append(os.path.join(sub, "office6"))
                    candidates.append(sub)
        except OSError:
            pass
        for folder in candidates:
            if not os.path.isdir(folder):
                continue
            for kind, fname in (("word", "wps.exe"), ("excel", "et.exe"), ("ppt", "wpp.exe")):
                p = os.path.join(folder, fname)
                if not info[kind] and os.path.isfile(p):
                    info[kind] = p
            kso2 = os.path.join(folder, "ksolaunch.exe")
            if not info["ksolaunch"] and os.path.isfile(kso2):
                info["ksolaunch"] = kso2

    if not info["pdf"] and info["word"]:
        info["pdf"] = info["word"]

    if any(info[k] for k in ("ksolaunch", "word", "excel", "ppt", "pdf")):
        return info
    return None


def detect_office():
    """Detect Microsoft Office binaries. Returns dict or None."""
    info = {"word": "", "excel": "", "ppt": ""}
    mapping = [("word", "WINWORD.EXE"), ("excel", "EXCEL.EXE"), ("ppt", "POWERPNT.EXE")]
    for kind, exe_name in mapping:
        for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
            p = _read_reg_str(root, rf"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}")
            if p and os.path.isfile(p):
                info[kind] = p
                break
        if not info[kind]:
            for pf in (os.environ.get("ProgramFiles", ""), os.environ.get("ProgramFiles(x86)", "")):
                if not pf:
                    continue
                for sub in (
                    r"Microsoft Office\root\Office16",
                    r"Microsoft Office\Office16",
                    r"Microsoft Office\Office15",
                ):
                    p = os.path.join(pf, sub, exe_name)
                    if os.path.isfile(p):
                        info[kind] = p
                        break
                if info[kind]:
                    break
    if any(info.values()):
        return info
    return None


# ---------------------------------------------------------------------------
# Dock Controller
# ---------------------------------------------------------------------------
class DockController:
    def __init__(self, prefs_path=None):
        self.dpi_mode = enable_dpi_awareness()
        self.lock = threading.RLock()
        self.prefs_path = prefs_path

        self.host_hwnd = 0
        self.host_pid = 0
        self.attached_host_title = ""
        self.target_hwnd = 0
        self.target_suite = ""  # "wps" or "office"
        self.target_file = ""

        # Original window state keyed by hwnd (never overwritten on re-dock)
        self.saved_states = {}
        # WPS companion shadow border HWNDs hidden while docked/hidden
        self.hidden_shadow_hwnds = set()

        # Layout parameters reported by side-pane MCP App
        self.pane_w_css = 0.0
        self.pane_h_css = 0.0
        self.top_bar_css = 40.0
        self.dpr = 1.0
        self.fallback_ratio = 0.46

        # User-tunable fine margins (CSS px)
        self.margin_right_css = 2.0
        self.margin_bottom_css = 2.0
        self.margin_top_extra_css = 0.0
        self._load_prefs()

        # Visibility & heartbeat state
        self.desired_visible = False
        self.currently_shown = False
        self.last_heartbeat = 0.0
        self.heartbeat_timeout_sec = 0.75
        self.fast_heartbeat_timeout_sec = 0.28
        self.last_header_click_ts = 0.0
        self.host_moving = False
        self.last_host_rect = None
        self.last_synced_rect = None

        # Background threads
        self._stop_event = threading.Event()
        self._hook_thread = None
        self._hook_thread_id = 0
        self._hook_handles = []
        self._hook_cb_ref = None
        self._watchdog_thread = threading.Thread(target=self._watchdog_loop, daemon=True)
        self._watchdog_thread.start()

    def _load_prefs(self):
        if not self.prefs_path or not os.path.isfile(self.prefs_path):
            return
        try:
            with open(self.prefs_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            self.margin_right_css = float(data.get("marginRightCss", self.margin_right_css))
            self.margin_bottom_css = float(data.get("marginBottomCss", self.margin_bottom_css))
            self.margin_top_extra_css = float(data.get("marginTopExtraCss", self.margin_top_extra_css))
        except Exception:
            pass

    def _save_prefs(self):
        if not self.prefs_path:
            return
        try:
            os.makedirs(os.path.dirname(self.prefs_path), exist_ok=True)
            with open(self.prefs_path, "w", encoding="utf-8") as f:
                json.dump({
                    "marginRightCss": self.margin_right_css,
                    "marginBottomCss": self.margin_bottom_css,
                    "marginTopExtraCss": self.margin_top_extra_css,
                }, f, indent=2)
        except Exception:
            pass

    def probe(self):
        wps = detect_wps()
        office = detect_office()
        host = find_antigravity_hwnd()
        return {
            "ok": True,
            "dpiMode": self.dpi_mode,
            "wps": wps,
            "office": office,
            "preferredSuite": "wps" if wps else ("office" if office else "none"),
            "hostWindow": host,
            "docked": self.get_status(),
        }

    def get_status(self):
        with self.lock:
            target_alive = bool(self.target_hwnd and user32.IsWindow(self.target_hwnd))
            host_alive = bool(self.host_hwnd and user32.IsWindow(self.host_hwnd))
            return {
                "attached": target_alive,
                "suite": self.target_suite if target_alive else "",
                "filePath": self.target_file if target_alive else "",
                "targetHwnd": self.target_hwnd if target_alive else 0,
                "targetTitle": get_window_text(self.target_hwnd) if target_alive else "",
                "hostHwnd": self.host_hwnd if host_alive else 0,
                "hostTitle": get_window_text(self.host_hwnd) if host_alive else "",
                "visible": self.currently_shown and target_alive,
                "desiredVisible": self.desired_visible,
                "margins": {
                    "right": self.margin_right_css,
                    "bottom": self.margin_bottom_css,
                    "topExtra": self.margin_top_extra_css,
                },
                "lastRect": self.last_synced_rect,
            }

    def _ensure_host_locked(self, force_refresh=False):
        if not force_refresh and self.host_hwnd and user32.IsWindow(self.host_hwnd):
            return True
        host = find_antigravity_hwnd()
        if not host:
            return False
        new_hwnd = host["hwnd"]
        new_pid = host["pid"]
        changed = (new_hwnd != self.host_hwnd or new_pid != self.host_pid)
        self.host_hwnd = new_hwnd
        self.host_pid = new_pid
        if changed:
            self._restart_event_hook()
        return True

    def _restart_event_hook(self):
        # Stop existing hook thread
        if self._hook_thread_id:
            try:
                user32.PostThreadMessageW(self._hook_thread_id, WM_QUIT, 0, 0)
            except Exception:
                pass
            self._hook_thread_id = 0
        if not self.host_pid:
            return

        pid_to_watch = self.host_pid
        hwnd_to_watch = self.host_hwnd

        def hook_worker():
            self._hook_thread_id = kernel32.GetCurrentThreadId()

            def callback(_h_hook, event, hwnd, id_object, _id_child, _thread, _time):
                if hwnd != hwnd_to_watch:
                    return
                if event in (EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_NAMECHANGE) and id_object != OBJID_WINDOW:
                    return
                if event == EVENT_OBJECT_NAMECHANGE:
                    # Antigravity window title changes immediately when switching conversations -> instant hide!
                    with self.lock:
                        if self.currently_shown and self.attached_host_title:
                            new_title = normalize_host_title(get_window_text(hwnd_to_watch))
                            if new_title and new_title != self.attached_host_title:
                                self.desired_visible = False
                                self._apply_hide_locked()
                    return
                if event == EVENT_SYSTEM_MOVESIZESTART:
                    with self.lock:
                        self.host_moving = True
                        if self.currently_shown:
                            self._apply_hide_locked()
                    return
                if event == EVENT_SYSTEM_MOVESIZEEND:
                    with self.lock:
                        self.host_moving = False
                        if self.desired_visible and self.target_hwnd and user32.IsWindow(self.target_hwnd):
                            if not user32.IsIconic(self.host_hwnd):
                                self.last_heartbeat = time.time()
                                self._sync_position_locked(show=True, async_pos=False)
                    return
                if event == EVENT_SYSTEM_MINIMIZESTART:
                    with self.lock:
                        self.host_moving = False
                        self._apply_hide_locked()
                elif event in (EVENT_OBJECT_LOCATIONCHANGE, EVENT_SYSTEM_MINIMIZEEND):
                    with self.lock:
                        # Route B: while dragging/resizing host window (LBUTTON down + move), hide cleanly until drop
                        if event == EVENT_OBJECT_LOCATIONCHANGE and (user32.GetAsyncKeyState(VK_LBUTTON) & 0x8000):
                            cur_r = get_window_rect(self.host_hwnd, use_dwm=True)
                            if cur_r and self.last_host_rect and cur_r != self.last_host_rect:
                                self.host_moving = True
                                if self.currently_shown:
                                    self._apply_hide_locked()
                                return
                        if self.host_moving:
                            return
                        hb_fresh = (
                            self.last_heartbeat > 0 and (time.time() - self.last_heartbeat) <= self.heartbeat_timeout_sec
                        )
                        if self.desired_visible and hb_fresh and self.target_hwnd and user32.IsWindow(self.target_hwnd):
                            if not user32.IsIconic(self.host_hwnd):
                                self._sync_position_locked(show=True, async_pos=True)
                        elif not hb_fresh and self.desired_visible:
                            self.desired_visible = False
                            self._apply_hide_locked()

            cb = WINEVENTPROC(callback)
            self._hook_cb_ref = cb
            h1 = user32.SetWinEventHook(
                EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_NAMECHANGE,
                None, cb, pid_to_watch, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            )
            h2 = user32.SetWinEventHook(
                EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND,
                None, cb, pid_to_watch, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            )
            h3 = user32.SetWinEventHook(
                EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND,
                None, cb, pid_to_watch, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            )
            msg = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
            if h1:
                user32.UnhookWinEvent(h1)
            if h2:
                user32.UnhookWinEvent(h2)
            if h3:
                user32.UnhookWinEvent(h3)

        self._hook_thread = threading.Thread(target=hook_worker, daemon=True)
        self._hook_thread.start()

    def _compute_target_rect_locked(self):
        if not self.host_hwnd or not user32.IsWindow(self.host_hwnd):
            return None
        host_rect = get_window_rect(self.host_hwnd, use_dwm=True)
        if not host_rect:
            return None
        self.last_host_rect = host_rect
        hl, ht, hr, hb = host_rect
        hw = hr - hl
        hh = hb - ht
        if hw < 300 or hh < 200:
            return None

        scale = self.dpr if self.dpr and self.dpr >= 0.75 else get_window_dpi_scale(self.host_hwnd)
        mr = int(round(self.margin_right_css * scale))
        mb = int(round(self.margin_bottom_css * scale))
        top_extra = int(round(self.margin_top_extra_css * scale))

        if self.pane_w_css >= 180 and self.pane_h_css >= 160:
            embed_w = int(round(self.pane_w_css * scale))
            embed_h = int(round(max(100.0, self.pane_h_css - self.top_bar_css - self.margin_top_extra_css) * scale))
            # Clamp inside host window so it never spills outside
            max_w = max(240, hw - int(round(40 * scale)))
            max_h = max(160, hh - int(round(72 * scale)))
            embed_w = min(embed_w, max_w)
            embed_h = min(embed_h, max_h)
            x = hr - mr - embed_w
            y = hb - mb - embed_h
            # Keep below host title bar
            min_y = ht + int(round((38 + self.top_bar_css) * scale)) + top_extra
            if y < min_y:
                diff = min_y - y
                y = min_y
                embed_h = max(120, embed_h - diff)
        else:
            # Fallback before frontend reports ResizeObserver bounds
            embed_w = int(round(hw * self.fallback_ratio))
            top_offset = int(round((78 + self.top_bar_css) * scale)) + top_extra
            x = hr - mr - embed_w
            y = ht + top_offset
            embed_h = max(160, hb - mb - y)

        # Final invariant: never allow docked window to spill below host bottom or past host right
        if y + embed_h > hb - mb:
            y = max(ht, hb - mb - embed_h)
            if y + embed_h > hb - mb:
                embed_h = max(120, hb - mb - y)
        if x + embed_w > hr - mr:
            x = max(hl, hr - mr - embed_w)

        return (x, y, embed_w, embed_h)

    def _find_shadow_companions(self, target_hwnd):
        """Find WPS drop-shadow/border companion HWNDs (e.g. KLiteMainWindowShadowBorder) owned by target_hwnd."""
        if not target_hwnd:
            return []
        target_pid = get_window_pid(target_hwnd)
        found = []

        def cb(hwnd, _lparam):
            if int(hwnd) == int(target_hwnd):
                return True
            owner = int(GetWindowLongPtrW(hwnd, GWLP_HWNDPARENT))
            if owner == int(target_hwnd):
                cls = get_window_class(hwnd).lower()
                if "shadow" in cls or "border" in cls:
                    found.append(int(hwnd))
                    return True
            if target_pid and get_window_pid(hwnd) == target_pid:
                cls = get_window_class(hwnd).lower()
                if "klitemainwindowshadowborder" in cls or ("shadow" in cls and "border" in cls):
                    found.append(int(hwnd))
            return True

        user32.EnumWindows(ENUM_WINDOWS_PROC(cb), 0)
        return found

    def _hide_shadow_companions_locked(self, target_hwnd=None, cached_only=False):
        hwnd = target_hwnd or self.target_hwnd
        if not hwnd:
            return
        targets = list(self.hidden_shadow_hwnds) if cached_only else self._find_shadow_companions(hwnd)
        for sh in targets:
            if user32.IsWindow(sh):
                if user32.IsWindowVisible(sh):
                    user32.ShowWindow(sh, SW_HIDE)
                self.hidden_shadow_hwnds.add(sh)
            else:
                self.hidden_shadow_hwnds.discard(sh)

    def _restore_shadow_companions_locked(self, target_hwnd=None):
        hwnd = target_hwnd or self.target_hwnd
        to_restore = set(self.hidden_shadow_hwnds)
        if hwnd:
            to_restore.update(self._find_shadow_companions(hwnd))
        for sh in list(to_restore):
            if user32.IsWindow(sh):
                user32.ShowWindow(sh, SW_SHOWNOACTIVATE)
            self.hidden_shadow_hwnds.discard(sh)

    def _apply_borderless_and_owner_locked(self, hwnd, suite="wps"):
        if hwnd not in self.saved_states:
            orig_style = GetWindowLongPtrW(hwnd, GWL_STYLE)
            orig_exstyle = GetWindowLongPtrW(hwnd, GWL_EXSTYLE)
            orig_owner = GetWindowLongPtrW(hwnd, GWLP_HWNDPARENT)
            orig_rect = get_window_rect(hwnd, use_dwm=False)
            self.saved_states[hwnd] = {
                "style": int(orig_style),
                "exstyle": int(orig_exstyle),
                "owner": int(orig_owner),
                "rect": orig_rect,
                "wasMaximized": bool(user32.IsZoomed(hwnd)),
            }

        if user32.IsZoomed(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
            time.sleep(0.08)

        # IMPORTANT: Modern WPS (Qt5/DWM custom chrome) already has no standard Windows titlebar.
        # Stripping WS_CAPTION/WS_THICKFRAME from WPS breaks its WM_NCCALCSIZE & DWM ribbon repaint
        # (causing transparent/unpainted ribbon areas!). Only strip standard borders for Microsoft Office.
        if suite != "wps":
            cur_style = int(GetWindowLongPtrW(hwnd, GWL_STYLE))
            strip_mask = (
                WS_CAPTION | WS_THICKFRAME | WS_BORDER | WS_DLGFRAME
                | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU
            )
            new_style = (cur_style & ~strip_mask) | WS_VISIBLE
            SetWindowLongPtrW(hwnd, GWL_STYLE, LONG_PTR(new_style))

        SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, LONG_PTR(self.host_hwnd))
        if suite == "wps":
            self._hide_shadow_companions_locked(hwnd)

    def _force_repaint_locked(self, hwnd):
        if hwnd and user32.IsWindow(hwnd):
            try:
                user32.RedrawWindow(
                    hwnd, None, None,
                    RDW_INVALIDATE | RDW_ERASE | RDW_FRAME | RDW_ALLCHILDREN | RDW_UPDATENOW,
                )
            except Exception:
                pass

    def _sync_position_locked(self, show=True, frame_changed=False, async_pos=False, bring_front=False):
        if not self.target_hwnd or not user32.IsWindow(self.target_hwnd):
            self.currently_shown = False
            return False
        if not self.host_hwnd or not user32.IsWindow(self.host_hwnd):
            return False
        if user32.IsIconic(self.host_hwnd) or not user32.IsWindowVisible(self.host_hwnd):
            self._apply_hide_locked()
            return False

        rect = self._compute_target_rect_locked()
        if not rect:
            return False
        x, y, w, h = rect
        if w < 160 or h < 120:
            self._apply_hide_locked()
            return False

        was_visible = bool(user32.IsWindowVisible(self.target_hwnd))

        # Keep owner bound in case WPS recreated frame flags
        cur_owner = int(GetWindowLongPtrW(self.target_hwnd, GWLP_HWNDPARENT))
        if cur_owner != self.host_hwnd:
            SetWindowLongPtrW(self.target_hwnd, GWLP_HWNDPARENT, LONG_PTR(self.host_hwnd))

        need_reveal = bool(show and (not was_visible or bring_front))

        flags = 0
        if not bring_front:
            flags |= SWP_NOACTIVATE
        if not need_reveal:
            flags |= SWP_NOZORDER
        if async_pos and was_visible and not frame_changed and not need_reveal:
            # Non-blocking during interactive side-pane drag so WPS repaint never stalls resize tracking
            flags |= SWP_ASYNCWINDOWPOS
        if frame_changed:
            flags |= SWP_FRAMECHANGED
        if show:
            flags |= SWP_SHOWWINDOW

        if need_reveal and not was_visible:
            user32.ShowWindow(self.target_hwnd, SW_SHOW if bring_front else SW_SHOWNOACTIVATE)

        ok = bool(user32.SetWindowPos(self.target_hwnd, HWND_TOP, x, y, w, h, flags))

        if need_reveal:
            # Force Qt/WPS GPU surface to repaint immediately (fixes blank/transparent window after SW_HIDE)
            self._force_repaint_locked(self.target_hwnd)

        # Keep WPS drop-shadow border hidden while docked so no shadow line bleeds over Antigravity
        if self.target_suite == "wps":
            self._hide_shadow_companions_locked(self.target_hwnd, cached_only=bool(async_pos and not need_reveal))

        self.last_synced_rect = [x, y, w, h]
        self.currently_shown = bool(show)
        return ok

    def _apply_hide_locked(self):
        if self.target_hwnd and user32.IsWindow(self.target_hwnd):
            self._hide_shadow_companions_locked(self.target_hwnd)
            if user32.IsWindowVisible(self.target_hwnd):
                user32.ShowWindow(self.target_hwnd, SW_HIDE)
            # Re-sweep shadow companions right after hiding main window in case WPS showed/touched it
            self._hide_shadow_companions_locked(self.target_hwnd)
        self.currently_shown = False

    def _launch_and_find_window(self, file_path, prefer="wps"):
        """Launch document in WPS (priority) or Office (fallback) and wait for its HWND."""
        file_path = os.path.abspath(file_path)
        if not os.path.isfile(file_path):
            return None, "", f"文件不存在: {file_path}"

        ext = os.path.splitext(file_path)[1].lower()
        kind = EXT_TO_APP.get(ext, "word")
        file_name = os.path.basename(file_path)
        file_stem = os.path.splitext(file_name)[0].lower()

        wps = detect_wps()
        office = detect_office()

        order = ["wps", "office"] if prefer != "office" else ["office", "wps"]
        chosen_suite = ""
        cmd = None
        target_exes = set()

        for suite in order:
            if suite == "wps" and wps:
                # Prefer dynamic registry launch template so future WPS versions auto-adapt
                tmpl_cmd = _build_cmd_from_template((wps.get("cmdTemplates") or {}).get(kind, ""), file_path)
                if tmpl_cmd:
                    chosen_suite = "wps"
                    cmd = tmpl_cmd
                    target_exes = WPS_EXE_NAMES
                    break
                exe = wps.get(kind) or wps.get("ksolaunch") or wps.get("word")
                if exe and os.path.isfile(exe):
                    chosen_suite = "wps"
                    exe_base = os.path.basename(exe).lower()
                    flag_map = {"word": "/wps", "excel": "/et", "ppt": "/wpp", "pdf": "/pdf"}
                    if exe_base == "wps.exe":
                        cmd = [exe, "/prometheus", flag_map.get(kind, "/wps"), file_path]
                    elif exe_base == "ksolaunch.exe":
                        cmd = [exe, flag_map.get(kind, "/wps"), file_path]
                    else:
                        cmd = [exe, file_path]
                    target_exes = WPS_EXE_NAMES
                    break
            elif suite == "office" and office:
                exe = office.get(kind)
                if not exe and kind == "pdf":
                    # Microsoft Word can open PDFs as fallback if WPS is unavailable
                    exe = office.get("word")
                if exe and os.path.isfile(exe):
                    chosen_suite = "office"
                    if kind in ("word", "excel", "pdf"):
                        cmd = [exe, "/x", file_path]
                    else:
                        cmd = [exe, file_path]
                    target_exes = OFFICE_EXE_NAMES
                    break

        if not cmd:
            return None, "", "未在本机检测到 WPS Office 或 Microsoft Office。"

        # Fast path: if this exact file is ALREADY open in our alive (possibly hidden) docked window, reuse instantly!
        if (
            self.target_hwnd
            and user32.IsWindow(self.target_hwnd)
            and self.target_suite == chosen_suite
            and (
                (self.target_file and os.path.abspath(self.target_file).lower() == file_path.lower())
                or (file_stem and file_stem in get_window_text(self.target_hwnd).lower())
            )
        ):
            return self.target_hwnd, chosen_suite, ""

        before_windows = {w["hwnd"]: w for w in list_visible_windows() if w["exe"] in target_exes}

        # Check if the file is ALREADY open in an existing window
        for hwnd, w in before_windows.items():
            if file_stem and file_stem in w["title"].lower() and w["width"] >= 400 and w["height"] >= 300:
                return hwnd, chosen_suite, ""

        # If we already have a docked WPS window alive, launching via WPS will open a new tab inside it
        existing_docked_wps = (
            chosen_suite == "wps"
            and self.target_suite == "wps"
            and self.target_hwnd
            and user32.IsWindow(self.target_hwnd)
        )

        try:
            subprocess.Popen(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                close_fds=True,
            )
        except Exception as e:
            return None, chosen_suite, f"启动 {chosen_suite.upper()} 失败: {e}"

        deadline = time.time() + 18.0
        fallback_new_hwnd = None
        fallback_changed_hwnd = None

        while time.time() < deadline:
            time.sleep(0.18)
            now_windows = [w for w in list_visible_windows() if w["exe"] in target_exes]
            for w in now_windows:
                if w["width"] < 380 or w["height"] < 260:
                    continue
                exstyle = int(GetWindowLongPtrW(w["hwnd"], GWL_EXSTYLE))
                if exstyle & WS_EX_TOOLWINDOW:
                    continue
                title_l = w["title"].lower()
                is_new = w["hwnd"] not in before_windows
                title_changed = (not is_new) and (w["title"] != before_windows[w["hwnd"]]["title"])

                # Best match: title contains filename stem
                if file_stem and file_stem in title_l:
                    time.sleep(0.25)
                    return w["hwnd"], chosen_suite, ""

                if is_new and fallback_new_hwnd is None:
                    fallback_new_hwnd = w["hwnd"]
                if title_changed and fallback_changed_hwnd is None:
                    fallback_changed_hwnd = w["hwnd"]

            # If we already had a docked WPS window and waited >2.5s, WPS likely opened a tab in it
            if existing_docked_wps and (deadline - time.time()) < 15.0:
                if user32.IsWindow(self.target_hwnd):
                    return self.target_hwnd, "wps", ""

        chosen_hwnd = fallback_new_hwnd or fallback_changed_hwnd
        if not chosen_hwnd and existing_docked_wps and user32.IsWindow(self.target_hwnd):
            chosen_hwnd = self.target_hwnd
        if not chosen_hwnd:
            # Last resort: pick the largest visible WPS window
            now_windows = [
                w for w in list_visible_windows()
                if w["exe"] in target_exes and w["width"] >= 400 and w["height"] >= 300
            ]
            if now_windows:
                now_windows.sort(key=lambda w: w["width"] * w["height"], reverse=True)
                chosen_hwnd = now_windows[0]["hwnd"]

        if not chosen_hwnd:
            return None, chosen_suite, f"已启动 {chosen_suite.upper()}，但在超时内未捕获到文档窗口句柄（请确认 WPS 未以管理员身份单独运行）。"
        return chosen_hwnd, chosen_suite, ""

    def attach_file(self, file_path, pane_w_css=None, pane_h_css=None, top_bar_css=40, dpr=1.0, prefer="wps"):
        with self.lock:
            # If caller explicitly reports a hidden/collapsed iframe (width or height < 120),
            # never flash WPS over an inactive sibling tab!
            if pane_w_css is not None and pane_h_css is not None:
                pw = float(pane_w_css)
                ph = float(pane_h_css)
                if pw < 140 or ph < 120:
                    self.desired_visible = False
                    self._apply_hide_locked()
                    return {"ok": False, "deferred": True, "error": "侧边栏当前处于非激活状态，已延迟加载。", "status": self.get_status()}
                self.pane_w_css = pw
                self.pane_h_css = ph
            if top_bar_css is not None:
                self.top_bar_css = float(top_bar_css)
            if dpr:
                self.dpr = float(dpr)
            self.last_heartbeat = time.time()

            if not self._ensure_host_locked(force_refresh=True):
                return {"ok": False, "error": "未找到 Antigravity App 主窗口句柄，请确认 Antigravity 窗口未最小化。"}

        # Launch outside lock so heartbeats/status don't block
        hwnd, suite, err = self._launch_and_find_window(file_path, prefer=prefer)
        if not hwnd:
            return {"ok": False, "error": err, "suite": suite}

        with self.lock:
            # If switching from a different HWND, restore the previous one first
            if self.target_hwnd and self.target_hwnd != hwnd and user32.IsWindow(self.target_hwnd):
                self._restore_hwnd_locked(self.target_hwnd)

            self.target_hwnd = hwnd
            self.target_suite = suite
            self.target_file = os.path.abspath(file_path)
            self.desired_visible = True
            self.last_heartbeat = time.time()

            self._ensure_host_locked()
            self.attached_host_title = normalize_host_title(get_window_text(self.host_hwnd))
            self._apply_borderless_and_owner_locked(hwnd, suite=suite)
            ok = self._sync_position_locked(show=True, frame_changed=(suite != "wps"), bring_front=True)
            return {
                "ok": ok,
                "suite": suite,
                "filePath": self.target_file,
                "status": self.get_status(),
                "error": "" if ok else "SetWindowPos 失败（请检查 WPS 与 Antigravity 是否同为普通用户权限）。",
            }

    def sync_bounds(self, pane_w_css=None, pane_h_css=None, top_bar_css=None, dpr=None, visible=True, fast=False):
        with self.lock:
            if pane_w_css is not None and float(pane_w_css) >= 0:
                self.pane_w_css = float(pane_w_css)
            if pane_h_css is not None and float(pane_h_css) >= 0:
                self.pane_h_css = float(pane_h_css)
            if top_bar_css is not None:
                self.top_bar_css = float(top_bar_css)
            if dpr is not None and float(dpr) > 0:
                self.dpr = float(dpr)

            if visible and self.pane_w_css >= 140 and self.pane_h_css >= 120:
                self.last_heartbeat = time.time()
                self.desired_visible = True
                if self.host_moving:
                    return {"ok": True, "fast": bool(fast), "attached": bool(self.target_hwnd), "visible": False}
                if self.target_hwnd and user32.IsWindow(self.target_hwnd):
                    self._ensure_host_locked()
                    if not fast:
                        cur_title = normalize_host_title(get_window_text(self.host_hwnd))
                        if cur_title:
                            self.attached_host_title = cur_title
                    self._sync_position_locked(show=True, async_pos=bool(fast))
            else:
                self.desired_visible = False
                self._apply_hide_locked()
            if fast:
                alive = bool(self.target_hwnd and user32.IsWindow(self.target_hwnd))
                return {"ok": True, "fast": True, "attached": alive, "visible": self.currently_shown and alive}
            return {"ok": True, "status": self.get_status()}

    def set_margins(self, right=None, bottom=None, top_extra=None):
        with self.lock:
            if right is not None:
                self.margin_right_css = max(-40.0, min(120.0, float(right)))
            if bottom is not None:
                self.margin_bottom_css = max(-40.0, min(120.0, float(bottom)))
            if top_extra is not None:
                self.margin_top_extra_css = max(-40.0, min(120.0, float(top_extra)))
            self._save_prefs()
            if self.desired_visible and self.target_hwnd and user32.IsWindow(self.target_hwnd):
                self._sync_position_locked(show=True)
            return {"ok": True, "status": self.get_status()}

    def set_visibility(self, visible):
        with self.lock:
            self.desired_visible = bool(visible)
            if self.desired_visible:
                self.last_heartbeat = time.time()
                if self.target_hwnd and user32.IsWindow(self.target_hwnd):
                    self._ensure_host_locked()
                    self._sync_position_locked(show=True)
            else:
                self._apply_hide_locked()
            return {"ok": True, "status": self.get_status()}

    def refresh_dock(self):
        with self.lock:
            self._ensure_host_locked(force_refresh=True)
            self.last_heartbeat = time.time()
            if self.target_hwnd and user32.IsWindow(self.target_hwnd):
                self.desired_visible = True
                self._apply_borderless_and_owner_locked(self.target_hwnd, suite=self.target_suite)
                self._sync_position_locked(show=True, frame_changed=(self.target_suite != "wps"), bring_front=True)
                return {"ok": True, "status": self.get_status()}
            return {"ok": False, "error": "当前没有已吸附的窗口。", "status": self.get_status()}

    def _restore_hwnd_locked(self, hwnd):
        if not hwnd or not user32.IsWindow(hwnd):
            self.saved_states.pop(hwnd, None)
            return False
        state = self.saved_states.pop(hwnd, None)
        if state:
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, LONG_PTR(state["owner"]))
            SetWindowLongPtrW(hwnd, GWL_STYLE, LONG_PTR(state["style"]))
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, LONG_PTR(state["exstyle"]))
            r = state.get("rect")
            if r:
                x, y, r_right, r_bottom = r
                w = max(600, r_right - x)
                h = max(400, r_bottom - y)
                user32.SetWindowPos(
                    hwnd, HWND_NOTOPMOST, x, y, w, h,
                    SWP_FRAMECHANGED | SWP_SHOWWINDOW,
                )
            else:
                user32.SetWindowPos(
                    hwnd, HWND_NOTOPMOST, 120, 80, 1080, 760,
                    SWP_FRAMECHANGED | SWP_SHOWWINDOW,
                )
            if state.get("wasMaximized"):
                user32.ShowWindow(hwnd, SW_SHOW)
            else:
                user32.ShowWindow(hwnd, SW_SHOWNORMAL)
        else:
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, LONG_PTR(0))
            cur_style = int(GetWindowLongPtrW(hwnd, GWL_STYLE))
            restore_bits = WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU
            SetWindowLongPtrW(hwnd, GWL_STYLE, LONG_PTR(cur_style | restore_bits))
            user32.SetWindowPos(
                hwnd, HWND_NOTOPMOST, 120, 80, 1080, 760,
                SWP_FRAMECHANGED | SWP_SHOWWINDOW,
            )
        self._restore_shadow_companions_locked(hwnd)
        return True

    def restore_window(self):
        with self.lock:
            hwnd = self.target_hwnd
            ok = self._restore_hwnd_locked(hwnd)
            self.target_hwnd = 0
            self.target_suite = ""
            self.desired_visible = False
            self.currently_shown = False
            return {"ok": ok, "status": self.get_status()}

    def close_window(self, force_close=False):
        """Restore borders; optionally send WM_CLOSE (safe for Office; for WPS only if force_close)."""
        with self.lock:
            hwnd = self.target_hwnd
            suite = self.target_suite
            if not hwnd or not user32.IsWindow(hwnd):
                self.target_hwnd = 0
                self.currently_shown = False
                return {"ok": True, "status": self.get_status()}
            self._restore_hwnd_locked(hwnd)
            self.target_hwnd = 0
            self.target_suite = ""
            self.desired_visible = False
            self.currently_shown = False
            # For Office isolated instance or explicit force_close, send WM_CLOSE (WPS will still prompt if unsaved)
            if force_close or suite == "office":
                user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
            return {"ok": True, "closed": bool(force_close or suite == "office"), "status": self.get_status()}

    def restore_all(self):
        with self.lock:
            for hwnd in list(self.saved_states.keys()):
                try:
                    self._restore_hwnd_locked(hwnd)
                except Exception:
                    pass
            self.target_hwnd = 0
            self.currently_shown = False
            self.desired_visible = False

    def shutdown(self):
        self._stop_event.set()
        self.restore_all()
        if self._hook_thread_id:
            try:
                user32.PostThreadMessageW(self._hook_thread_id, WM_QUIT, 0, 0)
            except Exception:
                pass

    def _watchdog_loop(self):
        while not self._stop_event.wait(0.05):
            with self.lock:
                if not self.target_hwnd:
                    continue
                # 1. Target window closed by user
                if not user32.IsWindow(self.target_hwnd):
                    self.saved_states.pop(self.target_hwnd, None)
                    self.target_hwnd = 0
                    self.currently_shown = False
                    self.desired_visible = False
                    continue

                # 2. Host Antigravity window vanished -> auto-restore borders!
                if self.host_hwnd and not user32.IsWindow(self.host_hwnd):
                    self._restore_hwnd_locked(self.target_hwnd)
                    self.target_hwnd = 0
                    self.currently_shown = False
                    self.desired_visible = False
                    continue

                # 3. Host minimized or hidden -> hide docked window
                if self.host_hwnd and (user32.IsIconic(self.host_hwnd) or not user32.IsWindowVisible(self.host_hwnd)):
                    if self.currently_shown:
                        self._apply_hide_locked()
                    continue

                # 3b. Conversation switch fallback check (in case NAMECHANGE event was missed)
                if self.currently_shown and self.host_hwnd and self.attached_host_title:
                    cur_title = normalize_host_title(get_window_text(self.host_hwnd))
                    if cur_title and cur_title != self.attached_host_title:
                        self.desired_visible = False
                        self._apply_hide_locked()
                        continue

                # 3c. Lightweight header-click detector (zero global hooks):
                # If user clicks Antigravity's top/tab bar (where close-tab X and collapse-pane live),
                # tighten heartbeat timeout to ~0.28s for 1.2s -> near-instant hide with ZERO false flicker!
                now = time.time()
                if self.currently_shown and self.last_host_rect:
                    if user32.GetAsyncKeyState(VK_LBUTTON) & 0x8000:
                        pt = wintypes.POINT()
                        if user32.GetCursorPos(ctypes.byref(pt)):
                            hl, ht, hr, _hb = self.last_host_rect
                            scale = self.dpr if self.dpr and self.dpr >= 0.75 else 1.0
                            header_bottom = ht + int(round(125 * scale))
                            if hl <= pt.x <= hr and ht <= pt.y <= header_bottom:
                                self.last_header_click_ts = now

                # 3d. Route B: hide WPS cleanly while dragging/resizing Antigravity main window; snap back on drop
                lbtn_down = bool(user32.GetAsyncKeyState(VK_LBUTTON) & 0x8000)
                if not self.host_moving and lbtn_down and self.desired_visible and self.host_hwnd:
                    cur_r = get_window_rect(self.host_hwnd, use_dwm=True)
                    if cur_r and self.last_host_rect and cur_r != self.last_host_rect:
                        self.host_moving = True
                        if self.currently_shown:
                            self._apply_hide_locked()

                if self.host_moving:
                    if not lbtn_down:
                        self.host_moving = False
                        if self.desired_visible and not user32.IsIconic(self.host_hwnd):
                            self.last_heartbeat = now
                            self._sync_position_locked(show=True, async_pos=False)
                    else:
                        if self.currently_shown:
                            self._apply_hide_locked()
                        continue

                # 4. Side-pane heartbeat timeout -> Antigravity closed/switched side pane without teardown
                if self.desired_visible and self.last_heartbeat > 0 and not self.host_moving:
                    in_fast_window = (now - self.last_header_click_ts) <= 1.2
                    effective_timeout = self.fast_heartbeat_timeout_sec if in_fast_window else self.heartbeat_timeout_sec
                    if (now - self.last_heartbeat) > effective_timeout:
                        # CRITICAL: clear desired_visible so dragging/resizing host window never resurrects hidden WPS!
                        self.desired_visible = False
                        self._apply_hide_locked()
                        continue

                # 5. Periodic position drift correction & shadow sweep
                if self.desired_visible and not self.host_moving:
                    cur_host_rect = get_window_rect(self.host_hwnd, use_dwm=True) if self.host_hwnd else None
                    if not self.currently_shown or cur_host_rect != self.last_host_rect:
                        self._sync_position_locked(show=True, async_pos=True)
                    elif self.target_suite == "wps":
                        self._hide_shadow_companions_locked(self.target_hwnd)


# ---------------------------------------------------------------------------
# JSON-lines Worker Entrypoint & CLI Test Mode
# ---------------------------------------------------------------------------
def run_worker(prefs_path=None):
    ctrl = DockController(prefs_path=prefs_path)
    atexit.register(ctrl.shutdown)

    def _sig_handler(_signum, _frame):
        ctrl.shutdown()
        sys.exit(0)

    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            signal.signal(sig, _sig_handler)
        except Exception:
            pass

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            action = req.get("action", "")
            params = req.get("params") or {}

            if action == "probe":
                res = ctrl.probe()
            elif action == "status":
                res = {"ok": True, "status": ctrl.get_status()}
            elif action == "attach":
                res = ctrl.attach_file(
                    file_path=params.get("filePath", ""),
                    pane_w_css=params.get("paneWidthCss"),
                    pane_h_css=params.get("paneHeightCss"),
                    top_bar_css=params.get("topBarCss", 40),
                    dpr=params.get("dpr", 1.0),
                    prefer=params.get("prefer", "wps"),
                )
            elif action == "sync":
                res = ctrl.sync_bounds(
                    pane_w_css=params.get("paneWidthCss"),
                    pane_h_css=params.get("paneHeightCss"),
                    top_bar_css=params.get("topBarCss"),
                    dpr=params.get("dpr"),
                    visible=params.get("visible", True),
                    fast=bool(params.get("fast", False)),
                )
            elif action == "visibility":
                res = ctrl.set_visibility(params.get("visible", True))
            elif action == "margins":
                res = ctrl.set_margins(
                    right=params.get("right"),
                    bottom=params.get("bottom"),
                    top_extra=params.get("topExtra"),
                )
            elif action == "refresh":
                res = ctrl.refresh_dock()
            elif action == "restore":
                res = ctrl.restore_window()
            elif action == "close":
                res = ctrl.close_window(force_close=bool(params.get("forceClose", False)))
            elif action == "shutdown":
                ctrl.shutdown()
                res = {"ok": True}
                sys.stdout.write(json.dumps({"id": req_id, "result": res}, ensure_ascii=False) + "\n")
                sys.stdout.flush()
                break
            else:
                res = {"ok": False, "error": f"Unknown action: {action}"}
        except Exception as exc:
            res = {"ok": False, "error": str(exc)}

        sys.stdout.write(json.dumps({"id": req_id, "result": res}, ensure_ascii=False) + "\n")
        sys.stdout.flush()

    ctrl.shutdown()


def main():
    args = sys.argv[1:]
    prefs_path = None
    for a in args:
        if a.startswith("--prefs="):
            prefs_path = a.split("=", 1)[1]

    if "--probe" in args:
        ctrl = DockController(prefs_path=prefs_path)
        print(json.dumps(ctrl.probe(), ensure_ascii=False, indent=2))
        ctrl.shutdown()
        return

    if "--dock" in args:
        idx = args.index("--dock")
        if idx + 1 >= len(args):
            print("Usage: win_embed.py --dock <filePath> [--seconds=15]", file=sys.stderr)
            sys.exit(2)
        fpath = args[idx + 1]
        secs = 15
        for a in args:
            if a.startswith("--seconds="):
                secs = int(a.split("=", 1)[1])
        ctrl = DockController(prefs_path=prefs_path)
        ctrl.heartbeat_timeout_sec = 3600  # CLI test mode: no iframe heartbeat
        res = ctrl.attach_file(fpath)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        if res.get("ok"):
            print(f"Docked! Holding for {secs}s (Ctrl+C to restore immediately)...", flush=True)
            try:
                time.sleep(secs)
            except KeyboardInterrupt:
                pass
            print("Restoring window...", flush=True)
            ctrl.restore_window()
        ctrl.shutdown()
        return

    run_worker(prefs_path=prefs_path)


if __name__ == "__main__":
    main()
