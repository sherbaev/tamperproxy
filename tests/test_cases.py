"""Tests for QA cases and their scenarios (groups.py, the panel API and the MCP tools).

    ~/.cache/tamper-proxy-venv/bin/python tests/test_cases.py   (or pytest)
"""

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_toolkit import LIB  # noqa: E402
from test_mcp import _with_proxy  # noqa: E402

sys.path.insert(0, str(LIB))
import groups  # noqa: E402
import rules  # noqa: E402

MOCK = {"url_regex": "get-infos", "action": "delay"}


def _landing():
    config = groups.add_scenario({"rules": []}, "TC-2481", "0%", rules=[MOCK])
    config = groups.add_scenario(config, "TC-2481", "30%", rules=[MOCK])
    return groups.add_scenario(config, "TC-2502", "No data", rules=[MOCK])


def _on(config):
    return [g["name"] for g in config["groups"] if g["enabled"]]


def _expect_rule_error(func, fragment):
    try:
        func()
    except rules.RuleError as exc:
        assert fragment in str(exc), str(exc)
        return
    raise AssertionError(f"expected {fragment!r}")


def test_add_scenario_creates_the_case_and_a_switched_off_group():
    actual = groups.add_scenario({"rules": []}, "TC-2481", "30%", note="Continue", rules=[MOCK])

    assert actual["cases"] == [{"id": "TC-2481", "title": "", "link": ""}]
    assert actual["groups"][0] == {"name": "TC-2481 / 30%", "case": "TC-2481", "label": "30%",
                                   "enabled": False, "note": "Continue"}
    assert actual["rules"][0]["group"] == "TC-2481 / 30%"


def test_the_same_scenario_label_can_exist_in_two_cases():
    config = groups.add_scenario({"rules": []}, "TC-1", "Error")

    actual = groups.add_scenario(config, "TC-2", "Error")

    assert [g["name"] for g in actual["groups"]] == ["TC-1 / Error", "TC-2 / Error"]


def test_a_scenario_label_is_unique_inside_its_case():
    _expect_rule_error(lambda: groups.add_scenario(_landing(), "TC-2481", "30%"), "already has a scenario")


def test_activating_a_scenario_switches_off_every_other_scenario_of_every_case():
    config = groups.activate_scenario(_landing(), "TC-2502", "No data")

    actual = groups.activate_scenario(config, "TC-2481", "30%")

    assert _on(actual) == ["TC-2481 / 30%"]


def test_activating_a_scenario_leaves_groups_outside_cases_alone():
    config = groups.add_group(_landing(), "Slow network")

    actual = groups.activate_scenario(config, "TC-2481", "0%")

    assert _on(actual) == ["TC-2481 / 0%", "Slow network"]


def test_only_the_active_scenario_rules_apply():
    config = groups.activate_scenario(_landing(), "TC-2481", "30%")

    active = rules.compile_rules(config, Path("/tmp"))

    assert [r["group"] for r in active] == ["TC-2481 / 30%"]


def test_deactivate_cases_turns_every_scenario_off():
    config = groups.activate_scenario(_landing(), "TC-2481", "30%")

    actual = groups.deactivate_cases(config)

    assert _on(actual) == [] and groups.active_scenario(actual) is None


def test_active_scenario_names_the_case_and_label():
    config = groups.activate_scenario(_landing(), "TC-2481", "30%")

    assert groups.active_scenario(config) == {"case": "TC-2481", "label": "30%"}


def test_renumbering_a_case_renames_its_scenarios_and_their_rules():
    actual = groups.update_case(_landing(), "TC-2481", new_id="QA-77", title="Housing landing")

    assert actual["cases"][0] == {"id": "QA-77", "title": "Housing landing", "link": ""}
    assert {g["name"] for g in actual["groups"] if g.get("case") == "QA-77"} == {"QA-77 / 0%", "QA-77 / 30%"}
    assert {r["group"] for r in actual["rules"]} == {"QA-77 / 0%", "QA-77 / 30%", "TC-2502 / No data"}


def test_renumbering_to_a_taken_case_number_is_refused():
    _expect_rule_error(lambda: groups.update_case(_landing(), "TC-2481", new_id="TC-2502"), "already exists")


def test_a_case_number_with_a_slash_is_refused():
    _expect_rule_error(lambda: groups.add_case({"rules": []}, "TC/1"), "cannot contain")


def test_removing_a_case_deletes_its_scenarios_and_rules():
    actual = groups.remove_case(_landing(), "TC-2481")

    assert [c["id"] for c in actual["cases"]] == ["TC-2502"]
    assert [r["group"] for r in actual["rules"]] == ["TC-2502 / No data"]


