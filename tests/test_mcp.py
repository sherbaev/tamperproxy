"""Tests for the MCP server: protocol, and tools driving a real panel server.

    ~/.cache/tamper-proxy-venv/bin/python tests/test_mcp.py   (or pytest)
"""

import io
import json
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_toolkit import LIB, _FakeAddon, _free_port  # noqa: E402

sys.path.insert(0, str(LIB))
import mcp_server  # noqa: E402
import mcp_tools  # noqa: E402
import panel  # noqa: E402
import rules  # noqa: E402

STATES = {"groups": [{"name": "0%", "enabled": True}, {"name": "error", "enabled": False}],
          "rules": [{"id": "a", "group": "0%", "url_regex": "/infos", "action": "delay"},
                    {"id": "b", "group": "error", "url_regex": "/infos", "action": "delay"}]}


class _Running:
    """A panel server on a free port with its runtime file in a temp folder."""

    def __init__(self, tmp, config=None):
        self.addon = _FakeAddon(tmp)
        self.addon.rules_file.write_text(json.dumps(config or STATES))
        self.addon.recent = [
            {"id": "f1", "ts": time.time(), "method": "GET", "url": "https://api.example.com/infos", "status": 500,
             "rule": None, "action": None, "aborted": False, "replay_of": None},
            {"id": "f2", "ts": time.time(), "method": "GET", "url": "https://api.example.com/ok", "status": 200,
             "rule": None, "action": None, "aborted": False, "replay_of": None},
        ]
        self.addon.details["f1"] = {
            "request": {"method": "GET", "url": "https://api.example.com/infos",
                        "headers": [["Authorization", "Bearer abc.def"], ["Accept", "application/json"]], "body": ""},
            "response": {"status": 500, "headers": [["Set-Cookie", "s=1"]],
                         "body": '{"token": "abcdefghijkl", "error": "boom"}'},
        }
        self.info = Path(tmp) / "panel.json"
        self.server = panel.start(self.addon, _free_port(), runtime_path=self.info)

    def tool(self, name, args=None):
        return mcp_tools.call_tool(name, args or {}, lambda: mcp_tools.Panel(self.info, fallback_url=None))

    def close(self):
        self.server.shutdown()


def _with_proxy(test, config=None):
    with tempfile.TemporaryDirectory() as tmp:
        running = _Running(tmp, config)
        try:
            test(running)
        finally:
            running.close()


# ---------- protocol ----------

def test_initialize_answers_with_the_requested_protocol_version():
    actual = mcp_server.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                                "params": {"protocolVersion": "2025-03-26"}})

    assert actual["result"]["protocolVersion"] == "2025-03-26"
    assert actual["result"]["capabilities"] == {"tools": {"listChanged": False}}


def test_initialize_falls_back_to_the_newest_supported_version():
    actual = mcp_server.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "1999"}})

    assert actual["result"]["protocolVersion"] == mcp_server.SUPPORTED_VERSIONS[0]


def test_notifications_get_no_answer():
    assert mcp_server.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}) is None


def test_tools_list_names_every_tool_with_an_input_schema():
    actual = mcp_server.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})["result"]["tools"]

    names = [tool["name"] for tool in actual]
    assert {"status", "list_traffic", "get_request", "repeat_request", "solo_group", "import_spec_as_group"} <= set(names)
    assert all(tool["inputSchema"]["type"] == "object" for tool in actual)


def test_unknown_method_is_a_json_rpc_error():
    actual = mcp_server.handle({"jsonrpc": "2.0", "id": 3, "method": "resources/list"})

    assert actual["error"]["code"] == mcp_server.METHOD_NOT_FOUND


def test_serve_reads_and_writes_one_json_line_per_message():
    stdin = io.StringIO('{"jsonrpc": "2.0", "id": 7, "method": "ping"}\nnot json\n')
    stdout = io.StringIO()

    mcp_server.serve(stdin, stdout)

    lines = [json.loads(line) for line in stdout.getvalue().splitlines()]
    assert lines[0] == {"jsonrpc": "2.0", "id": 7, "result": {}}
    assert lines[1]["error"]["code"] == mcp_server.PARSE_ERROR


def test_a_tool_says_when_the_proxy_is_not_running():
    with tempfile.TemporaryDirectory() as tmp:
        result, is_error = mcp_tools.call_tool("status", {}, lambda: mcp_tools.Panel(Path(tmp) / "none.json", fallback_url=None))

        assert is_error and "not running" in result


def test_a_stale_runtime_file_falls_back_to_the_running_panel():
    with tempfile.TemporaryDirectory() as tmp:
        running = _Running(tmp)
        try:
            stale = Path(tmp) / "stale.json"
            stale.write_text(json.dumps({"url": "http://127.0.0.1:9", "token": "old"}))

            found = mcp_tools.Panel(stale, fallback_url=f"http://127.0.0.1:{running.server.server_address[1]}")

            assert found.token == running.server.token
        finally:
            running.close()


