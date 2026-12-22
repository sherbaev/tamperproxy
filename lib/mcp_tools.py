"""Tools of the tamper-proxy MCP server: read traffic, repeat a request, manage rules and groups.

Everything goes through the running panel's API (found via the runtime file panel.py writes), so
a change made here lands in rules.json, applies to the next request and shows up in every open
panel tab right away, labelled as made by the agent. Secrets never leave: auth and cookie headers
are hidden and bodies are scrubbed before they are returned.
"""

import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import quote

import groups as groups_lib
import scrub
from panel import runtime_file

HIDDEN_HEADERS = {"authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key", "x-auth-token"}
HIDDEN = "[hidden]"
DEFAULT_BODY_CHARS = 4000
DEFAULT_TRAFFIC_LIMIT = 30
MAX_TRAFFIC_LIMIT = 200
REPEAT_WAIT_S = 10
REPEAT_POLL_S = 0.3
HTTP_TIMEOUT_S = 15
SAVE_ATTEMPTS = 2
CONFLICT = 409
PROBE_TIMEOUT_S = 2
# The panel page carries its per-run token; any local process may read the page (the token stops other websites).
TOKEN_IN_PAGE = re.compile(r'const TOKEN = "([^"]+)"')
DEFAULT_PANEL_URL = os.environ.get("TAMPER_PANEL_URL", "http://127.0.0.1:8082")


class ToolError(Exception):
    """A message for the agent, shown as a failed tool call."""


def _page_token(url):
    try:
        with urllib.request.urlopen(url + "/", timeout=PROBE_TIMEOUT_S) as response:
            found = TOKEN_IN_PAGE.search(response.read().decode("utf-8", errors="replace"))
            return found.group(1) if found else None
    except (OSError, ValueError):
        return None


