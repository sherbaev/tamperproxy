# Tamper Proxy desktop app for macOS and Windows

[← Back to the README](../README.md)

The same proxy and panel in a native window, for teammates who don't use a terminal. Rules,
settings, logs and saved mocks live in the user's data folder (`~/Library/Application Support/Tamper Proxy`
or `%APPDATA%\Tamper Proxy`). The app menu adds a tamper folder, opens the data folder and shows the
certificate files.

- **Download:** [Mac, Apple Silicon](https://github.com/sherbaev/tamperproxy/releases/latest/download/TamperProxy-mac-arm64.dmg) ·
  [Mac, Intel](https://github.com/sherbaev/tamperproxy/releases/latest/download/TamperProxy-mac-x86_64.dmg) ·
  [Windows](https://github.com/sherbaev/tamperproxy/releases/latest/download/TamperProxy.exe).
  GitHub Actions builds them from this repo when a version tag (`v1.0.0`) is pushed.
- **Build locally on a Mac:** `bash desktop/build_mac.sh` → `dist/TamperProxy.dmg`. The `.exe` needs
  Windows (the workflow does it).
- **Not code-signed**, so the first open shows a warning. On macOS: try to open it once, then **System Settings →
  Privacy & Security → Open Anyway**. On Windows SmartScreen: **More info → Run anyway**.
- Devices still need the proxy's certificate, as in [Connect a device](devices.md).
- **Profiles:** the toolbar's profile picker (or *File → Switch profile…*) runs another app's folder (its rules,
  settings, mocks, endpoints and tamper folders), exactly like `proxy.sh --profile`. *File → Open profile folder…*
  adds any folder. The app restarts the proxy for the new profile.
- **Already running:** when `proxy.sh` is running, the app opens its window on that proxy instead; when the ports
  are taken by something else, it picks the next free ones and says so.
- **Menu bar icon (macOS):** shows the proxy address and the scenario being tested, and switches each tool on or off (Map Local, Map Remote, Rewrite, Delay, Breakpoints). A tool that is off keeps its rules; they just do nothing, and the status bar says so.
- **Menus** follow Charles: File (profiles, HAR export, import/export), View, Proxy, Tools (No caching, Block cookies,
  Map Local, Rewrite, Breakpoints…), Help.
