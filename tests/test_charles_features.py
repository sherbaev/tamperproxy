"""Tests for the Charles-style extras: Allow list, Block cookies, HAR export, Find in session, settings export/import.

    ~/.cache/tamper-proxy-venv/bin/python tests/test_charles_features.py   (or pytest)
"""

import asyncio
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_toolkit import HAS_MITM, LIB, _addon, _call, _FakeAddon, _flow, _free_port, _page_token  # noqa: E402

sys.path.insert(0, str(LIB))
import har  # noqa: E402
import panel  # noqa: E402
import rules  # noqa: E402
import settings  # noqa: E402

if HAS_MITM:
    from mitmproxy.test import tutils

RECENT = [{"id": "f1", "ts": 1761730000.5, "method": "GET", "url": "https://api.example.com/infos?page=2", "status": 500,
           "action": "map_local", "rule": "r1", "duration_ms": 12}]
DETAILS = {"f1": {"request": {"url": "https://api.example.com/infos?page=2", "headers": [["Authorization", "Bearer abc"]],
                              "body": "", "size": 0},
                  "response": {"status": 500, "reason": "Internal Server Error", "headers": [["Content-Type", "application/json"]],
                               "body": '{"error": "boom"}', "size": 17, "content_type": "application/json"}}}


# ---------- settings ----------

def test_allow_list_and_block_cookies_default_to_off():
    actual = settings.validate({})

    assert actual["allow"] == {"enabled": False, "hosts": []} and actual["block_cookies"] is False


def test_allow_list_hosts_are_validated():
    try:
        settings.validate({"allow": {"enabled": True, "hosts": ["not a host!"]}})
    except settings.SettingsError as exc:
        assert "allow.hosts" in str(exc)
    else:
        raise AssertionError("expected SettingsError")


# ---------- addon ----------

def _settings_addon(tmp, **overrides):
    addon = _addon(tmp, [])
    addon.settings = settings.validate(overrides)
    return addon


def test_a_host_not_on_the_allow_list_is_answered_403():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        addon = _settings_addon(tmp, allow={"enabled": True, "hosts": ["api.example.com"]})
        flow = _flow("https://ads.other.com/pixel")

        asyncio.run(addon.request(flow))

        assert flow.response.status_code == 403 and b"allow list" in flow.response.content


def test_a_host_on_the_allow_list_goes_through():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        addon = _settings_addon(tmp, allow={"enabled": True, "hosts": ["*.example.com"]})
        flow = _flow("https://api.example.com/x")

        asyncio.run(addon.request(flow))

        assert flow.response is None


def test_block_cookies_strips_the_request_cookie():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        addon = _settings_addon(tmp, block_cookies=True)
        flow = _flow("https://api.example.com/x")
        flow.request.headers["Cookie"] = "session=1"

        asyncio.run(addon.request(flow))

        assert "cookie" not in flow.request.headers


def test_panel_design_defaults_to_charles():
    actual = settings.validate({})

    assert actual["design"] == "charles"


def test_panel_design_accepts_proxyman_and_refuses_unknown_designs():
    assert settings.validate({"design": "proxyman"})["design"] == "proxyman"
    try:
        settings.validate({"design": "winamp"})
    except settings.SettingsError as error:
        assert "design" in str(error)
    else:
        raise AssertionError("an unknown design was accepted")


def test_block_cookies_strips_set_cookie_from_the_response():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        addon = _settings_addon(tmp, block_cookies=True)
        flow = _flow("https://api.example.com/x")
        flow.response = tutils.tresp(headers=[(b"set-cookie", b"session=1")])

        asyncio.run(addon.response(flow))

        assert "set-cookie" not in flow.response.headers


def test_recent_entries_carry_a_number_content_type_and_duration():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        addon = _addon(tmp, [])
        flow = _flow("https://api.example.com/x")
        flow.response = tutils.tresp(headers=[(b"content-type", b"application/json; charset=utf-8")])

        asyncio.run(addon.response(flow))

        item = addon.recent[-1]
        assert (item["seq"], item["ctype"]) == (1, "application/json") and "duration_ms" in item


