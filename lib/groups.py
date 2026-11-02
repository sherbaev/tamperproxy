"""Rule groups and QA cases: switch a set of rules on or off together.

Pure functions over the rules config {"cases": [...], "groups": [...], "rules": [...]}; every
function returns a new config and never modifies its input. A rule joins a group with
"group": "<name>". A group switched off silences its rules but keeps each rule's own switch, so
switching the group back on restores exactly what was there.

QA cases: a case (free-text case number + title + link) holds test scenarios. A scenario is a
group with "case" and "label"; its name is "<case> / <label>", so labels like "30%" can repeat
across cases. Only one scenario of all cases is active at a time: activating one switches every
other scenario off (groups without a case are left alone). Shared by the panel and MCP servers.
"""

import hashlib
import json
import uuid

import rules as rules_lib

MAX_SUMMARY_ITEMS = 3
SCENARIO_SEPARATOR = " / "


def new_id():
    return uuid.uuid4().hex[:8]


def with_ids(raw_rules):
    return [{**rule, "id": rule.get("id") or new_id()} for rule in raw_rules]


def _group_of(rule):
    return rule.get("group") or None


def group_list(config):
    """Declared groups plus groups only named by a rule (on by default), in first-appearance order."""
    config = rules_lib.as_config(config)
    declared = {g["name"]: {**g, "name": g["name"], "enabled": bool(g.get("enabled", True)), "note": g.get("note", "")}
                for g in config["groups"]}
    order = [g["name"] for g in config["groups"]]
    for rule in config["rules"]:
        name = _group_of(rule)
        if name and name not in declared:
            declared[name] = {"name": name, "enabled": True, "note": ""}
            order.append(name)
    return [declared[name] for name in order]


def _sections(config):
    """Section keys (group name, or None for rules without a group) in first-appearance order."""
    keys = []
    for rule in config["rules"]:
        key = _group_of(rule)
        if key not in keys:
            keys.append(key)
    for group in group_list(config):
        if group["name"] not in keys:
            keys.append(group["name"])
    return keys


def normalize(config, assign_ids=True):
    """Rules of one group kept together (first match wins, so the list order is the real priority)."""
    config = rules_lib.as_config(config)
    keys = _sections(config)
    ordered = [rule for key in keys for rule in config["rules"] if _group_of(rule) == key]
    by_name = {g["name"]: g for g in group_list(config)}
    groups = [by_name[key] for key in keys if key is not None]
    return {"cases": case_list(config), "groups": groups, "rules": with_ids(ordered) if assign_ids else ordered}


def stable_ids(raw_rules):
    """Rules where a missing id is derived from the rule's content: the same on every read, until saved."""
    taken = {r["id"] for r in raw_rules if r.get("id")}
    out = []
    for rule in raw_rules:
        if rule.get("id"):
            out.append(rule)
            continue
        digest = hashlib.sha1(json.dumps(rule, sort_keys=True).encode("utf-8")).hexdigest()
        rule_id, counter = digest[:8], 2
        while rule_id in taken:
            rule_id, counter = f"{digest[:8]}-{counter}", counter + 1
        taken.add(rule_id)
        out.append({**rule, "id": rule_id})
    return out


def keyed(config):
    """Normalized config with a stable id on every rule, without writing anything."""
    raw = rules_lib.as_config(config)
    return normalize({**raw, "rules": stable_ids(raw["rules"])}, assign_ids=False)


def _require_group(config, name):
    if name not in {g["name"] for g in group_list(config)}:
        raise rules_lib.RuleError(f"No group named {name!r}")


def _replace_groups(config, update):
    return normalize({**config, "groups": [update(g) for g in group_list(config)]})


def set_group_enabled(config, name, enabled):
    _require_group(config, name)
    return _replace_groups(config, lambda g: {**g, "enabled": bool(enabled)} if g["name"] == name else g)


def solo_group(config, name):
    """Switch this group on and every other group off; rules without a group are left alone."""
    _require_group(config, name)
    return _replace_groups(config, lambda g: {**g, "enabled": g["name"] == name})


def add_group(config, name, note="", enabled=True):
    name = str(name or "").strip()
    if not name:
        raise rules_lib.RuleError("A group needs a name")
    if name in {g["name"] for g in group_list(config)}:
        raise rules_lib.RuleError(f"A group named {name!r} already exists")
    config = normalize(config)
    return normalize({**config, "groups": [*config["groups"], {"name": name, "enabled": bool(enabled), "note": note}]})


