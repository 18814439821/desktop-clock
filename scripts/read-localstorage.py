"""
从 WebView2 的 LevelDB 日志里翻出指定 key 的 localStorage 值。

用途：真机上验证「天气到底有没有取到」—— 不去截图看界面，而是看它有没有
把结果写进 localStorage（只有请求成功才会写 clock:weather:v1）。

运行：python scripts/read-localstorage.py clock:weather --dir "<leveldb 目录>"
输出：JSON，value 为解析出的对象（可能多条，取最后一条）
"""

import json
import os
import re
import sys


def decode_runs(blob: bytes) -> list[str]:
    """LevelDB 里全是二进制夹杂文本，键值可能是 UTF-8 也可能是 UTF-16LE，
    两种都解一遍，谁命中算谁的（够用就行）。"""
    return [blob.decode("utf-8", errors="ignore"), blob.decode("utf-16-le", errors="ignore")]


def find_values(text: str, key: str) -> list[str]:
    """key 后面紧跟的 {...} 就是 JSON 值（localStorage 的 value 原样存进去）。"""
    values = []
    for match in re.finditer(re.escape(key), text):
        tail = text[match.end() : match.end() + 800]
        brace = tail.find("{")
        if brace < 0:
            continue
        depth = 0
        for index, ch in enumerate(tail[brace:], start=brace):
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    values.append(tail[brace : index + 1])
                    break
    return values


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: read-localstorage.py <key> [--dir <leveldb dir>]")
        return 2

    key = sys.argv[1]
    base = None
    if "--dir" in sys.argv:
        base = sys.argv[sys.argv.index("--dir") + 1]
    if not base:
        base = os.path.join(
            os.environ.get("LOCALAPPDATA", ""),
            "com.yqwl.desktopclock",
            "EBWebView",
            "Default",
            "Local Storage",
            "leveldb",
        )

    if not os.path.isdir(base):
        print(json.dumps({"error": "leveldb dir not found", "dir": base}))
        return 1

    chunks = []
    for name in sorted(os.listdir(base)):
        if not (name.endswith(".log") or name.endswith(".ldb")):
            continue
        with open(os.path.join(base, name), "rb") as handle:
            chunks.append(handle.read())

    text_blobs = decode_runs(b"".join(chunks))
    raw_values = []
    for text in text_blobs:
        raw_values.extend(find_values(text, key))
    parsed = []
    for raw in raw_values:
        try:
            parsed.append(json.loads(raw))
        except json.JSONDecodeError:
            parsed.append({"raw": raw})

    print(json.dumps({"key": key, "count": len(parsed), "value": parsed[-1] if parsed else None}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