def test_recent_entries_carry_request_and_response_sizes_for_the_size_column():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        addon = _addon(tmp, [])
        flow = _flow("https://api.example.com/x")
        flow.response = tutils.tresp(content=b"0123456789")

        asyncio.run(addon.response(flow))

        item = addon.recent[-1]
        assert item["size"] == 10 and isinstance(item["req_size"], int)


def test_flow_detail_has_an_overview_with_protocol_and_timing_like_charles():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        addon = _addon(tmp, [])
        flow = _flow("https://api.example.com/x")
        flow.response = tutils.tresp()

        asyncio.run(addon.response(flow))

        overview = addon.details[flow.id]["overview"]
        assert overview["protocol"] == "HTTP/1.1"
        assert {"request_start", "request_end", "response_start", "response_end"} <= set(overview["timing"])
        assert {"client_address", "remote_address", "tls"} <= set(overview)


def test_overview_without_a_response_leaves_response_timing_empty():
    if not HAS_MITM:
        return
    import snapshot
    flow = _flow("https://api.example.com/x")
    flow.response = None

    actual = snapshot.overview(flow)

    assert actual["timing"]["response_end"] is None


# ---------- HAR + find in session ----------

def test_har_export_lists_each_call_with_its_response():
    actual = har.build(RECENT, DETAILS)

    entry = actual["log"]["entries"][0]
    assert actual["log"]["version"] == "1.2"
    assert (entry["request"]["method"], entry["response"]["status"]) == ("GET", 500)
    assert entry["response"]["content"]["text"] == '{"error": "boom"}'
    assert entry["request"]["queryString"] == [{"name": "page", "value": "2"}]
    assert entry["startedDateTime"].endswith("Z") and "map_local" in entry["comment"]


def test_har_export_hides_auth_headers_unless_asked():
    hidden = har.build(RECENT, DETAILS)["log"]["entries"][0]["request"]["headers"]
    kept = har.build(RECENT, DETAILS, hide_secrets=False)["log"]["entries"][0]["request"]["headers"]

    assert hidden == [{"name": "Authorization", "value": har.HIDDEN}]
    assert kept == [{"name": "Authorization", "value": "Bearer abc"}]


def test_find_in_session_matches_bodies_headers_and_urls_ignoring_case():
    assert har.search(DETAILS, "BOOM") == ["f1"]
    assert har.search(DETAILS, "application/json") == ["f1"]
    assert har.search(DETAILS, "nothing-like-this") == []


# ---------- panel routes ----------

def _with_panel(check):
    with tempfile.TemporaryDirectory() as tmp:
        port = _free_port()
        addon = _FakeAddon(tmp)
        addon.recent, addon.details = list(RECENT), dict(DETAILS)
        server = panel.start(addon, port)
        try:
            check(port, addon, _page_token(port))
        finally:
            server.shutdown()


def test_panel_downloads_the_session_as_har_with_the_token_in_the_link():
    def check(port, _unused, token):
        status, body = _call(port, "GET", f"/api/har?token={token}")

        assert status == 200 and json.loads(body)["log"]["entries"][0]["response"]["status"] == 500
    _with_panel(check)


def _page(port, path="/"):
    return _call(port, "GET", path)[1].decode()


def test_panel_serves_the_charles_design_by_default():
    def check(port, _addon, _token):
        page = _page(port)

        assert 'id="tabStructure"' in page and 'data-design="charles"' in page
    _with_panel(check)


def test_panel_serves_the_proxyman_design_when_chosen_in_settings():
    def check(port, addon, _token):
        addon.update_settings({"design": "proxyman"})

        page = _page(port)

        assert 'id="sidebarBtn"' in page and 'data-design="proxyman"' in page
    _with_panel(check)