# ---------- tools against a running panel ----------

def test_status_counts_rules_groups_and_errors():
    def check(running):
        result, is_error = running.tool("status")

        assert not is_error
        assert (result["total_rules"], result["errors_in_recent"]) == (2, 1)
        assert [g["name"] for g in result["groups"]] == ["0%", "error"]
        assert result["tools_off"] == []
    _with_proxy(check)


def test_list_traffic_filters_failing_calls():
    def check(running):
        result, _ = running.tool("list_traffic", {"filter": "errors"})

        assert [item["id"] for item in result] == ["f1"]
    _with_proxy(check)


def test_get_request_hides_auth_headers_and_scrubs_secrets():
    def check(running):
        result, _ = running.tool("get_request", {"id": "f1"})

        assert ["Authorization", mcp_tools.HIDDEN] in result["request"]["headers"]
        assert ["Set-Cookie", mcp_tools.HIDDEN] in result["response"]["headers"]
        assert "abcdefghijkl" not in result["response"]["body"] and "boom" in result["response"]["body"]
    _with_proxy(check)


def test_solo_group_switches_the_state_and_reaches_the_live_feed_as_agent():
    def check(running):
        result, is_error = running.tool("solo_group", {"name": "error"})

        saved = rules.read_config(running.addon.rules_file)
        event = running.addon.events.wait(0, timeout=0)[-1]
        assert not is_error and result["done"] == 'only group "error" is on now'
        assert [(g["name"], g["enabled"]) for g in saved["groups"]] == [("0%", False), ("error", True)]
        assert (event["kind"], event["source"]) == ("config", "agent")
    _with_proxy(check)


def test_list_rules_marks_rules_of_a_disabled_group_inactive():
    def check(running):
        result, _ = running.tool("list_rules")

        assert [r["active"] for g in result["groups"] for r in g["rules"]] == [True, False]
    _with_proxy(check)


def test_create_group_with_rules_and_add_rule_into_it():
    def check(running):
        running.tool("create_group", {"name": "100%", "rules": [{"url_regex": "/full", "action": "delay"}]})
        running.tool("add_rule", {"rule": {"url_regex": "/more", "action": "delay"}, "group": "100%", "position": "bottom"})

        saved = rules.read_config(running.addon.rules_file)
        assert [r["url_regex"] for r in saved["rules"] if r.get("group") == "100%"] == ["/full", "/more"]
    _with_proxy(check)


def test_import_spec_as_group_creates_a_switched_off_group_of_mocks():
    def check(running):
        spec = Path(running.info).with_name("ticket_full.json")
        spec.write_text(json.dumps({"mappings": [{"url_regex": "/infos", "local_file": "/tmp/full.json"}]}))

        result, is_error = running.tool("import_spec_as_group", {"path": str(spec)})

        group = next(g for g in result["groups"] if g["name"] == "ticket_full")
        assert not is_error and group["enabled"] is False and group["rules"][0]["action"] == "map_local"
    _with_proxy(check)


def test_a_broken_rule_from_the_agent_is_refused_and_the_file_kept():
    def check(running):
        before = running.addon.rules_file.read_text()

        result, is_error = running.tool("add_rule", {"rule": {"url_regex": "(["}})

        assert is_error and "invalid url_regex" in result
        assert running.addon.rules_file.read_text() == before
    _with_proxy(check)


def test_repeat_request_sends_edited_headers_and_waits_for_the_new_call():
    def check(running):
        def replay(flow_id, edits=None):
            running.addon.replayed.append((flow_id, edits))
            running.addon.recent.append({**running.addon.recent[0], "id": "f9", "status": 200, "replay_of": flow_id})
            running.addon.details["f9"] = {"request": running.addon.details["f1"]["request"],
                                           "response": {"status": 200, "headers": [], "body": "{}"}}
            return "f9"
        running.addon.replay = replay

        result, is_error = running.tool("repeat_request", {"id": "f1", "set_headers": {"Accept": "text/plain",
                                                                                       "Authorization": None}})

        sent = running.addon.replayed[0][1]["headers"]
        assert not is_error and result["repeated"]["repeat_of"] == "f1" and result["response"]["status"] == 200
        assert sent == [["Accept", "text/plain"]]
    _with_proxy(check)


def _run_all():
    tests = [obj for name, obj in sorted(globals().items()) if name.startswith("test_") and callable(obj)]
    failures = 0
    for test in tests:
        try:
            test()
            print(f"PASS {test.__name__}")
        except Exception as exc:  # noqa: BLE001
            failures += 1
            print(f"FAIL {test.__name__}: {type(exc).__name__}: {exc}")
    print(f"\n{len(tests) - failures}/{len(tests)} passed")
    return failures


if __name__ == "__main__":
    sys.exit(1 if _run_all() else 0)
