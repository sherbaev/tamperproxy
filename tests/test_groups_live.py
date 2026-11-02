"""Tests for rule groups, the live change feed and Repeat.

    ~/.cache/tamper-proxy-venv/bin/python tests/test_groups_live.py   (or pytest)
"""

import http.client
import json
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_toolkit import HAS_MITM, LIB, _addon, _FakeAddon, _call, _flow, _free_port, _page_token  # noqa: E402

sys.path.insert(0, str(LIB))
import groups  # noqa: E402
import panel  # noqa: E402
import panel_data  # noqa: E402
import rules  # noqa: E402
from events import EventHub  # noqa: E402

if HAS_MITM:
    from mitmproxy.test import tflow


def _rule(rule_id, group=None, enabled=True, path="/x"):
    rule = {"id": rule_id, "url_regex": path, "action": "delay", "enabled": enabled}
    return {**rule, "group": group} if group else rule


def _states_config():
    return {"groups": [{"name": "0%", "enabled": True}, {"name": "30%", "enabled": False}],
            "rules": [_rule("a", "0%", path="/a"), _rule("b", "30%", path="/b"), _rule("c", path="/c")]}


def _active_ids(config):
    return [r["id"] for r in rules.compile_rules(config, Path("/tmp"))]


# ---------- rules with groups ----------

def test_a_rule_of_a_disabled_group_is_left_out():
    actual = _active_ids(_states_config())

    assert actual == ["a", "c"]


def test_a_disabled_rule_stays_off_inside_an_enabled_group():
    config = {"groups": [{"name": "g", "enabled": True}], "rules": [_rule("a", "g", enabled=False)]}

    assert _active_ids(config) == []


def test_a_group_only_named_by_a_rule_counts_as_enabled():
    assert _active_ids({"rules": [_rule("a", "never declared")]}) == ["a"]


def test_a_plain_rules_array_still_loads():
    assert _active_ids([_rule("a"), _rule("b", enabled=False)]) == ["a"]


def test_broken_groups_are_refused_with_a_clear_message():
    for bad, fragment in [({"groups": [{"name": ""}], "rules": []}, "name must be"),
                          ({"groups": [{"name": "g"}, {"name": "g"}], "rules": []}, "declared twice"),
                          ({"groups": {}, "rules": []}, "JSON array"),
                          ({"rules": [{**_rule("a"), "group": 3}]}, "group must be")]:
        try:
            rules.compile_rules(bad, Path("/tmp"))
        except rules.RuleError as exc:
            assert fragment in str(exc), str(exc)
        else:
            raise AssertionError(f"expected {fragment!r}")


def test_config_without_groups_is_saved_as_a_plain_array():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "rules.json"

        rules.save_config(path, {"groups": [], "rules": [_rule("a")]})

        assert json.loads(path.read_text()) == [_rule("a")]


def test_config_with_groups_is_saved_as_an_object():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "rules.json"

        rules.save_config(path, _states_config())

        assert json.loads(path.read_text()) == _states_config()


# ---------- group operations ----------

def test_solo_switches_on_one_group_and_off_all_others():
    actual = groups.solo_group(_states_config(), "30%")

    assert [(g["name"], g["enabled"]) for g in actual["groups"]] == [("0%", False), ("30%", True)]


def test_solo_keeps_rules_without_a_group_active():
    assert _active_ids(groups.solo_group(_states_config(), "30%")) == ["b", "c"]


def test_switching_a_group_back_on_restores_its_rules_own_switches():
    config = {"groups": [{"name": "g", "enabled": True}],
              "rules": [_rule("a", "g"), _rule("b", "g", enabled=False)]}

    actual = groups.set_group_enabled(groups.set_group_enabled(config, "g", False), "g", True)

    assert [r["enabled"] for r in actual["rules"]] == [True, False]


def test_group_operations_do_not_modify_their_input():
    config = _states_config()
    before = json.dumps(config)

    groups.solo_group(config, "30%")
    groups.rename_group(config, "0%", "empty")
    groups.remove_group(config, "0%")

    assert json.dumps(config) == before


def test_unknown_group_is_refused():
    try:
        groups.set_group_enabled(_states_config(), "nope", True)
    except rules.RuleError as exc:
        assert "No group named" in str(exc)
    else:
        raise AssertionError("expected RuleError")


