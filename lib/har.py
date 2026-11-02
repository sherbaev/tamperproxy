"""Export the captured traffic as HAR 1.2 (Charles' File → Export Session), e.g. to attach to a bug report.

Pure functions over the panel's recent list and flow details. Auth and cookie headers are hidden by
default, because a HAR file usually leaves the machine.
"""

import datetime
from urllib.parse import parse_qsl, urlsplit

HIDDEN_HEADERS = {"authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key", "x-auth-token"}
HIDDEN = "[hidden]"
CREATOR = {"name": "tamper-proxy", "version": "1.0.0"}


def _headers(pairs, hide):
    return [{"name": name, "value": HIDDEN if hide and name.lower() in HIDDEN_HEADERS else value} for name, value in pairs or []]


def _iso(ts):
    return datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _request(item, part, hide):
    url = (part or {}).get("url") or item["url"]
    request = {"method": item["method"], "url": url, "httpVersion": "HTTP/1.1",
               "headers": _headers((part or {}).get("headers"), hide), "cookies": [],
               "queryString": [{"name": k, "value": v} for k, v in parse_qsl(urlsplit(url).query, keep_blank_values=True)],
               "headersSize": -1, "bodySize": (part or {}).get("size", 0) or 0}
    if part and part.get("body"):
        request["postData"] = {"mimeType": part.get("content_type") or "", "text": part["body"]}
    return request


def _response(item, part, hide):
    if not part:
        return {"status": 0, "statusText": "no response", "httpVersion": "HTTP/1.1", "headers": [], "cookies": [],
                "content": {"size": 0, "mimeType": ""}, "redirectURL": "", "headersSize": -1, "bodySize": -1}
    content = {"size": part.get("size", 0) or 0, "mimeType": part.get("content_type") or ""}
    if part.get("body") is not None and not part.get("binary"):
        content["text"] = part["body"]
    return {"status": part.get("status") or item.get("status") or 0, "statusText": part.get("reason") or "",
            "httpVersion": "HTTP/1.1", "headers": _headers(part.get("headers"), hide), "cookies": [], "content": content,
            "redirectURL": "", "headersSize": -1, "bodySize": part.get("size", 0) or 0}


def build(recent, details, hide_secrets=True):
    """HAR dict for the recent calls (oldest first), using the details still in memory."""
    entries = []
    for item in sorted(recent, key=lambda r: r["ts"]):
        detail = details.get(item["id"]) or {}
        took = item.get("duration_ms") or 0
        entry = {"startedDateTime": _iso(item["ts"]), "time": took,
                 "request": _request(item, detail.get("request"), hide_secrets),
                 "response": _response(item, detail.get("response"), hide_secrets),
                 "cache": {}, "timings": {"send": 0, "wait": took, "receive": 0}}
        if item.get("action"):
            entry["comment"] = f"tamper-proxy: {item['action']}" + (f" (rule {item['rule']})" if item.get("rule") else "")
        entries.append(entry)
    return {"log": {"version": "1.2", "creator": CREATOR, "entries": entries}}


def search(details, text):
    """Ids of calls whose URL, headers or bodies contain `text` (case-insensitive): Find in Session."""
    needle = text.lower()
    found = []
    for flow_id, detail in details.items():
        for part in (detail.get("request"), detail.get("response")):
            if not part:
                continue
            haystack = " ".join([part.get("url") or "", part.get("body") or "",
                                 " ".join(f"{k}: {v}" for k, v in part.get("headers") or [])]).lower()
            if needle in haystack:
                found.append(flow_id)
                break
    return found
