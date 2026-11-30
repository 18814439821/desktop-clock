"""
读真实窗口的外框 / 客户区尺寸和 DPI，用来核对「缩放后重启是否恢复」这类
只有真窗口才有的状态 —— 纯数值，不截图。

运行：
  python scripts/window-rect.py                 # 读尺寸
  python scripts/window-rect.py --resize 500x300  # 先改窗口尺寸再读（模拟用户拉边框）
输出：JSON，含 outer / client / dpi / 逻辑尺寸
"""

import ctypes
import json
import sys
from ctypes import wintypes

user32 = ctypes.WinDLL("user32", use_last_error=True)

try:
    ctypes.WinDLL("shcore").SetProcessDpiAwareness(2)  # PER_MONITOR_DPI_AWARE
except Exception:
    user32.SetProcessDPIAware()

user32.GetDpiForWindow.restype = wintypes.UINT
user32.GetDpiForWindow.argtypes = [wintypes.HWND]


def find_window(title):
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def callback(hwnd, _):
        length = user32.GetWindowTextLengthW(hwnd)
        if length == 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        if buf.value == title and user32.IsWindowVisible(hwnd):
            found.append(hwnd)
            return False
        return True

    user32.EnumWindows(callback, 0)
    return found[0] if found else None


def main():
    args = [a for a in sys.argv[1:]]
    title = "桌面时钟"
    resize = None
    while args:
        arg = args.pop(0)
        if arg == "--resize" and args:
            resize = args.pop(0)
        else:
            title = arg

    hwnd = find_window(title)
    if not hwnd:
        print(json.dumps({"error": "window not found", "title": title}))
        return 1

    if resize:
        w, h = (int(v) for v in resize.lower().split("x"))
        SWP_NOMOVE, SWP_NOZORDER, SWP_NOACTIVATE = 0x0002, 0x0004, 0x0010
        user32.SetWindowPos(hwnd, None, 0, 0, w, h, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE)

    rect = wintypes.RECT()
    client = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    user32.GetClientRect(hwnd, ctypes.byref(client))
    dpi = user32.GetDpiForWindow(hwnd) or 96
    factor = dpi / 96

    print(
        json.dumps(
            {
                "outer": {
                    "x": rect.left,
                    "y": rect.top,
                    "w": rect.right - rect.left,
                    "h": rect.bottom - rect.top,
                },
                "client": {"w": client.right - client.left, "h": client.bottom - client.top},
                "dpi": dpi,
                "logical": {
                    "w": round((client.right - client.left) / factor, 1),
                    "h": round((client.bottom - client.top) / factor, 1),
                },
            }
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
