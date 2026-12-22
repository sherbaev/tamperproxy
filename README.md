<div align="center">

<img src="lib/app-icon.svg" alt="Tamper Proxy icon" width="96">

# tamper-proxy

### The free, open-source Charles Proxy alternative for Android and iOS

See every HTTP(S) call your app makes. Mock it, rewrite it, redirect it, slow it down, or pause it and edit it live.

[![Latest release](https://img.shields.io/github/v/release/sherbaev/tamperproxy?color=22C55E&label=release)](https://github.com/sherbaev/tamperproxy/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-22C55E)](LICENSE)
[![Built on mitmproxy](https://img.shields.io/badge/built%20on-mitmproxy-0F766E)](https://mitmproxy.org)
![Test on Android and iOS](https://img.shields.io/badge/test%20on-Android%20%7C%20iOS-0F766E)

**Download:**
[**Mac (Apple Silicon)**](https://github.com/sherbaev/tamperproxy/releases/latest/download/TamperProxy-mac-arm64.dmg) ·
[**Mac (Intel)**](https://github.com/sherbaev/tamperproxy/releases/latest/download/TamperProxy-mac-x86_64.dmg) ·
[**Windows**](https://github.com/sherbaev/tamperproxy/releases/latest/download/TamperProxy.exe) ·
[**Linux / terminal**](#run-it-from-the-terminal)

[Website](https://tamperproxy.vercel.app) ·
[Quick start](#quick-start) ·
[Charles vs tamper-proxy](#charles-proxy-vs-tamper-proxy) ·
[QA cases](#qa-cases-one-switch-per-app-state) ·
[AI assistants](#debug-with-claude-code-cursor-or-copilot) ·
[Docs](#documentation)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/hero-dark.png">
  <img src="docs/img/hero-light.png" alt="tamper-proxy showing an app's HTTPS traffic: a mocked 500 response, a rewritten 401 and a delayed call" width="960">
</picture>

</div>

## What you can do with it

| I want to… | Use |
|---|---|
| See what my app sends and receives | **Structure** and **Sequence** views with headers, JSON, timing and size |
| Test a screen before the backend is ready | **Map Local**: answer a call from a JSON file |
| Check the error, empty and expired-session screens | **Ready responses**: 200 to 504, one click each |
| Point one endpoint at staging | **Map Remote**: same path and query, another host |
| Change a header, status or part of the body | **Rewrite** |
| Edit a response while the app waits | **Breakpoints** |
| See how the app behaves on a slow backend | **Delay** one call, or add latency to all of them |
| Resend a call, changed or not | **Repeat** and **Compose** |
| Attach the traffic to a bug report | **HAR export**, with auth and cookie headers hidden |

<table>
<tr>
<td width="50%"><img src="docs/img/map-local.png" alt="Map Local settings: API calls answered from local JSON files"></td>
<td width="50%"><img src="docs/img/breakpoint-editor.png" alt="Breakpoint: a paused API response with editable status, headers and body"></td>
</tr>
<tr>
<td><b>Mock API responses.</b> Map any call to a local file. The server is never called.</td>
<td><b>Edit responses live.</b> Change the status, headers or body, then let the call continue.</td>
</tr>
</table>

## Quick start

1. **Download** the app for [Mac (Apple Silicon)](https://github.com/sherbaev/tamperproxy/releases/latest/download/TamperProxy-mac-arm64.dmg),
   [Mac (Intel)](https://github.com/sherbaev/tamperproxy/releases/latest/download/TamperProxy-mac-x86_64.dmg) or
   [Windows](https://github.com/sherbaev/tamperproxy/releases/latest/download/TamperProxy.exe), and open it.
2. **Set the proxy** on your phone's Wi-Fi to the address in the top right corner, like `192.168.1.20:8080`.
3. **Install the certificate** on the phone from `http://mitm.it`, so HTTPS calls can be read.
4. **Use your app.** Its calls appear in the window. Right-click one to mock, rewrite or pause it.

Emulators, simulators and certificate details: **[Connect a device](docs/devices.md)**.

> [!NOTE]
> The apps are not code-signed, so the first open shows a warning. **macOS:** try to open it once, then System Settings →
> Privacy & Security → **Open Anyway**. **Windows:** More info → **Run anyway**.

### Run it from the terminal

On macOS or Linux, with Python 3.10 or newer:

```bash
git clone https://github.com/sherbaev/tamperproxy && cd tamperproxy
bash setup.sh                              # once: a private Python venv with mitmproxy
./proxy.sh --profile profiles/example      # starts the proxy and opens the panel in your browser
```

The example profile mocks a public demo API, so you can try everything before using your own app.
Stop with **Ctrl+C**.

## Charles Proxy vs tamper-proxy

Coming from Charles? The menus, the Structure and Sequence views and the tool names are the same.

| | Charles Proxy | tamper-proxy |
|---|:---:|:---:|
| Price | Paid license | **Free, MIT** |
| Source code | Closed | **Open** |
| Map Local, Map Remote, Rewrite, Breakpoints | ✅ | ✅ |
| SSL Proxying, Block List, Allow List, No Caching | ✅ | ✅ |
| Repeat, Compose, Focus, find in session | ✅ | ✅ |
| Added latency | ✅ | ✅ |
| Bandwidth limits | ✅ | — |
| QA cases: one switch per app state | — | ✅ |
| MCP server for AI assistants | — | ✅ |
| Rules as plain JSON, easy to keep in git | — | ✅ |
| Automated on-device checks (Android) | — | ✅ |

Prefer Proxyman's layout? Switch with **View → Design**. Every tool side by side: **[The panel](docs/panel.md)**.

## QA cases: one switch per app state

A **case** is one item from your test plan. A **scenario** is one state of the app to check: *Empty list*,
*Server error*, *Slow network*, *Session expired*. Flip a scenario on and every mock it needs is active;
all the other scenarios turn off.

<img src="docs/img/qa-cases.png" alt="QA case TC-2502 Order list with scenarios Empty list, Server error, Slow network and Session expired" width="860">

Send the whole set to a teammate as one file. Examples and setup: **[QA cases and scenarios](docs/qa-cases.md)**.

## Debug with Claude Code, Cursor or Copilot

The built-in **MCP server** lets an AI assistant read the captured traffic, find the failing call, explain it,
mock it and switch the app between scenarios. You see every change live in the panel.

```bash
claude mcp add tamper-proxy -- python3 /path/to/tamperproxy/lib/mcp_server.py
```

Then ask, for example: *"Why does the order screen fail? Mock it with an empty list."*
Auth and cookie headers are hidden, and secrets in bodies are scrubbed, before the assistant sees them.
Setup and all the tools: **[AI assistants](docs/ai-assistants.md)**.

## How it works

```mermaid
flowchart LR
    app["Your app<br/>(phone, emulator, simulator)"] -- "HTTP(S)" --> proxy["tamper-proxy<br/>:8080"]
    proxy -- "a rule matches" --> tampered["Map Local · Rewrite · Map Remote<br/>Delay · Breakpoint · Block"]
    proxy -- "no rule" --> backend["Your real backend"]
    panel["Panel<br/>127.0.0.1:8082"] -- "edits" --> files["rules.json<br/>settings.json"]
    files -- "reloaded on save" --> proxy
```

## FAQ

<details>
<summary><b>Is there a free alternative to Charles Proxy?</b></summary>

Yes, this is one. tamper-proxy is free and open source under the MIT license, with no trial or time limit. It has Charles'
main tools (Map Local, Map Remote, Rewrite, Breakpoints, SSL Proxying) under the same names.

</details>

<details>
<summary><b>How do I see HTTPS traffic from an Android app?</b></summary>

Set the phone's Wi-Fi proxy to tamper-proxy, install the certificate from `http://mitm.it`, and let your debug build trust
user certificates with a `network_security_config`. The [device guide](docs/devices.md) has the exact file to copy.

</details>

<details>
<summary><b>How do I inspect network calls on an iPhone or the iOS Simulator?</b></summary>

On an iPhone, set the Wi-Fi proxy, install the profile from `http://mitm.it` in Safari and turn on full trust under Certificate
Trust Settings. On the Simulator, run `./proxy.sh cert-ios-sim` once and start with `--system-proxy`.
See the [device guide](docs/devices.md).

</details>

<details>
<summary><b>How do I mock an API response without changing the app's code?</b></summary>

Right-click the call and choose **Map Local**, then pick a ready response, a JSON file or paste a body. The app gets your
answer, and the server is never called.

</details>

<details>
<summary><b>Does it work with Flutter, React Native or Kotlin Multiplatform apps?</b></summary>

It works with any app that uses the device's proxy and trusts the certificate. Some HTTP clients, Flutter's default one
included, ignore the system proxy, so you need to set the proxy in the app's debug build.

</details>

<details>
<summary><b>Why does my app show no traffic, or SSL errors?</b></summary>

Usually the proxy address is wrong, the certificate is not trusted, it is a release build, or the app pins its certificates.
No proxy, Charles included, can read pinned apps. See [Troubleshooting](docs/devices.md#troubleshooting).

</details>

<details>
<summary><b>How is it different from mitmproxy?</b></summary>

It runs on mitmproxy and adds what app developers and testers need on top: a Charles-style window, rules you set up by
clicking, QA cases, device setup and an MCP server.

</details>

## Documentation

| Guide | What is in it |
|---|---|
| **[Connect a device](docs/devices.md)** | Android, iPhone, emulator, simulator, certificates, troubleshooting |
| **[The panel](docs/panel.md)** | Charles and Proxyman designs, shortcuts, every tool |
| **[QA cases and scenarios](docs/qa-cases.md)** | Examples, setup, how they are stored |
| **[AI assistants](docs/ai-assistants.md)** | MCP server and Claude Code skill |
| **[Configuration](docs/configuration.md)** | Profiles, `rules.json`, `settings.json`, `proxy.sh` options, automated checks |
| **[Desktop app](docs/desktop-app.md)** | Downloads, data folder, menu bar icon, building it yourself |

## Security

- The panel listens on `127.0.0.1` only. Its API needs a per-run token and a local `Host` header,
  so other websites can't drive it. Breakpoint edits can't inject headers.
- The panel reads files only from `responses/`, your profile's `mocks/` and `--library` folders.
- Logs keep scheme + host + path only (no query values). Request details stay in memory (last 300 calls).
- The proxy port listens on your network so devices can reach it: use it on networks you trust.

## Contributing

Found a bug or missing a Charles feature? [Open an issue](https://github.com/sherbaev/tamperproxy/issues).
If tamper-proxy saves you time, a ⭐ helps other developers find it.

```bash
~/.cache/tamper-proxy-venv/bin/python tests/test_toolkit.py     # or: pytest tests/
```

The panel is plain HTML/CSS/JS with no build step (`lib/panel*`, `lib/charles*`), served by `lib/panel.py`.
The proxy logic is a mitmproxy addon, `lib/tamper_addon.py`.

## License

MIT, see [LICENSE](LICENSE). Built on [mitmproxy](https://github.com/mitmproxy/mitmproxy) (MIT).
Charles is a trademark of XK72 Ltd and Proxyman of its owner; tamper-proxy is an independent project, not affiliated
with or endorsed by either.
