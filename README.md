<div align="center">

# tamper-proxy

**A free, open-source alternative to Charles Proxy for mobile developers.**

Mock, rewrite, redirect, slow down or pause your app's HTTP(S) calls from a browser panel,
on Android and iOS. Built on [mitmproxy](https://mitmproxy.org).

[![License: MIT](https://img.shields.io/badge/license-MIT-22C55E)](LICENSE)
![Python 3.10+](https://img.shields.io/badge/python-3.10%2B-38BDF8)
![mitmproxy 11+](https://img.shields.io/badge/mitmproxy-11%2B-C084FC)
![macOS | Windows | Linux](https://img.shields.io/badge/runs%20on-macOS%20%7C%20Windows%20%7C%20Linux-94A3B8)
![Android | iOS](https://img.shields.io/badge/devices-Android%20%7C%20iOS-FBBF24)

[Quick start](#quick-start) ·
[Features](#features) ·
[QA cases](#qa-cases-and-scenarios) ·
[Desktop app](#desktop-app-dmg--exe) ·
[Your app's folder](#your-apps-folder-profiles) ·
[Devices](#connect-a-device) ·
[AI assistants](#use-it-from-an-ai-assistant) ·
[Landing page](docs/index.html) ·
[Slides](docs/presentation.html)

<img src="docs/img/panel.png" alt="The tamper panel: rules on the left, live traffic on the right" width="900">

</div>

---

## Quick start

```bash
git clone https://github.com/sherbaev/tamperproxy && cd tamperproxy
bash setup.sh                              # once: a private Python venv with mitmproxy
./proxy.sh --profile profiles/example      # starts the proxy and opens the panel
```

The terminal shows two addresses:

```
Tamper panel   →  http://127.0.0.1:8082     opens in your browser
Device proxy   :  192.168.1.20:8080         set this on the phone (see Connect a device)
```

Stop with **Ctrl+C**. The example profile mocks a public demo API, so you can try every feature
before pointing it at your own app.

> [!TIP]
> **Testing one screen in several states?** Put your tampers into [QA cases and scenarios](#qa-cases-and-scenarios):
> one case per test plan item, one scenario per state, one switch to move the app between them.

## Features

| | Charles | tamper-proxy |
|---|---|---|
| Answer from a local file | Map Local | **Map Local**: ready error bodies, your mock files, or a pasted body |
| Send a call to another host | Map Remote | **Map Remote**: path and query kept |
| Change headers, status, body | Rewrite | **Rewrite**: request headers, response headers, status, find → replace |
| Pause and edit a call live | Breakpoints | **Breakpoint**: edit and continue, abort, or answer with a ready body |
| Slow network | Throttling | Per-rule **Delay** + extra latency on every call |
| Which HTTPS hosts to decrypt | SSL Proxying | **Settings**: all / only these / all except these |
| Show only some hosts | Focus | **◎** on any request in the Traffic list |
| Block hosts | Block List | **Settings → Block list** (answered 403) |
| Let only some hosts through | Allow List | **Settings → Allow list** (everything else answered 403) |
| Drop cookies | Block Cookies | **Settings → Block cookies** (Cookie and Set-Cookie stripped) |
| Change a request and send it again | Compose / Repeat Advanced | **Edit & repeat** in the inspector: method, URL, headers, body, once or up to 10 times |
| Search inside calls | Find in Session | **Bodies** in the traffic search: matches headers and bodies too |
| Save the session | Export Session | **⤓** in the toolbar: a `.har` file (auth and cookie headers hidden), ready for a bug report |
| Share your setup | Import/Export Settings | **Settings → Import / export**: every rule, group, QA case and setting in one file |
| One setup per app | Profiles | **Profile** picker in the toolbar (desktop app) or `proxy.sh --profile <folder>` |
| Disable caching | No Caching | **Settings → No caching** |
| Look inside a call | Structure | **Inspect**: headers, formatted body, *Save response as mock* |
| Your API at a glance | — | **Endpoints** tab: every endpoint and base URL, with your mocks for each |
| Switch the app between test states | — | **QA cases**: a case number with one scenario per state; one click switches all its tampers |
| Switch tampers together | Map Local groups | **Groups** with one switch, and **Only this** |
| Resend a call | Repeat | **Repeat** on any request (your rules apply to it too) |
| Repeatable device checks | — | `run.sh`: mocks + taps + "is this text on screen?" (Android) |
| Works with AI assistants | — | **MCP server** (traffic, repeat, cases, rules) + [`SKILL.md`](SKILL.md) / [`AGENTS.md`](AGENTS.md); their changes show up live in the panel |
| Desktop app | yes | **.dmg** (macOS) and **.exe** (Windows), built by GitHub Actions |
| Price | paid license | **free, MIT** |

Everything you set up is a plain JSON file: easy to read, share with your team, or keep next to a ticket.

## How it works

```mermaid
flowchart LR
    app["Your app<br/>(phone, emulator, simulator)"] -- "HTTP(S)" --> proxy["tamper-proxy<br/>mitmproxy :8080"]
    proxy -- "a rule matches" --> tampered["Map Local · Rewrite · Map Remote<br/>Delay · Breakpoint · Block"]
    proxy -- "no rule" --> backend["Your real backend"]
    panel["Browser panel<br/>127.0.0.1:8082"] -- "edits" --> files["rules.json<br/>settings.json"]
    files -- "reloaded on save" --> proxy
```

The panel and the proxy share two files. Change them from the panel, by hand, or from a script:
the proxy picks up the change on the next call, and the panel shows it within seconds.

## Your app's folder (profiles)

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

<details>
<summary><b>endpoints.txt and base-urls.txt format</b></summary>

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

</details>

## The panel

Two designs over the same proxy, rules, QA cases and settings. Switch with **View → Design** (or the
**Design** buttons in Proxy Settings); the choice is saved in your profile's `settings.json`, and
`http://127.0.0.1:8082/?design=proxyman` opens one window in the other design without changing it.
Importing a teammate's settings never changes your design.

**Charles Proxy** (the default), for teams coming from Charles: the same menus (File, Edit, View, Proxy,
Tools, Help), toolbar (clear, record, SSL proxying, throttle, breakpoints, compose, repeat, tools,
settings), **Structure** and **Sequence** views (Code, Method, Host, Path, Start, Duration, Size,
Status, Info), the Filter row, and the inspector with **Overview · Contents · Summary · Chart · Notes**
(Contents: request on top, response below, each with Headers · Query String · Cookies · Text · Hex ·
JSON · JSON Text · Raw along the bottom). Right-click a request or host for Copy URL, Copy cURL
Request, Compose, Repeat, Focus, Breakpoints, Map Remote…, Map Local…, Rewrite…, Block List, Disable SSL
Proxying, Clear. **Tools → Map Local… / Map Remote… / Rewrite…** and **Proxy → Breakpoint Settings…**
open a settings window per tool (Enable checkbox, one row per location, Add / Edit / Remove);
**Tools → QA Cases & Rules…** opens the cases (Charles' Rewrite *sets*, one scenario per state).
Icons and name are tamper-proxy's own, not Charles' artwork.

**Proxyman**: one window with a toolbar (pause, new rule, clear, repeat, the *Listening on* address),
a sidebar (**QA Cases** as folders with their scenarios inside, **Tools** for each rule type, **Favorites**
for focused hosts, **Domains**), the traffic table with content-type filters (All · HTTP · HTTPS · WebSocket ·
JSON · Form · XML · JS · CSS · GraphQL · This case · Tampered · Errors), and the inspector below or beside it
(request and response with Header · Query · Body · Raw). Arrow keys move through the requests; double-click
one to mock it. The status bar shows what is being tested and when the agent last changed something.
*(The screenshots below are from the previous layout.)*

<table>
<tr>
<td width="50%"><img src="docs/img/editor-map-local.png" alt="Rule editor with Map Local"></td>
<td width="50%"><img src="docs/img/breakpoint.png" alt="A call paused at a breakpoint"></td>
</tr>
<tr>
<td><b>Rules.</b> Pick an endpoint or type a regex; the editor shows which recent calls it matches.
First match wins; reorder, switch off, duplicate, delete with Undo.</td>
<td><b>Breakpoints.</b> Pause the request, the response, or both. Edit and continue, abort,
or answer with a ready body, with a countdown until your app gives up.</td>
</tr>
<tr>
<td width="50%"><img src="docs/img/settings.png" alt="Proxy settings"></td>
<td width="50%"><img src="docs/img/endpoints.png" alt="Endpoints tab"></td>
</tr>
<tr>
<td><b>Settings.</b> SSL proxying (all / only / except), Block list, No caching, extra latency,
and your app's read timeout for the breakpoint countdown.</td>
<td><b>Endpoints.</b> Your API from the profile, one click to mock or rewrite any endpoint.</td>
</tr>
</table>

**Focus:** click **◎** on any request to show only its host. Focused hosts appear as chips above
the list; **✕** unfocuses one, **Unfocus all** clears them.

**Shortcuts:** `N` new rule · `/` search traffic · `Ctrl+Enter` save · `Esc` close.

**Live:** the panel updates the moment anything changes, from another tab, from an AI assistant
or from a hand edit of `rules.json`. A toast says who changed what (*Agent: now testing TC-2481 · 30%*)
and the changed rows light up briefly. Two people saving at once never overwrite each other: the
later save is re-applied on top of the newer rules.

## QA cases and scenarios

> [!IMPORTANT]
> **A case is one item from your test plan. A scenario is one state of the app to check in that case.**
> Flip a scenario's switch and every tamper it needs goes on, while every other scenario goes off.

For testers who check the same screens in several states, so you never switch rules one by one.

| | What it is | Example |
|---|---|---|
| **Case** | One item from your test plan: a number (free text), with an optional name and link | `TC-2481`, a Jira key |
| **Scenario** | One state to check inside a case, with an optional note on what to look for | *0%*, *30%*, *Empty list*, *Server error* |
| **Tamper** | An ordinary rule (Map Local, Rewrite, Delay…) that belongs to a scenario | `GET /api/progress` → `mocks/progress_30.json` |

```
TC-2481 · Profile progress
├── 0%               off
├── 30%              on    ← the app is in this state, all its tampers apply
└── 100%             off
TC-2502 · Order list
├── Empty list       off
├── Server error     off
├── Slow network     off
└── Session expired  off
```

**Examples: each case with its scenarios**

**`TC-2481` · Profile progress:** one call, a different mock for each state.

| Scenario | Tampers | What to check |
|---|---|---|
| **0%** | Map Local `GET /api/progress` → `mocks/progress_0.json` | Empty bar, button says *Start* |
| **30%** | Map Local `GET /api/progress` → `mocks/progress_30.json` | Orange bar, button says *Continue* |
| **100%** | Map Local `GET /api/progress` → `mocks/progress_100.json` | Full bar, button says *Done* |

**`TC-2502` · Order list:** one screen, every way the backend can let it down.

| Scenario | Tampers | What to check |
|---|---|---|
| **Empty list** | Map Local `GET /api/orders` → `responses/200_empty_list.json` | The empty message shows, not a blank screen |
| **Server error** | Map Local `GET /api/orders` → `responses/500_server_error.json`, status 500 | Error message with a way to retry |
| **Slow network** | Delay `GET /api/orders` by 3000 ms | Loading state shows, nothing loads twice |
| **Session expired** | Rewrite `GET /api/orders` to status 401 | The app goes back to login |

**`TC-2610` · Checkout:** a scenario can hold several tampers, on different calls.

| Scenario | Tampers | What to check |
|---|---|---|
| **Payment fails** | Map Local `GET /api/cart` → `mocks/cart_two_items.json`<br>Map Local `POST /api/payments` → `responses/500_server_error.json`, status 500 | The error shows and the cart keeps its two items |
| **Staging payments** | Map Remote `/api/payments/` → `https://staging.example.com` | The whole payment flow works on staging |
| **Odd cart total** | Breakpoint on the response of `GET /api/cart` | Edit the total live and see how the screen copes |

**Set one up**

1. In the sidebar's **QA Cases**, click **+** and type the case number.
2. **Add scenario**: name it and, optionally, say what to check.
3. **Add tamper**, or **Mock** a request in Traffic while the scenario is open. The new rule goes into that scenario.

**Test with it**

1. Click a scenario to see its tampers. This changes nothing in the app.
2. Flip its switch: the app is now in that state. **Only one scenario of all cases is on at a time**,
   so turning one on turns off the others, in every case.
3. The status bar says what is on (*Now testing TC-2481 · 30%*). The traffic filter **This case · TC-2481**
   shows only the calls that this case's tampers handled.
4. **Turn off**, in the status bar or the case header, switches every scenario off.

**Good to know**

- Switching scenarios leaves rules and groups outside cases alone. They stay on, and the first match
  wins, so one higher in the list can answer before your scenario does. If a scenario seems to do
  nothing, look in **Tools → All rules**.
- A case number is unique, up to 80 characters, with no `/`. A scenario name is unique inside its case,
  so *Server error* can exist in several cases. Changing a case's number keeps its scenarios and tampers.
- Deleting a case or scenario also deletes its tampers. The message that follows offers **Undo**.

<details>
<summary><b>How cases are stored in rules.json</b></summary>

```json
{
  "cases": [{"id": "TC-2481", "title": "Profile progress", "link": "https://example.com/TC-2481"}],
  "groups": [{"name": "TC-2481 / 30%", "case": "TC-2481", "label": "30%", "enabled": true,
              "note": "Orange bar, button says Continue"}],
  "rules": [{"note": "30% done", "group": "TC-2481 / 30%", "url_regex": "/api/progress(\\?|$)",
             "action": "map_local", "local_file": "mocks/progress_30.json", "status_code": 200}]
}
```

A scenario is a group with `"case"` and `"label"`, named `"<case> / <label>"`; a rule joins it with
`"group"`. Share cases by sending this file, or with **Settings → Import / export**. An AI assistant
can build and switch them too: see [MCP server](#mcp-server).

</details>

## Connect a device

| Device | Steps |
|---|---|
| **Android phone** | Wi-Fi → your network → Proxy *Manual* → the address (or start with `--adb`). Open `http://mitm.it` → Android → install the certificate. Your debug build's `network_security_config` must trust user certificates. |
| **Android emulator** | A "Google APIs" image + `./proxy.sh cert-emulator` (system certificate, every app trusts it). Proxy host `10.0.2.2`. |
| **iPhone / iPad** | Wi-Fi → (i) → Configure Proxy → *Manual* → the address. Open `http://mitm.it` in Safari → install the profile → **Settings → General → About → Certificate Trust Settings** → full trust. |
| **iOS Simulator** | `./proxy.sh cert-ios-sim` once, then start with `--system-proxy` (the Mac's proxy points here and is restored on Ctrl+C). |

The panel's **Device setup** button shows the same steps with your exact address. When you're
done, switch the device proxy off (`./proxy.sh clear-adb-proxy` for `--adb`).

> Apps must trust user-installed certificates (debug builds) and must not pin certificates.
> That's true for every proxy, Charles included.

<details>
<summary><b>All <code>proxy.sh</code> options</b></summary>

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

</details>

## Files instead of clicks

The panel writes exactly two files in your profile, and anything else can write them too:

<details open>
<summary><b>rules.json</b></summary>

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

</details>

<details>
<summary><b>settings.json</b></summary>

```json
{"ssl": {"mode": "except", "hosts": ["*.googleapis.com"]},
 "focus": {"enabled": true, "hosts": ["api.example.com"]},
 "block": {"enabled": true, "hosts": ["*.analytics.example"]},
 "no_cache": true, "latency_ms": 0, "app_timeout_s": 30}
```

Host patterns: `api.example.com`, `*.example.com` (subdomains), `*`.

</details>

Every tampered call is logged in `logs/served.jsonl` (mocked, rewritten, redirected, delayed or
blocked, with the status the app received); untouched calls go to `logs/unmatched.jsonl`.

## Use it from an AI assistant

### MCP server

`lib/mcp_server.py` (Python standard library only) lets an assistant work with the running proxy,
like Proxyman's MCP: read the captured traffic, find the failing request, explain it, and repeat it
with a fix; create cases and scenarios, switch the app to a scenario, add or change rules. Every
change appears live in the panel, labelled *Agent*. Auth and cookie headers are hidden and secrets
in bodies are scrubbed before anything reaches the assistant.

```bash
claude mcp add tamper-proxy -- python3 /path/to/tamper-proxy/lib/mcp_server.py
```

Tools: `status`, `list_traffic`, `get_request`, `repeat_request`, `list_cases`, `create_case`,
`add_scenario`, `activate_scenario`, `deactivate_cases`, `import_spec_as_scenario`, `list_rules`,
`add_rule`, `update_rule`, `set_rule_enabled`, `create_group`, `solo_group`, and more. The proxy
must be running with its panel (it finds it through `~/.cache/tamper-proxy/panel.json`, readable
only by you).

### Skill

[`SKILL.md`](SKILL.md) teaches Claude Code, and through [`AGENTS.md`](AGENTS.md) other coding
assistants (Copilot, Cursor…), to use tamper-proxy instead of Charles: start it, find the
endpoint, write the rule, change settings, then prove the mock was served from
`logs/served.jsonl`. Everything an assistant does shows up live in the panel.

To install it as a Claude Code skill, link the repo into `~/.claude/skills/tamper-proxy`.

## Desktop app (.dmg / .exe)

The same proxy and panel in a native window, for teammates who don't use a terminal. Rules,
settings, logs and saved mocks live in the user's data folder (`~/Library/Application Support/Tamper Proxy`
or `%APPDATA%\Tamper Proxy`). The app menu adds a tamper folder, opens the data folder and shows the
certificate files.

- **Download:** run the **desktop** workflow from the repo's Actions tab (or push a tag like `v1.0.0`
  for a release). It builds `TamperProxy-mac-arm64.dmg`, `TamperProxy-mac-x86_64.dmg` and `TamperProxy.exe`.
- **Build locally on a Mac:** `bash desktop/build_mac.sh` → `dist/TamperProxy.dmg`. The `.exe` needs
  Windows (the workflow does it).
- **Not code-signed:** the first open needs right-click → **Open** on macOS (or *Privacy & Security →
  Open Anyway*), and **More info → Run anyway** in Windows SmartScreen.
- Devices still need the proxy's certificate, as in [Connect a device](#connect-a-device).
- **Profiles:** the toolbar's profile picker (or *File → Switch profile…*) runs another app's folder (its rules,
  settings, mocks, endpoints and tamper folders), exactly like `proxy.sh --profile`. *File → Open profile folder…*
  adds any folder. The app restarts the proxy for the new profile.
- **Already running:** when `proxy.sh` is running, the app opens its window on that proxy instead; when the ports
  are taken by something else, it picks the next free ones and says so.
- **Menu bar icon (macOS):** shows the proxy address and the scenario being tested, and switches each tool on or off (Map Local, Map Remote, Rewrite, Delay, Breakpoints). A tool that is off keeps its rules; they just do nothing, and the status bar says so.
- **Menus** follow Charles: File (profiles, HAR export, import/export), View, Proxy, Tools (No caching, Block cookies,
  Map Local, Rewrite, Breakpoints…), Help.

## Repeatable checks (Android)

`run.sh` starts the proxy with a spec's mocks, sets the device proxy, drives the app with
[uiautomator2](https://github.com/openatx/uiautomator2), checks the screen **and** that the mock
was really served, then always cleans up.

```bash
"$HOME/.cache/tamper-proxy-venv/bin/python" -m uiautomator2 init   # once per device
./run.sh --spec profiles/example/spec.sample.json
```

Format: [`profiles/example/spec.sample.json`](profiles/example/spec.sample.json) and
[`lib/spec.schema.json`](lib/spec.schema.json).

## Troubleshooting

| Symptom | Fix |
|---|---|
| No traffic | Check the device proxy address. On a VPN your computer may have two IPs: `TAMPER_PROXY_HOST=<wifi ip> ./proxy.sh` |
| HTTPS errors in the app | Certificate not installed or not trusted (iOS: Certificate Trust Settings), a release build, or certificate pinning |
| A host is missing from Traffic | Excluded in Settings → SSL proxying, or blocked |
| A mock answers 502 "mock file missing" | Wrong `local_file` path (relative paths start from the profile folder) |
| Breakpoint never pops up | The rule is off, its regex doesn't match, or a Map Local rule above answers first |
| A host fails over HTTP/2 | `TAMPER_MITM_OPTS="--set http2=false" ./proxy.sh` |
| "Address already in use" | Another copy is running, or use `--port` / `--panel-port` |
| "The proxy was restarted" banner | The tab is from a previous run: click **Reload** |

## Security

- The panel listens on `127.0.0.1` only. Its API needs a per-run token and a local `Host` header,
  so other websites can't drive it. Breakpoint edits can't inject headers.
- The panel reads files only from `responses/`, your profile's `mocks/` and `--library` folders.
- Logs keep scheme + host + path only (no query values). Request details for Inspect stay in
  memory (last 300 calls).
- The proxy port listens on your network so devices can reach it: use it on networks you trust.

## Development

```bash
~/.cache/tamper-proxy-venv/bin/python tests/test_toolkit.py     # or: pytest tests/
```

The panel is plain HTML/CSS/JS with no build step (`lib/panel*`), served by `lib/panel.py`.
The proxy logic is a mitmproxy addon, `lib/tamper_addon.py`.

## License

MIT, see [LICENSE](LICENSE). Built on [mitmproxy](https://github.com/mitmproxy/mitmproxy) (MIT).
Charles is a trademark of XK72 Ltd; tamper-proxy is an independent project, not affiliated with
or endorsed by it.
