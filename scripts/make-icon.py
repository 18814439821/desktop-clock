"""
生成多尺寸图标：src-tauri/icons/icon.ico（16/24/32/48/64/128/256 内嵌 PNG）
以及 icon.png（512，给非 Windows 目标备用）。仅依赖标准库。

运行：python scripts/make-icon.py
"""

import math
import os
import struct
import zlib

SIZES = [16, 24, 32, 48, 64, 128, 256]
SS = 3  # 超采样倍数

BG = (23, 23, 26, 255)
FG = (237, 237, 239, 255)
ACCENT = (226, 163, 60, 255)
DESKTOP_HAND = (140, 146, 158, 255)
CLEAR = (0, 0, 0, 0)


def rounded_rect(x, y, left, top, right, bottom, radius):
    if x < left or x > right or y < top or y > bottom:
        return False
    cx = min(max(x, left + radius), right - radius)
    cy = min(max(y, top + radius), bottom - radius)
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2


def dist_to_segment(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    denom = vx * vx + vy * vy
    t = 0.0 if denom == 0 else max(0.0, min(1.0, (wx * vx + wy * vy) / denom))
    dx, dy = px - (ax + t * vx), py - (ay + t * vy)
    return math.hypot(dx, dy)


def render(size, mark=None):
    """按目标尺寸等比绘制，所有几何量都以 size 为基准，缩小时不会变形。

    mark: None=置顶态, "desktop"=贴桌面, "through"=穿透。
    托盘图标在 16px 下细节基本看不清，所以状态差异靠「颜色 + 大块几何」传达，
    而不是靠小而精确的角标。
    """
    big = size * SS
    unit = big / 256.0
    cx = cy = big / 2

    hand_color = FG if mark != "desktop" else DESKTOP_HAND

    pad = 8 * unit
    radius = 58 * unit
    ring_outer, ring_inner = 86 * unit, 76 * unit
    hour_len, min_len = 44 * unit, 62 * unit
    hour_w, min_w = 5 * unit, 4 * unit
    center_r, dot_r = 9 * unit, 6 * unit
    hand_w_min = max(1.4 * unit, 1.0)  # 小尺寸下别细到看不见

    def hand_end(angle_deg, length):
        rad = math.radians(angle_deg)
        return cx + length * math.sin(rad), cy - length * math.cos(rad)

    hx, hy = hand_end(305, hour_len)
    mx, my = hand_end(60, min_len)
    hw = max(hour_w, hand_w_min * 1.2)
    mw = max(min_w, hand_w_min)

    # 贴桌面：底部一条「地板线」，视觉上像压在桌面上
    floor_top = 196 * unit
    floor_bottom = 210 * unit
    floor_left, floor_right = 62 * unit, 194 * unit

    # 穿透：整枚图标画一条对角斜杠，16px 下也一眼能认
    slash_w = 13 * unit
    slash_a, slash_b = (58 * unit, 198 * unit), (198 * unit, 58 * unit)

    rows = []
    for y in range(big):
        row = bytearray()
        for x in range(big):
            px, py = x + 0.5, y + 0.5
            if not rounded_rect(px, py, pad, pad, big - pad, big - pad, radius):
                row += bytes(CLEAR)
                continue
            color = BG
            d = math.hypot(px - cx, py - cy)
            if ring_inner <= d <= ring_outer:
                color = FG
            elif dist_to_segment(px, py, cx, cy, hx, hy) <= hw / 2:
                color = hand_color
            elif dist_to_segment(px, py, cx, cy, mx, my) <= mw / 2:
                color = ACCENT
            elif d <= center_r:
                color = FG
            elif d <= dot_r:
                color = ACCENT

            if mark == "desktop" and floor_top <= py <= floor_bottom and floor_left <= px <= floor_right:
                color = DESKTOP_HAND
            if mark == "through" and dist_to_segment(px, py, *slash_a, *slash_b) <= slash_w / 2:
                color = ACCENT

            row += bytes(color)
        rows.append(bytes(row))
    return rows


def downsample(rows, size):
    out = bytearray()
    for y in range(size):
        out.append(0)  # PNG filter: none
        for x in range(size):
            r = g = b = a = 0
            for dy in range(SS):
                base = rows[y * SS + dy]
                for dx in range(SS):
                    i = (x * SS + dx) * 4
                    r += base[i]
                    g += base[i + 1]
                    b += base[i + 2]
                    a += base[i + 3]
            n = SS * SS
            out += bytes((r // n, g // n, b // n, a // n))
    return bytes(out)


def png_bytes(size, mark=None):
    raw = downsample(render(size, mark), size)

    def chunk(tag, data):
        payload = tag + data
        return struct.pack(">I", len(data)) + payload + struct.pack(">I", zlib.crc32(payload) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def main():
    out_dir = os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src-tauri", "icons"
    )
    os.makedirs(out_dir, exist_ok=True)

    images = [(size, png_bytes(size)) for size in SIZES]

    # ICO：目录项 6 字节头 + 每个 16 字节目录 + 图像数据（PNG 可直接内嵌）
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = b""
    payload = b""
    for size, data in images:
        entries += struct.pack(
            "<BBBBHHII",
            0 if size >= 256 else size,
            0 if size >= 256 else size,
            0,
            0,
            1,
            32,
            len(data),
            offset,
        )
        payload += data
        offset += len(data)

    ico_path = os.path.join(out_dir, "icon.ico")
    with open(ico_path, "wb") as f:
        f.write(header + entries + payload)

    png_path = os.path.join(out_dir, "icon.png")
    with open(png_path, "wb") as f:
        f.write(png_bytes(512))

    # 托盘三态：64px 足够，系统会自行缩放到 16/20/24/32
    for name, mark in (("tray-top", None), ("tray-desktop", "desktop"), ("tray-through", "through")):
        data = png_bytes(64, mark)
        with open(os.path.join(out_dir, f"{name}.png"), "wb") as f:
            f.write(data)
        print(f"icons/{name}.png: 64x64, {len(data)} bytes")

    print(f"{ico_path}: {len(header + entries + payload)} bytes, {len(images)} sizes {SIZES}")
    print(f"{png_path}: 512x512")


if __name__ == "__main__":
    main()