class Panel:
    """HTTP client for the running panel; every change is sent as made by the agent.

    The panel is the one in the runtime file, else the default one (127.0.0.1:8082): a runtime file left
    behind by a proxy that was killed must not hide the proxy that is running.
    """

    def __init__(self, info_path=None, fallback_url=DEFAULT_PANEL_URL):
        candidates = []
        try:
            candidates.append(json.loads(Path(info_path or runtime_file()).read_text(encoding="utf-8"))["url"])
        except (OSError, ValueError, KeyError):
            pass
        if fallback_url:
            candidates.append(fallback_url)
        for url in dict.fromkeys(candidates):
            token = _page_token(url)
            if token:
                self.url, self.token = url, token
                return
        raise ToolError("tamper-proxy is not running (no panel found). Start it with ./proxy.sh or the app, then retry.")

    def call(self, path, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        request = urllib.request.Request(self.url + path, data=data, method="POST" if data is not None else "GET",
                                         headers={"X-Panel-Token": self.token, "X-Tamper-Source": "agent",
                                                  "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT_S) as response:
                return response.status, json.loads(response.read() or b"null")
        except urllib.error.HTTPError as exc:
            payload = json.loads(exc.read() or b"{}")
            if exc.code == 403:
                raise ToolError("the panel refused the token: tamper-proxy was restarted. Retry the call.")
            return exc.code, payload
        except (urllib.error.URLError, ConnectionError, TimeoutError) as exc:
            raise ToolError(f"tamper-proxy is not reachable ({exc}). Is ./proxy.sh still running?")

    def get(self, path):
        status, payload = self.call(path)
        if status >= 400:
            raise ToolError(payload.get("error") or f"HTTP {status}")
        return payload

    def change_rules(self, change):
        """Read the rules, apply `change(config)`, save; re-read and retry once if someone saved meanwhile."""
        for _ in range(SAVE_ATTEMPTS):
            state = self.get("/api/state")
            if state.get("error"):
                raise ToolError(f"rules.json is broken, fix it first: {state['error']}")
            config = change({"cases": state.get("cases", []), "groups": state["groups"], "rules": state["rules"]})
            status, payload = self.call("/api/rules", {**config, "version": state["version"]})
            if status == CONFLICT:
                continue
            if status >= 400:
                raise ToolError(payload.get("error") or f"HTTP {status}")
            return payload
        raise ToolError("rules kept changing while saving; retry")


# ---------- shaping output ----------

def _hide(headers):
    return [[name, HIDDEN if name.lower() in HIDDEN_HEADERS else value] for name, value in headers or []]


def _clip(text, limit):
    if text is None:
        return None
    for pattern, replacement in scrub.REDACTIONS:
        text = pattern.sub(replacement, text)
    return text if len(text) <= limit else f"{text[:limit]}… ({len(text) - limit} more characters)"


def _message(part, limit):
    if part is None:
        return None
    shaped = {key: part.get(key) for key in ("method", "url", "status", "reason", "content_type", "size")
              if part.get(key) is not None}
    return {**shaped, "headers": _hide(part.get("headers")),
            "body": "(binary)" if part.get("binary") else _clip(part.get("body"), limit)}


def _summary(item):
    return {"id": item["id"], "time": time.strftime("%H:%M:%S", time.localtime(item["ts"])), "method": item["method"],
            "url": item["url"], "status": item["status"], "rule_action": item.get("action"),
            "rule_id": item.get("rule"), "aborted": item.get("aborted"), "repeat_of": item.get("replay_of")}


def _rules_view(config):
    states = {g["name"]: g["enabled"] for g in config["groups"]}

    def view(rule):
        active = rule.get("enabled", True) and states.get(rule.get("group"), True)
        return {**rule, "active": bool(active)}
    return {"groups": [{**g, "rules": [view(r) for r in config["rules"] if r.get("group") == g["name"]]}
                       for g in config["groups"]],
            "ungrouped_rules": [view(r) for r in config["rules"] if not r.get("group")],
            "note": "First matching active rule wins, in the order listed (groups top to bottom)."}


def _saved(payload, done):
    return {"done": done, "active_rules": payload.get("active"), **_rules_view(payload)}


def _cases_view(config):
    def scenario(group):
        tampers = [r for r in config["rules"] if r.get("group") == group["name"]]
        return {"label": group.get("label", group["name"]), "on": group["enabled"], "note": group.get("note", ""),
                "tampers": len(tampers), "rules": tampers}
    cases = [{**case, "scenarios": [scenario(g) for g in groups_lib.scenarios(config, case["id"])]}
             for case in groups_lib.case_list(config)]
    return {"active": groups_lib.active_scenario(config), "cases": cases,
            "note": "Only one scenario is on at a time; activate_scenario switches the app to it."}


def _case_saved(payload, done):
    return {"done": done, "active_rules": payload.get("active"), **_cases_view(payload)}


# ---------- tools ----------

def status(panel, _args):
    state = panel.get("/api/state")
    recent = panel.get("/api/recent")
    proxy = state.get("proxy", {})
    return {"proxy": f"{proxy.get('host') or '?'}:{proxy.get('port') or '8080'}", "rules_error": state.get("error"),
            "active_rules": state["active"], "total_rules": len(state["rules"]),
            "groups": [{"name": g["name"], "enabled": g["enabled"],
                        "rules": sum(1 for r in state["rules"] if r.get("group") == g["name"])} for g in state["groups"]],
            "recent_requests": len(recent), "errors_in_recent": sum(1 for r in recent if (r["status"] or 0) >= 400),
            "paused_calls": len(panel.get("/api/paused")),
            "tools_off": panel.get("/api/settings")["tools_off"]}


def list_traffic(panel, args):
    shown = args.get("filter", "all")
    needle = (args.get("url_contains") or "").lower()
    limit = max(1, min(int(args.get("limit") or DEFAULT_TRAFFIC_LIMIT), MAX_TRAFFIC_LIMIT))

    def keep(item):
        if shown == "errors" and not ((item["status"] or 0) >= 400 or item.get("aborted") or item["status"] is None):
            return False
        if shown == "tampered" and not item.get("action"):
            return False
        return needle in item["url"].lower()
    return [_summary(item) for item in panel.get("/api/recent") if keep(item)][:limit]


def get_request(panel, args):
    detail = panel.get(f"/api/flow?id={quote(str(args['id']))}")
    limit = int(args.get("max_body_chars") or DEFAULT_BODY_CHARS)
    return {"request": _message(detail.get("request"), limit), "response": _message(detail.get("response"), limit)}


def _edited_headers(panel, flow_id, changes):
    original = panel.get(f"/api/flow?id={quote(flow_id)}")["request"]["headers"]
    lowered = {name.lower() for name in changes}
    kept = [[n, v] for n, v in original if n.lower() not in lowered]
    return kept + [[name, value] for name, value in changes.items() if value is not None]


def repeat_request(panel, args):
    flow_id = str(args["id"])
    body = {"id": flow_id, **{key: args[key] for key in ("method", "url", "body") if args.get(key) is not None}}
    if args.get("set_headers"):
        body["headers"] = _edited_headers(panel, flow_id, args["set_headers"])
    status_code, payload = panel.call("/api/replay", body)
    if status_code >= 400:
        raise ToolError(payload.get("error") or f"HTTP {status_code}")
    new_id = payload["id"]
    deadline = time.time() + float(args.get("wait_seconds") or REPEAT_WAIT_S)
    while time.time() < deadline:
        found = next((item for item in panel.get("/api/recent") if item["id"] == new_id), None)
        if found:
            detail = get_request(panel, {"id": new_id, "max_body_chars": args.get("max_body_chars")})
            return {"repeated": _summary(found), **detail}
        time.sleep(REPEAT_POLL_S)
    return {"repeated": {"id": new_id}, "note": "sent; no response yet. Check it later with get_request."}


def list_rules(panel, _args):
    state = panel.get("/api/state")
    return _rules_view({"groups": state["groups"], "rules": state["rules"]})


def add_rule(panel, args):
    position = args.get("position", "top")
    group = args.get("group")
    if args.get("case") and args.get("scenario"):
        group = groups_lib.scenario_name(args["case"], args["scenario"])
    payload = panel.change_rules(lambda c: groups_lib.add_rule(c, args["rule"], group, position))
    return _saved(payload, "rule added")


def update_rule(panel, args):
    return _saved(panel.change_rules(lambda c: groups_lib.update_rule(c, args["id"], args["changes"])), "rule updated")


def delete_rule(panel, args):
    return _saved(panel.change_rules(lambda c: groups_lib.delete_rule(c, args["id"])), "rule deleted")


def set_rule_enabled(panel, args):
    change = {"enabled": bool(args["enabled"])}
    return _saved(panel.change_rules(lambda c: groups_lib.update_rule(c, args["id"], change)),
                  f"rule {'on' if args['enabled'] else 'off'}")


def create_group(panel, args):
    def change(config):
        config = groups_lib.add_group(config, args["name"], args.get("note", ""), args.get("enabled", True))
        for rule in args.get("rules") or []:
            config = groups_lib.add_rule(config, rule, args["name"], "bottom")
        return config
    return _saved(panel.change_rules(change), f'group "{args["name"]}" created')


def set_group_enabled(panel, args):
    payload = panel.change_rules(lambda c: groups_lib.set_group_enabled(c, args["name"], args["enabled"]))
    return _saved(payload, f'group "{args["name"]}" {"on" if args["enabled"] else "off"}')


def solo_group(panel, args):
    return _saved(panel.change_rules(lambda c: groups_lib.solo_group(c, args["name"])),
                  f'only group "{args["name"]}" is on now')


def delete_group(panel, args):
    payload = panel.change_rules(lambda c: groups_lib.remove_group(c, args["name"], bool(args.get("delete_rules"))))
    return _saved(payload, f'group "{args["name"]}" deleted')


def _spec_mappings(raw_path):
    path = Path(os.path.expanduser(raw_path))
    try:
        spec = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ToolError(f"cannot read the spec {path}: {exc}")
    mappings = spec.get("mappings") if isinstance(spec, dict) else None
    if not mappings:
        raise ToolError("the spec has no mappings to import")
    return mappings


def import_spec_as_group(panel, args):
    mappings = _spec_mappings(args["path"])
    name = args.get("name") or Path(args["path"]).stem
    payload = panel.change_rules(lambda c: groups_lib.group_from_mappings(c, name, mappings, args.get("enabled", False)))
    return _saved(payload, f'group "{name}" created from {len(mappings)} mapping(s)')


def list_cases(panel, _args):
    state = panel.get("/api/state")
    return _cases_view({"cases": state.get("cases", []), "groups": state["groups"], "rules": state["rules"]})


def create_case(panel, args):
    def change(config):
        config = groups_lib.add_case(config, args["case"], args.get("title", ""), args.get("link", ""))
        for item in args.get("scenarios") or []:
            config = groups_lib.add_scenario(config, args["case"], item["name"], item.get("note", ""), item.get("rules") or [])
        return config
    return _case_saved(panel.change_rules(change), f'case {args["case"]} created')


def update_case(panel, args):
    payload = panel.change_rules(lambda c: groups_lib.update_case(c, args["case"], args.get("new_case"),
                                                                  args.get("title"), args.get("link")))
    return _case_saved(payload, f'case {args.get("new_case") or args["case"]} saved')


def delete_case(panel, args):
    payload = panel.change_rules(lambda c: groups_lib.remove_case(c, args["case"], not args.get("keep_rules")))
    return _case_saved(payload, f'case {args["case"]} deleted')


def add_scenario(panel, args):
    payload = panel.change_rules(lambda c: groups_lib.add_scenario(c, args["case"], args["scenario"], args.get("note", ""),
                                                                   args.get("rules") or []))
    return _case_saved(payload, f'scenario "{args["scenario"]}" added to {args["case"]}')


def delete_scenario(panel, args):
    payload = panel.change_rules(lambda c: groups_lib.remove_scenario(c, args["case"], args["scenario"]))
    return _case_saved(payload, f'scenario "{args["scenario"]}" deleted')


def activate_scenario(panel, args):
    payload = panel.change_rules(lambda c: groups_lib.activate_scenario(c, args["case"], args["scenario"]))
    return _case_saved(payload, f'now testing {args["case"]} · {args["scenario"]}')


def deactivate_cases(panel, _args):
    return _case_saved(panel.change_rules(groups_lib.deactivate_cases), "all cases off: real backend")


def import_spec_as_scenario(panel, args):
    mappings = _spec_mappings(args["path"])
    rules = [{"action": "map_local", **m, "note": m.get("note") or args["scenario"]} for m in mappings]
    payload = panel.change_rules(lambda c: groups_lib.add_scenario(c, args["case"], args["scenario"], args.get("note", ""), rules))
    return _case_saved(payload, f'scenario "{args["scenario"]}" created from {len(rules)} mapping(s)')


def find_tamper_files(panel, args):
    return panel.get(f"/api/files?q={quote(args.get('query', ''))}")


def _schema(properties=None, required=()):
    return {"type": "object", "properties": properties or {}, "required": list(required), "additionalProperties": False}


_ID = {"type": "string", "description": "rule id (from list_rules)"}
_REQ_ID = {"type": "string", "description": "request id (from list_traffic)"}
_NAME = {"type": "string", "description": "group name"}
_CASE = {"type": "string", "description": "QA case number, free text, e.g. TC-2481 or a Jira key"}
_SCENARIO = {"type": "string", "description": "scenario name inside the case, e.g. '30%' or 'Server error'"}
_RULE = {"type": "object", "description": "rule fields, as in rules.json: url_regex, methods, action "
                                          "(map_local | map_remote | rewrite | delay | breakpoint), local_file, "
                                          "status_code, content_type, rewrite, target, delay_ms, note, enabled"}

TOOLS = [
    ("status", status, "Proxy address, active rules, groups and recent traffic counts. Start here.", _schema()),
    ("list_traffic", list_traffic, "Recent requests the proxy saw, newest first. Use filter=errors to find failing calls.",
     _schema({"filter": {"type": "string", "enum": ["all", "errors", "tampered"]},
              "url_contains": {"type": "string"}, "limit": {"type": "integer", "minimum": 1, "maximum": MAX_TRAFFIC_LIMIT}})),
    ("get_request", get_request, "Full request and response of one recent call (auth/cookie headers hidden, secrets scrubbed).",
     _schema({"id": _REQ_ID, "max_body_chars": {"type": "integer", "minimum": 100}}, ["id"])),
    ("repeat_request", repeat_request, "Send a recent request again, optionally changed (method, url, headers, body), "
     "and return the new response. Rules apply to the repeat too. set_headers: {name: value}, null removes a header.",
     _schema({"id": _REQ_ID, "method": {"type": "string"}, "url": {"type": "string"}, "body": {"type": "string"},
              "set_headers": {"type": "object", "additionalProperties": {"type": ["string", "null"]}},
              "wait_seconds": {"type": "number", "minimum": 0, "maximum": 60},
              "max_body_chars": {"type": "integer", "minimum": 100}}, ["id"])),
    ("list_rules", list_rules, "Rules by group, with which ones are active.", _schema()),
    ("add_rule", add_rule, "Add a rule, optionally into a group (created if new) or into a case's scenario "
     "(case + scenario). position: top (wins first) or bottom.",
     _schema({"rule": _RULE, "group": _NAME, "case": _CASE, "scenario": _SCENARIO,
              "position": {"type": "string", "enum": ["top", "bottom"]}}, ["rule"])),
    ("update_rule", update_rule, "Change fields of one rule; a null value removes the field (e.g. group: null).",
     _schema({"id": _ID, "changes": {"type": "object"}}, ["id", "changes"])),
    ("delete_rule", delete_rule, "Delete one rule.", _schema({"id": _ID}, ["id"])),
    ("set_rule_enabled", set_rule_enabled, "Switch one rule on or off.",
     _schema({"id": _ID, "enabled": {"type": "boolean"}}, ["id", "enabled"])),
    ("create_group", create_group, "Create a group (one per test state, e.g. 'empty list'), optionally with its rules.",
     _schema({"name": _NAME, "note": {"type": "string"}, "enabled": {"type": "boolean"},
              "rules": {"type": "array", "items": _RULE}}, ["name"])),
    ("set_group_enabled", set_group_enabled, "Switch a whole group on or off; its rules keep their own switches.",
     _schema({"name": _NAME, "enabled": {"type": "boolean"}}, ["name", "enabled"])),
    ("solo_group", solo_group, "Switch one group on and every other group off: move the app to that state.",
     _schema({"name": _NAME}, ["name"])),
    ("delete_group", delete_group, "Delete a group; its rules stay (without a group) unless delete_rules is true.",
     _schema({"name": _NAME, "delete_rules": {"type": "boolean"}}, ["name"])),
    ("import_spec_as_group", import_spec_as_group, "Turn a run spec's mappings (run.sh / harness JSON) into a group "
     "of map_local rules, switched off unless enabled is true.",
     _schema({"path": {"type": "string"}, "name": _NAME, "enabled": {"type": "boolean"}}, ["path"])),
    ("list_cases", list_cases, "QA cases with their scenarios (tampers per scenario) and which scenario is on now.", _schema()),
    ("create_case", create_case, "Create a QA case (free-text case number) with optional scenarios, each a list of rules.",
     _schema({"case": _CASE, "title": {"type": "string"}, "link": {"type": "string"},
              "scenarios": {"type": "array", "items": {"type": "object", "properties": {
                  "name": {"type": "string"}, "note": {"type": "string"}, "rules": {"type": "array", "items": _RULE}},
                  "required": ["name"]}}}, ["case"])),
    ("update_case", update_case, "Change a case's number (new_case), title or link.",
     _schema({"case": _CASE, "new_case": {"type": "string"}, "title": {"type": "string"}, "link": {"type": "string"}}, ["case"])),
    ("delete_case", delete_case, "Delete a case with its scenarios and their rules (keep_rules keeps the rules, ungrouped).",
     _schema({"case": _CASE, "keep_rules": {"type": "boolean"}}, ["case"])),
    ("add_scenario", add_scenario, "Add a scenario (switched off) to a case, optionally with its rules.",
     _schema({"case": _CASE, "scenario": _SCENARIO, "note": {"type": "string"},
              "rules": {"type": "array", "items": _RULE}}, ["case", "scenario"])),
    ("delete_scenario", delete_scenario, "Delete one scenario of a case with its rules.",
     _schema({"case": _CASE, "scenario": _SCENARIO}, ["case", "scenario"])),
    ("activate_scenario", activate_scenario, "Put the app into one scenario: it goes on, every other scenario goes off.",
     _schema({"case": _CASE, "scenario": _SCENARIO}, ["case", "scenario"])),
    ("deactivate_cases", deactivate_cases, "Switch every scenario off, back to the real backend.", _schema()),
    ("import_spec_as_scenario", import_spec_as_scenario, "Turn a run spec's mappings into a scenario of a case "
     "(the case is created if new).",
     _schema({"path": {"type": "string"}, "case": _CASE, "scenario": _SCENARIO, "note": {"type": "string"}},
             ["path", "case", "scenario"])),
    ("find_tamper_files", find_tamper_files, "Search the mock files (responses/, mocks/, --library folders) by words in the name.",
     _schema({"query": {"type": "string"}})),
]
_BY_NAME = {name: func for name, func, _, _ in TOOLS}


def tool_list():
    return [{"name": name, "description": description, "inputSchema": schema} for name, _, description, schema in TOOLS]


def call_tool(name, args, panel_factory=Panel):
    """Run one tool; returns (result, is_error)."""
    func = _BY_NAME.get(name)
    if func is None:
        return f"unknown tool {name!r}", True
    try:
        return func(panel_factory(), args or {}), False
    except ToolError as exc:
        return str(exc), True
    except (groups_lib.rules_lib.RuleError, KeyError, ValueError, TypeError) as exc:
        return f"{type(exc).__name__}: {exc}", True
