"""
查看/切换桌面时钟窗口的层级状态，用于验证 M2b。

  python scripts/window-mode.py show            打印扩展样式（置顶/穿透位）
  python scripts/window-mode.py hotkey pin      模拟 Ctrl+Alt+T
  python scripts/window-mode.py hotkey through  模拟 Ctrl+Alt+L
"""

import ctypes
import sys
import time
from ctypes import wintypes

try:
    ctypes.WinDLL("shcore").SetProcessDpiAwareness(2)
except Exception:
    ctypes.WinDLL("user32").SetProcessDPIAware()

u = ctypes.WinDLL("user32", use_last_error=True)

WS_EX_TOPMOST = 0x00000008
WS_EX_TRANSPARENT = 0x00000020

VK_CONTROL = 0x11
VK_MENU = 0x12  # Alt
KEYEVENTF_KEYUP = 0x0002

TITLE = "桌面时钟"


def find_window():
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def cb(hwnd, _):
        n = u.GetWindowTextLengthW(hwnd)
        if n:
            buf = ctypes.create_unicode_buffer(n + 1)
            u.GetWindowTextW(hwnd, buf, n + 1)
            if buf.value == TITLE:
                found.append(hwnd)
                return False
        return True

    u.EnumWindows(cb, 0)
    return found[0] if found else None


def ex_style(hwnd):
    return u.GetWindowLongW(hwnd, -20) & 0xFFFFFFFF


def show():
    hwnd = find_window()
    if not hwnd:
        raise SystemExit("窗口未找到")
    style = ex_style(hwnd)
    print(
        f"topmost={bool(style & WS_EX_TOPMOST)} "
        f"transparent={bool(style & WS_EX_TRANSPARENT)} "
        f"(exstyle=0x{style:08X})"
    )


def hotkey(which):
    vk = 0x54 if which == "pin" else 0x4C  # T / L
    u.keybd_event(VK_CONTROL, 0, 0, 0)
    time.sleep(0.03)
    u.keybd_event(VK_MENU, 0, 0, 0)
    time.sleep(0.03)
    u.keybd_event(vk, 0, 0, 0)
    time.sleep(0.05)
    u.keybd_event(vk, 0, KEYEVENTF_KEYUP, 0)
    time.sleep(0.03)
    u.keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0)
    time.sleep(0.03)
    u.keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)
    time.sleep(0.6)
    print(f"已发送 Ctrl+Alt+{'T' if which == 'pin' else 'L'}")


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "show"
    if cmd == "show":
        show()
    elif cmd == "hotkey":
        hotkey(sys.argv[2] if len(sys.argv) > 2 else "pin")
        show()
    else:
        raise SystemExit(f"未知命令: {cmd}")


if __name__ == "__main__":
    main()