def test_panel_design_can_be_picked_in_the_url_for_one_window():
    def check(port, _addon, _token):
        page = _page(port, "/?design=proxyman")

        assert 'data-design="proxyman"' in page and "__PANEL_TOKEN__" not in page
    _with_panel(check)


def test_har_download_without_the_token_is_refused():
    def check(port, _unused, _token):
        assert _call(port, "GET", "/api/har?token=wrong")[0] == 403
    _with_panel(check)


def test_panel_search_returns_matching_calls():
    def check(port, _unused, token):
        status, body = _call(port, "GET", "/api/search?q=boom", headers={"X-Panel-Token": token})

        assert status == 200 and json.loads(body) == ["f1"]
    _with_panel(check)


def test_settings_export_then_import_restores_rules_and_settings():
    def check(port, addon, token):
        auth = {"X-Panel-Token": token, "Content-Type": "application/json"}
        _call(port, "POST", "/api/rules", {"groups": [{"name": "g"}],
                                           "rules": [{"id": "a", "group": "g", "url_regex": "/x", "action": "delay"}]}, auth)
        _call(port, "POST", "/api/settings", {"latency_ms": 250}, auth)
        exported = json.loads(_call(port, "GET", f"/api/export?token={token}")[1])
        _call(port, "POST", "/api/rules", [], auth)
        _call(port, "POST", "/api/settings", {}, auth)

        status, _ = _call(port, "POST", "/api/import", exported, auth)

        assert status == 200
        assert [r["id"] for r in rules.read_config(addon.rules_file)["rules"]] == ["a"]
        assert addon.settings["latency_ms"] == 250
    _with_panel(check)


def test_saving_settings_without_a_design_keeps_the_chosen_design():
    def check(port, addon, token):
        auth = {"X-Panel-Token": token, "Content-Type": "application/json"}
        _call(port, "POST", "/api/settings", {"design": "proxyman"}, auth)

        _call(port, "POST", "/api/settings", {"latency_ms": 100}, auth)

        assert addon.settings["design"] == "proxyman" and addon.settings["latency_ms"] == 100
    _with_panel(check)


def test_import_keeps_this_persons_design():
    def check(port, addon, token):
        auth = {"X-Panel-Token": token, "Content-Type": "application/json"}
        _call(port, "POST", "/api/settings", {"design": "proxyman"}, auth)
        bundle = {"format": panel.EXPORT_FORMAT, "settings": {"latency_ms": 300, "design": "charles"}}

        status, _ = _call(port, "POST", "/api/import", bundle, auth)

        assert status == 200 and addon.settings["design"] == "proxyman" and addon.settings["latency_ms"] == 300
    _with_panel(check)


def test_import_refuses_a_file_that_is_not_an_export():
    def check(port, _unused, token):
        auth = {"X-Panel-Token": token, "Content-Type": "application/json"}

        status, body = _call(port, "POST", "/api/import", {"rules": []}, auth)

        assert status == 400 and b"not a tamper-proxy settings file" in body
    _with_panel(check)


def test_import_refuses_broken_rules_and_changes_nothing():
    def check(port, addon, token):
        auth = {"X-Panel-Token": token, "Content-Type": "application/json"}
        before = addon.rules_file.read_text()

        status, _ = _call(port, "POST", "/api/import", {"format": panel.EXPORT_FORMAT, "rules": [{"url_regex": "(["}]}, auth)

        assert status == 400 and addon.rules_file.read_text() == before
    _with_panel(check)


def test_state_reports_the_profile_name():
    def check(port, _unused, token):
        state = json.loads(_call(port, "GET", "/api/state", headers={"X-Panel-Token": token})[1])

        assert state["proxy"]["profile"] == "my-app"
    os.environ["TAMPER_PROFILE_NAME"] = "my-app"
    try:
        _with_panel(check)
    finally:
        os.environ.pop("TAMPER_PROFILE_NAME", None)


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