def test_normalize_keeps_the_rules_of_a_group_together():
    config = {"rules": [_rule("a", "g1"), _rule("b"), _rule("c", "g1")]}

    actual = groups.normalize(config)

    assert [r["id"] for r in actual["rules"]] == ["a", "c", "b"]


def test_normalize_declares_groups_only_named_by_rules():
    actual = groups.normalize({"rules": [_rule("a", "g1")]})

    assert actual["groups"] == [{"name": "g1", "enabled": True, "note": ""}]


def test_rename_moves_the_rules_to_the_new_name():
    actual = groups.rename_group(_states_config(), "0%", "empty")

    assert actual["rules"][0]["group"] == "empty"


def test_rename_refuses_a_name_already_taken():
    try:
        groups.rename_group(_states_config(), "0%", "30%")
    except rules.RuleError as exc:
        assert "already exists" in str(exc)
    else:
        raise AssertionError("expected RuleError")


def test_removing_a_group_keeps_its_rules_without_a_group():
    actual = groups.remove_group(_states_config(), "0%")

    assert [g["name"] for g in actual["groups"]] == ["30%"]
    assert "group" not in next(r for r in actual["rules"] if r["id"] == "a")


def test_removing_a_group_with_its_rules_deletes_them():
    actual = groups.remove_group(_states_config(), "0%", delete_rules=True)

    assert [r["id"] for r in actual["rules"]] == ["b", "c"]


def test_duplicate_group_copies_rules_with_new_ids_and_switches_the_copy_off():
    actual = groups.duplicate_group(_states_config(), "0%")

    copies = [r for r in actual["rules"] if r.get("group") == "0% copy"]
    assert actual["groups"][1] == {"name": "0% copy", "enabled": False, "note": ""}
    assert len(copies) == 1 and copies[0]["id"] != "a" and copies[0]["url_regex"] == "/a"


def test_move_group_swaps_it_with_the_next_section():
    actual = groups.move_group(_states_config(), "0%", 1)

    assert [r["id"] for r in actual["rules"]] == ["b", "a", "c"]


def test_add_rule_into_a_new_group_declares_the_group():
    actual = groups.add_rule({"rules": []}, {"url_regex": "/n", "action": "delay"}, group="new")

    assert actual["groups"][0]["name"] == "new"
    assert actual["rules"][0]["group"] == "new" and actual["rules"][0]["id"]


def test_add_rule_at_the_bottom_of_its_group():
    actual = groups.add_rule(_states_config(), _rule("n"), group="0%", position="bottom")

    assert [r["id"] for r in actual["rules"]] == ["a", "n", "b", "c"]


def test_update_rule_merges_and_null_removes_a_field():
    actual = groups.update_rule(_states_config(), "a", {"note": "hi", "group": None})

    rule = next(r for r in actual["rules"] if r["id"] == "a")
    assert rule["note"] == "hi" and "group" not in rule


def test_group_from_mappings_turns_spec_mappings_into_map_local_rules():
    mappings = [{"url_regex": "get-infos", "local_file": "/tmp/x.json", "status_code": 500}]

    actual = groups.group_from_mappings({"rules": []}, "error", mappings)

    rule = actual["rules"][0]
    assert (rule["action"], rule["group"], rule["status_code"], rule["note"]) == ("map_local", "error", 500, "error")


def test_describe_change_names_the_groups_switched_by_solo():
    old = _states_config()

    actual = groups.describe_change(old, groups.solo_group(old, "30%"))

    assert actual == ['group "0%" off', 'group "30%" on']


def test_describe_change_names_added_and_deleted_rules():
    old = {"rules": [{**_rule("a"), "note": "first"}]}
    new = {"rules": [{**_rule("b"), "note": "second"}]}

    assert groups.describe_change(old, new) == ['rule "second" added', 'rule "first" deleted']


def test_describe_change_is_empty_for_rules_without_ids_read_twice():
    raw = [{"url_regex": "/a", "action": "delay"}]

    assert groups.describe_change(raw, raw) == []


def test_summary_text_shortens_long_change_lists():
    actual = groups.summary_text(["a", "b", "c", "d", "e"])

    assert actual == "a, b, c and 2 more"


def test_changed_ids_lists_rules_and_groups_to_highlight():
    old = _states_config()

    actual = groups.changed_ids(old, groups.solo_group(old, "30%"))

    assert actual == {"rules": [], "groups": ["0%", "30%"]}


