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
import tempfile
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
gdi32 = ctypes.windll.gdi32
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
WS_MAXIMIZE = 0x01000000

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
EVENT_OBJECT_DESTROY = 0x8001
EVENT_OBJECT_LOCATIONCHANGE = 0x800B
EVENT_OBJECT_NAMECHANGE = 0x800C
OBJID_WINDOW = 0
WINEVENT_OUTOFCONTEXT = 0x0000
WINEVENT_SKIPOWNPROCESS = 0x0002

# Virtual keys
VK_LBUTTON = 0x01
VK_ESCAPE = 0x1B

# GDI screen strip capture (for micro-beacon pane-origin detection)
SRCCOPY = 0x00CC0020
DIB_RGB_COLORS = 0


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD),
        ("biWidth", wintypes.LONG),
        ("biHeight", wintypes.LONG),
        ("biPlanes", wintypes.WORD),
        ("biBitCount", wintypes.WORD),
        ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD),
        ("biXPelsPerMeter", wintypes.LONG),
        ("biYPelsPerMeter", wintypes.LONG),
        ("biClrUsed", wintypes.DWORD),
        ("biClrImportant", wintypes.DWORD),
    ]


class BITMAPINFO(ctypes.Structure):
    _fields_ = [
        ("bmiHeader", BITMAPINFOHEADER),
        ("bmiColors", wintypes.DWORD * 3),
    ]


class WINDOWPLACEMENT(ctypes.Structure):
    _fields_ = [
        ("length", wintypes.UINT),
        ("flags", wintypes.UINT),
        ("showCmd", wintypes.UINT),
        ("ptMinPosition", wintypes.POINT),
        ("ptMaxPosition", wintypes.POINT),
        ("rcNormalPosition", wintypes.RECT),
    ]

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

user32.GetWindowPlacement.argtypes = [wintypes.HWND, ctypes.POINTER(WINDOWPLACEMENT)]
user32.GetWindowPlacement.restype = wintypes.BOOL

user32.SetWindowPlacement.argtypes = [wintypes.HWND, ctypes.POINTER(WINDOWPLACEMENT)]
user32.SetWindowPlacement.restype = wintypes.BOOL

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

user32.GetDC.argtypes = [wintypes.HWND]
user32.GetDC.restype = wintypes.HDC

user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
user32.ReleaseDC.restype = ctypes.c_int

gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
gdi32.CreateCompatibleDC.restype = wintypes.HDC

gdi32.DeleteDC.argtypes = [wintypes.HDC]
gdi32.DeleteDC.restype = wintypes.BOOL

gdi32.CreateCompatibleBitmap.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int]
gdi32.CreateCompatibleBitmap.restype = wintypes.HBITMAP

gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
gdi32.SelectObject.restype = wintypes.HGDIOBJ

gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
gdi32.DeleteObject.restype = wintypes.BOOL

gdi32.BitBlt.argtypes = [
    wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
    wintypes.HDC, ctypes.c_int, ctypes.c_int, wintypes.DWORD,
]
gdi32.BitBlt.restype = wintypes.BOOL

gdi32.GetDIBits.argtypes = [
    wintypes.HDC, wintypes.HBITMAP, wintypes.UINT, wintypes.UINT,
    ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT,
]
gdi32.GetDIBits.restype = ctypes.c_int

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


def get_dwm_frame_insets(hwnd):
    """Return (left, top, right, bottom) invisible DWM resize-border insets for a top-level window."""
    if not hwnd or not user32.IsWindow(hwnd):
        return (0, 0, 0, 0)
    wr = get_window_rect(hwnd, use_dwm=False)
    dr = get_window_rect(hwnd, use_dwm=True)
    if not wr or not dr:
        return (0, 0, 0, 0)
    il = max(0, min(24, dr[0] - wr[0]))
    it = max(0, min(24, dr[1] - wr[1]))
    ir = max(0, min(24, wr[2] - dr[2]))
    ib = max(0, min(24, wr[3] - dr[3]))
    return (il, it, ir, ib)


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


def find_topbar_beacon(host_rect, pane_w_css, pane_h_css, scale):
    """
    Locate our iframe's 20x3 CSS px 4-color micro-beacon (#e11d48 | #0ea5e9 | #10b981 | #f59e0b)
    inside a thin horizontal strip of the Antigravity window via pure ctypes GDI BitBlt (~1ms).
    Returns exact physical screen (beacon_x, beacon_y) of the iframe's top-left corner, or None.
    """
    if not host_rect:
        return None
    hl, ht, hr, hb = host_rect
    hw = hr - hl
    hh = hb - ht
    if hw < 300 or hh < 200:
        return None

    sc = float(scale) if scale and scale >= 0.75 else 1.0
    if pane_h_css and pane_h_css >= 140:
        approx_y = hb - int(round(pane_h_css * sc))
        cap_y = max(ht + int(round(20 * sc)), approx_y - int(round(52 * sc)))
        cap_bottom = min(hb, approx_y + int(round(52 * sc)))
    else:
        cap_y = ht + int(round(24 * sc))
        cap_bottom = min(hb, ht + int(round(168 * sc)))

    cap_x = hl
    cap_w = hw
    cap_h = cap_bottom - cap_y
    if cap_w < 60 or cap_h < 12:
        return None

    screen_dc = None
    mem_dc = None
    hbmp = None
    old_obj = None
    try:
        screen_dc = user32.GetDC(None)
        if not screen_dc:
            return None
        mem_dc = gdi32.CreateCompatibleDC(screen_dc)
        if not mem_dc:
            return None
        hbmp = gdi32.CreateCompatibleBitmap(screen_dc, cap_w, cap_h)
        if not hbmp:
            return None
        old_obj = gdi32.SelectObject(mem_dc, hbmp)
        if not gdi32.BitBlt(mem_dc, 0, 0, cap_w, cap_h, screen_dc, cap_x, cap_y, SRCCOPY):
            return None

        bmi = BITMAPINFO()
        bmi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bmi.bmiHeader.biWidth = cap_w
        bmi.bmiHeader.biHeight = -cap_h  # top-down DIB
        bmi.bmiHeader.biPlanes = 1
        bmi.bmiHeader.biBitCount = 32
        bmi.bmiHeader.biCompression = 0  # BI_RGB

        buf = (ctypes.c_ubyte * (cap_w * cap_h * 4))()
        lines = gdi32.GetDIBits(mem_dc, hbmp, 0, cap_h, buf, ctypes.byref(bmi), DIB_RGB_COLORS)
        if lines <= 0:
            return None
        raw = bytes(buf)
    except Exception:
        return None
    finally:
        if mem_dc and old_obj:
            try:
                gdi32.SelectObject(mem_dc, old_obj)
            except Exception:
                pass
        if hbmp:
            try:
                gdi32.DeleteObject(hbmp)
            except Exception:
                pass
        if mem_dc:
            try:
                gdi32.DeleteDC(mem_dc)
            except Exception:
                pass
        if screen_dc:
            try:
                user32.ReleaseDC(None, screen_dc)
            except Exception:
                pass

    stride = cap_w * 4
    beacon_w = max(16, int(round(20.0 * sc)))
    d0 = max(1, int(round(2.5 * sc)))
    d1 = max(4, int(round(7.5 * sc)))
    d2 = max(8, int(round(12.5 * sc)))
    d3 = max(12, int(round(17.5 * sc)))
    cy = max(1, int(round(1.5 * sc)))
    step_x = max(2, int(round(2.5 * sc)))
    step_y = max(1, int(round(1.2 * sc)))
    max_walk_x = max(5, int(round(7.0 * sc)))
    max_walk_y = max(3, int(round(4.5 * sc)))
    max_rx = cap_w - beacon_w - 1
    if max_rx <= 0:
        return None

    def is_red(o):
        b, g, r = raw[o], raw[o + 1], raw[o + 2]
        return r >= 165 and g <= 95 and b <= 125 and (r - g) >= 90

    def is_blue(o):
        b, g, r = raw[o], raw[o + 1], raw[o + 2]
        return r <= 95 and g >= 105 and b >= 170 and (b - r) >= 90

    def is_green(o):
        b, g, r = raw[o], raw[o + 1], raw[o + 2]
        return r <= 95 and g >= 125 and b >= 70 and (g - r) >= 55 and (g - b) >= 15

    def is_amber(o):
        b, g, r = raw[o], raw[o + 1], raw[o + 2]
        return r >= 175 and 95 <= g <= 220 and b <= 95 and (r - b) >= 100

    for ry in range(0, cap_h, step_y):
        row_base = ry * stride
        for rx in range(0, max_rx, step_x):
            o = row_base + rx * 4
            # Fast dual-mode reject: dark bg fails r>=165, light bg fails g<=95
            if raw[o + 2] < 165 or raw[o + 1] > 95:
                continue
            if not is_red(o):
                continue

            # Walk left to exact start of red segment (left edge of iframe)
            edge_x = rx
            walk_left = 0
            while edge_x > 0 and walk_left < max_walk_x:
                if is_red(row_base + (edge_x - 1) * 4):
                    edge_x -= 1
                    walk_left += 1
                else:
                    break

            if edge_x + d3 >= cap_w:
                continue

            # Walk up to exact top edge of red segment (top edge of iframe)
            edge_y = ry
            walk_up = 0
            cx0 = edge_x + d0
            while edge_y > 0 and walk_up < max_walk_y:
                if is_red((edge_y - 1) * stride + cx0 * 4):
                    edge_y -= 1
                    walk_up += 1
                else:
                    break

            sample_y = min(cap_h - 1, edge_y + cy)
            s_base = sample_y * stride
            if (
                is_red(s_base + (edge_x + d0) * 4)
                and is_blue(s_base + (edge_x + d1) * 4)
                and is_green(s_base + (edge_x + d2) * 4)
                and is_amber(s_base + (edge_x + d3) * 4)
            ):
                return (cap_x + edge_x, cap_y + edge_y)

    return None


