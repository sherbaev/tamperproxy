#!/usr/bin/env bash
# Build dist/TamperProxy.dmg on macOS: a build venv, PyInstaller, then a compressed disk image.
#   bash desktop/build_mac.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
VENV="${TAMPER_BUILD_VENV:-$HOME/.cache/tamper-proxy-build-venv}"
PYTHON="${PYTHON:-python3}"
cd "$HERE"
[ -x "$VENV/bin/python" ] || "$PYTHON" -m venv "$VENV"
"$VENV/bin/pip" install --quiet --upgrade pip
"$VENV/bin/pip" install --quiet -r requirements-desktop.txt
"$VENV/bin/pyinstaller" --noconfirm --clean --distpath dist --workpath build desktop/tamper-proxy.spec
STAGE="$(mktemp -d)"
cp -R "dist/Tamper Proxy.app" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "Tamper Proxy" -srcfolder "$STAGE" -ov -format UDZO dist/TamperProxy.dmg >/dev/null
echo "Built dist/TamperProxy.dmg ($(du -h dist/TamperProxy.dmg | cut -f1))"
