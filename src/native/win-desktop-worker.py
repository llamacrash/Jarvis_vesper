#!/usr/bin/env python3
"""
Vesper Windows Native Desktop Worker
Provides ultra-low-latency Win32 SendInput (mouse/keyboard/Unicode),
Per-Monitor V2 DPI awareness, active window + UAC elevation + privacy
blacklist detection, and Microsoft UFO-inspired Windows UI Automation (UIA)
control tree extraction over newline-delimited JSON-RPC on stdin/stdout.
"""

import ctypes
import ctypes.wintypes as wt
import glob
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import time
import winreg

if sys.platform != "win32":
    sys.stderr.write("win-desktop-worker.py only runs on Windows\n")
    sys.exit(1)

# --- DPI Awareness (Per-Monitor V2) ---
user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
psapi = ctypes.WinDLL("psapi", use_last_error=True)

DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = ctypes.c_void_p(-4)
try:
    user32.SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)
except Exception:
    try:
        user32.SetProcessDPIAware()
    except Exception:
        pass

ULONG_PTR = ctypes.c_uint64 if ctypes.sizeof(ctypes.c_void_p) == 8 else ctypes.c_uint32

INPUT_MOUSE = 0
INPUT_KEYBOARD = 1

MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_MIDDLEDOWN = 0x0020
MOUSEEVENTF_MIDDLEUP = 0x0040
MOUSEEVENTF_WHEEL = 0x0800
MOUSEEVENTF_HWHEEL = 0x01000
MOUSEEVENTF_ABSOLUTE = 0x8000
MOUSEEVENTF_VIRTUALDESK = 0x4000

KEYEVENTF_EXTENDEDKEY = 0x0001
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004

SM_XVIRTUALSCREEN = 76
SM_YVIRTUALSCREEN = 77
SM_CXVIRTUALSCREEN = 78
SM_CYVIRTUALSCREEN = 79

PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
TOKEN_QUERY = 0x0008
TokenElevation = 20


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wt.LONG),
        ("dy", wt.LONG),
        ("mouseData", wt.DWORD),
        ("dwFlags", wt.DWORD),
        ("time", wt.DWORD),
        ("dwExtraInfo", ULONG_PTR),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wt.WORD),
        ("wScan", wt.WORD),
        ("dwFlags", wt.DWORD),
        ("time", wt.DWORD),
        ("dwExtraInfo", ULONG_PTR),
    ]


class HARDWAREINPUT(ctypes.Structure):
    _fields_ = [
        ("uMsg", wt.DWORD),
        ("wParamL", wt.WORD),
        ("wParamH", wt.WORD),
    ]


class INPUT_UNION(ctypes.Union):
    _fields_ = [
        ("mi", MOUSEINPUT),
        ("ki", KEYBDINPUT),
        ("hi", HARDWAREINPUT),
    ]


class INPUT(ctypes.Structure):
    _fields_ = [
        ("type", wt.DWORD),
        ("union", INPUT_UNION),
    ]


class POINT(ctypes.Structure):
    _fields_ = [("x", wt.LONG), ("y", wt.LONG)]


class RECT(ctypes.Structure):
    _fields_ = [("left", wt.LONG), ("top", wt.LONG), ("right", wt.LONG), ("bottom", wt.LONG)]


user32.SendInput.argtypes = [wt.UINT, ctypes.POINTER(INPUT), ctypes.c_int]
user32.SendInput.restype = wt.UINT
user32.GetCursorPos.argtypes = [ctypes.POINTER(POINT)]
user32.GetCursorPos.restype = wt.BOOL
user32.GetForegroundWindow.restype = wt.HWND
user32.GetWindowTextLengthW.argtypes = [wt.HWND]
user32.GetWindowTextLengthW.restype = ctypes.c_int
user32.GetWindowTextW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
user32.GetWindowTextW.restype = ctypes.c_int
user32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(RECT)]
user32.GetWindowRect.restype = wt.BOOL
user32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
user32.GetWindowThreadProcessId.restype = wt.DWORD
user32.IsWindowVisible.argtypes = [wt.HWND]
user32.IsWindowVisible.restype = wt.BOOL
user32.ShowWindow.argtypes = [wt.HWND, ctypes.c_int]
user32.ShowWindow.restype = wt.BOOL
user32.SetForegroundWindow.argtypes = [wt.HWND]
user32.SetForegroundWindow.restype = wt.BOOL
WNDENUMPROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
user32.EnumWindows.argtypes = [WNDENUMPROC, wt.LPARAM]
user32.EnumWindows.restype = wt.BOOL
user32.OpenClipboard.argtypes = [wt.HWND]
user32.OpenClipboard.restype = wt.BOOL
user32.CloseClipboard.restype = wt.BOOL
user32.EmptyClipboard.restype = wt.BOOL
user32.GetClipboardData.argtypes = [wt.UINT]
user32.GetClipboardData.restype = wt.HANDLE
user32.SetClipboardData.argtypes = [wt.UINT, wt.HANDLE]
user32.SetClipboardData.restype = wt.HANDLE
kernel32.GlobalLock.argtypes = [wt.HANDLE]
kernel32.GlobalLock.restype = ctypes.c_void_p
kernel32.GlobalUnlock.argtypes = [wt.HANDLE]
kernel32.GlobalUnlock.restype = wt.BOOL
kernel32.GlobalAlloc.argtypes = [wt.UINT, ctypes.c_size_t]
kernel32.GlobalAlloc.restype = wt.HANDLE
kernel32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
kernel32.OpenProcess.restype = wt.HANDLE
kernel32.CloseHandle.argtypes = [wt.HANDLE]
kernel32.CloseHandle.restype = wt.BOOL
kernel32.QueryFullProcessImageNameW.argtypes = [wt.HANDLE, wt.DWORD, wt.LPWSTR, ctypes.POINTER(wt.DWORD)]
kernel32.QueryFullProcessImageNameW.restype = wt.BOOL
advapi32.OpenProcessToken.argtypes = [wt.HANDLE, wt.DWORD, ctypes.POINTER(wt.HANDLE)]
advapi32.OpenProcessToken.restype = wt.BOOL
advapi32.GetTokenInformation.argtypes = [
    wt.HANDLE, ctypes.c_int, ctypes.c_void_p, wt.DWORD, ctypes.POINTER(wt.DWORD)
]
advapi32.GetTokenInformation.restype = wt.BOOL