# ---------------------------------------------------------------------------
# WPS (Priority 1) & Microsoft Office (Fallback) Detection
# ---------------------------------------------------------------------------
WPS_EXE_NAMES = {"wps.exe", "et.exe", "wpp.exe", "wpsoffice.exe", "ksolaunch.exe"}
OFFICE_EXE_NAMES = {"winword.exe", "excel.exe", "powerpnt.exe"}
OFFICE_EXE_BY_KIND = {
    "word": "winword.exe",
    "excel": "excel.exe",
    "ppt": "powerpnt.exe",
    "pdf": "winword.exe",
}
OFFICE_CLASS_BY_KIND = {
    "word": "OpusApp",
    "excel": "XLMAIN",
    "ppt": "PPTFrameClass",
    "pdf": "OpusApp",
}
WPS_ONLY_EXTS = {".wps", ".et", ".dps", ".ofd"}
PDF_EXTS = {".pdf"}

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


_KNOWN_SUITES = (
    r"wps\s*office|wps\s*文字|wps\s*表格|wps\s*演示|wps\s*pdf|wps\s*writer|wps\s*spreadsheets|wps\s*presentation"
    r"|kingsoft\s*writer|kingsoft\s*spreadsheets|kingsoft\s*presentation"
    r"|microsoft\s*word|microsoft\s*excel|microsoft\s*powerpoint|microsoft\s*365"
    r"|word|excel|powerpoint"
)
_SUITE_SUFFIX_RE = re.compile(rf"\s+[-—–]\s+(?:{_KNOWN_SUITES})$", re.IGNORECASE)
_SUITE_PREFIX_RE = re.compile(rf"^(?:{_KNOWN_SUITES})\s+[-—–]\s+", re.IGNORECASE)
_KNOWN_STATUS_WORDS = (
    r"只读|受保护的视图|兼容模式|已保存|自动保存|已共享|保护视图|组"
    r"|read-?only|protected\s+view|compatibility\s+mode|saved|autosaved|shared|group"
)
_LEADING_STATUS_RE = re.compile(
    rf"^(?:[\*•●◦]\s*|(?:[\[\(（【](?:{_KNOWN_STATUS_WORDS})[\]\)）】]\s*))+",
    re.IGNORECASE,
)
_TRAILING_STATUS_RE = re.compile(
    rf"(?:\s+[-—–]\s+(?:{_KNOWN_STATUS_WORDS})|\s*[\[\(（【](?:{_KNOWN_STATUS_WORDS})[\]\)）】])+$",
    re.IGNORECASE,
)
_CJK_CHAR_RE = re.compile(r"[\u3400-\u9fff]")
_WIN_ABS_DOC_RE = re.compile(r"^[a-z]:[\\/]", re.IGNORECASE)


def _extract_document_segment(title):
    """Extract the clean document title segment by stripping ONLY recognized suite names and status tags."""
    s = str(title or "").strip()
    if not s:
        return "", ""
    s = _SUITE_PREFIX_RE.sub("", s).strip()
    while True:
        nxt = _SUITE_SUFFIX_RE.sub("", s).strip()
        if nxt == s:
            break
        s = nxt
    while True:
        nxt = _TRAILING_STATUS_RE.sub("", s).strip()
        if nxt == s:
            break
        s = nxt
    raw_doc = s
    clean_doc = _LEADING_STATUS_RE.sub("", s).strip()
    return raw_doc, clean_doc


def is_supported_ext(file_path):
    """Return True iff file_path ends with one of the 23 supported Office/PDF/OFD/CSV extensions."""
    ext = os.path.splitext(str(file_path or ""))[1].lower()
    return ext in EXT_TO_APP


def resolve_suite_order(ext, eff_prefer, has_wps, has_office, pdf_prefer_wps=True):
    """Pure routing helper returning (suite_order_list, error_message)."""
    ext_l = str(ext or "").lower()
    if ext_l not in EXT_TO_APP:
        return [], f"不支持的文件格式: {ext_l or '(无扩展名)'}（仅支持 {len(EXT_TO_APP)} 种 Office / PDF / OFD / CSV 格式）。"
    if ext_l in WPS_ONLY_EXTS:
        if not has_wps:
            return [], f"格式 {ext_l} 为 WPS 专属格式，当前未在本机检测到 WPS Office。"
        return ["wps"], ""
    if ext_l in PDF_EXTS and eff_prefer == "office" and pdf_prefer_wps and has_wps:
        return ["wps", "office"], ""
    if eff_prefer == "office":
        return ["office", "wps"], ""
    return ["wps", "office"], ""


