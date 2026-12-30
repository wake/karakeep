#!/usr/bin/env python3
"""從 cortex/brand/mark-<名稱>.svg 產生網站用的 logo 與圖示，蓋掉上游的檔案。
用法（macOS，需要 swift）：python3 cortex/brand/build.py blocks
產物 commit 進 repo，建映像檔時不需要這支腳本。"""
import re, struct, subprocess, sys, tempfile, pathlib
here = pathlib.Path(__file__).parent; web = here.parent.parent / "apps/web"
name = sys.argv[1]
# 每個標誌在 1024 座標系裡的外框（正方形）
BOX = {"blocks": (232, 232, 544), "lobes": (170, 210, 640)}
x, y, s = BOX[name]
body = re.search(r"<svg[^>]*>(.*)</svg>", (here / f"mark-{name}.svg").read_text(), re.S).group(1).strip()
svg = lambda vb, inner, extra=' fill="none"': f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}"{extra}>{inner}</svg>\n'
# 頁首的標誌是元件 apps/web/components/cortex/CortexLogo.tsx，不從這裡產生。
# 分頁圖示跟著系統深淺色：深色時整組提亮一階（和 CortexLogo.tsx 同一組顏色）
DARK = {"#FBD0D4": "#FFE1E4", "#F4A3AD": "#F9B8C0", "#DE6E80": "#E88495", "#A8435A": "#C45D74"}
dark = "".join(f'[fill="{a}"]{{fill:{b}}}[stroke="{a}"]{{stroke:{b}}}' for a, b in DARK.items())
(web / "public/favicon.svg").write_text(svg(f"{x} {y} {s} {s}", f"<style>@media (prefers-color-scheme:dark){{{dark}}}</style>" + body))
tmp = pathlib.Path(tempfile.mkdtemp())
(tmp / "bare.svg").write_text(svg(f"{x} {y} {s} {s}", body, ' fill="none" width="1024" height="1024"'))
pad = s * 0.22  # 白底版四周留白
(tmp / "plate.svg").write_text(svg(f"{x-pad} {y-pad} {s+2*pad} {s+2*pad}", body, ' fill="none" width="1024" height="1024"'))
def png(src, out, size, bg=False):
    subprocess.run(["swift", str(here / "render.swift"), str(tmp / src), str(out), str(size)] + (["fff"] if bg else []), check=True)
for n in (16, 48): png("bare.svg", web / f"public/icons/logo-{n}.png", n)
for n in (128, 192, 512): png("plate.svg", web / f"public/icons/logo-{n}.png", n, True)
png("plate.svg", web / "app/apple-icon.png", 180, True)
# favicon.ico：直接內嵌 16 與 32 的 PNG
imgs = []
for n in (16, 32):
    png("bare.svg", tmp / f"{n}.png", n); imgs.append((n, (tmp / f"{n}.png").read_bytes()))
off = 6 + 16 * len(imgs); head = struct.pack("<HHH", 0, 1, len(imgs)); data = b""
for n, b in imgs:
    head += struct.pack("<BBBBHHII", n, n, 0, 0, 1, 32, len(b), off + len(data)); data += b
(web / "public/favicon.ico").write_bytes(head + data)
print("已更新", name)
