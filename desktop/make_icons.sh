#!/usr/bin/env bash
# Rebuild the app icons from the one vector, lib/app-icon.svg (the "Intercept" icon):
#   desktop/icons/TamperProxy.icns (macOS), TamperProxy.ico (Windows), icon-1024.png.
# Needs rsvg-convert (librsvg) and ImageMagick: brew install librsvg imagemagick. Run it when the icon changes;
# the generated files are committed, so the app builds (and CI) do not need these tools.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
SVG="$HERE/lib/app-icon.svg"
OUT="$HERE/desktop/icons"
SET="$(mktemp -d)/TamperProxy.iconset"
mkdir -p "$OUT" "$SET"
for size in 16 32 128 256 512; do
  rsvg-convert -w "$size" -h "$size" "$SVG" -o "$SET/icon_${size}x${size}.png"
  rsvg-convert -w "$((size * 2))" -h "$((size * 2))" "$SVG" -o "$SET/icon_${size}x${size}@2x.png"
done
iconutil -c icns "$SET" -o "$OUT/TamperProxy.icns"
rsvg-convert -w 1024 -h 1024 "$SVG" -o "$OUT/icon-1024.png"
magick "$SET/icon_16x16.png" "$SET/icon_32x32.png" "$SET/icon_32x32@2x.png" "$SET/icon_128x128.png" \
  "$SET/icon_256x256.png" "$OUT/TamperProxy.ico"
echo "Icons written to $OUT"
