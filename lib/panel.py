"""Browser control panel for the tamper addon (Charles-style rules UI).

Started by tamper_addon.py when TAMPER_PANEL_PORT is set (proxy.sh does it). Listens on
127.0.0.1 only. Every /api call needs the per-run token embedded in the page, and the Host
header must be local, so other websites open in the same browser cannot drive it.

Live view: /api/events streams server-sent events (new traffic, rules or settings changed by the
panel, the MCP server or a hand edit, paused calls). The MCP server finds this panel through the
runtime file (url + token, readable by this user only), written at start and removed at stop.

Environment (all optional, proxy.sh sets them):
    TAMPER_LIBRARY     folders with tamper files to pick from, separated by ':'
    TAMPER_ENDPOINTS   endpoints list (default: <toolkit>/endpoints.txt, base-urls.txt next to it)
    TAMPER_PROXY_HOST, TAMPER_PROXY_PORT, TAMPER_WEB_URL   shown in the panel header
    TAMPER_RUNTIME_FILE  where the url + token for the MCP server go (default ~/.cache/tamper-proxy/panel.json)
"""

import json
import os
import re
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import groups as groups_lib
import har
import panel_data as data
import rules as rules_lib
import settings as settings_lib

LIB_DIR = Path(__file__).resolve().parent
# One page per design (settings.json "design", or ?design= for one window); both share the API and most scripts.
PAGES = {"charles": LIB_DIR / "panel-charles.html", "proxyman": LIB_DIR / "panel.html"}
# Fixed allow-list of the page's own assets; nothing else is served as a static file.
ASSETS = {f"/{name}": (LIB_DIR / name, kind) for name, kind in [
    ("panel.css", "text/css"),
    ("panel-shell.css", "text/css"),
    ("app-icon.svg", "image/svg+xml"),
    ("panel-shell.js", "text/javascript"),
    ("panel.js", "text/javascript"),
    ("panel-rules.js", "text/javascript"),
    ("panel-groups.js", "text/javascript"),
    ("panel-cases.js", "text/javascript"),
    ("panel-live.js", "text/javascript"),
    ("panel-traffic.js", "text/javascript"),
    ("panel-endpoints.js", "text/javascript"),
    ("panel-pause.js", "text/javascript"),
    ("charles.css", "text/css"),
    ("charles-shell.js", "text/javascript"),
    ("charles-traffic.js", "text/javascript"),
    ("charles-inspect.js", "text/javascript"),
    ("charles-structure.js", "text/javascript"),
    ("charles-tools.js", "text/javascript"),
    ("charles-menu.js", "text/javascript"),
    ("panel-settings.js", "text/javascript"),
]}
LOCAL_HOSTS = {"127.0.0.1", "localhost"}
MAX_PREVIEW_BYTES = 64 * 1024
MAX_UPLOAD_BYTES = 2 * 1024 * 1024
PAUSED_ROUTE = re.compile(r"^/api/paused/([0-9a-f]{6,32})$")
EVENTS_PATH = "/api/events"
# Opened as plain links (EventSource, file downloads), so they cannot send the token header.
QUERY_TOKEN_PATHS = {EVENTS_PATH, "/api/har", "/api/export"}
EXPORT_FORMAT = "tamper-proxy-settings/1"
KEEPALIVE_S = 15
WATCH_INTERVAL_S = 0.5
SOURCES = ("panel", "agent")
# Case/scenario operations the page asks for by name; the logic lives in groups.py (shared with MCP).
OPS = {
    "add_case": lambda c, a: groups_lib.add_case(c, a["case"], a.get("title", ""), a.get("link", "")),
    "update_case": lambda c, a: groups_lib.update_case(c, a["case"], a.get("new_case"), a.get("title"), a.get("link")),
    "remove_case": lambda c, a: groups_lib.remove_case(c, a["case"], not a.get("keep_rules")),
    "add_scenario": lambda c, a: groups_lib.add_scenario(c, a["case"], a["scenario"], a.get("note", "")),
    "rename_scenario": lambda c, a: groups_lib.rename_scenario(c, a["case"], a["scenario"], a["new_scenario"], a.get("note")),
    "remove_scenario": lambda c, a: groups_lib.remove_scenario(c, a["case"], a["scenario"]),
    "activate_scenario": lambda c, a: groups_lib.activate_scenario(c, a["case"], a["scenario"]),
    "deactivate_cases": lambda c, a: groups_lib.deactivate_cases(c),
}
DEFAULT_RUNTIME_FILE = Path.home() / ".cache" / "tamper-proxy" / "panel.json"


