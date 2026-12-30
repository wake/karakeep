#!/bin/zsh
# 把 Icon Composer 原始檔 icons/AppIcon.icon 編成（需要 Xcode 26 以上的 actool）：
#   - Assets.car：macOS 26 以後由 CFBundleIconName=AppIcon 讀取，外形、大小、陰影由系統繪製
#   - icon.icns：同一份原始檔的傳統版，舊系統由 CFBundleIconFile 讀取
# 產物 commit 進 repo，打包不需要 Xcode。用法：zsh icons/build-icon.sh
set -euo pipefail
ICONS="${0:A:h}"
OUT=$(mktemp -d); trap 'rm -rf "$OUT"' EXIT
# actool 不以目前目錄解析相對路徑；--standalone-icon-behavior all 讓 icns 有 16 到 1024 全部尺寸
xcrun actool "$ICONS/AppIcon.icon" --compile "$OUT" --platform macosx --target-device mac \
  --minimum-deployment-target 12.0 --app-icon AppIcon --standalone-icon-behavior all \
  --output-partial-info-plist "$OUT/partial.plist" --errors --warnings --output-format human-readable-text
[[ -f "$OUT/Assets.car" && -f "$OUT/AppIcon.icns" ]] || { echo "actool 沒有產生 Assets.car 或 AppIcon.icns" >&2; exit 1; }
xcrun assetutil --info "$OUT/Assets.car" | grep -q '"Name" : "AppIcon"' || { echo "Assets.car 裡沒有 AppIcon" >&2; exit 1; }
cp "$OUT/Assets.car" "$ICONS/Assets.car"
cp "$OUT/AppIcon.icns" "$ICONS/icon.icns"
sips -s format png -z 512 512 "$ICONS/icon.icns" --out "$ICONS/icon.png" >/dev/null
echo "已更新 icons/（Assets.car、icon.icns、icon.png）"
