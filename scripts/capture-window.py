"""
截取指定标题的窗口，仅依赖标准库（ctypes + 手写 BMP）。
用途：验证 Tauri 透明无边框窗口的真实渲染效果。
运行：python scripts/capture-window.py "桌面时钟" out.bmp
"""

import ctypes
import struct
import sys
from ctypes import wintypes

user32 = ctypes.WinDLL("user32", use_last_error=True)
gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)

# 必须最先声明 DPI 感知：否则在 150%/200% 缩放的屏幕上，
# Windows 会把窗口坐标虚拟化成缩放后的值，截出来的位置和尺寸全是错的
try:
    ctypes.WinDLL("shcore").SetProcessDpiAwareness(2)  # PROCESS_PER_MONITOR_DPI_AWARE
except Exception:
    user32.SetProcessDPIAware()

SRCCOPY = 0x00CC0020
BI_RGB = 0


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
    _fields_ = [("bmiHeader", BITMAPINFOHEADER), ("bmiColors", wintypes.DWORD * 3)]


def find_window(title):
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def callback(hwnd, _):
        length = user32.GetWindowTextLengthW(hwnd)
        if length == 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        if buf.value == title:
            found.append(hwnd)
            return False
        return True

    user32.EnumWindows(callback, 0)
    return found[0] if found else None


def capture(hwnd, out_path, mode="screen"):
    rect = wintypes.RECT()
    if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
        raise OSError(ctypes.get_last_error(), "GetWindowRect failed")

    width = rect.right - rect.left
    height = rect.bottom - rect.top
    if width <= 0 or height <= 0:
        raise ValueError(f"窗口尺寸异常: {width}x{height}")

    screen_dc = user32.GetDC(0)
    mem_dc = gdi32.CreateCompatibleDC(screen_dc)
    bitmap = gdi32.CreateCompatibleBitmap(screen_dc, width, height)
    gdi32.SelectObject(mem_dc, bitmap)

    if mode == "print":
        # PW_RENDERFULLCONTENT：让窗口自己渲染一帧，不受遮挡影响
        user32.PrintWindow(hwnd, mem_dc, 2)
    else:
        gdi32.BitBlt(mem_dc, 0, 0, width, height, screen_dc, rect.left, rect.top, SRCCOPY)

    info = BITMAPINFO()
    info.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
    info.bmiHeader.biWidth = width
    info.bmiHeader.biHeight = height  # 正数 = 自底向上
    info.bmiHeader.biPlanes = 1
    info.bmiHeader.biBitCount = 24
    info.bmiHeader.biCompression = BI_RGB

    stride = (width * 3 + 3) & ~3
    buffer = ctypes.create_string_buffer(stride * height)
    gdi32.GetDIBits(mem_dc, bitmap, 0, height, buffer, ctypes.byref(info), 0)

    gdi32.DeleteObject(bitmap)
    gdi32.DeleteDC(mem_dc)
    user32.ReleaseDC(0, screen_dc)

    file_header = b"BM" + struct.pack("<IHHI", 54 + len(buffer), 0, 0, 54)
    info_header = struct.pack(
        "<IiiHHIIiiII", 40, width, height, 1, 24, BI_RGB, len(buffer), 0, 0, 0, 0
    )
    with open(out_path, "wb") as f:
        f.write(file_header + info_header + buffer.raw)

    print(f"{width}x{height} -> {out_path}")


def main():
    title = sys.argv[1] if len(sys.argv) > 1 else "桌面时钟"
    out = sys.argv[2] if len(sys.argv) > 2 else "window.bmp"
    mode = sys.argv[3] if len(sys.argv) > 3 else "screen"
    hwnd = find_window(title)
    if not hwnd:
        raise SystemExit(f"未找到标题为「{title}」的窗口")
    visible = user32.IsWindowVisible(hwnd)
    ex = user32.GetWindowLongW(hwnd, -20) & 0xFFFFFFFF
    print(f"hwnd={hwnd} visible={bool(visible)} topmost={bool(ex & 0x8)}")
    capture(hwnd, out, mode)


if __name__ == "__main__":
    main()