# Virtual-Key Codes (Windows)
VK_MAP = {
    "backspace": 0x08, "tab": 0x09, "enter": 0x0D, "return": 0x0D,
    "shift": 0x10, "ctrl": 0x11, "control": 0x11, "alt": 0x12, "option": 0x12,
    "pause": 0x13, "capslock": 0x14, "esc": 0x1B, "escape": 0x1B,
    "space": 0x20, "pageup": 0x21, "pagedown": 0x22, "end": 0x23, "home": 0x24,
    "left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28,
    "printscreen": 0x2C, "insert": 0x2D, "delete": 0x2E,
    "win": 0x5B, "super": 0x5B, "meta": 0x5B, "cmd": 0x11,  # Map macOS cmd -> Windows ctrl by default
    "lwin": 0x5B, "rwin": 0x5C,
    "volume_mute": 0xAD, "volume_down": 0xAE, "volume_up": 0xAF,
    ";": 0xBA, "=": 0xBB, ",": 0xBC, "-": 0xBD, ".": 0xBE, "/": 0xBF,
    "`": 0xC0, "[": 0xDB, "\\": 0xDC, "]": 0xDD, "'": 0xDE,
}
for _c in "abcdefghijklmnopqrstuvwxyz":
    VK_MAP[_c] = ord(_c.upper())
for _d in "0123456789":
    VK_MAP[_d] = ord(_d)
for _i in range(1, 25):
    VK_MAP[f"f{_i}"] = 0x6F + _i

EXTENDED_VKS = {
    0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28,
    0x2D, 0x2E, 0x5B, 0x5C,
}

SENSITIVE_PROCESSES = {
    "1password.exe", "keepass.exe", "keepassxc.exe", "bitwarden.exe",
    "lastpass.exe", "dashlane.exe", "enpass.exe", "regedit.exe",
    "mmc.exe", "taskmgr.exe",
}
SENSITIVE_TITLE_PATTERN = re.compile(
    r"(1password|keepass|bitwarden|支付|收银台|付款|转账|网上银行|网银|安全中心|密码管理|alipay|paypal|checkout|billing|login\s*password|验证码|regedit|组策略)",
    re.IGNORECASE,
)

held_vks = set()
held_mouse_button = None


def send_inputs(items):
    if not items:
        return 0
    arr = (INPUT * len(items))(*items)
    return user32.SendInput(len(items), arr, ctypes.sizeof(INPUT))


def to_absolute(x, y):
    vx = user32.GetSystemMetrics(SM_XVIRTUALSCREEN)
    vy = user32.GetSystemMetrics(SM_YVIRTUALSCREEN)
    vw = max(1, user32.GetSystemMetrics(SM_CXVIRTUALSCREEN))
    vh = max(1, user32.GetSystemMetrics(SM_CYVIRTUALSCREEN))
    nx = int(round(((x - vx) * 65535.0) / max(1, vw - 1)))
    ny = int(round(((y - vy) * 65535.0) / max(1, vh - 1)))
    nx = max(0, min(65535, nx))
    ny = max(0, min(65535, ny))
    return nx, ny


def make_mouse(dx=0, dy=0, data=0, flags=0):
    inp = INPUT()
    inp.type = INPUT_MOUSE
    inp.union.mi = MOUSEINPUT(dx, dy, data & 0xFFFFFFFF, flags, 0, 0)
    return inp