def runtime_file():
    return Path(os.environ.get("TAMPER_RUNTIME_FILE") or DEFAULT_RUNTIME_FILE)


def _version(path):
    try:
        return str(os.stat(path).st_mtime_ns)
    except OSError:
        return ""


def _proxy_info():
    return {
        "host": os.environ.get("TAMPER_PROXY_HOST", ""),
        "port": os.environ.get("TAMPER_PROXY_PORT", ""),
        "web_url": os.environ.get("TAMPER_WEB_URL", ""),
        "profile": os.environ.get("TAMPER_PROFILE_NAME", ""),
    }


def _make_handler(token):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):  # keep the proxy terminal readable
            return

        @property
        def addon(self):
            return self.server.addon

        def _send(self, status, payload, content_type="application/json", download=None):
            body = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", f"{content_type}; charset=utf-8")
            if download:
                self.send_header("Content-Disposition", f'attachment; filename="{download}"')
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _allowed(self):
            host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
            if host not in LOCAL_HOSTS:
                return False
            if not self.path.startswith("/api/"):
                return True
            given = self.headers.get("X-Panel-Token", "")
            url = urlsplit(self.path)
            if not given and url.path in QUERY_TOKEN_PATHS and self.command == "GET":
                given = parse_qs(url.query).get("token", [""])[0]
            return secrets.compare_digest(given, token)

        def _source(self):
            source = self.headers.get("X-Tamper-Source", "panel")
            return source if source in SOURCES else "panel"

        def _body(self):
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_UPLOAD_BYTES:
                raise ValueError("request body too large")
            return json.loads(self.rfile.read(length) or b"null")

        def _state(self):
            version = _version(self.addon.rules_file)
            try:
                config = groups_lib.keyed(rules_lib.read_config(self.addon.rules_file))
                error = None
            except rules_lib.RuleError as exc:
                config, error = {"cases": [], "groups": [], "rules": []}, str(exc)
            return {"rules": config["rules"], "groups": config["groups"], "cases": config["cases"], "version": version,
                    "active": len(self.addon.rules), "error": error,
                    "proxy": _proxy_info(), "roots": [str(r) for r in data.roots()]}

        def _events(self, query):
            hub = self.addon.events
            after = self.headers.get("Last-Event-ID") or query.get("after") or hub.latest
            try:
                after = int(after)
            except ValueError:
                after = hub.latest
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(b"retry: 2000\n\n")
                self.wfile.flush()
                while not self.server.stopping.is_set():
                    events = hub.wait(after, KEEPALIVE_S)
                    if not events:
                        self.wfile.write(b": keep-alive\n\n")
                    for event in events:
                        payload = json.dumps(event, ensure_ascii=False)
                        self.wfile.write(f"id: {event['seq']}\nevent: {event['kind']}\ndata: {payload}\n\n".encode())
                        after = event["seq"]
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                return

        def _file(self, path):
            # Relative rule paths (responses/500_server_error.json) are relative to the rules folder.
            target = data.resolve(self.addon.base_dir, path) if path else None
            if target is None or not data.inside_roots(target) or not target.is_file():
                return self._send(404, {"error": "file not found in the tamper folders"})
            content = target.read_bytes()
            return self._send(200, {"path": path, "size": len(content),
                                    "content": content[:MAX_PREVIEW_BYTES].decode("utf-8", errors="replace")})

        def _page(self, asked):
            design = asked if asked in PAGES else self._design()
            return PAGES.get(design, PAGES["charles"])

        def _flow(self, flow_id):
            detail = self.addon.details.get(flow_id)
            return self._send(200, detail) if detail else self._send(404, {"error": "request no longer in memory"})

        def do_GET(self):  # noqa: N802 - http.server API
            if not self._allowed():
                return self._send(403, {"error": "forbidden"})
            url = urlsplit(self.path)
            query = {k: v[0] for k, v in parse_qs(url.query).items()}
            if url.path == "/":
                page = self._page(query.get("design")).read_text(encoding="utf-8").replace("__PANEL_TOKEN__", token)
                return self._send(200, page.encode("utf-8"), "text/html")
            if url.path in ASSETS:
                asset, content_type = ASSETS[url.path]
                return self._send(200, asset.read_bytes(), content_type)
            if url.path == EVENTS_PATH:
                return self._events(query)
            routes = {
                "/api/state": lambda: self._send(200, self._state()),
                "/api/recent": lambda: self._send(200, list(reversed(self.addon.recent))),
                "/api/endpoints": lambda: self._send(200, data.load_endpoints()),
                "/api/library": lambda: self._send(200, data.library_names()),
                "/api/files": lambda: self._send(200, data.search_files(query.get("q", ""))),
                "/api/file": lambda: self._file(query.get("path", "")),
                "/api/flow": lambda: self._flow(query.get("id", "")),
                "/api/paused": lambda: self._send(200, self.addon.breakpoints.list()),
                "/api/settings": lambda: self._send(200, self.addon.current_settings()),
                "/api/har": lambda: self._har(query),
                "/api/export": self._export,
                "/api/search": lambda: self._send(200, har.search(self.addon.details, query.get("q", ""))
                                                  if query.get("q", "").strip() else []),
            }
            route = routes.get(url.path)
            return route() if route else self._send(404, {"error": "not found"})

        def do_POST(self):  # noqa: N802 - http.server API
            if not self._allowed():
                return self._send(403, {"error": "forbidden"})
            try:
                payload = self._body()
            except (ValueError, json.JSONDecodeError) as exc:
                return self._send(400, {"error": str(exc)})
            path = urlsplit(self.path).path
            paused = PAUSED_ROUTE.match(path)
            if paused:
                return self._decide(paused.group(1), payload)
            if path == "/api/rules":
                return self._save_rules(payload)
            if path == "/api/settings":
                return self._save_settings(payload)
            if path == "/api/mock":
                return self._save_mock(payload or {})
            if path == "/api/replay":
                return self._replay(payload)
            if path == "/api/op":
                return self._op(payload)
            if path == "/api/import":
                return self._import(payload)
            return self._send(404, {"error": "not found"})

        def _decide(self, pause_id, payload):
            try:
                decision = data.clean_decision(payload, self.addon.base_dir)
            except (ValueError, TypeError) as exc:
                return self._send(400, {"error": str(exc)})
            if not self.addon.breakpoints.decide(pause_id, decision):
                return self._send(404, {"error": "this call is no longer paused (it continued or timed out)"})
            return self._send(200, {"ok": True})

        def _save_rules(self, payload):
            """Body: a rules array, or {"cases", "groups", "rules", "version"}. A stale version is refused (409)."""
            base_version = payload.get("version") if isinstance(payload, dict) else None
            current = _version(self.addon.rules_file)
            if base_version is not None and base_version != current:
                return self._send(409, {"error": "rules changed since you read them; read them again",
                                        "version": current})
            try:
                config = groups_lib.normalize(rules_lib.as_config(payload))
                rules_lib.compile_rules(config, self.addon.base_dir)
            except (rules_lib.RuleError, ValueError, TypeError, AttributeError) as exc:
                return self._send(400, {"error": str(exc)})
            rules_lib.save_config(self.addon.rules_file, config)
            error = self.addon.reload(source=self._source())
            if error:
                return self._send(400, {"error": error})
            return self._send(200, {**config, "version": _version(self.addon.rules_file),
                                    "active": len(self.addon.rules)})

        def _har(self, query):
            stamp = time.strftime("%Y%m%d-%H%M%S")
            log = har.build(list(self.addon.recent), self.addon.details, hide_secrets=query.get("secrets") != "1")
            return self._send(200, json.dumps(log, ensure_ascii=False, indent=1).encode("utf-8"), download=f"tamper-proxy-{stamp}.har")

        def _export(self):
            """Rules (with groups and QA cases) and settings in one file: Charles' Import/Export Settings."""
            try:
                config = rules_lib.read_config(self.addon.rules_file)
            except rules_lib.RuleError as exc:
                return self._send(400, {"error": str(exc)})
            bundle = {"format": EXPORT_FORMAT, "exported": time.strftime("%Y-%m-%dT%H:%M:%S"),
                      "rules": config, "settings": self.addon.current_settings()}
            body = json.dumps(bundle, ensure_ascii=False, indent=2).encode("utf-8")
            return self._send(200, body, download=f"tamper-proxy-settings-{time.strftime('%Y%m%d')}.json")

        def _import(self, payload):
            """Replace rules and/or settings with an exported file's; both are checked before anything is saved."""
            if not isinstance(payload, dict) or payload.get("format") != EXPORT_FORMAT:
                return self._send(400, {"error": "not a tamper-proxy settings file (export one from Settings first)"})
            try:
                config = groups_lib.normalize(rules_lib.as_config(payload.get("rules") or [])) if "rules" in payload else None
                if config is not None:
                    rules_lib.compile_rules(config, self.addon.base_dir)
                # The panel design is each person's own choice: a teammate's export does not change it.
                clean = settings_lib.validate({**payload["settings"], "design": self._design()}) if "settings" in payload else None
            except (rules_lib.RuleError, settings_lib.SettingsError, ValueError, TypeError) as exc:
                return self._send(400, {"error": f"not imported: {exc}"})
            if clean is not None:
                self.addon.update_settings(clean, source=self._source())
            if config is not None:
                rules_lib.save_config(self.addon.rules_file, config)
                self.addon.reload(source=self._source())
            return self._send(200, {"rules": len(config["rules"]) if config else None, "settings": clean is not None})

        def _op(self, payload):
            """{"op": name, "args": {...}, "version"?}: run one case/scenario operation on the saved rules."""
            if not isinstance(payload, dict) or payload.get("op") not in OPS:
                return self._send(400, {"error": f"op must be one of {', '.join(OPS)}"})
            try:
                config = groups_lib.keyed(rules_lib.read_config(self.addon.rules_file))
                changed = OPS[payload["op"]](config, payload.get("args") or {})
            except rules_lib.RuleError as exc:
                return self._send(400, {"error": str(exc)})
            except (KeyError, TypeError) as exc:
                return self._send(400, {"error": f"missing or wrong argument: {exc}"})
            return self._save_rules({**changed, **({"version": payload["version"]} if "version" in payload else {})})

        def _replay(self, payload):
            try:
                flow_id, edits = data.clean_replay(payload)
                new_id = self.addon.replay(flow_id, edits)
            except (ValueError, TypeError) as exc:
                return self._send(400, {"error": str(exc)})
            except KeyError as exc:
                return self._send(404, {"error": exc.args[0] if exc.args else "request not found"})
            return self._send(200, {"id": new_id})

        def _design(self):
            return self.addon.current_settings().get("design", "charles")

        def _save_settings(self, payload):
            # Older panels and tools send settings without "design": keep the one already chosen.
            if isinstance(payload, dict) and "design" not in payload:
                payload = {**payload, "design": self._design()}
            try:
                return self._send(200, self.addon.update_settings(payload, source=self._source()))
            except settings_lib.SettingsError as exc:
                return self._send(400, {"error": str(exc)})

        def _save_mock(self, payload):
            content = payload.get("content")
            if not isinstance(content, str):
                return self._send(400, {"error": "content must be a string"})
            data.MOCKS_DIR.mkdir(exist_ok=True)
            target = data.unique_mock_path(payload.get("name", "mock.json"))
            target.write_text(content, encoding="utf-8")
            return self._send(200, {"path": str(target), "name": target.name})

    return Handler


