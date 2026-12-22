"""Tests for the per-tool master switches (Map Local, Map Remote, Rewrite, Delay, Breakpoints on / off).

    ~/.cache/tamper-proxy-venv/bin/python tests/test_tools_off.py   (or pytest)
"""

import asyncio
import json
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_toolkit import HAS_MITM, LIB, _addon, _expect_error, _flow  # noqa: E402

sys.path.insert(0, str(LIB))
import rules  # noqa: E402
import settings  # noqa: E402

if HAS_MITM:
    from mitmproxy.test import tutils


def _with_tool_off(tmp, raw_rules, tool):
    addon = _addon(tmp, raw_rules)
    addon.settings = settings.validate({"tools_off": [tool]})
    return addon


def test_every_tool_is_on_by_default():
    assert settings.validate({})["tools_off"] == []


def test_switches_cover_exactly_the_rule_actions():
    assert set(settings.TOOLS) == set(rules.ACTIONS)


def test_an_unknown_tool_is_refused():
    _expect_error(lambda: settings.validate({"tools_off": ["teleport"]}), "tools_off")


def test_a_tool_listed_twice_is_kept_once():
    assert settings.validate({"tools_off": ["rewrite", "rewrite"]})["tools_off"] == ["rewrite"]


def test_map_local_off_lets_the_call_reach_the_backend():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "mock.json").write_text("{}")
        addon = _with_tool_off(tmp, [{"url_regex": "orders", "local_file": "mock.json"}], "map_local")
        flow = _flow("https://api.example/orders")
        flow.response = None

        asyncio.run(addon.request(flow))

        assert flow.response is None
        assert "tamper_action" not in flow.metadata


def test_map_remote_off_keeps_the_original_host():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        addon = _with_tool_off(tmp, [{"url_regex": "pay", "action": "map_remote", "target": "https://staging.example"}], "map_remote")
        flow = _flow("https://api.example/pay")

        asyncio.run(addon.request(flow))

        assert flow.request.host == "api.example"


def test_rewrite_off_leaves_the_response_and_the_request_headers_alone():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        rule = {"url_regex": "me", "action": "rewrite",
                "rewrite": {"status_code": 401, "request_headers": {"X-Test": "1"}}}
        addon = _with_tool_off(tmp, [rule], "rewrite")
        flow = _flow("https://api.example/me")

        asyncio.run(addon.request(flow))
        flow.response = tutils.tresp()
        asyncio.run(addon.response(flow))

        assert flow.response.status_code == 200
        assert "X-Test" not in flow.request.headers


def test_delay_off_does_not_wait():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        addon = _with_tool_off(tmp, [{"url_regex": "slow", "action": "delay", "delay_ms": 400}], "delay")
        started = time.monotonic()

        asyncio.run(addon.request(_flow("https://api.example/slow")))

        assert time.monotonic() - started < 0.3


def test_breakpoints_off_never_pause_a_call():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        rule = {"url_regex": "cart", "action": "breakpoint", "pause_on": "both"}
        addon = _with_tool_off(tmp, [rule], "breakpoint")
        flow = _flow("https://api.example/cart")

        async def run_within_a_second():
            await asyncio.wait_for(addon.request(flow), 1)
            flow.response = tutils.tresp()
            await asyncio.wait_for(addon.response(flow), 1)

        asyncio.run(run_within_a_second())

        assert addon.breakpoints.list() == []


def test_turning_one_tool_off_leaves_the_others_working():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "mock.json").write_text("{}")
        addon = _with_tool_off(tmp, [{"url_regex": "orders", "local_file": "mock.json", "status_code": 500}], "rewrite")
        flow = _flow("https://api.example/orders")

        asyncio.run(addon.request(flow))

        assert flow.response.status_code == 500


def test_the_switch_does_not_touch_the_rules_themselves():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "mock.json").write_text("{}")
        raw = [{"url_regex": "orders", "local_file": "mock.json"}]
        addon = _with_tool_off(tmp, raw, "map_local")

        asyncio.run(addon.request(_flow("https://api.example/orders")))

        assert json.loads((Path(tmp) / "rules.json").read_text()) == raw


def test_turning_the_tool_back_on_applies_its_rules_again():
    if not HAS_MITM:
        return
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "mock.json").write_text("{}")
        addon = _with_tool_off(tmp, [{"url_regex": "orders", "local_file": "mock.json", "status_code": 503}], "map_local")

        addon.update_settings({"tools_off": []})
        flow = _flow("https://api.example/orders")
        asyncio.run(addon.request(flow))

        assert flow.response.status_code == 503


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