def rename_group(config, old, new, note=None):
    config = rules_lib.as_config(config)
    _require_group(config, old)
    new = str(new or "").strip()
    if not new:
        raise rules_lib.RuleError("A group needs a name")
    if new != old and new in {g["name"] for g in group_list(config)}:
        raise rules_lib.RuleError(f"A group named {new!r} already exists")
    groups = [{**g, "name": new, "note": g["note"] if note is None else note} if g["name"] == old else g
              for g in group_list(config)]
    rules = [{**r, "group": new} if _group_of(r) == old else r for r in rules_lib.as_config(config)["rules"]]
    return normalize({**rules_lib.as_config(config), "groups": groups, "rules": rules})


def remove_group(config, name, delete_rules=False):
    """Drop the group; its rules are deleted or kept without a group."""
    config = rules_lib.as_config(config)
    _require_group(config, name)
    groups = [g for g in group_list(config) if g["name"] != name]
    if delete_rules:
        rules = [r for r in config["rules"] if _group_of(r) != name]
    else:
        rules = [{k: v for k, v in r.items() if k != "group"} if _group_of(r) == name else r for r in config["rules"]]
    return normalize({**rules_lib.as_config(config), "groups": groups, "rules": rules})


def duplicate_group(config, name, new_name=None):
    """Copy a group with its rules (new ids), switched off, right after the original."""
    _require_group(config, name)
    taken = {g["name"] for g in group_list(config)}
    new_name = (new_name or "").strip() or _free_name(f"{name} copy", taken)
    if new_name in taken:
        raise rules_lib.RuleError(f"A group named {new_name!r} already exists")
    config = normalize(config)
    members = [i for i, r in enumerate(config["rules"]) if _group_of(r) == name]
    copies = [{**config["rules"][i], "id": new_id(), "group": new_name} for i in members]
    at = members[-1] + 1 if members else len(config["rules"])
    rules = [*config["rules"][:at], *copies, *config["rules"][at:]]
    source_at = [g["name"] for g in config["groups"]].index(name)
    copy_group = {**config["groups"][source_at], "name": new_name, "enabled": False}
    groups = [*config["groups"][:source_at + 1], copy_group, *config["groups"][source_at + 1:]]
    return normalize({**config, "groups": groups, "rules": rules})


def _free_name(base, taken):
    if base not in taken:
        return base
    counter = 2
    while f"{base} {counter}" in taken:
        counter += 1
    return f"{base} {counter}"


def move_group(config, name, step):
    """Move a whole group one place up (-1) or down (+1) among the sections."""
    _require_group(config, name)
    config = normalize(config)
    keys = _sections(config)
    at = keys.index(name)
    to = at + step
    if to < 0 or to >= len(keys):
        return config
    keys[at], keys[to] = keys[to], keys[at]
    rules = [rule for key in keys for rule in config["rules"] if _group_of(rule) == key]
    by_name = {g["name"]: g for g in config["groups"]}
    return normalize({**config, "groups": [by_name[k] for k in keys if k is not None], "rules": rules})


def add_rule(config, rule, group=None, position="top"):
    """Insert a rule (top or bottom of its group, or of the whole list); declares a new group on the way."""
    config = normalize(config)
    rule = {**rule, "id": rule.get("id") or new_id()}
    if group:
        rule = {**rule, "group": group}
        if group not in {g["name"] for g in config["groups"]}:
            config = add_group(config, group)
    else:
        rule = {k: v for k, v in rule.items() if k != "group"}
    members = [i for i, r in enumerate(config["rules"]) if _group_of(r) == _group_of(rule)]
    if members:
        at = members[0] if position == "top" else members[-1] + 1
    else:
        at = 0 if position == "top" and not group else len(config["rules"])
    return normalize({**config, "rules": [*config["rules"][:at], rule, *config["rules"][at:]]})


def update_rule(config, rule_id, changes):
    """Merge `changes` into one rule; a null value removes that field."""
    config = normalize(config)
    if rule_id not in {r["id"] for r in config["rules"]}:
        raise rules_lib.RuleError(f"No rule with id {rule_id!r}")

    def merged(rule):
        out = {**rule, **changes, "id": rule["id"]}
        return {k: v for k, v in out.items() if v is not None}
    return normalize({**config, "rules": [merged(r) if r["id"] == rule_id else r for r in config["rules"]]})


def delete_rule(config, rule_id):
    config = normalize(config)
    if rule_id not in {r["id"] for r in config["rules"]}:
        raise rules_lib.RuleError(f"No rule with id {rule_id!r}")
    return normalize({**config, "rules": [r for r in config["rules"] if r["id"] != rule_id]})