def test_stable_ids_give_the_same_id_on_every_read():
    raw = [{"url_regex": "/a", "action": "delay"}, {"url_regex": "/a", "action": "delay"}]

    first, second = groups.stable_ids(raw), groups.stable_ids(raw)

    assert [r["id"] for r in first] == [r["id"] for r in second]
    assert first[0]["id"] != first[1]["id"]


# ---------- event feed ----------

def test_event_hub_returns_only_newer_events():
    hub = EventHub()
    first = hub.publish("config", source="agent")
    hub.publish("traffic", id="f1")

    actual = hub.wait(first, timeout=0)

    assert [(e["kind"], e.get("id")) for e in actual] == [("traffic", "f1")]


def test_event_hub_wakes_a_waiting_reader():
    hub = EventHub()
    threading.Timer(0.05, lambda: hub.publish("paused")).start()

    actual = hub.wait(0, timeout=2)

    assert [e["kind"] for e in actual] == ["paused"]


def test_event_hub_times_out_with_no_events():
    assert EventHub().wait(0, timeout=0.01) == []


# ---------- panel: live feed, safe saves, repeat ----------

def _auth(port, source="agent"):
    return {"X-Panel-Token": _page_token(port), "Content-Type": "application/json", "X-Tamper-Source": source}


def _read_events(port, token, count, timeout=5):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
    conn.request("GET", f"/api/events?token={token}&after=0")
    response = conn.getresponse()
    events, kind = [], None
    deadline = time.time() + timeout
    while len(events) < count and time.time() < deadline:
        line = response.fp.readline().decode().strip()
        if line.startswith("event: "):
            kind = line[7:]
        elif line.startswith("data: "):
            events.append((kind, json.loads(line[6:])))
    conn.close()
    return response.status, events


def test_panel_streams_a_change_made_by_an_agent_to_the_browser():
    with tempfile.TemporaryDirectory() as tmp:
        port = _free_port()
        server = panel.start(_FakeAddon(tmp), port)
        try:
            auth = _auth(port)
            _call(port, "POST", "/api/rules", _states_config(), auth)

            status, events = _read_events(port, auth["X-Panel-Token"], 1)

            assert status == 200
            assert events[0][0] == "config" and events[0][1]["source"] == "agent"
        finally:
            server.shutdown()


def test_event_stream_needs_the_token():
    with tempfile.TemporaryDirectory() as tmp:
        port = _free_port()
        server = panel.start(_FakeAddon(tmp), port)
        try:
            assert _call(port, "GET", "/api/events?token=wrong")[0] == 403
        finally:
            server.shutdown()


def test_panel_saves_groups_and_returns_them_with_a_version():
    with tempfile.TemporaryDirectory() as tmp:
        port = _free_port()
        addon = _FakeAddon(tmp)
        server = panel.start(addon, port)
        try:
            status, body = _call(port, "POST", "/api/rules", _states_config(), _auth(port))

            saved = json.loads(body)
            assert status == 200
            assert [g["name"] for g in saved["groups"]] == ["0%", "30%"] and saved["version"]
            assert rules.read_config(addon.rules_file)["groups"][1] == {"name": "30%", "enabled": False, "note": ""}
        finally:
            server.shutdown()


def test_panel_refuses_a_save_based_on_an_old_version():
    with tempfile.TemporaryDirectory() as tmp:
        port = _free_port()
        server = panel.start(_FakeAddon(tmp), port)
        try:
            auth = _auth(port)
            version = json.loads(_call(port, "GET", "/api/state", headers=auth)[1])["version"]
            time.sleep(0.01)
            _call(port, "POST", "/api/rules", _states_config(), auth)

            status, body = _call(port, "POST", "/api/rules", {**_states_config(), "version": version}, auth)

            assert status == 409 and b"changed since" in body
        finally:
            server.shutdown()


def test_panel_state_gives_id_less_rules_the_same_ids_on_every_read():
    with tempfile.TemporaryDirectory() as tmp:
        port = _free_port()
        addon = _FakeAddon(tmp)
        addon.rules_file.write_text(json.dumps([{"url_regex": "/a", "action": "delay"}]))
        server = panel.start(addon, port)
        try:
            auth = _auth(port)
            first = json.loads(_call(port, "GET", "/api/state", headers=auth)[1])["rules"][0]["id"]
            second = json.loads(_call(port, "GET", "/api/state", headers=auth)[1])["rules"][0]["id"]

            assert first and first == second
        finally:
            server.shutdown()