def make_key(vk=0, scan=0, flags=0):
    inp = INPUT()
    inp.type = INPUT_KEYBOARD
    inp.union.ki = KEYBDINPUT(vk, scan, flags, 0, 0)
    return inp


def move_mouse(x, y):
    nx, ny = to_absolute(x, y)
    send_inputs([make_mouse(nx, ny, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK)])


def button_flags(button):
    if button == 1 or button == "right":
        return MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP
    if button == 2 or button == "middle":
        return MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP
    return MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP


def mouse_down(x, y, button=0):
    global held_mouse_button
    nx, ny = to_absolute(x, y)
    down_f, _ = button_flags(button)
    held_mouse_button = button
    send_inputs([make_mouse(nx, ny, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK | down_f)])


def mouse_up(x, y, button=0):
    global held_mouse_button
    nx, ny = to_absolute(x, y)
    _, up_f = button_flags(button)
    if held_mouse_button == button:
        held_mouse_button = None
    send_inputs([make_mouse(nx, ny, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK | up_f)])


def mouse_scroll(dx=0, dy=0):
    items = []
    if dy:
        # Match Windows WHEEL_DELTA (120 per notch). Scale pixel-like scroll deltas gently.
        delta_y = int(dy)
        if abs(delta_y) < 30:
            delta_y = delta_y * 40
        items.append(make_mouse(0, 0, -delta_y, MOUSEEVENTF_WHEEL))
    if dx:
        delta_x = int(dx)
        if abs(delta_x) < 30:
            delta_x = delta_x * 40
        items.append(make_mouse(0, 0, delta_x, MOUSEEVENTF_HWHEEL))
    send_inputs(items)


def resolve_vk(name):
    if name == " ":
        return VK_MAP["space"]
    key = str(name).strip().lower()
    if key.startswith("arrow"):
        key = key[5:]
    if key in ("command", "commandorcontrol", "⌘"):
        key = "ctrl"
    if key not in VK_MAP:
        raise ValueError(f"Unknown key: {name}")
    return VK_MAP[key]


def key_event(vk, down):
    flags = 0
    if vk in EXTENDED_VKS:
        flags |= KEYEVENTF_EXTENDEDKEY
    if not down:
        flags |= KEYEVENTF_KEYUP
        held_vks.discard(vk)
    else:
        held_vks.add(vk)
    send_inputs([make_key(vk, 0, flags)])


def send_unicode_text(text):
    items = []
    for ch in text:
        if ch == "\r":
            continue
        if ch == "\n":
            items.append(make_key(VK_MAP["enter"], 0, 0))
            items.append(make_key(VK_MAP["enter"], 0, KEYEVENTF_KEYUP))
            continue
        if ch == "\t":
            items.append(make_key(VK_MAP["tab"], 0, 0))
            items.append(make_key(VK_MAP["tab"], 0, KEYEVENTF_KEYUP))
            continue
        raw = ch.encode("utf-16-le")
        for (unit,) in struct.iter_unpack("<H", raw):
            items.append(make_key(0, unit, KEYEVENTF_UNICODE))
            items.append(make_key(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP))
        if len(items) >= 40:
            send_inputs(items)
            items = []
            time.sleep(0.002)
    if items:
        send_inputs(items)


def release_all():
    global held_mouse_button
    if held_mouse_button is not None:
        pt = get_cursor()
        mouse_up(pt["x"], pt["y"], held_mouse_button)
        held_mouse_button = None
    for vk in list(held_vks):
        key_event(vk, False)
    held_vks.clear()


def get_cursor():
    pt = POINT()
    if user32.GetCursorPos(ctypes.byref(pt)):
        return {"x": int(pt.x), "y": int(pt.y)}
    return {"x": 0, "y": 0}


def is_process_elevated(pid):
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        # Access denied often means elevated or protected process when caller is standard user.
        return ctypes.get_last_error() == 5
    try:
        token = wt.HANDLE()
        if not advapi32.OpenProcessToken(handle, TOKEN_QUERY, ctypes.byref(token)):
            return False
        try:
            elevation = wt.DWORD(0)
            size = wt.DWORD(ctypes.sizeof(elevation))
            if advapi32.GetTokenInformation(
                token, TokenElevation, ctypes.byref(elevation), size, ctypes.byref(size)
            ):
                return bool(elevation.value)
            return False
        finally:
            kernel32.CloseHandle(token)
    finally:
        kernel32.CloseHandle(handle)


def get_process_name(pid):
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(512)
        size = wt.DWORD(512)
        if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return os.path.basename(buf.value)
        return ""
    finally:
        kernel32.CloseHandle(handle)


