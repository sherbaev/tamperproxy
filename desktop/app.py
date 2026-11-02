"""Tamper Proxy desktop app: the proxy and its panel in one native window (macOS .app/.dmg, Windows .exe).

Runs mitmproxy with the tamper addon in a background thread and shows the panel in a pywebview
window. Rules, settings, logs and saved mocks live in the user's data folder, so they survive
updates. Close the window to stop the proxy.

When a tamper-proxy is already running (./proxy.sh), the window opens on that one instead, and closing
it leaves that proxy running. When the ports are taken by something else, the next free ones are used.

    python desktop/app.py            (from a checkout: pip install -r requirements.txt pywebview)
"""

import asyncio
import html
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parent))
import menus  # noqa: E402
import profiles  # noqa: E402

APP_NAME = "Tamper Proxy"
DEFAULTS = {"proxy_port": 8080, "panel_port": 8082, "library": [], "profile": "", "profiles": []}
READY_TIMEOUT_S = 30
READY_POLL_S = 0.2
WINDOW_SIZE = (1480, 920)
MIN_WINDOW_SIZE = (900, 600)
PORT_SEARCH = 50
PROBE_TIMEOUT_S = 1.5
RUNTIME_FILE = Path(os.environ.get("TAMPER_RUNTIME_FILE") or Path.home() / ".cache" / "tamper-proxy" / "panel.json")
PANEL_MARKER = b'const TOKEN = "'


def bundle_dir():
    """Where lib/, responses/ and profiles/ are: PyInstaller's unpack folder, or the repo checkout."""
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parent.parent


def data_dir():
    if sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    elif os.name == "nt":
        base = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    return base / APP_NAME


def prepare_data(folder):
    """First run: an empty rules file and the folders the proxy writes to."""
    for sub in ("logs", "mocks"):
        (folder / sub).mkdir(parents=True, exist_ok=True)
    rules_file = folder / "rules.json"
    if not rules_file.exists():
        rules_file.write_text("[]\n", encoding="utf-8")
    return rules_file


