"""Native menu bar of the desktop app, laid out like Charles: File, View, Proxy, Tools, Help.

Most items run a function of the panel page in the window (the page already has every feature), so
the menus and the panel's own buttons always do the same thing. The page is one of two designs
(Charles or Proxyman); items that only one design has go through designCall(), which says where to find them.
"""

from pathlib import Path


def build(window, app):
    """`app` gives: add_library(), open_data(), open_path(path), restart(), toggle_on_top()."""
    from webview.menu import Menu, MenuAction, MenuSeparator

    def page(js):
        return lambda: window.evaluate_js(js)

    return [
        Menu("File", [
            MenuAction("Switch profile…", page("openProfileMenu()")),
            MenuAction("Open profile folder…", page("addProfileFolder()")),
            MenuSeparator(),
            MenuAction("Export session (HAR)…", page("$('harBtn').click()")),
            MenuAction("Export rules & settings…", page("openSettings(); $('exportSettings').click()")),
            MenuAction("Import rules & settings…", page("$('importFile').click()")),
            MenuSeparator(),
            MenuAction("Clear session", page("$('clearBtn').click()")),
            MenuAction("Open data folder", app.open_data),
        ]),
        Menu("View", [
            MenuAction("Design: Charles Proxy", page("setDesign('charles')")),
            MenuAction("Design: Proxyman", page("setDesign('proxyman')")),
            MenuSeparator(),
            MenuAction("Structure", page("designCall('showView', 'structure')")),
            MenuAction("Sequence", page("designCall('showView', 'sequence')")),
            MenuAction("Traffic", page("showTab('traffic')")),
            MenuAction("QA cases and rules", page("openRules('all')")),
            MenuAction("Endpoints", page("showTab('endpoints')")),
            MenuSeparator(),
            MenuAction("Show / hide sidebar", page("designCall('toggleSidebar')")),
            MenuAction("Inspector below / on the right", page("designCall('toggleLayout')")),
            MenuAction("Light / dark", page("toggleTheme()")),
            MenuSeparator(),
            MenuAction("Smaller text", page("applyTextSize('small')")),
            MenuAction("Default text size", page("applyTextSize('default')")),
            MenuAction("Larger text", page("applyTextSize('large')")),
            MenuAction("Always on top", app.toggle_on_top),
        ]),
        Menu("Proxy", [
            MenuAction("Start / stop recording", page("$('pauseBtn').click()")),
            MenuAction("Start / stop throttling", page("designCall('toggleThrottling')")),
            MenuAction("Enable / disable breakpoints", page("toggleTool('breakpoint')")),
            MenuSeparator(),
            MenuAction("Throttle settings…", page("openSettings('throttle')")),
            MenuAction("SSL proxying settings…", page("openSettings('ssl')")),
            MenuAction("Proxy settings…", page("openSettings('proxy')")),
            MenuAction("Device setup…", page("$('setup').showModal()")),
            MenuAction("Show certificate files", lambda: app.open_path(Path.home() / ".mitmproxy")),
            MenuSeparator(),
            MenuAction("Restart proxy", app.restart),
        ]),
        Menu("Tools", [
            MenuAction("No caching on / off", page("toggleSetting('no_cache')")),
            MenuAction("Block cookies on / off", page("toggleSetting('block_cookies')")),
            MenuSeparator(),
            MenuAction("Map Local…", page("openRules('map_local')")),
            MenuAction("Map Remote…", page("openRules('map_remote')")),
            MenuAction("Rewrite…", page("openRules('rewrite')")),
            MenuAction("Delay…", page("openRules('delay')")),
            MenuAction("Breakpoints…", page("openRules('breakpoint')")),
            MenuSeparator(),
            MenuAction("Map Local on / off", page("toggleTool('map_local')")),
            MenuAction("Map Remote on / off", page("toggleTool('map_remote')")),
            MenuAction("Rewrite on / off", page("toggleTool('rewrite')")),
            MenuAction("Delay on / off", page("toggleTool('delay')")),
            MenuAction("Breakpoints on / off", page("toggleTool('breakpoint')")),
            MenuSeparator(),
            MenuAction("Block list…", page("openSettings('block')")),
            MenuAction("Allow list…", page("openSettings('allow')")),
            MenuSeparator(),
            MenuAction("New rule", page("openEditor(null, { group: defaultGroup() })")),
            MenuAction("Repeat", page("repeatSelected()")),
            MenuAction("Compose…", page("composeSelected()")),
            MenuSeparator(),
            MenuAction("Add tamper folder…", app.add_library),
        ]),
        Menu("Help", [
            MenuAction("Local IP address", page("toast(`Device proxy: ${proxyAddress()}`)")),
            MenuAction("Device and certificate setup…", page("$('setup').showModal()")),
        ]),
    ]