def get_active_window():
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return {
            "hwnd": 0, "title": "", "processName": "", "pid": 0,
            "rect": [0, 0, 0, 0], "isElevated": False, "isSensitive": False,
        }
    length = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(max(1, length + 1))
    user32.GetWindowTextW(hwnd, buf, length + 1)
    title = buf.value or ""
    pid = wt.DWORD(0)
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    proc_name = get_process_name(pid.value)
    rect = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    elevated = is_process_elevated(pid.value)
    sensitive = (
        proc_name.lower() in SENSITIVE_PROCESSES
        or bool(SENSITIVE_TITLE_PATTERN.search(title))
    )
    return {
        "hwnd": int(hwnd),
        "title": title[:240],
        "processName": proc_name,
        "pid": int(pid.value),
        "rect": [int(rect.left), int(rect.top), int(rect.right), int(rect.bottom)],
        "isElevated": bool(elevated),
        "isSensitive": bool(sensitive),
    }


def list_visible_windows(limit=24):
    windows = []

    def _cb(hwnd, _lparam):
        if len(windows) >= limit:
            return False
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = (buf.value or "").strip()
        if not title:
            return True
        pid = wt.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        proc = get_process_name(pid.value)
        if proc.lower() in SENSITIVE_PROCESSES or SENSITIVE_TITLE_PATTERN.search(title):
            return True
        windows.append({"hwnd": int(hwnd), "title": title[:160], "processName": proc, "pid": int(pid.value)})
        return True

    user32.EnumWindows(WNDENUMPROC(_cb), 0)
    return {"windows": windows}


def focus_matching_window(query="", hwnd=0):
    target_hwnd = int(hwnd or 0)
    matched = None
    if not target_hwnd and query:
        q = str(query).strip().lower()
        for win in list_visible_windows(limit=50)["windows"]:
            hay = f"{win['title']} {win['processName']}".lower()
            if q in hay:
                target_hwnd = win["hwnd"]
                matched = win
                break
    if not target_hwnd:
        return {"ok": False, "error": f"未找到匹配窗口：{query}"}
    user32.ShowWindow(target_hwnd, 9)  # SW_RESTORE
    user32.SetForegroundWindow(target_hwnd)
    return {"ok": True, "hwnd": target_hwnd, "title": matched["title"] if matched else query}


CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002


def read_clipboard_text():
    if not user32.OpenClipboard(None):
        return {"ok": False, "text": ""}
    try:
        handle = user32.GetClipboardData(CF_UNICODETEXT)
        if not handle:
            return {"ok": True, "text": ""}
        ptr = kernel32.GlobalLock(handle)
        if not ptr:
            return {"ok": True, "text": ""}
        try:
            text = ctypes.wstring_at(ptr)
            return {"ok": True, "text": text[:20000]}
        finally:
            kernel32.GlobalUnlock(handle)
    finally:
        user32.CloseClipboard()


def write_clipboard_text(text):
    raw = (str(text) + "\0").encode("utf-16-le")
    if not user32.OpenClipboard(None):
        raise RuntimeError("无法打开剪贴板")
    try:
        user32.EmptyClipboard()
        hmem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(raw))
        if not hmem:
            raise RuntimeError("剪贴板内存分配失败")
        ptr = kernel32.GlobalLock(hmem)
        try:
            ctypes.memmove(ptr, raw, len(raw))
        finally:
            kernel32.GlobalUnlock(hmem)
        user32.SetClipboardData(CF_UNICODETEXT, hmem)
        return {"ok": True, "length": len(str(text))}
    finally:
        user32.CloseClipboard()


def control_volume(action="mute", steps=4):
    act = str(action or "mute").lower()
    if act == "mute":
        key_event(VK_MAP["volume_mute"], True)
        key_event(VK_MAP["volume_mute"], False)
        return {"ok": True, "action": "mute"}
    vk = VK_MAP["volume_up"] if act == "up" else VK_MAP["volume_down"]
    for _ in range(max(1, min(15, int(steps)))):
        key_event(vk, True)
        key_event(vk, False)
        time.sleep(0.015)
    return {"ok": True, "action": act, "steps": int(steps)}


# --- Lazy Windows UI Automation (Microsoft UFO²-inspired control tree + direct invoke/value) ---
_uia_client = None
_uia_mod = None
_uia_init_failed = False
_uia_cache = {}
_uia_cache_hwnd = 0

UIA_INVOKE_PATTERN_ID = 10000
UIA_VALUE_PATTERN_ID = 10002

INTERACTIVE_CONTROL_TYPES = {
    50000: "Button",
    50002: "CheckBox",
    50003: "ComboBox",
    50004: "Edit",
    50005: "Hyperlink",
    50007: "ListItem",
    50011: "MenuItem",
    50013: "RadioButton",
    50018: "TabItem",
    50020: "Text",
    50023: "TreeItem",
    50030: "Document",
}


def init_uia():
    global _uia_client, _uia_mod, _uia_init_failed
    if _uia_client is not None:
        return _uia_client
    if _uia_init_failed:
        return None
    try:
        import comtypes
        import comtypes.client
        comtypes.CoInitialize()
        _uia_mod = comtypes.client.GetModule("UIAutomationCore.dll")
        _uia_client = comtypes.client.CreateObject(
            "{ff48dba4-60ef-4201-aa87-54103eef594e}",
            interface=_uia_mod.IUIAutomation,
        )
        return _uia_client
    except Exception:
        _uia_init_failed = True
        return None