def group_from_mappings(config, name, mappings, enabled=True):
    """A new group made of a run spec's `mappings` (the same fields as map_local rules)."""
    config = add_group(config, name, enabled=enabled)
    for mapping in mappings:
        rule = {"action": "map_local", **mapping, "note": mapping.get("note") or name}
        config = add_rule(config, rule, group=name, position="bottom")
    return config


def _label(rule):
    return rule.get("note") or rule.get("url_regex") or rule.get("id", "?")


def describe_change(old, new):
    """Short human list of what changed between two configs, e.g. ['group "30%" on', 'group "0%" off']."""
    old, new = keyed(old), keyed(new)
    changes = _case_changes(old, new)
    old_groups = {g["name"]: g for g in old["groups"]}
    new_groups = {g["name"]: g for g in new["groups"]}
    for name, group in new_groups.items():
        before = old_groups.get(name)
        if before is None:
            changes.append(f'group "{name}" added')
        elif before["enabled"] != group["enabled"]:
            changes.append(f'group "{name}" {"on" if group["enabled"] else "off"}')
    changes += [f'group "{name}" removed' for name in old_groups if name not in new_groups]
    old_rules = {r["id"]: r for r in old["rules"]}
    new_rules = {r["id"]: r for r in new["rules"]}
    for rule_id, rule in new_rules.items():
        before = old_rules.get(rule_id)
        if before is None:
            changes.append(f'rule "{_label(rule)}" added')
        elif before.get("enabled", True) != rule.get("enabled", True):
            changes.append(f'rule "{_label(rule)}" {"on" if rule.get("enabled", True) else "off"}')
        elif before != rule:
            changes.append(f'rule "{_label(rule)}" edited')
    changes += [f'rule "{_label(r)}" deleted' for rule_id, r in old_rules.items() if rule_id not in new_rules]
    if not changes and [r["id"] for r in old["rules"]] != [r["id"] for r in new["rules"]]:
        changes.append("rules reordered")
    return changes


def _case_changes(old, new):
    old_cases = {c["id"]: c for c in old["cases"]}
    new_cases = {c["id"]: c for c in new["cases"]}
    changes = [f'case "{cid}" added' for cid in new_cases if cid not in old_cases]
    changes += [f'case "{cid}" removed' for cid in old_cases if cid not in new_cases]
    before, after = active_scenario(old), active_scenario(new)
    if before != after:
        changes.insert(0, f'now testing {after["case"]} · {after["label"]}' if after else "all cases off")
    return changes


def summary_text(changes):
    if not changes:
        return ""
    head = ", ".join(changes[:MAX_SUMMARY_ITEMS])
    more = len(changes) - MAX_SUMMARY_ITEMS
    return f"{head} and {more} more" if more > 0 else head


def changed_ids(old, new):
    """Rules added or changed, and groups whose state changed: what the panel highlights."""
    old, new = keyed(old), keyed(new)
    old_rules = {r["id"]: r for r in old["rules"]}
    old_groups = {g["name"]: g for g in old["groups"]}
    return {"rules": [r["id"] for r in new["rules"] if old_rules.get(r["id"]) != r],
            "groups": [g["name"] for g in new["groups"] if old_groups.get(g["name"]) != g]}


# ---------- QA cases and scenarios ----------

def scenario_name(case_id, label):
    return f"{case_id}{SCENARIO_SEPARATOR}{label}"


def case_list(config):
    """Declared cases plus cases only named by a scenario, in first-appearance order."""
    config = rules_lib.as_config(config)
    cases = [{"title": "", "link": "", **c, "id": c["id"]} for c in config["cases"]]
    known = {c["id"] for c in cases}
    for group in config["groups"]:
        case_id = group.get("case")
        if case_id and case_id not in known:
            cases.append({"id": case_id, "title": "", "link": ""})
            known.add(case_id)
    return cases


def _require_case(config, case_id):
    if case_id not in {c["id"] for c in case_list(config)}:
        raise rules_lib.RuleError(f"No case {case_id!r}")


def scenarios(config, case_id):
    return [g for g in group_list(config) if g.get("case") == case_id]


def _scenario(config, case_id, label):
    found = next((g for g in scenarios(config, case_id) if g.get("label") == label), None)
    if found is None:
        raise rules_lib.RuleError(f"Case {case_id!r} has no scenario {label!r}")
    return found


