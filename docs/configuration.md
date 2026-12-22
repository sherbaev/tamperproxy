# Configuration: profiles, rules.json, settings.json and options

[← Back to the README](../README.md)

Everything the panel does is stored in plain JSON files you can read, edit, script and share.

## Profiles: one folder per app

A **profile** is one folder that holds everything for one app: its endpoints, base URLs, mock
files, rules and settings. The repo ships a sample; yours lives next to it and is never committed.

```
profiles/
├── example/                  ← sample, shipped with the repo
│   ├── endpoints.txt         your API, grouped:  "# Posts · JSONPLACEHOLDER" then "GET /posts/{id}"
│   ├── base-urls.txt         each group's URL per environment:  JSONPLACEHOLDER  live  https://…
│   ├── mocks/                your mock files (Save response as mock writes here too)
│   ├── rules.sample.json     starting rules, copied to rules.json on the first start
│   └── spec.sample.json      a repeatable Android check for run.sh
│
└── my-app/                   ← yours (git-ignored)
    ├── endpoints.txt
    ├── base-urls.txt
    ├── mocks/
    ├── responses/            optional: error bodies in your backend's own format
    ├── rules.json            created and kept up to date by the panel
    └── settings.json         created and kept up to date by the panel
```

**Make your own:**

```bash
cp -r profiles/example profiles/my-app
rm profiles/my-app/rules.sample.json profiles/my-app/mocks/*   # start clean
# edit profiles/my-app/endpoints.txt and base-urls.txt
./proxy.sh --profile profiles/my-app
```

Already have a folder full of mock files? Add `--library ~/path/to/mocks`: the editor searches it,
and the Endpoints tab shows how many of your files are named after each endpoint.

### endpoints.txt and base-urls.txt format

```text
# endpoints.txt: a "# <Api> · <BASE KEY>" line starts a group; {name} is a path parameter
# Posts · JSONPLACEHOLDER
GET    /posts
GET    /posts/{id}
POST   /posts
```

```text
# base-urls.txt: KEY  environment  URL   (any environment names: dev, staging, prod…)
JSONPLACEHOLDER  live  https://jsonplaceholder.typicode.com/
```

With two or more environments the Endpoints tab shows a button for each.

## Rules and settings files

The panel writes exactly two files in your profile, and anything else can write them too:

### rules.json

```json
[
  {"note": "orders fail", "url_regex": "/api/orders(\\?|$)", "methods": ["GET"],
   "action": "map_local", "local_file": "responses/500_server_error.json", "status_code": 500},
  {"note": "empty list", "url_regex": "/api/items(\\?|$)",
   "action": "map_local", "local_file": "mocks/items_empty.json", "status_code": 200},
  {"note": "staging payments", "url_regex": "/api/payments/", "action": "map_remote",
   "target": "https://staging.example.com"},
  {"note": "expire the session", "url_regex": "/api/profile", "action": "rewrite",
   "rewrite": {"status_code": 401, "request_headers": {"Authorization": "Bearer expired"},
               "headers": {"Cache-Control": "no-store"}, "body_replace": []}},
  {"note": "edit the cart live", "url_regex": "/api/cart", "action": "breakpoint", "pause_on": "response"},
  {"note": "slow search", "url_regex": "/api/search", "action": "delay", "delay_ms": 3000}
]
```

Relative `local_file` paths start from your profile folder; `responses/…` also finds the
15 built-in bodies (200 / 204 / 400 / 401 / 403 / 404 / 409 / 422 / 429 / 500 / 502 / 503 / 504).

### settings.json

```json
{"ssl": {"mode": "except", "hosts": ["*.googleapis.com"]},
 "focus": {"enabled": true, "hosts": ["api.example.com"]},
 "block": {"enabled": true, "hosts": ["*.analytics.example"]},
 "no_cache": true, "latency_ms": 0, "app_timeout_s": 30}
```

Host patterns: `api.example.com`, `*.example.com` (subdomains), `*`.

Every tampered call is logged in `logs/served.jsonl` (mocked, rewritten, redirected, delayed or
blocked, with the status the app received); untouched calls go to `logs/unmatched.jsonl`.

## `proxy.sh` options

| Option | What it does |
|---|---|
| `--profile DIR` | Your app's folder (endpoints, base URLs, mocks, rules, settings) |
| `--library DIR` | A folder of mock files to search from the editor (repeatable) |
| `--adb [SERIAL]` | Set the Android device's proxy over adb, cleared again on exit |
| `--system-proxy` | macOS: point the Mac's proxy here (iOS Simulator, desktop apps), restored on exit |
| `--port 8080` / `--panel-port 8082` | Other ports |
| `--no-open` | Don't open the browser |
| `--headless` | No panel: only `rules.json` and `settings.json` |
| `--inspector` | Also start mitmproxy's own raw traffic view |
| `cert-emulator` · `cert-ios-sim` · `cert-phone` · `clear-adb-proxy` | Certificate and proxy helpers |

## Repeatable checks (Android)

`run.sh` starts the proxy with a spec's mocks, sets the device proxy, drives the app with
[uiautomator2](https://github.com/openatx/uiautomator2), checks the screen **and** that the mock
was really served, then always cleans up.

```bash
"$HOME/.cache/tamper-proxy-venv/bin/python" -m uiautomator2 init   # once per device
./run.sh --spec profiles/example/spec.sample.json
```

Format: [`profiles/example/spec.sample.json`](../profiles/example/spec.sample.json) and
[`lib/spec.schema.json`](../lib/spec.schema.json).