def get_uia_tree(max_elements=40, max_depth=6, budget_ms=95):
    global _uia_cache, _uia_cache_hwnd
    win = get_active_window()
    if not win["hwnd"] or win["isSensitive"]:
        _uia_cache = {}
        _uia_cache_hwnd = 0
        return {"window": win, "elements": [], "elapsedMs": 0}
    started = time.perf_counter()
    client = init_uia()
    if client is None:
        return {"window": win, "elements": [], "elapsedMs": 0, "uiaAvailable": False}
    elements = []
    next_cache = {}
    deadline = started + (budget_ms / 1000.0)
    try:
        root = client.ElementFromHandle(win["hwnd"])
        cond = client.CreateTrueCondition()
        # TreeScope_Subtree = 4; single native C++ traversal is far faster than Python BFS
        arr = root.FindAll(4, cond)
        total = min(arr.Length if arr else 0, 260)
        for idx in range(total):
            if len(elements) >= max_elements or time.perf_counter() >= deadline:
                break
            try:
                node = arr.GetElement(idx)
                ctype = int(node.CurrentControlType)
                if ctype not in INTERACTIVE_CONTROL_TYPES:
                    continue
                name = (node.CurrentName or "").strip()
                enabled = bool(node.CurrentIsEnabled)
                offscreen = bool(node.CurrentIsOffscreen)
                rect = node.CurrentBoundingRectangle
                w = int(rect.right - rect.left)
                h = int(rect.bottom - rect.top)
                if enabled and not offscreen and w > 4 and h > 4 and (name or ctype == 50004):
                    eid = len(elements) + 1
                    cx = int((rect.left + rect.right) // 2)
                    cy = int((rect.top + rect.bottom) // 2)
                    item = {
                        "id": eid,
                        "type": INTERACTIVE_CONTROL_TYPES[ctype],
                        "name": name[:80],
                        "rect": [int(rect.left), int(rect.top), int(rect.right), int(rect.bottom)],
                        "cx": cx,
                        "cy": cy,
                    }
                    elements.append(item)
                    next_cache[eid] = {"node": node, **item}
            except Exception:
                continue
    except Exception:
        pass
    _uia_cache = next_cache
    _uia_cache_hwnd = win["hwnd"]
    elapsed_ms = int(round((time.perf_counter() - started) * 1000))
    return {"window": win, "elements": elements, "elapsedMs": elapsed_ms, "uiaAvailable": True}


def _resolve_uia_entry(target_id=None, target_name=None):
    if not _uia_cache:
        get_uia_tree(max_elements=45, budget_ms=110)
    if target_id is not None:
        try:
            entry = _uia_cache.get(int(target_id))
            if entry:
                return entry
        except Exception:
            pass
    if target_name:
        q = str(target_name).strip().lower()
        if q:
            for entry in _uia_cache.values():
                if entry["name"].lower() == q:
                    return entry
            for entry in _uia_cache.values():
                if q in entry["name"].lower():
                    return entry
    return None


def uia_click_element(target_id=None, target_name=None):
    entry = _resolve_uia_entry(target_id, target_name)
    if not entry:
        raise ValueError(f"未找到匹配的 UIA 控件（id={target_id}, name={target_name}）")
    node = entry["node"]
    # Priority 1: Native UIA InvokePattern (immune to mouse offset & DPI scaling)
    if _uia_mod is not None:
        try:
            pat = node.GetCurrentPattern(UIA_INVOKE_PATTERN_ID)
            if pat:
                invoke = pat.QueryInterface(_uia_mod.IUIAutomationInvokePattern)
                invoke.Invoke()
                return {"ok": True, "method": "uia_invoke", "id": entry["id"], "name": entry["name"], "cx": entry["cx"], "cy": entry["cy"]}
        except Exception:
            pass
    # Priority 2: Exact UIA bounding-box physical click fallback
    cx, cy = int(entry["cx"]), int(entry["cy"])
    move_mouse(cx, cy)
    mouse_down(cx, cy, 0)
    mouse_up(cx, cy, 0)
    return {"ok": True, "method": "uia_rect_click", "id": entry["id"], "name": entry["name"], "cx": cx, "cy": cy}


def uia_set_element_text(target_id=None, target_name=None, text="", submit=False):
    entry = _resolve_uia_entry(target_id, target_name)
    if not entry:
        raise ValueError(f"未找到匹配的 UIA 输入控件（id={target_id}, name={target_name}）")
    node = entry["node"]
    val = str(text or "")
    method = "uia_unicode_fallback"
    used_value_pattern = False
    if _uia_mod is not None:
        try:
            pat = node.GetCurrentPattern(UIA_VALUE_PATTERN_ID)
            if pat:
                vp = pat.QueryInterface(_uia_mod.IUIAutomationValuePattern)
                if not bool(vp.CurrentIsReadOnly):
                    try:
                        node.SetFocus()
                    except Exception:
                        pass
                    vp.SetValue(val)
                    used_value_pattern = True
                    method = "uia_value_pattern"
        except Exception:
            used_value_pattern = False
    if not used_value_pattern:
        cx, cy = int(entry["cx"]), int(entry["cy"])
        move_mouse(cx, cy)
        mouse_down(cx, cy, 0)
        mouse_up(cx, cy, 0)
        time.sleep(0.03)
        # Select existing text before replacing
        key_event(VK_MAP["ctrl"], True)
        key_event(VK_MAP["a"], True)
        key_event(VK_MAP["a"], False)
        key_event(VK_MAP["ctrl"], False)
        time.sleep(0.02)
        send_unicode_text(val)
    if submit:
        time.sleep(0.03)
        key_event(VK_MAP["enter"], True)
        key_event(VK_MAP["enter"], False)
    return {"ok": True, "method": method, "id": entry["id"], "name": entry["name"], "submit": bool(submit), "cx": entry["cx"], "cy": entry["cy"]}


APP_ALIASES = {
    "chrome": ["chrome.exe", r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"],
    "浏览器": ["chrome.exe", r"C:\Program Files\Google\Chrome\Application\chrome.exe", "msedge.exe"],
    "browser": ["chrome.exe", r"C:\Program Files\Google\Chrome\Application\chrome.exe", "msedge.exe"],
    "谷歌浏览器": ["chrome.exe", r"C:\Program Files\Google\Chrome\Application\chrome.exe"],
    "edge": ["msedge.exe", r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"],
    "notepad": ["notepad.exe"],
    "记事本": ["notepad.exe"],
    "calc": ["calc.exe"],
    "计算器": ["calc.exe"],
    "explorer": ["explorer.exe"],
    "资源管理器": ["explorer.exe"],
    "文件管理器": ["explorer.exe"],
    "我的电脑": ["explorer.exe"],
    "cmd": ["cmd.exe"],
    "终端": ["wt.exe", "powershell.exe"],
    "terminal": ["wt.exe", "powershell.exe"],
    "powershell": ["powershell.exe"],
    "vscode": ["code.cmd", "code.exe"],
    "vs code": ["code.cmd", "code.exe"],
    "设置": ["ms-settings:"],
    "settings": ["ms-settings:"],
    "画图": ["mspaint.exe"],
    "paint": ["mspaint.exe"],
    "微信": ["WeChat.exe", "Weixin.exe"],
    "wechat": ["WeChat.exe", "Weixin.exe"],
    "qq": ["QQ.exe"],
    "钉钉": ["DingTalkLauncher.exe", "DingTalk.exe"],
    "飞书": ["Feishu.exe", "Lark.exe"],
    "wps": ["wps.exe", "ksolaunch.exe"],
    "word": ["WINWORD.EXE", "wps.exe"],
    "excel": ["EXCEL.EXE", "et.exe"],
    "ppt": ["POWERPNT.EXE", "wpp.exe"],
    "powerpoint": ["POWERPNT.EXE", "wpp.exe"],
    "网易云音乐": ["cloudmusic.exe"],
    "网易云": ["cloudmusic.exe"],
    "qq音乐": ["QQMusic.exe"],
    "qqmusic": ["QQMusic.exe"],
    "音乐": ["QQMusic.exe", "cloudmusic.exe"],
}


def find_app_in_registry(exe_name):
    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(hive, rf"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}") as k:
                val, _ = winreg.QueryValueEx(k, None)
                if val and os.path.exists(val.strip('"')):
                    return val.strip('"')
        except OSError:
            continue
    return None


def find_start_menu_shortcut(query):
    q = query.strip().lower()
    if not q:
        return None
    roots = [
        os.path.join(os.environ.get("ProgramData", r"C:\ProgramData"), r"Microsoft\Windows\Start Menu\Programs"),
        os.path.join(os.environ.get("APPDATA", ""), r"Microsoft\Windows\Start Menu\Programs"),
        os.path.join(os.path.expanduser("~"), "Desktop"),
    ]
    for root in roots:
        if not root or not os.path.isdir(root):
            continue
        for dirpath, _dirs, files in os.walk(root):
            for fname in files:
                if not fname.lower().endswith(".lnk"):
                    continue
                stem = fname[:-4].lower()
                if q == stem or q in stem:
                    return os.path.join(dirpath, fname)
    return None


def _try_focus_after_launch(query, wait_sec=0.18, retries=6):
    try:
        if wait_sec > 0:
            time.sleep(wait_sec)
        for _ in range(max(1, int(retries))):
            res = focus_matching_window(query=query)
            if isinstance(res, dict) and res.get("ok"):
                return
            time.sleep(0.16)
    except Exception:
        pass


def open_windows_app(app_name):
    raw = str(app_name or "").strip()
    if not raw:
        raise ValueError("Missing app name")
    key = raw.lower()
    candidates = APP_ALIASES.get(key, [raw, raw + ".exe"])

    for cand in candidates:
        if cand.endswith(":"):
            os.startfile(cand)
            _try_focus_after_launch(raw, 0.2)
            return {"ok": True, "app": raw, "launched": cand}
        if os.path.exists(cand):
            subprocess.Popen([cand], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
            _try_focus_after_launch(os.path.splitext(os.path.basename(cand))[0], 0.22)
            return {"ok": True, "app": raw, "launched": cand}
        resolved = shutil.which(cand)
        if resolved:
            subprocess.Popen([resolved], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
            _try_focus_after_launch(os.path.splitext(os.path.basename(resolved))[0], 0.22)
            return {"ok": True, "app": raw, "launched": resolved}
        reg_path = find_app_in_registry(cand)
        if reg_path:
            subprocess.Popen([reg_path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
            _try_focus_after_launch(os.path.splitext(os.path.basename(reg_path))[0], 0.22)
            return {"ok": True, "app": raw, "launched": reg_path}

    shortcut = find_start_menu_shortcut(raw)
    if shortcut:
        os.startfile(shortcut)
        _try_focus_after_launch(raw, 0.25)
        return {"ok": True, "app": raw, "launched": shortcut}

    # Final safe attempt via os.startfile if executable name has no shell metacharacters
    if re.fullmatch(r"[A-Za-z0-9._ -]{1,64}", raw):
        try:
            os.startfile(raw)
            _try_focus_after_launch(raw, 0.25)
            return {"ok": True, "app": raw, "launched": raw}
        except OSError:
            pass
    raise ValueError(f"未找到可启动的应用：{raw}")


def open_windows_url(url):
    u = str(url or "").strip()
    if not re.match(r"^https?://", u, re.IGNORECASE):
        raise ValueError("仅支持打开 http:// 或 https:// 网页链接")
    for browser_exe in (
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ):
        if os.path.exists(browser_exe):
            subprocess.Popen([browser_exe, u], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
            _try_focus_after_launch(os.path.splitext(os.path.basename(browser_exe))[0], 0.22)
            return {"ok": True, "url": u, "browser": os.path.basename(browser_exe)}
    os.startfile(u)
    return {"ok": True, "url": u, "browser": "default"}


def get_island_status():
    class SYSTEM_POWER_STATUS(ctypes.Structure):
        _fields_ = [
            ("ACLineStatus", ctypes.c_ubyte),
            ("BatteryFlag", ctypes.c_ubyte),
            ("BatteryLifePercent", ctypes.c_ubyte),
            ("SystemStatusFlag", ctypes.c_ubyte),
            ("BatteryLifeTime", ctypes.c_ulong),
            ("BatteryFullLifeTime", ctypes.c_ulong),
        ]

    sps = SYSTEM_POWER_STATUS()
    has_pwr = bool(kernel32.GetSystemPowerStatus(ctypes.byref(sps)))
    pct = int(sps.BatteryLifePercent) if has_pwr and sps.BatteryLifePercent <= 100 else None
    ac_online = bool(sps.ACLineStatus == 1) if has_pwr else False
    no_battery = bool(sps.BatteryFlag == 128) if has_pwr else False

    quns = ctypes.c_int(0)
    try:
        ctypes.windll.shell32.SHQueryUserNotificationState(ctypes.byref(quns))
    except Exception:
        pass
    # 2=QUNS_BUSY (fullscreen), 3=QUNS_RUNNING_D3D_FULL_SCREEN, 4=QUNS_PRESENTATION_MODE
    fullscreen = quns.value in (2, 3, 4)

    # Also detect borderless fullscreen video (e.g., Bilibili/YouTube F11 in Chrome/Edge)
    if not fullscreen:
        try:
            fg = user32.GetForegroundWindow()
            if fg:
                pid = wt.DWORD(0)
                user32.GetWindowThreadProcessId(fg, ctypes.byref(pid))
                proc = get_process_name(pid.value).lower()
                if proc not in ("explorer.exe", "shellexperiencehost.exe", "searchhost.exe", "electron.exe"):
                    rect = wt.RECT()
                    if user32.GetWindowRect(fg, ctypes.byref(rect)):
                        mon = user32.MonitorFromWindow(fg, 2)
                        class MONITORINFO(ctypes.Structure):
                            _fields_ = [("cbSize", wt.DWORD), ("rcMonitor", wt.RECT), ("rcWork", wt.RECT), ("dwFlags", wt.DWORD)]
                        mi = MONITORINFO()
                        mi.cbSize = ctypes.sizeof(MONITORINFO)
                        if mon and user32.GetMonitorInfoW(mon, ctypes.byref(mi)):
                            m = mi.rcMonitor
                            if (rect.left <= m.left + 1 and rect.top <= m.top + 1
                                    and rect.right >= m.right - 1 and rect.bottom >= m.bottom - 1):
                                fullscreen = True
        except Exception:
            pass

    return {
        "battery": None if no_battery or pct is None else {
            "percent": pct,
            "charging": ac_online,
            "statusLabel": "已充满" if (ac_online and pct >= 99) else ("正在充电" if ac_online else "使用电池"),
        },
        "fullscreen": fullscreen,
        "quns": int(quns.value),
    }


def send_media_key(action="play_pause"):
    vk_map = {
        "play_pause": 0xB3,
        "next": 0xB0,
        "prev": 0xB1,
        "stop": 0xB2,
    }
    vk = vk_map.get(str(action or "play_pause").lower(), 0xB3)
    key_event(vk, True)
    key_event(vk, False)
    return {"ok": True, "action": action}


def handle_request(req):
    op = req.get("op")
    if op == "ping":
        return {
            "ok": True,
            "pid": os.getpid(),
            "inputStructBytes": ctypes.sizeof(INPUT),
            "platform": sys.platform,
        }
    if op == "island_status":
        return get_island_status()
    if op == "media_key":
        return send_media_key(req.get("action", "play_pause"))
    if op == "open_app":
        return open_windows_app(req.get("app"))
    if op == "open_url":
        return open_windows_url(req.get("url"))
    if op == "cursor":
        return get_cursor()
    if op == "active_window":
        return get_active_window()
    if op == "list_windows":
        return list_visible_windows(limit=int(req.get("limit", 24)))
    if op == "focus_window":
        return focus_matching_window(query=req.get("query", ""), hwnd=req.get("hwnd", 0))
    if op == "clipboard_read":
        return read_clipboard_text()
    if op == "clipboard_write":
        return write_clipboard_text(req.get("text", ""))
    if op == "volume_control":
        return control_volume(req.get("action", "mute"), req.get("steps", 4))
    if op == "uia_tree":
        return get_uia_tree(
            max_elements=int(req.get("maxElements", 40)),
            max_depth=int(req.get("maxDepth", 6)),
            budget_ms=int(req.get("budgetMs", 95)),
        )
    if op == "uia_click":
        return uia_click_element(target_id=req.get("targetId", req.get("elementId")), target_name=req.get("name"))
    if op == "uia_set_text":
        return uia_set_element_text(
            target_id=req.get("targetId", req.get("elementId")),
            target_name=req.get("name"),
            text=req.get("text", ""),
            submit=bool(req.get("submit", False)),
        )
    if op == "move":
        move_mouse(int(req["x"]), int(req["y"]))
        return {"ok": True}
    if op == "mouse_down":
        mouse_down(int(req["x"]), int(req["y"]), req.get("button", 0))
        return {"ok": True}
    if op == "mouse_up":
        mouse_up(int(req["x"]), int(req["y"]), req.get("button", 0))
        return {"ok": True}
    if op == "click":
        x, y = int(req["x"]), int(req["y"])
        button = req.get("button", 0)
        count = max(1, min(3, int(req.get("count", 1))))
        move_mouse(x, y)
        for idx in range(count):
            mouse_down(x, y, button)
            mouse_up(x, y, button)
            if idx + 1 < count:
                time.sleep(0.03)
        return {"ok": True}
    if op == "scroll":
        if req.get("x") is not None and req.get("y") is not None:
            move_mouse(int(req["x"]), int(req["y"]))
        mouse_scroll(int(req.get("dx", 0)), int(req.get("dy", 0)))
        return {"ok": True}
    if op == "key_down":
        key_event(resolve_vk(req["key"]), True)
        return {"ok": True}
    if op == "key_up":
        key_event(resolve_vk(req["key"]), False)
        return {"ok": True}
    if op == "press":
        vk = resolve_vk(req["key"])
        key_event(vk, True)
        key_event(vk, False)
        return {"ok": True}
    if op == "hotkey":
        keys = req.get("keys") or []
        vks = [resolve_vk(k) for k in keys]
        for vk in vks:
            key_event(vk, True)
        for vk in reversed(vks):
            key_event(vk, False)
        return {"ok": True}
    if op == "text":
        send_unicode_text(str(req.get("text", "")))
        return {"ok": True}
    if op == "release":
        release_all()
        return {"ok": True}
    raise ValueError(f"Unsupported op: {op}")


def main():
    try:
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    sys.stdout.write(json.dumps({"ready": True, "pid": os.getpid()}) + "\n")
    sys.stdout.flush()
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            value = handle_request(req)
            resp = {"id": req_id, "value": value}
        except Exception as exc:
            resp = {"id": req_id, "error": str(exc)}
        sys.stdout.write(json.dumps(resp, ensure_ascii=True) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    try:
        main()
    finally:
        release_all()