def test_removing_a_case_can_keep_its_rules_without_a_group():
    actual = groups.remove_case(_landing(), "TC-2481", delete_rules=False)

    assert sum(1 for r in actual["rules"] if "group" not in r) == 2


def test_renaming_a_scenario_keeps_its_rules():
    actual = groups.rename_scenario(_landing(), "TC-2481", "30%", "30 percent")

    scenario = next(g for g in actual["groups"] if g.get("label") == "30 percent")
    assert scenario["name"] == "TC-2481 / 30 percent"
    assert sum(1 for r in actual["rules"] if r["group"] == "TC-2481 / 30 percent") == 1


def test_describe_change_says_which_scenario_is_now_tested():
    old = _landing()

    actual = groups.describe_change(old, groups.activate_scenario(old, "TC-2481", "30%"))

    assert actual[0] == "now testing TC-2481 · 30%"


def test_cases_survive_save_and_read():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "rules.json"

        rules.save_config(path, _landing())

        assert [c["id"] for c in rules.read_config(path)["cases"]] == ["TC-2481", "TC-2502"]


def test_a_case_without_a_number_is_refused_when_loading():
    _expect_rule_error(lambda: rules.compile_rules({"cases": [{"id": ""}], "rules": []}, Path("/tmp")), "case number")


def test_group_operations_keep_the_cases():
    config = groups.add_group(_landing(), "Other")

    for actual in (groups.rename_group(config, "Other", "Renamed"), groups.remove_group(config, "Other"),
                   groups.duplicate_group(config, "Other"), groups.move_group(config, "Other", -1)):
        assert [c["id"] for c in actual["cases"]] == ["TC-2481", "TC-2502"]


# ---------- panel /api/op ----------

def _op(running, body):
    from test_toolkit import _call
    import panel as panel_mod  # noqa: F401
    headers = {"X-Panel-Token": running.server.token, "Content-Type": "application/json"}
    status, data = _call(running.server.server_address[1], "POST", "/api/op", body, headers)
    return status, json.loads(data)


def test_panel_op_activates_a_scenario_and_saves_it():
    def check(running):
        running.addon.rules_file.write_text(json.dumps(_landing()))

        status, data = _op(running, {"op": "activate_scenario", "args": {"case": "TC-2481", "scenario": "0%"}})

        assert status == 200 and _on(data) == ["TC-2481 / 0%"]
        assert _on(rules.read_config(running.addon.rules_file)) == ["TC-2481 / 0%"]
    _with_proxy(check)


def test_panel_op_refuses_an_unknown_operation():
    def check(running):
        status, data = _op(running, {"op": "drop_everything"})

        assert status == 400 and "op must be one of" in data["error"]
    _with_proxy(check)


def test_panel_op_explains_a_refused_change():
    def check(running):
        running.addon.rules_file.write_text(json.dumps(_landing()))

        status, data = _op(running, {"op": "add_case", "args": {"case": "TC-2481"}})

        assert status == 400 and "already exists" in data["error"]
    _with_proxy(check)


def test_panel_op_with_a_stale_version_is_refused():
    def check(running):
        status, _ = _op(running, {"op": "add_case", "args": {"case": "TC-1"}, "version": "old"})

        assert status == 409
    _with_proxy(check)


# ---------- MCP ----------

def test_mcp_activate_scenario_switches_the_app_and_reports_it():
    def check(running):
        running.addon.rules_file.write_text(json.dumps(_landing()))

        result, is_error = running.tool("activate_scenario", {"case": "TC-2481", "scenario": "30%"})

        saved = rules.read_config(running.addon.rules_file)
        assert not is_error and result["done"] == "now testing TC-2481 · 30%"
        assert _on(saved) == ["TC-2481 / 30%"]
    _with_proxy(check)


def test_mcp_list_cases_shows_scenarios_and_the_active_one():
    def check(running):
        running.addon.rules_file.write_text(json.dumps(groups.activate_scenario(_landing(), "TC-2502", "No data")))

        result, _ = running.tool("list_cases")

        assert result["active"] == {"case": "TC-2502", "label": "No data"}
        assert [s["label"] for s in result["cases"][0]["scenarios"]] == ["0%", "30%"]
    _with_proxy(check)


def test_mcp_import_spec_as_scenario_adds_it_to_the_case():
    def check(running):
        spec = Path(running.info).with_name("ticket_error.json")
        spec.write_text(json.dumps({"mappings": [{"url_regex": "/infos", "local_file": "/tmp/e.json", "status_code": 500}]}))

        result, is_error = running.tool("import_spec_as_scenario", {"path": str(spec), "case": "TC-9", "scenario": "Error"})

        case = next(c for c in result["cases"] if c["id"] == "TC-9")
        assert not is_error and case["scenarios"][0]["label"] == "Error" and case["scenarios"][0]["tampers"] == 1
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