def title_matches_document(title, file_name, allow_stem_fallback=True):
    """
    Strictly check whether a WPS/Office window title represents `file_name`.
    - Strips ONLY recognized suite suffixes/prefixes and status markers (preserving user brackets like '【部门】').
    - Exact filename (with extension) must equal the extracted document segment (rejects 'Annual report.docx').
    - Stem-only fallback requires exact segment equality, refuses when a different extension is explicitly shown,
      and blocks very short stems (<3 ASCII chars, while allowing >=2-char CJK stems such as '预算.xlsx').
    """
    if not title or not file_name:
        return False
    fname_l = os.path.basename(str(file_name)).strip().lower()
    if not fname_l:
        return False

    raw_doc, clean_doc = _extract_document_segment(title)
    if not clean_doc and not raw_doc:
        return False

    candidates = []
    for seg in (raw_doc.lower(), clean_doc.lower()):
        if not seg:
            continue
        candidates.append(seg)
        if _WIN_ABS_DOC_RE.match(seg):
            candidates.append(os.path.basename(seg))

    # 1. Exact filename match (with extension)
    if fname_l in candidates:
        return True

    if not allow_stem_fallback:
        return False

    # 2. Stem-only fallback when Explorer/Office hides known extensions
    stem_l = os.path.splitext(fname_l)[0].strip()
    if not stem_l:
        return False
    # Allow >=3 chars generally, or >=2 chars when containing CJK characters (e.g. '预算.xlsx')
    if len(stem_l) < 2 or (len(stem_l) < 3 and not _CJK_CHAR_RE.search(stem_l)):
        return False

    # Never fall back to stem if the document segment explicitly displays a different file extension
    seg_ext = os.path.splitext(clean_doc.lower())[1]
    if seg_ext and re.match(r"^\.[a-z0-9]{2,6}$", seg_ext):
        return False

    return stem_l in candidates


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

        # Remember user-detached window across iframe remounts (conversation switch) so we never auto-redock!
        self.detached_hwnd = 0
        self.detached_file = ""
        self.detached_suite = ""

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

        # Live detected pane origin offsets relative to Antigravity host rect (via GDI micro-beacon)
        self.beacon_detected = False
        self.pane_left_offset_px = None
        self.pane_top_offset_px = None
        self.pane_right_inset_px = None
        self.last_beacon_scan_ts = 0.0

        # User-tunable fine margins (CSS px) & lifecycle preferences
        self.margin_right_css = 2.0
        self.margin_bottom_css = 2.0
        self.margin_top_extra_css = 0.0
        self.on_host_exit = "close"  # "close" (default: WM_CLOSE with Antigravity) or "restore" (detach to desktop)
        self.preferred_suite = ""    # "" (auto) | "wps" | "office"
        self.onboarding_done = False
        self.pdf_prefer_wps = True   # When Office is preferred & WPS is installed, route .pdf to WPS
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
        self.minimized_by_target = False
        self.maximized_by_target = False
        self.native_menu_open = False
        self.native_menu_opened_ts = 0.0
        self.native_menu_saw_release = False
        self.native_menu_restore_at = 0.0
        self._prev_lbtn_down = False

        # Background threads
        self._stop_event = threading.Event()
        self._hook_thread = None
        self._hook_thread_id = 0
        self._hook_handles = []
        self._hook_cb_ref = None
        self._target_hook_thread = None
        self._target_hook_thread_id = 0
        self._target_hook_cb_ref = None
        self._target_hook_pid = 0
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
            exit_mode = str(data.get("onHostExit", self.on_host_exit)).strip().lower()
            if exit_mode in ("close", "restore"):
                self.on_host_exit = exit_mode
            pref_suite = str(data.get("preferredSuite", self.preferred_suite)).strip().lower()
            if pref_suite in ("wps", "office"):
                self.preferred_suite = pref_suite
            if "onboardingDone" in data:
                self.onboarding_done = bool(data.get("onboardingDone"))
            if "pdfPreferWps" in data:
                self.pdf_prefer_wps = bool(data.get("pdfPreferWps"))
        except Exception:
            pass

    def _save_prefs(self):
        if not self.prefs_path:
            return True, ""
        tmp_path = ""
        try:
            parent = os.path.dirname(os.path.abspath(self.prefs_path))
            os.makedirs(parent, exist_ok=True)
            payload = json.dumps({
                "marginRightCss": self.margin_right_css,
                "marginBottomCss": self.margin_bottom_css,
                "marginTopExtraCss": self.margin_top_extra_css,
                "onHostExit": self.on_host_exit,
                "preferredSuite": self.preferred_suite,
                "onboardingDone": self.onboarding_done,
                "pdfPreferWps": self.pdf_prefer_wps,
            }, indent=2)
            fd, tmp_path = tempfile.mkstemp(prefix=".prefs-", suffix=".tmp", dir=parent)
            fobj = None
            try:
                fobj = os.fdopen(fd, "w", encoding="utf-8")
                fobj.write(payload)
                fobj.flush()
                os.fsync(fobj.fileno())
            finally:
                if fobj is not None:
                    fobj.close()
                else:
                    try:
                        os.close(fd)
                    except Exception:
                        pass
            os.replace(tmp_path, self.prefs_path)
            tmp_path = ""
            return True, ""
        except Exception as exc:
            if tmp_path:
                try:
                    os.unlink(tmp_path)
                except Exception:
                    pass
            return False, str(exc)

    def _effective_preferred_suite(self, wps=None, office=None):
        if self.preferred_suite == "wps" and wps:
            return "wps"
        if self.preferred_suite == "office" and office:
            return "office"
        if wps:
            return "wps"
        if office:
            return "office"
        return "none"

    def probe(self):
        wps = detect_wps()
        office = detect_office()
        host = find_antigravity_hwnd()
        eff_pref = self._effective_preferred_suite(wps, office)
        needs_onboarding = bool(wps and office and not self.onboarding_done)
        return {
            "ok": True,
            "dpiMode": self.dpi_mode,
            "wps": wps,
            "office": office,
            "preferredSuite": eff_pref,
            "needsOnboarding": needs_onboarding,
            "prefs": {
                "preferredSuite": eff_pref if eff_pref in ("wps", "office") else "wps",
                "onboardingDone": self.onboarding_done,
                "pdfPreferWps": self.pdf_prefer_wps,
                "onHostExit": self.on_host_exit,
            },
            "hostWindow": host,
            "docked": self.get_status(),
        }

    def get_status(self):
        with self.lock:
            target_alive = bool(self.target_hwnd and user32.IsWindow(self.target_hwnd))
            host_alive = bool(self.host_hwnd and user32.IsWindow(self.host_hwnd))
            detached_alive = bool(self.detached_hwnd and user32.IsWindow(self.detached_hwnd))
            if not detached_alive and self.detached_hwnd:
                self.detached_hwnd = 0
                self.detached_file = ""
                self.detached_suite = ""
            return {
                "attached": target_alive,
                "suite": self.target_suite if target_alive else (self.detached_suite if detached_alive else ""),
                "filePath": self.target_file if target_alive else (self.detached_file if detached_alive else ""),
                "targetHwnd": self.target_hwnd if target_alive else 0,
                "targetTitle": get_window_text(self.target_hwnd) if target_alive else "",
                "detachedAlive": detached_alive,
                "detachedFile": self.detached_file if detached_alive else "",
                "hostHwnd": self.host_hwnd if host_alive else 0,
                "hostTitle": get_window_text(self.host_hwnd) if host_alive else "",
                "visible": self.currently_shown and target_alive,
                "desiredVisible": self.desired_visible,
                "margins": {
                    "right": self.margin_right_css,
                    "bottom": self.margin_bottom_css,
                    "topExtra": self.margin_top_extra_css,
                },
                "onHostExit": self.on_host_exit,
                "preferredSuite": self.preferred_suite or "wps",
                "onboardingDone": self.onboarding_done,
                "pdfPreferWps": self.pdf_prefer_wps,
                "beaconDetected": self.beacon_detected,
                "paneRightInsetPx": self.pane_right_inset_px,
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
                if event in (EVENT_OBJECT_DESTROY, EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_NAMECHANGE) and id_object != OBJID_WINDOW:
                    return
                if event == EVENT_OBJECT_DESTROY:
                    # Antigravity main window closing -> apply configured onHostExit policy ("close" or "restore")
                    with self.lock:
                        self._handle_host_exit_locked()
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
                                self._refresh_beacon_locked(force=True)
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
            h4 = user32.SetWinEventHook(
                EVENT_OBJECT_DESTROY, EVENT_OBJECT_DESTROY,
                None, cb, pid_to_watch, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            )
            msg = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
            for hh in (h1, h2, h3, h4):
                if hh:
                    user32.UnhookWinEvent(hh)

        self._hook_thread = threading.Thread(target=hook_worker, daemon=True)
        self._hook_thread.start()

    def _restart_target_event_hook(self, target_hwnd):
        """Watch target WPS/Office HWND for 0ms minimize-intercept and maximize-detach."""
        target_pid = get_window_pid(target_hwnd) if target_hwnd else 0
        if target_pid == self._target_hook_pid and self._target_hook_thread_id:
            return
        if self._target_hook_thread_id:
            try:
                user32.PostThreadMessageW(self._target_hook_thread_id, WM_QUIT, 0, 0)
            except Exception:
                pass
            self._target_hook_thread_id = 0
        self._target_hook_pid = target_pid
        if not target_pid:
            return

        def target_hook_worker():
            self._target_hook_thread_id = kernel32.GetCurrentThreadId()

            def cb(_h_hook, event, hwnd, id_object, _id_child, _thread, _time):
                with self.lock:
                    if not self.target_hwnd or int(hwnd) != int(self.target_hwnd):
                        return
                    if event == EVENT_OBJECT_LOCATIONCHANGE and id_object != OBJID_WINDOW:
                        return
                    if event == EVENT_SYSTEM_MINIMIZESTART:
                        # 0ms minimize intercept: pure SW_HIDE (never SW_RESTORE while visible -> zero flash!)
                        self._handle_target_minimized_locked()
                        return
                    if event == EVENT_OBJECT_LOCATIONCHANGE:
                        if user32.IsIconic(self.target_hwnd):
                            self._handle_target_minimized_locked()
                        elif user32.IsZoomed(self.target_hwnd):
                            # 0ms maximize intercept: smoothly detach as maximized desktop window (no snap-back flash!)
                            self._detach_maximized_target_locked()

            fn = WINEVENTPROC(cb)
            self._target_hook_cb_ref = fn
            th1 = user32.SetWinEventHook(
                EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZESTART,
                None, fn, target_pid, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            )
            th2 = user32.SetWinEventHook(
                EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE,
                None, fn, target_pid, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            )
            msg = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
            for hh in (th1, th2):
                if hh:
                    user32.UnhookWinEvent(hh)

        self._target_hook_thread = threading.Thread(target=target_hook_worker, daemon=True)
        self._target_hook_thread.start()

    def _handle_target_minimized_locked(self):
        """Hide immediately on WPS/Office minimize WITHOUT calling SW_RESTORE (eliminates flash!)."""
        self.desired_visible = False
        self.minimized_by_target = True
        self._apply_hide_locked()

    def _detach_maximized_target_locked(self):
        """When user clicks WPS/Office's own Maximize button, cleanly detach into a real maximized desktop window."""
        hwnd = self.target_hwnd
        if not hwnd or not user32.IsWindow(hwnd):
            return
        state = self.saved_states.pop(hwnd, None)
        if state:
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, LONG_PTR(state["owner"]))
            # Keep WS_MAXIMIZE bit so the window stays smoothly maximized without flashing!
            cur_style = int(GetWindowLongPtrW(hwnd, GWL_STYLE))
            restored_style = state["style"] | (cur_style & WS_MAXIMIZE) | WS_VISIBLE
            SetWindowLongPtrW(hwnd, GWL_STYLE, LONG_PTR(restored_style))
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, LONG_PTR(state["exstyle"]))
        else:
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, LONG_PTR(0))
        self._restore_shadow_companions_locked(hwnd)
        self.detached_hwnd = hwnd
        self.detached_file = self.target_file
        self.detached_suite = self.target_suite
        self.target_hwnd = 0
        self.target_suite = ""
        self.desired_visible = False
        self.currently_shown = False
        self.minimized_by_target = False
        self.maximized_by_target = True

    def _handle_host_exit_locked(self):
        """Apply user-configured policy when Antigravity exits: close via WM_CLOSE (default) or restore to desktop."""
        if self.on_host_exit == "restore":
            for hwnd in list(self.saved_states.keys()):
                try:
                    self._restore_hwnd_locked(hwnd)
                except Exception:
                    pass
            self.target_hwnd = 0
            self.target_suite = ""
            self.desired_visible = False
            self.currently_shown = False
            self.minimized_by_target = False
            self.maximized_by_target = False
        else:
            self._close_targets_on_host_exit_locked()

    def _close_targets_on_host_exit_locked(self):
        """Restore owner/visibility before posting WM_CLOSE so canceling a Save prompt never leaves an invisible window."""
        hwnds = set(self.saved_states.keys())
        if self.target_hwnd:
            hwnds.add(self.target_hwnd)
        for hwnd in list(hwnds):
            state = self.saved_states.pop(hwnd, None)
            if not hwnd or not user32.IsWindow(hwnd):
                continue
            try:
                if state:
                    SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, LONG_PTR(state["owner"]))
                    SetWindowLongPtrW(hwnd, GWL_STYLE, LONG_PTR(state["style"] | WS_VISIBLE))
                    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, LONG_PTR(state["exstyle"]))
                    r = state.get("rect")
                    if r:
                        x, y, r_right, r_bottom = r
                        w = max(600, r_right - x)
                        h = max(400, r_bottom - y)
                        user32.SetWindowPos(
                            hwnd, HWND_NOTOPMOST, x, y, w, h,
                            SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                        )
                    else:
                        user32.SetWindowPos(
                            hwnd, HWND_NOTOPMOST, 120, 80, 1080, 760,
                            SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                        )
                else:
                    SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, LONG_PTR(0))
                    cur_style = int(GetWindowLongPtrW(hwnd, GWL_STYLE))
                    restore_bits = WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU | WS_VISIBLE
                    SetWindowLongPtrW(hwnd, GWL_STYLE, LONG_PTR(cur_style | restore_bits))
                    user32.SetWindowPos(
                        hwnd, HWND_NOTOPMOST, 120, 80, 1080, 760,
                        SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    )
                user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)
                self._restore_shadow_companions_locked(hwnd)
                user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
            except Exception:
                pass
        self.target_hwnd = 0
        self.target_suite = ""
        self.desired_visible = False
        self.currently_shown = False
        self.minimized_by_target = False
        self.maximized_by_target = False

    def _refresh_beacon_locked(self, force=False, min_interval=0.035):
        """Scan Antigravity top strip for our 20x3px micro-beacon and update cached pane offsets."""
        if not self.host_hwnd or not user32.IsWindow(self.host_hwnd):
            return False
        if user32.IsIconic(self.host_hwnd) or not user32.IsWindowVisible(self.host_hwnd):
            return False
        now = time.time()
        if not force and (now - self.last_beacon_scan_ts) < min_interval:
            return False
        self.last_beacon_scan_ts = now

        host_rect = get_window_rect(self.host_hwnd, use_dwm=True)
        if not host_rect:
            return False
        hl, ht, hr, hb = host_rect
        scale = self.dpr if self.dpr and self.dpr >= 0.75 else get_window_dpi_scale(self.host_hwnd)
        pos = find_topbar_beacon(host_rect, self.pane_w_css, self.pane_h_css, scale)
        if not pos:
            return False
        bx, by = pos
        embed_w = int(round(self.pane_w_css * scale)) if self.pane_w_css >= 140 else 0
        # Sanity guard: beacon must sit inside the host window
        if bx < hl - 4 or bx > hr - 40 or by < ht or by > hb - 60:
            return False
        old_left = self.pane_left_offset_px
        old_top = self.pane_top_offset_px
        self.pane_left_offset_px = bx - hl
        self.pane_top_offset_px = by - ht
        if embed_w > 0:
            self.pane_right_inset_px = max(0, hr - (bx + embed_w))
        self.beacon_detected = True
        return (old_left != self.pane_left_offset_px) or (old_top != self.pane_top_offset_px)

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
            pane_w_px = int(round(self.pane_w_css * scale))
            pane_h_px = int(round(self.pane_h_css * scale))
            embed_w = max(160, pane_w_px - max(0, mr))
            embed_h = int(round(max(100.0, self.pane_h_css - self.top_bar_css - self.margin_top_extra_css) * scale))
            # Clamp inside host window so it never spills outside
            max_w = max(240, hw - int(round(40 * scale)))
            max_h = max(160, hh - int(round(72 * scale)))
            embed_w = min(embed_w, max_w)
            embed_h = min(embed_h, max_h)

            if self.beacon_detected and self.pane_left_offset_px is not None and self.pane_top_offset_px is not None:
                # Pixel-exact anchor from iframe micro-beacon (works even when far-right Files sidebar is open!)
                x = hl + self.pane_left_offset_px
                pane_top = ht + self.pane_top_offset_px
                y = pane_top + int(round(self.top_bar_css * scale)) + top_extra
                pane_bottom = min(hb, pane_top + pane_h_px)
                embed_h = max(120, pane_bottom - y - mb)
                # If mr is negative (user explicitly nudged wider), expand rightward cleanly
                if mr < 0:
                    embed_w = min(max_w, pane_w_px - mr)
            else:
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
        if x < hl:
            x = hl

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

    def _prepare_normal_placement_locked(self, hwnd, rect=None):
        """
        Atomically clear maximized/minimized state (and WPF_RESTORETOMAXIMIZED!) while hidden,
        so re-docking a maximized-then-minimized window NEVER flashes fullscreen!
        """
        if not hwnd or not user32.IsWindow(hwnd):
            return
        if not (user32.IsIconic(hwnd) or user32.IsZoomed(hwnd)):
            return
        if rect:
            x, y, w, h = rect
        else:
            computed = self._compute_target_rect_locked()
            if computed:
                x, y, w, h = computed
            else:
                x, y, w, h = 120, 80, 960, 720
        wp = WINDOWPLACEMENT()
        wp.length = ctypes.sizeof(WINDOWPLACEMENT)
        if user32.GetWindowPlacement(hwnd, ctypes.byref(wp)):
            wp.flags = 0  # Critical: clear WPF_RESTORETOMAXIMIZED (0x0002)
            wp.showCmd = SW_HIDE
            wp.rcNormalPosition = wintypes.RECT(int(x), int(y), int(x + w), int(y + h))
            user32.SetWindowPlacement(hwnd, ctypes.byref(wp))
            # Clear WS_MAXIMIZE/WS_MINIMIZE bits if needed while staying hidden
            if user32.IsIconic(hwnd) or user32.IsZoomed(hwnd):
                user32.ShowWindow(hwnd, SW_HIDE)
                wp.showCmd = SW_SHOWNORMAL
                user32.SetWindowPlacement(hwnd, ctypes.byref(wp))
                user32.ShowWindow(hwnd, SW_HIDE)
        else:
            user32.ShowWindow(hwnd, SW_RESTORE)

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

        if user32.IsIconic(hwnd) or user32.IsZoomed(hwnd):
            self._prepare_normal_placement_locked(hwnd)
            time.sleep(0.04)

        # Keep native GWL_STYLE intact for BOTH modern WPS (Qt5/DWM) and Microsoft Office 16+ (NetUI/DWM):
        # Stripping WS_CAPTION/WS_THICKFRAME breaks WM_NCCALCSIZE & causes transparent/black ribbons.
        # For Office 16+, invisible DWM resize borders are compensated cleanly via get_dwm_frame_insets() during SetWindowPos!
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

        if show and (user32.IsIconic(self.target_hwnd) or user32.IsZoomed(self.target_hwnd)):
            # Atomically clear minimized/maximized state (+ WPF_RESTORETOMAXIMIZED) directly into docked rect -> zero flash!
            self._prepare_normal_placement_locked(self.target_hwnd, rect=(x, y, w, h))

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

        # Compensate invisible DWM resize borders on Microsoft Office 16+ so visible edges snap pixel-tight
        pos_x, pos_y, pos_w, pos_h = x, y, w, h
        if self.target_suite == "office":
            il, it, ir, ib = get_dwm_frame_insets(self.target_hwnd)
            pos_x = x - il
            pos_y = y - it
            pos_w = w + il + ir
            pos_h = h + it + ib

        # CRITICAL for Microsoft Office 16+ (NetUI/Direct2D):
        # Calling SetWindowPos on every 150ms heartbeat with an unchanged rect triggers WM_WINDOWPOSCHANGED
        # and makes Word/Excel/PowerPoint flicker internally 6-7x/sec. Skip SetWindowPos when already aligned!
        if was_visible and not need_reveal and not frame_changed:
            cur_raw = get_window_rect(self.target_hwnd, use_dwm=False)
            if cur_raw:
                cur_w = cur_raw[2] - cur_raw[0]
                cur_h = cur_raw[3] - cur_raw[1]
                if (
                    abs(cur_raw[0] - pos_x) <= 1
                    and abs(cur_raw[1] - pos_y) <= 1
                    and abs(cur_w - pos_w) <= 1
                    and abs(cur_h - pos_h) <= 1
                ):
                    self.last_synced_rect = [x, y, w, h]
                    self.currently_shown = True
                    return True

        ok = bool(user32.SetWindowPos(self.target_hwnd, HWND_TOP, pos_x, pos_y, pos_w, pos_h, flags))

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

    def _launch_and_find_window(self, file_path, prefer=None):
        """Launch document in WPS or Microsoft Office (with smart format routing) and capture its HWND."""
        file_path = os.path.abspath(file_path)
        if not os.path.isfile(file_path):
            return None, "", f"文件不存在: {file_path}"

        ext = os.path.splitext(file_path)[1].lower()
        if ext not in EXT_TO_APP:
            return None, "", f"不支持的文件格式: {ext or '(无扩展名)'}（仅支持 {len(EXT_TO_APP)} 种 Office / PDF / OFD / CSV 格式）。"
        kind = EXT_TO_APP[ext]
        file_name = os.path.basename(file_path)

        wps = detect_wps()
        office = detect_office()

        eff_prefer = prefer if prefer in ("wps", "office") else self._effective_preferred_suite(wps, office)
        order, route_err = resolve_suite_order(ext, eff_prefer, bool(wps), bool(office), self.pdf_prefer_wps)
        if route_err:
            return None, "", route_err

        chosen_suite = ""
        cmd = None
        target_exes = set()
        expected_office_class = ""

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
                    expected_office_class = OFFICE_CLASS_BY_KIND.get(kind, "")
                    target_exes = {OFFICE_EXE_BY_KIND.get(kind, "winword.exe")}
                    if kind in ("word", "pdf"):
                        # /n = isolated Word instance, /q = skip splash screen
                        cmd = [exe, "/n", "/q", file_path]
                    elif kind == "excel":
                        # /x = isolated Excel instance
                        cmd = [exe, "/x", file_path]
                    else:
                        # PowerPoint opens each .pptx in its own PPTFrameClass top-level window
                        cmd = [exe, file_path]
                    break

        if not cmd:
            return None, "", "未在本机检测到可用的 WPS Office 或 Microsoft Office。"

        def is_valid_suite_window(w):
            if w["exe"] not in target_exes:
                return False
            if chosen_suite == "office" and expected_office_class:
                if w["className"] != expected_office_class:
                    return False
            return True

        # Fast path 1: reuse alive docked window ONLY if this exact file path is already open in it
        if (
            self.target_hwnd
            and user32.IsWindow(self.target_hwnd)
            and self.target_suite == chosen_suite
            and self.target_file
            and os.path.abspath(self.target_file).lower() == file_path.lower()
        ):
            if chosen_suite != "office" or not expected_office_class or get_window_class(self.target_hwnd) == expected_office_class:
                return self.target_hwnd, chosen_suite, ""

        # Fast path 2: reuse alive user-detached window ONLY if this exact file path matches
        if (
            self.detached_hwnd
            and user32.IsWindow(self.detached_hwnd)
            and self.detached_suite == chosen_suite
            and self.detached_file
            and os.path.abspath(self.detached_file).lower() == file_path.lower()
        ):
            if chosen_suite != "office" or not expected_office_class or get_window_class(self.detached_hwnd) == expected_office_class:
                return self.detached_hwnd, chosen_suite, ""

        # Track HWNDs known to hold a *different* file path (e.g. same basename in another directory)
        excluded_diff_path_hwnds = set()
        if self.target_hwnd and self.target_file and os.path.abspath(self.target_file).lower() != file_path.lower():
            excluded_diff_path_hwnds.add(self.target_hwnd)
        if self.detached_hwnd and self.detached_file and os.path.abspath(self.detached_file).lower() != file_path.lower():
            excluded_diff_path_hwnds.add(self.detached_hwnd)

        before_windows = {w["hwnd"]: w for w in list_visible_windows() if is_valid_suite_window(w)}

        # Check if the file is ALREADY open in an existing window (strict title match; short stems disabled)
        for hwnd, w in before_windows.items():
            if hwnd in excluded_diff_path_hwnds:
                continue
            if title_matches_document(w["title"], file_name, allow_stem_fallback=True) and (
                w["iconic"] or (w["width"] >= 400 and w["height"] >= 300)
            ):
                return hwnd, chosen_suite, ""

        # If we already have a docked WPS window alive, launching via WPS will open a new tab inside it
        existing_docked_wps = (
            chosen_suite == "wps"
            and self.target_suite == "wps"
            and self.target_hwnd
            and user32.IsWindow(self.target_hwnd)
        )

        if self._stop_event.is_set() or (self.host_hwnd and not user32.IsWindow(self.host_hwnd)):
            return None, chosen_suite, "宿主窗口已关闭或服务正在退出，已中止加载。"

        try:
            subprocess.Popen(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                close_fds=True,
            )
        except Exception as e:
            return None, chosen_suite, f"启动 {chosen_suite.upper()} 失败: {e}"

        start_ts = time.time()
        deadline = start_ts + 18.0
        fallback_new_hwnd = None
        fallback_changed_hwnd = None
        fallback_exact_existing_hwnd = None

        while time.time() < deadline:
            if self._stop_event.is_set() or (self.host_hwnd and not user32.IsWindow(self.host_hwnd)):
                return None, chosen_suite, "宿主窗口已关闭或服务正在退出，已中止加载。"
            if self._stop_event.wait(0.18):
                return None, chosen_suite, "服务正在退出，已中止窗口捕获。"

            elapsed = time.time() - start_ts
            now_windows = [w for w in list_visible_windows() if is_valid_suite_window(w)]
            for w in now_windows:
                if w["width"] < 380 or w["height"] < 260:
                    continue
                exstyle = int(GetWindowLongPtrW(w["hwnd"], GWL_EXSTYLE))
                if exstyle & WS_EX_TOOLWINDOW:
                    continue
                is_new = w["hwnd"] not in before_windows
                title_changed = (not is_new) and (w["title"] != before_windows[w["hwnd"]]["title"])

                # Best match: a newly spawned or title-updated window strictly matching the target document
                if (is_new or title_changed) and title_matches_document(w["title"], file_name, allow_stem_fallback=True):
                    if self._stop_event.wait(0.25):
                        return None, chosen_suite, "服务正在退出，已中止窗口捕获。"
                    return w["hwnd"], chosen_suite, ""

                if is_new and fallback_new_hwnd is None:
                    fallback_new_hwnd = w["hwnd"]
                if title_changed and fallback_changed_hwnd is None:
                    fallback_changed_hwnd = w["hwnd"]
                if (
                    not is_new
                    and elapsed >= 1.0
                    and w["hwnd"] not in excluded_diff_path_hwnds
                    and fallback_exact_existing_hwnd is None
                    and title_matches_document(w["title"], file_name, allow_stem_fallback=False)
                ):
                    fallback_exact_existing_hwnd = w["hwnd"]

            # If we already had a docked WPS window and waited >3.0s, WPS likely opened a tab in it
            if existing_docked_wps and elapsed >= 3.0:
                if user32.IsWindow(self.target_hwnd):
                    return self.target_hwnd, "wps", ""

        chosen_hwnd = fallback_new_hwnd or fallback_changed_hwnd or fallback_exact_existing_hwnd
        if not chosen_hwnd and existing_docked_wps and user32.IsWindow(self.target_hwnd):
            chosen_hwnd = self.target_hwnd
        if not chosen_hwnd:
            # Last resort: pick the largest visible window of the exact suite/class
            now_windows = [
                w for w in list_visible_windows()
                if is_valid_suite_window(w) and w["width"] >= 400 and w["height"] >= 300
            ]
            if now_windows:
                now_windows.sort(key=lambda w: w["width"] * w["height"], reverse=True)
                chosen_hwnd = now_windows[0]["hwnd"]

        if not chosen_hwnd:
            return None, chosen_suite, f"已启动 {chosen_suite.upper()}，但在超时内未捕获到文档窗口句柄（请确认软件未以管理员身份单独运行）。"
        return chosen_hwnd, chosen_suite, ""

    def attach_file(self, file_path, pane_w_css=None, pane_h_css=None, top_bar_css=40, dpr=1.0, prefer=None, auto_mount=False):
        norm_target = os.path.abspath(file_path) if file_path else ""
        if not norm_target or not is_supported_ext(norm_target):
            ext = os.path.splitext(norm_target)[1].lower() if norm_target else ""
            return {"ok": False, "error": f"不支持的文件格式: {ext or '(无扩展名)'}（仅支持 {len(EXT_TO_APP)} 种 Office / PDF / OFD / CSV 格式）。"}
        with self.lock:
            # If Antigravity remounted the iframe on conversation switch-back, NEVER forcibly re-dock or flash
            # a document that the user explicitly detached (Dock: OFF or WPS Maximize)!
            if auto_mount and self.detached_file and norm_target:
                if self.detached_hwnd and user32.IsWindow(self.detached_hwnd):
                    if os.path.abspath(self.detached_file).lower() == norm_target.lower():
                        return {
                            "ok": True,
                            "detachedByUser": True,
                            "suite": self.detached_suite,
                            "filePath": self.detached_file,
                            "status": self.get_status(),
                        }
                else:
                    self.detached_hwnd = 0
                    self.detached_file = ""
                    self.detached_suite = ""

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
            # Scan beacon BEFORE launching WPS so a freshly spawned WPS window cannot occlude #topbar on frame 0
            self._refresh_beacon_locked(force=True)

        # Launch outside lock so heartbeats/status don't block
        hwnd, suite, err = self._launch_and_find_window(file_path, prefer=prefer)
        if not hwnd:
            return {"ok": False, "error": err, "suite": suite}

        with self.lock:
            if self._stop_event.is_set() or (self.host_hwnd and not user32.IsWindow(self.host_hwnd)):
                return {"ok": False, "error": "宿主窗口已关闭或服务正在退出，已取消吸附。", "suite": suite}
            # If switching from a different HWND, restore the previous one first
            if self.target_hwnd and self.target_hwnd != hwnd and user32.IsWindow(self.target_hwnd):
                self._restore_hwnd_locked(self.target_hwnd)

            self.detached_hwnd = 0
            self.detached_file = ""
            self.detached_suite = ""
            self.target_hwnd = hwnd
            self.target_suite = suite
            self.target_file = os.path.abspath(file_path)
            self.desired_visible = True
            self.minimized_by_target = False
            self.maximized_by_target = False
            self.native_menu_open = False
            self.native_menu_restore_at = 0.0
            self.last_heartbeat = time.time()

            self._ensure_host_locked()
            self._restart_target_event_hook(hwnd)
            self.attached_host_title = normalize_host_title(get_window_text(self.host_hwnd))
            self._refresh_beacon_locked(force=True)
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
            prev_w = self.pane_w_css
            prev_h = self.pane_h_css
            if pane_w_css is not None and float(pane_w_css) >= 0:
                self.pane_w_css = float(pane_w_css)
            if pane_h_css is not None and float(pane_h_css) >= 0:
                self.pane_h_css = float(pane_h_css)
            if top_bar_css is not None:
                self.top_bar_css = float(top_bar_css)
            if dpr is not None and float(dpr) > 0:
                self.dpr = float(dpr)

            size_changed = (abs(self.pane_w_css - prev_w) >= 1.0) or (abs(self.pane_h_css - prev_h) >= 1.0)

            if visible and self.pane_w_css >= 140 and self.pane_h_css >= 120:
                self.last_heartbeat = time.time()
                if self.maximized_by_target:
                    # One-shot notify UI that user clicked WPS/Office's own Maximize button to pop it out
                    self.maximized_by_target = False
                    return {
                        "ok": True,
                        "fast": bool(fast),
                        "attached": False,
                        "visible": False,
                        "userMaximized": True,
                        "status": None if fast else self.get_status(),
                    }
                if self.target_hwnd and user32.IsWindow(self.target_hwnd):
                    # Check target minimize/maximize BEFORE _sync_position_locked so heartbeat never fights user clicks!
                    if user32.IsIconic(self.target_hwnd):
                        self._handle_target_minimized_locked()
                    elif user32.IsZoomed(self.target_hwnd):
                        self._detach_maximized_target_locked()
                        self.maximized_by_target = False
                        return {
                            "ok": True,
                            "fast": bool(fast),
                            "attached": False,
                            "visible": False,
                            "userMaximized": True,
                            "status": None if fast else self.get_status(),
                        }
                if self.minimized_by_target:
                    # User clicked WPS's own minimize button -> let UI enter clean userHidden state
                    self.desired_visible = False
                    if self.currently_shown:
                        self._apply_hide_locked()
                    alive = bool(self.target_hwnd and user32.IsWindow(self.target_hwnd))
                    return {
                        "ok": True,
                        "fast": bool(fast),
                        "attached": alive,
                        "visible": False,
                        "userMinimized": True,
                        "status": None if fast else self.get_status(),
                    }
                self.desired_visible = True
                if self.host_moving or self.native_menu_open:
                    return {"ok": True, "fast": bool(fast), "attached": bool(self.target_hwnd), "visible": False}
                if self.target_hwnd and user32.IsWindow(self.target_hwnd):
                    self._ensure_host_locked()
                    if not fast:
                        cur_title = normalize_host_title(get_window_text(self.host_hwnd))
                        if cur_title:
                            self.attached_host_title = cur_title
                    # Re-locate exact pane origin via ~1ms GDI micro-beacon on resize, settle, or periodic check
                    if size_changed or not fast or not self.beacon_detected:
                        self._refresh_beacon_locked(force=(not fast), min_interval=0.03)
                    else:
                        self._refresh_beacon_locked(force=False, min_interval=0.32)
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
            prev = (self.margin_right_css, self.margin_bottom_css, self.margin_top_extra_css)
            if right is not None:
                self.margin_right_css = max(-40.0, min(120.0, float(right)))
            if bottom is not None:
                self.margin_bottom_css = max(-40.0, min(120.0, float(bottom)))
            if top_extra is not None:
                self.margin_top_extra_css = max(-40.0, min(120.0, float(top_extra)))
            saved_ok, save_err = self._save_prefs()
            if not saved_ok:
                self.margin_right_css, self.margin_bottom_css, self.margin_top_extra_css = prev
                return {
                    "ok": False,
                    "persisted": False,
                    "error": f"边距偏好写入失败: {save_err}",
                    "status": self.get_status(),
                }
            if self.desired_visible and self.target_hwnd and user32.IsWindow(self.target_hwnd):
                self._sync_position_locked(show=True)
            return {"ok": True, "persisted": True, "status": self.get_status()}

    def set_prefs(self, on_host_exit=None, preferred_suite=None, onboarding_done=None, pdf_prefer_wps=None):
        with self.lock:
            prev = (self.on_host_exit, self.preferred_suite, self.onboarding_done, self.pdf_prefer_wps)
            if on_host_exit is not None:
                mode = str(on_host_exit).strip().lower()
                if mode in ("close", "restore"):
                    self.on_host_exit = mode
            if preferred_suite is not None:
                suite = str(preferred_suite).strip().lower()
                if suite in ("wps", "office"):
                    self.preferred_suite = suite
            if onboarding_done is not None:
                self.onboarding_done = bool(onboarding_done)
            if pdf_prefer_wps is not None:
                self.pdf_prefer_wps = bool(pdf_prefer_wps)
            saved_ok, save_err = self._save_prefs()
            if not saved_ok:
                self.on_host_exit, self.preferred_suite, self.onboarding_done, self.pdf_prefer_wps = prev
                return {
                    "ok": False,
                    "persisted": False,
                    "error": f"偏好写入失败: {save_err}",
                    "status": self.get_status(),
                }
            return {"ok": True, "persisted": True, "status": self.get_status()}

    def set_visibility(self, visible):
        with self.lock:
            self.desired_visible = bool(visible)
            self.native_menu_open = False
            self.native_menu_restore_at = 0.0
            if self.desired_visible:
                self.minimized_by_target = False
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
            self.minimized_by_target = False
            self.native_menu_open = False
            self.native_menu_restore_at = 0.0
            if self.target_hwnd and user32.IsWindow(self.target_hwnd):
                self.desired_visible = True
                self._refresh_beacon_locked(force=True)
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
            f_path = self.target_file
            suite = self.target_suite
            ok = self._restore_hwnd_locked(hwnd)
            if hwnd and user32.IsWindow(hwnd):
                self.detached_hwnd = hwnd
                self.detached_file = f_path
                self.detached_suite = suite
            self.target_hwnd = 0
            self.target_suite = ""
            self.desired_visible = False
            self.currently_shown = False
            self.minimized_by_target = False
            self.maximized_by_target = False
            return {"ok": ok, "status": self.get_status()}

    def close_window(self, force_close=False):
        """Restore borders; optionally send WM_CLOSE (safe for Office; for WPS only if force_close)."""
        with self.lock:
            hwnd = self.target_hwnd or (self.detached_hwnd if force_close else 0)
            suite = self.target_suite or self.detached_suite
            if not hwnd or not user32.IsWindow(hwnd):
                self.target_hwnd = 0
                self.detached_hwnd = 0
                self.detached_file = ""
                self.detached_suite = ""
                self.currently_shown = False
                return {"ok": True, "status": self.get_status()}
            if hwnd == self.target_hwnd:
                self._restore_hwnd_locked(hwnd)
            self.target_hwnd = 0
            self.target_suite = ""
            self.detached_hwnd = 0
            self.detached_file = ""
            self.detached_suite = ""
            self.desired_visible = False
            self.currently_shown = False
            self.minimized_by_target = False
            self.maximized_by_target = False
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
        # Distinguish Antigravity closing (close WPS immediately) vs plugin hot-reload (restore safely)
        host_closing = False
        if self.host_hwnd:
            if not user32.IsWindow(self.host_hwnd) or not user32.IsWindowVisible(self.host_hwnd):
                host_closing = True
            else:
                # Brief grace check in case Antigravity closes MCP server milliseconds before destroying HWND
                for _ in range(4):
                    time.sleep(0.03)
                    if not user32.IsWindow(self.host_hwnd) or not user32.IsWindowVisible(self.host_hwnd):
                        host_closing = True
                        break
        if host_closing:
            with self.lock:
                self._handle_host_exit_locked()
        else:
            self.restore_all()
        for tid in (self._hook_thread_id, self._target_hook_thread_id):
            if tid:
                try:
                    user32.PostThreadMessageW(tid, WM_QUIT, 0, 0)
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

                # 2. Host Antigravity window vanished -> apply configured onHostExit policy
                if self.host_hwnd and not user32.IsWindow(self.host_hwnd):
                    self._handle_host_exit_locked()
                    continue

                # 3. Host minimized or hidden -> hide docked window
                if self.host_hwnd and (user32.IsIconic(self.host_hwnd) or not user32.IsWindowVisible(self.host_hwnd)):
                    if self.currently_shown:
                        self._apply_hide_locked()
                    continue

                # 3a. Backup check for target minimize/maximize (primary 0ms detection runs in target WinEventHook)
                if user32.IsIconic(self.target_hwnd):
                    if not self.minimized_by_target or self.currently_shown:
                        self._handle_target_minimized_locked()
                    continue
                if user32.IsZoomed(self.target_hwnd):
                    self._detach_maximized_target_locked()
                    continue

                # 3b. Conversation switch fallback check (in case NAMECHANGE event was missed)
                if self.currently_shown and self.host_hwnd and self.attached_host_title:
                    cur_title = normalize_host_title(get_window_text(self.host_hwnd))
                    if cur_title and cur_title != self.attached_host_title:
                        self.desired_visible = False
                        self._apply_hide_locked()
                        continue

                # 3c. Lightweight header-click & native "..." menu detector (zero global hooks):
                # - Clicking Antigravity's native vertical-dots menu button (directly above #topbar on the right)
                #   temporarily hides WPS so the HTML dropdown (Copy path / Download / Reveal) is 100% unobstructed.
                # - Clicking any other top/tab header spot tightens heartbeat timeout to ~0.28s for fast pane-close hide.
                now = time.time()
                lbtn_down = bool(user32.GetAsyncKeyState(VK_LBUTTON) & 0x8000)
                lbtn_just_pressed = lbtn_down and (not self._prev_lbtn_down)
                self._prev_lbtn_down = lbtn_down

                if self.last_host_rect and lbtn_down:
                    pt = wintypes.POINT()
                    if user32.GetCursorPos(ctypes.byref(pt)):
                        hl, ht, hr, _hb = self.last_host_rect
                        scale = self.dpr if self.dpr and self.dpr >= 0.75 else 1.0
                        header_bottom = ht + int(round(125 * scale))
                        if self.currently_shown and hl <= pt.x <= hr and ht <= pt.y <= header_bottom:
                            self.last_header_click_ts = now
                            # Native breadcrumb "..." button sits just above #topbar near the right edge of Antigravity
                            if lbtn_just_pressed and not self.native_menu_open:
                                pane_top = (
                                    (ht + self.pane_top_offset_px)
                                    if (self.beacon_detected and self.pane_top_offset_px is not None)
                                    else (ht + int(round(92 * scale)))
                                )
                                dots_top = pane_top - int(round(44 * scale))
                                dots_bottom = pane_top - int(round(2 * scale))
                                dots_left = hr - int(round(120 * scale))
                                dots_right = hr - int(round(68 * scale))
                                if dots_left <= pt.x <= dots_right and dots_top <= pt.y <= dots_bottom:
                                    self.native_menu_open = True
                                    self.native_menu_opened_ts = now
                                    self.native_menu_saw_release = False
                                    self.native_menu_restore_at = 0.0
                                    self._apply_hide_locked()
                                    continue

                # 3c-2. Auto-restore WPS after Antigravity's native "..." dropdown menu is dismissed
                if self.native_menu_open:
                    if not lbtn_down:
                        self.native_menu_saw_release = True
                    esc_pressed = bool(user32.GetAsyncKeyState(VK_ESCAPE) & 0x8000)
                    if esc_pressed:
                        self.native_menu_open = False
                        self.native_menu_restore_at = 0.0
                        if self.desired_visible and not user32.IsIconic(self.host_hwnd):
                            self.last_heartbeat = now
                            self._sync_position_locked(show=True, async_pos=False)
                        continue
                    if self.native_menu_saw_release and lbtn_just_pressed and self.native_menu_restore_at <= 0.0:
                        # User clicked a menu item or clicked outside to dismiss -> restore shortly after release
                        self.native_menu_restore_at = now + 0.24
                    if self.native_menu_restore_at > 0.0 and (not lbtn_down) and now >= self.native_menu_restore_at:
                        # If a Save-As modal dialog or Explorer opened from the menu, wait until focus returns to Antigravity
                        fg = int(user32.GetForegroundWindow() or 0)
                        if fg == int(self.host_hwnd):
                            self.native_menu_open = False
                            self.native_menu_restore_at = 0.0
                            hb_fresh = self.last_heartbeat > 0 and (now - self.last_heartbeat) <= self.heartbeat_timeout_sec
                            if self.desired_visible and hb_fresh and not user32.IsIconic(self.host_hwnd):
                                self._sync_position_locked(show=True, async_pos=False)
                        elif (now - self.native_menu_restore_at) > 20.0:
                            self.native_menu_open = False
                            self.native_menu_restore_at = 0.0
                        continue
                    if (now - self.native_menu_opened_ts) > 15.0:
                        self.native_menu_open = False
                        self.native_menu_restore_at = 0.0
                        if self.desired_visible and not user32.IsIconic(self.host_hwnd):
                            self._sync_position_locked(show=True, async_pos=False)
                    continue

                # 3d. Route B: hide WPS cleanly while dragging/resizing Antigravity main window; snap back on drop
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
                            self._refresh_beacon_locked(force=True)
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

                # 5. Periodic position drift correction, header-click layout re-anchor, & shadow sweep
                if self.desired_visible and not self.host_moving:
                    cur_host_rect = get_window_rect(self.host_hwnd, use_dwm=True) if self.host_hwnd else None
                    beacon_moved = False
                    if self.currently_shown and (now - self.last_header_click_ts) <= 0.7:
                        # Right after clicking Antigravity topbar (e.g. toggling far-right Files sidebar), re-anchor fast
                        beacon_moved = self._refresh_beacon_locked(force=False, min_interval=0.10)
                    if not self.currently_shown or cur_host_rect != self.last_host_rect or beacon_moved:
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
                    prefer=params.get("prefer"),
                    auto_mount=bool(params.get("autoMount", False)),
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
            elif action == "prefs":
                res = ctrl.set_prefs(
                    on_host_exit=params.get("onHostExit"),
                    preferred_suite=params.get("preferredSuite"),
                    onboarding_done=params.get("onboardingDone"),
                    pdf_prefer_wps=params.get("pdfPreferWps"),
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
            print("Usage: win_embed.py --dock <filePath> [--seconds=15] [--prefer=wps|office]", file=sys.stderr)
            sys.exit(2)
        fpath = args[idx + 1]
        secs = 15
        prefer_arg = None
        for a in args:
            if a.startswith("--seconds="):
                secs = int(a.split("=", 1)[1])
            elif a.startswith("--prefer="):
                prefer_arg = a.split("=", 1)[1].strip().lower()
        ctrl = DockController(prefs_path=prefs_path)
        ctrl.heartbeat_timeout_sec = 3600  # CLI test mode: no iframe heartbeat
        res = ctrl.attach_file(fpath, prefer=prefer_arg)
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
