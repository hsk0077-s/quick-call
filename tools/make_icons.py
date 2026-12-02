# -*- coding: utf-8 -*-
"""앱 아이콘 PNG 만들기 (외부 라이브러리 없이). 어두운 바탕 + 경로선 + 초록 점."""
import math
import struct
import zlib

OUT = r"C:\quick-call\web\icons"


def png(path, size):
    bg = (13, 17, 23)
    blue = (56, 139, 253)
    green = (46, 160, 67)
    yellow = (210, 153, 34)
    s = size
    # 경로: 왼쪽 아래 -> 오른쪽 위 곡선 대신 두 선분
    pts = [(0.18, 0.80), (0.45, 0.50), (0.82, 0.22)]
    dots = [((0.30, 0.48), green), ((0.62, 0.55), green), ((0.66, 0.24), yellow), ((0.40, 0.72), green)]

    def seg_d(px, py, a, b):
        ax, ay = a
        bx, by = b
        dx, dy = bx - ax, by - ay
        t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
        return math.hypot(ax + t * dx - px, ay + t * dy - py)

    rows = []
    for y in range(s):
        row = bytearray([0])
        for x in range(s):
            px, py = (x + .5) / s, (y + .5) / s
            c = bg
            if min(seg_d(px, py, pts[i], pts[i + 1]) for i in range(2)) < 0.045:
                c = blue
            for (dx, dy), col in dots:
                if math.hypot(px - dx, py - dy) < 0.07:
                    c = col
            for (ex, ey) in (pts[0], pts[-1]):
                if math.hypot(px - ex, py - ey) < 0.06:
                    c = (230, 237, 243)
            row += bytes(c)
        rows.append(bytes(row))
    raw = zlib.compress(b"".join(rows), 9)

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)

    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", s, s, 8, 2, 0, 0, 0)) + \
        chunk(b"IDAT", raw) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(data)


if __name__ == "__main__":
    import os
    os.makedirs(OUT, exist_ok=True)
    png(os.path.join(OUT, "icon-192.png"), 192)
    png(os.path.join(OUT, "icon-512.png"), 512)
    print("ok")
