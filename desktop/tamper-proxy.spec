# PyInstaller spec for the Tamper Proxy desktop app.
#   macOS:   pyinstaller desktop/tamper-proxy.spec   ->  dist/Tamper Proxy.app   (desktop/build_mac.sh makes the .dmg)
#   Windows: pyinstaller desktop/tamper-proxy.spec   ->  dist/TamperProxy.exe    (one file)
# lib/ ships as plain files: panel.py serves its HTML/CSS/JS from there and the addon imports its helpers from it.
# Only the example profile is bundled; private profiles stay out of the app.
import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_all

ROOT = Path(SPECPATH).parent
ICONS = ROOT / "desktop" / "icons"  # made from lib/app-icon.svg by desktop/make_icons.sh
datas = [(str(ROOT / "lib"), "lib"), (str(ROOT / "responses"), "responses"),
         (str(ROOT / "profiles" / "example"), "profiles/example")]
binaries = []
# Standard-library modules only lib/ uses (PyInstaller does not scan the plain lib/ files).
hiddenimports = ["http.server", "http.client", "secrets", "hashlib", "uuid", "tempfile", "urllib.request",
                 "urllib.error", "types", "collections", "re", "json"]
for package in ("mitmproxy", "mitmproxy_rs", "mitmproxy_macos", "mitmproxy_windows", "webview"):
    try:
        package_datas, package_binaries, package_imports = collect_all(package)
    except Exception:  # noqa: BLE001 - platform-only packages are missing elsewhere
        continue
    datas += package_datas
    binaries += package_binaries
    hiddenimports += package_imports

a = Analysis([str(ROOT / "desktop" / "app.py")], pathex=[str(ROOT / "desktop")], datas=datas, binaries=binaries,
             hiddenimports=hiddenimports + ["menus", "profiles", "statusbar"],
             excludes=["tkinter"], noarchive=False)
pyz = PYZ(a.pure)

if sys.platform == "darwin":
    exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="Tamper Proxy", console=False, icon=str(ICONS / "TamperProxy.icns"))
    coll = COLLECT(exe, a.binaries, a.datas, name="Tamper Proxy")
    app = BUNDLE(coll, name="Tamper Proxy.app", bundle_identifier="io.github.tamper-proxy", icon=str(ICONS / "TamperProxy.icns"),
                 info_plist={"NSHighResolutionCapable": True, "LSMinimumSystemVersion": "11.0",
                             "CFBundleShortVersionString": "1.0.0"})
else:
    exe = EXE(pyz, a.scripts, a.binaries, a.datas, [], name="TamperProxy", console=False, icon=str(ICONS / "TamperProxy.ico"))