def load_config(folder):
    try:
        saved = json.loads((folder / "desktop.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {}
    return {**DEFAULTS, **{k: v for k, v in saved.items() if k in DEFAULTS}}


def save_config(folder, config):
    (folder / "desktop.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")


MAC_LAN_INTERFACES = ("en0", "en1", "en2")


def lan_ip():
    """The address a phone on the same Wi-Fi uses.

    TAMPER_PROXY_HOST wins. On macOS the Wi-Fi/Ethernet interface comes first (like proxy.sh): with a VPN up,
    the default route is the tunnel, whose address the phone cannot reach. Otherwise the default route's
    address (a UDP connect sends nothing).
    """
    if os.environ.get("TAMPER_PROXY_HOST"):
        return os.environ["TAMPER_PROXY_HOST"]
    if sys.platform == "darwin":
        for interface in MAC_LAN_INTERFACES:
            found = subprocess.run(["ipconfig", "getifaddr", interface], capture_output=True, text=True, check=False)
            if found.returncode == 0 and found.stdout.strip():
                return found.stdout.strip()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        try:
            sock.connect(("192.0.2.1", 80))
            return sock.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def port_free(port):
    with socket.socket() as sock:
        return sock.connect_ex(("127.0.0.1", port)) != 0


def free_port(start, taken=()):
    """`start` when free, else the next free port above it (None if none in range)."""
    for port in range(start, start + PORT_SEARCH):
        if port not in taken and port_free(port):
            return port
    return None


def pick_ports(config):
    proxy_port = free_port(config["proxy_port"])
    panel_port = free_port(config["panel_port"], taken={proxy_port})
    return {"proxy_port": proxy_port, "panel_port": panel_port}


def is_panel(url):
    try:
        with urllib.request.urlopen(url + "/", timeout=PROBE_TIMEOUT_S) as response:
            return response.status == 200 and PANEL_MARKER in response.read()
    except (OSError, ValueError):
        return False


def running_panel(config):
    """URL of a tamper-proxy panel already running here: the runtime file's, else the configured port's.

    The runtime file alone is not enough: a proxy that was killed leaves it behind pointing nowhere.
    """
    candidates = []
    try:
        candidates.append(json.loads(RUNTIME_FILE.read_text(encoding="utf-8"))["url"])
    except (OSError, ValueError, KeyError):
        pass
    candidates.append(f"http://127.0.0.1:{config['panel_port']}")
    return next((url for url in dict.fromkeys(candidates) if is_panel(url)), None)


def page_url(base, **notes):
    """The panel URL with the window flags: desktop look for this OS, and what to tell the user on open."""
    query = {"desktop": "mac" if sys.platform == "darwin" else "win", **{k: v for k, v in notes.items() if v}}
    return f"{base}/?{urlencode(query)}"


def configure_env(folder, config):
    """The tamper addon's environment for the chosen profile (logs always stay in the app's data folder)."""
    bundle = bundle_dir()
    profile = config["profile"] if config["profile"] and Path(config["profile"]).is_dir() else ""
    os.environ.update({
        "TAMPER_HOME": str(bundle),
        **profiles.env(profile, folder, bundle),
        "TAMPER_SERVED_LOG": str(folder / "logs" / "served.jsonl"),
        "TAMPER_UNMATCHED_LOG": str(folder / "logs" / "unmatched.jsonl"),
        "TAMPER_PANEL_PORT": str(config["panel_port"]),
        "TAMPER_PROXY_HOST": lan_ip(),
        "TAMPER_PROXY_PORT": str(config["proxy_port"]),
        "TAMPER_LIBRARY": os.pathsep.join(profiles.library_of(config, profile)),
    })
    sys.path.insert(0, str(bundle / "lib"))


class Proxy:
    """mitmproxy + the tamper addon on their own event loop thread."""

    def __init__(self, port):
        self.port = port
        self.master = None
        self.loop = None
        self.error = None

    def start(self):
        threading.Thread(target=self._run, name="tamper-proxy", daemon=True).start()

    def _run(self):
        try:
            asyncio.run(self._main())
        except Exception as exc:  # noqa: BLE001 - shown to the user in the window
            self.error = f"{type(exc).__name__}: {exc}"

    async def _main(self):
        from mitmproxy import options
        from mitmproxy.tools.dump import DumpMaster
        import tamper_addon
        self.loop = asyncio.get_running_loop()
        opts = options.Options(listen_host="0.0.0.0", listen_port=self.port)
        self.master = DumpMaster(opts, with_termlog=False, with_dumper=False)
        self.master.addons.add(*tamper_addon.addons)
        self.master.options.update(validate_inbound_headers=False)
        await self.master.run()

    def stop(self):
        if self.master and self.loop:
            self.loop.call_soon_threadsafe(self.master.shutdown)


class DesktopApi:
    """Called from the panel page (window.pywebview.api) and the menus. Private attributes stay out of JS."""

    def __init__(self, folder, config, attached):
        self._folder, self._config, self._attached, self._window = folder, config, attached, None

    def bind(self, window):
        self._window = window

    def list_profiles(self):
        current = "" if self._attached else self._config["profile"]
        return {"current": current, "attached": self._attached, "profiles": profiles.known(self._config, bundle_dir())}

    def switch_profile(self, path):
        """Run the proxy for another profile: saved, then the app restarts with it."""
        if self._attached:
            return {"error": "This window shows a proxy started with proxy.sh: stop it to switch profiles here."}
        config = profiles.remember({**self._config, "profile": path or ""}, path) if path else {**self._config, "profile": ""}
        save_config(self._folder, config)
        threading.Timer(0.3, restart).start()
        return {"ok": True}

    def add_profile(self):
        import webview
        picked = self._window.create_file_dialog(webview.FOLDER_DIALOG) if self._window else None
        return picked[0] if picked else None

    def add_library(self):
        import webview
        picked = self._window.create_file_dialog(webview.FOLDER_DIALOG) if self._window else None
        if picked:
            save_config(self._folder, profiles.remember(self._config, self._config["profile"], list(picked)))
            restart()

    def open_data(self):
        open_path(self._folder)

    def open_path(self, path):
        open_path(path)

    def restart(self):
        restart()

    def toggle_on_top(self):
        if self._window:
            self._window.on_top = not self._window.on_top


def wait_for_panel(port, proxy):
    deadline = time.time() + READY_TIMEOUT_S
    while time.time() < deadline and not proxy.error:
        if not port_free(port):
            return True
        time.sleep(READY_POLL_S)
    return False


def open_path(path):
    if sys.platform == "darwin":
        subprocess.run(["open", str(path)], check=False)
    elif os.name == "nt":
        os.startfile(str(path))  # noqa: S606 - opens a folder in Explorer
    else:
        subprocess.run(["xdg-open", str(path)], check=False)


def restart():
    """Start a fresh copy of the app (new settings apply on start) and quit this one."""
    args = [sys.executable] if getattr(sys, "frozen", False) else [sys.executable, os.path.abspath(__file__)]
    subprocess.Popen(args, close_fds=True)  # noqa: S603 - our own executable
    os._exit(0)


def native_mac_chrome(window):
    """Proxyman-style window on macOS: the panel's own toolbar sits in the title bar, beside the traffic lights.

    A transparent, title-less title bar over full-size content, plus an empty compact toolbar so the bar is
    38 px tall like the panel's toolbar. AppKit calls must run on the main thread. Any failure keeps the
    normal title bar.
    """
    if sys.platform != "darwin":
        return
    try:
        import AppKit
        from PyObjCTools import AppHelper
    except ImportError:
        return

    def apply():
        ns_window = window.native
        if ns_window is None:
            return
        ns_window.setStyleMask_(ns_window.styleMask() | AppKit.NSWindowStyleMaskFullSizeContentView)
        ns_window.setTitlebarAppearsTransparent_(True)
        ns_window.setTitleVisibility_(AppKit.NSWindowTitleHidden)
        toolbar = AppKit.NSToolbar.alloc().initWithIdentifier_("tamper-proxy")
        toolbar.setShowsBaselineSeparator_(False)
        ns_window.setToolbar_(toolbar)
        if hasattr(ns_window, "setToolbarStyle_"):
            ns_window.setToolbarStyle_(AppKit.NSWindowToolbarStyleUnifiedCompact)

    AppHelper.callAfter(apply)


def error_page(message):
    return f"""<body style="font:15px -apple-system,Segoe UI,sans-serif;background:#0F172A;color:#F8FAFC;padding:40px">
      <h2>Tamper Proxy could not start</h2><p>{html.escape(message)}</p>
      <p>Change the ports in <code>desktop.json</code> (menu Tamper Proxy → Open data folder), then reopen the app.</p></body>"""


def show(page, folder, config, on_close=None, attached=False):
    """Open the app window (page = {"url": …} or {"html": …}) and run until it closes."""
    import webview
    api = DesktopApi(folder, config, attached)
    window = webview.create_window(APP_NAME, width=WINDOW_SIZE[0], height=WINDOW_SIZE[1], min_size=MIN_WINDOW_SIZE,
                                   js_api=api, **page)
    api.bind(window)
    if on_close:
        window.events.closed += on_close
    window.events.before_show += lambda *_: native_mac_chrome(window)
    # Only the toolbar's empty areas drag the window; its buttons stay plain buttons.
    webview.settings["DRAG_REGION_DIRECT_TARGET_ONLY"] = True
    # HAR and settings exports are file downloads.
    webview.settings["ALLOW_DOWNLOADS"] = True
    webview.start(menu=menus.build(window, api))


def main():
    folder = data_dir()
    prepare_data(folder)
    config = load_config(folder)
    attached = running_panel(config)
    if attached:
        show({"url": page_url(attached, attached="1")}, folder, config, attached=True)
        return
    ports = pick_ports(config)
    if None in ports.values():
        show({"html": error_page("No free port found for the proxy.")}, folder, config)
        return
    configure_env(folder, {**config, **ports})
    proxy = Proxy(ports["proxy_port"])
    proxy.start()
    if not wait_for_panel(ports["panel_port"], proxy):
        show({"html": error_page(proxy.error or "The panel did not start.")}, folder, config, proxy.stop)
        return
    moved = ports["proxy_port"] != config["proxy_port"]
    url = page_url(f"http://127.0.0.1:{ports['panel_port']}", moved=str(config["proxy_port"]) if moved else "")
    show({"url": url}, folder, config, proxy.stop)
    proxy.stop()


if __name__ == "__main__":
    main()
