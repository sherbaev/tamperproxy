"""Profiles for the desktop app, like proxy.sh --profile: one app's folder with its rules, settings,
mocks, endpoints and responses. "Default" is the app's own data folder.

desktop.json keeps the chosen profile and, per profile folder, its tamper folders:

    {"profile": "/path/to/profiles/my-app",
     "profiles": [{"path": "/path/to/profiles/my-app", "library": ["/path/to/tampers"]}],
     "library": ["..."]}                     tamper folders of the Default profile
"""

import shutil
from pathlib import Path

DEFAULT_NAME = "Default"
PROFILE_MARKERS = ("endpoints.txt", "rules.json", "rules.sample.json")


def _is_profile(folder):
    return folder.is_dir() and any((folder / marker).exists() for marker in PROFILE_MARKERS)


def known(config, bundle):
    """[{"name", "path"}]: Default, the profiles shipped next to the app, and the folders opened before."""
    found = [{"name": DEFAULT_NAME, "path": ""}]
    shipped = bundle / "profiles"
    folders = sorted(p for p in shipped.iterdir() if _is_profile(p)) if shipped.is_dir() else []
    folders += [Path(entry["path"]) for entry in config.get("profiles", []) if entry.get("path")]
    seen = set()
    for folder in folders:
        key = str(folder.resolve())
        if key in seen or not folder.is_dir():
            continue
        seen.add(key)
        found.append({"name": folder.name, "path": key})
    return found


def name_of(path):
    return Path(path).name if path else DEFAULT_NAME


def library_of(config, path):
    if not path:
        return list(config.get("library", []))
    entry = next((e for e in config.get("profiles", []) if e.get("path") == path), {})
    return list(entry.get("library", []))


def remember(config, path, library=None):
    """New config with this profile folder listed (and its tamper folders, when given)."""
    if not path:
        return {**config, "library": sorted({*config.get("library", []), *(library or [])})}
    entries = [e for e in config.get("profiles", []) if e.get("path") != path]
    old = library_of(config, path)
    return {**config, "profiles": [*entries, {"path": path, "library": sorted({*old, *(library or [])})}]}


def env(profile_path, data_folder, bundle):
    """Environment for the tamper addon and panel when running this profile (proxy.sh does the same)."""
    work = Path(profile_path) if profile_path else Path(data_folder)
    (work / "mocks").mkdir(parents=True, exist_ok=True)
    rules_file = work / "rules.json"
    if not rules_file.exists():
        sample = work / "rules.sample.json"
        if sample.exists():
            shutil.copyfile(sample, rules_file)
        else:
            rules_file.write_text("[]\n", encoding="utf-8")
    endpoints = work / "endpoints.txt"
    responses = work / "responses"
    return {
        "TAMPER_MAPPINGS_FILE": str(rules_file),
        "TAMPER_SETTINGS_FILE": str(work / "settings.json"),
        "TAMPER_BASE_DIR": str(work),
        "TAMPER_MOCKS": str(work / "mocks"),
        "TAMPER_ENDPOINTS": str(endpoints if endpoints.is_file() else bundle / "profiles" / "example" / "endpoints.txt"),
        "TAMPER_RESPONSES": str(responses if responses.is_dir() else bundle / "responses"),
        "TAMPER_PROFILE_NAME": name_of(profile_path),
    }
