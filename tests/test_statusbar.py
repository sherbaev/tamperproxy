"""Tests for the macOS menu bar icon's content (the AppKit part only draws this list).

    ~/.cache/tamper-proxy-venv/bin/python tests/test_statusbar.py   (or pytest)
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "desktop"))
import statusbar  # noqa: E402

IDLE = {"address": "192.168.0.10:8080", "active": None, "pausedCalls": 0, "livePaused": False, "noCache": False}
TESTING = {**IDLE, "active": {"case": "TC-2481", "label": "30%"}}


def _titles(snapshot):
    return [item["title"] for item in statusbar.menu_items(snapshot) if item["kind"] != "separator"]


def _item(snapshot, title):
    return next(item for item in statusbar.menu_items(snapshot) if item.get("title") == title)


def test_shows_the_address_to_set_on_the_device():
    assert _item(IDLE, "Listening on 192.168.0.10:8080")["kind"] == "info"


def test_says_the_real_backend_answers_when_no_scenario_is_on():
    assert "No case on · real backend" in _titles(IDLE)


def test_names_the_scenario_being_tested():
    assert "Now testing TC-2481 · 30%" in _titles(TESTING)


def test_turn_off_is_only_available_while_a_scenario_is_on():
    assert _item(IDLE, "Turn off scenario")["enabled"] is False
    assert _item(TESTING, "Turn off scenario")["enabled"] is True


def test_paused_calls_appear_and_open_the_window():
    item = _item({**IDLE, "pausedCalls": 2}, "2 calls paused at a breakpoint")
    assert item["kind"] == "action" and item["native"] == "show"
    assert not any("paused at a breakpoint" in title for title in _titles(IDLE))


def test_one_paused_call_is_singular():
    assert "1 call paused at a breakpoint" in _titles({**IDLE, "pausedCalls": 1})


def test_pause_item_says_what_clicking_it_does():
    assert "Pause live updates" in _titles(IDLE)
    assert "Resume live updates" in _titles({**IDLE, "livePaused": True})


def test_no_caching_shows_a_checkmark_when_on():
    assert _item(IDLE, "No caching")["checked"] is False
    assert _item({**IDLE, "noCache": True}, "No caching")["checked"] is True


def test_every_tool_is_a_switch_in_the_menu():
    for title, tool in [("Map Local", "map_local"), ("Map Remote", "map_remote"), ("Rewrite", "rewrite"),
                        ("Delay", "delay"), ("Breakpoints", "breakpoint")]:
        item = _item(IDLE, title)
        assert item["js"] == f"toggleTool('{tool}')" and item["checked"] is True and item["front"] is False


def test_a_tool_that_is_off_has_no_checkmark():
    off = {**IDLE, "toolsOff": ["breakpoint"]}
    assert _item(off, "Breakpoints")["checked"] is False
    assert _item(off, "Map Local")["checked"] is True


def test_open_tool_submenu_opens_each_list_in_the_window():
    children = _item(IDLE, "Open tool")["children"]
    assert [(c["title"], c["js"]) for c in children] == [
        ("Map Local…", "openRules('map_local')"), ("Map Remote…", "openRules('map_remote')"),
        ("Rewrite…", "openRules('rewrite')"), ("Delay…", "openRules('delay')"),
        ("Breakpoints…", "openRules('breakpoint')")]
    assert all(c["front"] for c in children)


def test_quit_is_last_and_is_native():
    last = statusbar.menu_items(IDLE)[-1]
    assert last["title"] == "Quit Tamper Proxy" and last["native"] == "quit"


def test_an_empty_snapshot_before_the_page_loads_still_gives_a_menu():
    titles = _titles({})
    assert "Listening on …" in titles and "Quit Tamper Proxy" in titles


def test_parse_snapshot_survives_a_page_that_is_not_ready():
    assert statusbar.parse_snapshot(None) == {}
    assert statusbar.parse_snapshot("not json") == {}
    assert statusbar.parse_snapshot('{"address": "a:1"}') == {"address": "a:1"}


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