class PanelServer(ThreadingHTTPServer):
    daemon_threads = True

    def shutdown(self):
        self.stopping.set()
        super().shutdown()
        remove_runtime_file(self)


def _watch(server):
    """Files edited outside the panel (by hand, by an assistant) reload promptly and reach the live view."""
    poll = getattr(server.addon, "poll_files", None)
    while poll and not server.stopping.wait(WATCH_INTERVAL_S):
        try:
            poll()
        except Exception as exc:  # noqa: BLE001 - the watcher must keep running
            print(f"tamper panel: file watch failed: {exc}")


def write_runtime_file(server, path):
    """url + token for local tools (the MCP server); only this user can read it."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    info = {"url": f"http://127.0.0.1:{server.server_address[1]}", "token": server.token, "pid": os.getpid(),
            "rules_file": str(server.addon.rules_file), "started": time.time()}
    handle = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(handle, "w", encoding="utf-8") as out:
        json.dump(info, out)
    server.runtime_path = path


def remove_runtime_file(server):
    path = getattr(server, "runtime_path", None)
    try:
        if path and json.loads(path.read_text(encoding="utf-8")).get("token") == server.token:
            path.unlink()
    except (OSError, ValueError):
        pass


def start(addon, port, runtime_path=None):
    """Serve the panel in daemon threads; returns the server (stop it with shutdown())."""
    token = secrets.token_urlsafe(24)
    server = PanelServer(("127.0.0.1", port), _make_handler(token))
    server.addon = addon
    server.token = token
    server.stopping = threading.Event()
    threading.Thread(target=server.serve_forever, name="tamper-panel", daemon=True).start()
    threading.Thread(target=_watch, args=(server,), name="tamper-panel-watch", daemon=True).start()
    if runtime_path:
        write_runtime_file(server, runtime_path)
    return server
