"""
截取屏幕区域并放大保存为 PNG（仅标准库，便于肉眼/模型辨认小图标）。

用法：
  python scripts/grab.py <x> <y> <w> <h> <scale> <out.png>
  python scripts/grab.py --corner <w> <h> <scale> <out.png>   # 右下角
"""

import struct
import sys
import zlib
import ctypes
from ctypes import wintypes


def grab(x, y, w, h):
    try:
        ctypes.WinDLL("shcore").SetProcessDpiAwareness(2)
    except Exception:
        ctypes.WinDLL("user32").SetProcessDPIAware()
    u = ctypes.WinDLL("user32")
    g = ctypes.WinDLL("gdi32")

    sdc = u.GetDC(0)
    mdc = g.CreateCompatibleDC(sdc)
    bmp = g.CreateCompatibleBitmap(sdc, w, h)
    g.SelectObject(mdc, bmp)
    g.BitBlt(mdc, 0, 0, w, h, sdc, x, y, 0x00CC0020)

    class BI(ctypes.Structure):
        _fields_ = [
            ("s", wintypes.DWORD), ("w", ctypes.c_long), ("h", ctypes.c_long),
            ("p", wintypes.WORD), ("bc", wintypes.WORD), ("cmp", wintypes.DWORD),
            ("sz", wintypes.DWORD), ("x", ctypes.c_long), ("y", ctypes.c_long),
            ("cu", wintypes.DWORD), ("ci", wintypes.DWORD),
        ]

    bi = BI()
    bi.s = ctypes.sizeof(BI)
    bi.w, bi.h, bi.p, bi.bc, bi.cmp = w, h, 1, 24, 0
    stride = (w * 3 + 3) & ~3
    buf = ctypes.create_string_buffer(stride * h)
    g.GetDIBits(mdc, bmp, 0, h, buf, ctypes.byref(bi), 0)
    g.DeleteObject(bmp)
    g.DeleteDC(mdc)
    u.ReleaseDC(0, sdc)
    return stride, buf.raw


def to_png(stride, raw, w, h, scale, path):
    rows = []
    for y in range(h):
        line = raw[y * stride : y * stride + w * 3]
        # BMP 是 BGR 且自下而上，这里翻转并换序
        flipped = raw[(h - 1 - y) * stride : (h - 1 - y) * stride + w * 3]
        row = bytearray()
        for x in range(w):
            b, gr, r = flipped[x * 3], flipped[x * 3 + 1], flipped[x * 3 + 2]
            row += bytes((r, gr, b)) * scale
        rows.append(bytes(row) * scale)

    data = bytearray()
    for row in rows:
        data.append(0)
        data += row

    def chunk(tag, payload):
        body = tag + payload
        return struct.pack(">I", len(payload)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w * scale, h * scale, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(bytes(data), 6))
        + chunk(b"IEND", b"")
    )
    with open(path, "wb") as f:
        f.write(png)
    print(f"{path}: {w}x{h} -> {w * scale}x{h * scale}")


def main():
    u = ctypes.WinDLL("user32")
    if sys.argv[1] == "--corner":
        w, h, scale, out = int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
        x = u.GetSystemMetrics(0) - w
        y = u.GetSystemMetrics(1) - h
    else:
        x, y, w, h, scale = (int(v) for v in sys.argv[1:6])
        out = sys.argv[6]
    stride, raw = grab(x, y, w, h)
    to_png(stride, raw, w, h, scale, out)


if __name__ == "__main__":
    main()
