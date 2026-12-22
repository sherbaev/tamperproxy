# The panel: Charles and Proxyman designs

[← Back to the README](../README.md)

Two designs over the same proxy, rules, QA cases and settings. Switch with **View → Design** (or the
**Design** buttons in Proxy Settings); the choice is saved in your profile's `settings.json`, and
`http://127.0.0.1:8082/?design=proxyman` opens one window in the other design without changing it.
Importing a teammate's settings never changes your design.

## Charles design (default)

![Structure view: hosts as a tree, request on top, response below](img/structure.png)

Made for teams coming from Charles: the same menus (File, Edit, View, Proxy,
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

## Proxyman design

![The Proxyman design: QA cases in the sidebar, traffic table, inspector](img/proxyman.png)

One window with a toolbar (pause, new rule, clear, repeat, the *Listening on* address),
a sidebar (**QA Cases** as folders with their scenarios inside, **Tools** for each rule type, **Favorites**
for focused hosts, **Domains**), the traffic table with content-type filters (All · HTTP · HTTPS · WebSocket ·
JSON · Form · XML · JS · CSS · GraphQL · This case · Tampered · Errors), and the inspector below or beside it
(request and response with Header · Query · Body · Raw). Arrow keys move through the requests; double-click
one to mock it. The status bar shows what is being tested and when the agent last changed something.

## Focus, shortcuts and live updates

**Focus:** right-click a request → **Focus** (or click **◎**) to show only its host. Focused hosts appear as chips above
the list; **✕** unfocuses one, **Unfocus all** clears them.

**Shortcuts:** `N` new rule · `/` search traffic · `Ctrl+Enter` save · `Esc` close.

**Live:** the panel updates the moment anything changes, from another tab, from an AI assistant
or from a hand edit of `rules.json`. A toast says who changed what (*Agent: now testing TC-2481 · 30%*)
and the changed rows light up briefly. Two people saving at once never overwrite each other: the
later save is re-applied on top of the newer rules.

## Every tool, next to its Charles name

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
| Works with AI assistants | — | **MCP server** (traffic, repeat, cases, rules) + [`SKILL.md`](../SKILL.md) / [`AGENTS.md`](../AGENTS.md); their changes show up live in the panel |
| Desktop app | yes | **.dmg** (macOS) and **.exe** (Windows), built by GitHub Actions |
| Price | paid license | **free, MIT** |

Everything you set up is a plain JSON file: easy to read, share with your team, or keep next to a ticket.