def _clean_id(case_id):
    case_id = str(case_id or "").strip()
    if not case_id or len(case_id) > rules_lib.CASE_ID_MAX:
        raise rules_lib.RuleError(f"A case needs a case number of 1-{rules_lib.CASE_ID_MAX} characters")
    if SCENARIO_SEPARATOR.strip() in case_id:
        raise rules_lib.RuleError("A case number cannot contain '/'")
    return case_id


def add_case(config, case_id, title="", link=""):
    case_id = _clean_id(case_id)
    config = normalize(config)
    if case_id in {c["id"] for c in config["cases"]}:
        raise rules_lib.RuleError(f"Case {case_id!r} already exists")
    return normalize({**config, "cases": [*config["cases"], {"id": case_id, "title": title, "link": link}]})


def update_case(config, case_id, new_id=None, title=None, link=None):
    """Change a case's number, title or link; a new number renames its scenarios too."""
    config = normalize(config)
    _require_case(config, case_id)
    new_id = _clean_id(new_id) if new_id else case_id
    if new_id != case_id and new_id in {c["id"] for c in config["cases"]}:
        raise rules_lib.RuleError(f"Case {new_id!r} already exists")
    cases = [{**c, "id": new_id, "title": c["title"] if title is None else title,
              "link": c["link"] if link is None else link} if c["id"] == case_id else c for c in config["cases"]]
    renamed = {g["name"]: scenario_name(new_id, g.get("label", g["name"])) for g in scenarios(config, case_id)}
    groups = [{**g, "name": renamed[g["name"]], "case": new_id} if g["name"] in renamed else g for g in config["groups"]]
    rules = [{**r, "group": renamed[r["group"]]} if r.get("group") in renamed else r for r in config["rules"]]
    return normalize({"cases": cases, "groups": groups, "rules": rules})


def remove_case(config, case_id, delete_rules=True):
    """Drop a case and its scenarios; their rules are deleted, or kept without a group."""
    config = normalize(config)
    _require_case(config, case_id)
    for group in scenarios(config, case_id):
        config = remove_group(config, group["name"], delete_rules)
    return normalize({**config, "cases": [c for c in config["cases"] if c["id"] != case_id]})


def add_scenario(config, case_id, label, note="", rules=()):
    """A new scenario (switched off) with optional rules; the case is created if it is new."""
    label = str(label or "").strip()
    if not label:
        raise rules_lib.RuleError("A scenario needs a name")
    case_id = _clean_id(case_id)
    if case_id not in {c["id"] for c in case_list(config)}:
        config = add_case(config, case_id)
    if label in {g.get("label") for g in scenarios(config, case_id)}:
        raise rules_lib.RuleError(f"Case {case_id!r} already has a scenario {label!r}")
    name = scenario_name(case_id, label)
    config = normalize(config)
    config = normalize({**config, "groups": [*config["groups"],
                                             {"name": name, "case": case_id, "label": label, "enabled": False, "note": note}]})
    for rule in rules:
        config = add_rule(config, rule, group=name, position="bottom")
    return config


def rename_scenario(config, case_id, label, new_label, note=None):
    new_label = str(new_label or "").strip()
    if not new_label:
        raise rules_lib.RuleError("A scenario needs a name")
    group = _scenario(config, case_id, label)
    if new_label != label and new_label in {g.get("label") for g in scenarios(config, case_id)}:
        raise rules_lib.RuleError(f"Case {case_id!r} already has a scenario {new_label!r}")
    config = rename_group(config, group["name"], scenario_name(case_id, new_label), note)
    return normalize({**config, "groups": [{**g, "label": new_label} if g["name"] == scenario_name(case_id, new_label)
                                           else g for g in config["groups"]]})


def remove_scenario(config, case_id, label, delete_rules=True):
    return remove_group(config, _scenario(config, case_id, label)["name"], delete_rules)


def activate_scenario(config, case_id, label):
    """Put the app into one scenario: it goes on, every other scenario of every case goes off."""
    target = _scenario(config, case_id, label)["name"]
    return _replace_groups(config, lambda g: {**g, "enabled": g["name"] == target} if g.get("case") else g)


def deactivate_cases(config):
    """All scenarios off: the app talks to the real backend again (rules outside cases stay as they are)."""
    return _replace_groups(config, lambda g: {**g, "enabled": False} if g.get("case") else g)


def active_scenario(config):
    """{"case", "label"} of the scenario that is on, or None."""
    found = next((g for g in group_list(config) if g.get("case") and g["enabled"]), None)
    return {"case": found["case"], "label": found.get("label", found["name"])} if found else None