def test_panel_repeats_a_recent_request_with_edits():
    with tempfile.TemporaryDirectory() as tmp:
        port = _free_port()
        addon = _FakeAddon(tmp)
        addon.details["f1"] = {}
        server = panel.start(addon, port)
        try:
            body = {"id": "f1", "method": "post", "headers": [["X-Debug", "1"]]}

            status, data = _call(port, "POST", "/api/replay", body, _auth(port))

            assert status == 200 and json.loads(data)["id"] == "newf1"
            assert addon.replayed == [("f1", {"method": "POST", "headers": [["X-Debug", "1"]]})]
        finally:
            server.shutdown()


def test_panel_repeat_of_an_unknown_request_is_404():
    with tempfile.TemporaryDirectory() as tmp:
        port = _free_port()
        server = panel.start(_FakeAddon(tmp), port)
        try:
            assert _call(port, "POST", "/api/replay", {"id": "gone"}, _auth(port))[0] == 404
        finally:
            server.shutdown()


def test_repeat_edits_are_validated():
    for bad in [{"id": ""}, {"id": "f", "method": "BREW"}, {"id": "f", "url": "ftp://x"},
                {"id": "f", "headers": [["A\nB", "1"]]}]:
        try:
            panel_data.clean_replay(bad)
        except ValueError:
            continue
        raise AssertionError(f"accepted {bad}")


def test_runtime_file_is_private_and_removed_on_shutdown():
    with tempfile.TemporaryDirectory() as tmp:
        port = _free_port()
        path = Path(tmp) / "state" / "panel.json"
        server = panel.start(_FakeAddon(tmp), port, runtime_path=path)

        info = json.loads(path.read_text())
        mode = path.stat().st_mode & 0o777
        server.shutdown()

        assert info["url"] == f"http://127.0.0.1:{port}" and info["token"] == server.token
        assert mode == 0o600
        assert not path.exists()


# ---------- addon ----------

def test_addon_does_not_apply_rules_of_a_disabled_group():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "body.json").write_text("{}")
        rule = {"url_regex": "/a", "local_file": "body.json", "group": "off"}
        addon = _addon(tmp, {"groups": [{"name": "off", "enabled": False}], "rules": [rule]})
        flow = _flow("https://api.example.com/a")

        import asyncio
        asyncio.run(addon.request(flow))

        assert flow.response is None


def test_addon_reload_publishes_who_changed_what():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        config = {"groups": [{"name": "g", "enabled": False}], "rules": [{**_rule("a", "g"), "note": "n"}]}
        addon = _addon(tmp, config)
        rules.save_config(addon.rules_file, groups.set_group_enabled(config, "g", True))

        addon.reload(source="agent")

        event = addon.events.wait(0, timeout=0)[-1]
        assert (event["kind"], event["source"], event["summary"]) == ("config", "agent", 'group "g" on')


def test_addon_repeat_sends_a_marked_copy_of_the_request():
    if not HAS_MITM:
        return

    class _Loop:
        def __init__(self):
            self.calls = []

        def call_soon_threadsafe(self, func):
            self.calls.append(func)

    with tempfile.TemporaryDirectory() as tmp:
        addon = _addon(tmp, [])
        original = _flow("https://api.example.com/a")
        original.metadata["tamper_action"] = "map_local"
        addon.flows[original.id] = original
        addon.loop = _Loop()

        new_id = addon.replay(original.id, {"method": "POST"})

        assert new_id != original.id and len(addon.loop.calls) == 1
        assert original.request.method == "GET" and "tamper_action" in original.metadata


def test_addon_repeat_of_an_unknown_request_raises_key_error():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        addon = _addon(tmp, [])
        try:
            addon.replay("gone")
        except KeyError:
            return
        raise AssertionError("expected KeyError")


def test_addon_repeat_applies_method_url_headers_and_body():
    if not HAS_MITM:
        return
    import tamper_addon
    flow = tflow.tflow()

    tamper_addon._apply_replay_edits(flow.request, {"method": "PUT", "url": "https://api.example.com/v2/x",
                                                    "headers": [["X-A", "1"]], "body": "{}"})

    assert (flow.request.method, flow.request.pretty_url) == ("PUT", "https://api.example.com/v2/x")
    assert flow.request.headers["X-A"] == "1" and flow.request.text == "{}"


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
