"""Menu bar icon of the macOS app: the proxy's state at a glance and the common actions.

`menu_items` builds the menu as a plain list, so its content is testable without AppKit. `install` draws
that list as a status item and refreshes it from the panel page, which already knows the state.
"""

import json
import sys
import threading
import time

REFRESH_S = 2
ICON_SIZE = 18
SNAPSHOT_JS = """JSON.stringify({
  address: proxyAddress(),
  active: activeScenario(),
  pausedCalls: state.paused.length,
  livePaused: state.livePaused,
  noCache: state.settings.no_cache,
  toolsOff: state.settings.tools_off,
})"""
SEPARATOR = {"kind": "separator"}
TOOLS = (("Map Local", "map_local"), ("Map Remote", "map_remote"), ("Rewrite", "rewrite"),
         ("Delay", "delay"), ("Breakpoints", "breakpoint"))


def _info(title):
    return {"kind": "info", "title": title, "enabled": False}


def _action(title, js=None, native=None, front=False, enabled=True, checked=False, children=()):
    return {"kind": "action", "title": title, "js": js, "native": native, "front": front,
            "enabled": enabled, "checked": checked, "children": list(children)}


def parse_snapshot(raw):
    """The page's state, or {} while the page is not ready yet."""
    try:
        snapshot = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    return snapshot if isinstance(snapshot, dict) else {}


def menu_items(snapshot):
    active = snapshot.get("active")
    paused_calls = snapshot.get("pausedCalls") or 0
    testing = f"Now testing {active['case']} · {active['label']}" if active else "No case on · real backend"
    head = [_info(f"Listening on {snapshot.get('address') or '…'}"), _info(testing)]
    tools_off = snapshot.get("toolsOff") or []
    if paused_calls:
        noun = "call" if paused_calls == 1 else "calls"
        head.append(_action(f"{paused_calls} {noun} paused at a breakpoint", native="show"))
    return [
        *head,
        SEPARATOR,
        _action("Show Tamper Proxy", native="show"),
        _action("Traffic", js="showTab('traffic')", front=True),
        _action("Rules and cases", js="openRules('all')", front=True),
        _action("Endpoints", js="showTab('endpoints')", front=True),
        SEPARATOR,
        _action("Turn off scenario", js="turnOffCases()", enabled=bool(active)),
        _action("Resume live updates" if snapshot.get("livePaused") else "Pause live updates", js="$('pauseBtn').click()"),
        _action("No caching", js="toggleSetting('no_cache')", checked=bool(snapshot.get("noCache"))),
        SEPARATOR,
        *[_action(title, js=f"toggleTool('{tool}')", checked=tool not in tools_off) for title, tool in TOOLS],
        _action("Open tool", children=[_action(f"{title}…", js=f"openRules('{tool}')", front=True) for title, tool in TOOLS]),
        SEPARATOR,
        _action("Copy proxy address", native="copy", enabled=bool(snapshot.get("address"))),
        _action("Device setup…", js="$('setup').showModal()", front=True),
        _action("Proxy settings…", js="openSettings()", front=True),
        SEPARATOR,
        _action("Quit Tamper Proxy", native="quit"),
    ]


def _draw_icon(AppKit):
    """The app icon's "intercept" arrow as a template image, so macOS tints it for light and dark menu bars."""
    scale = ICON_SIZE / 620

    def point(x, y):
        return AppKit.NSMakePoint((x - 210) * scale, ICON_SIZE - (y - 130) * scale)

    image = AppKit.NSImage.alloc().initWithSize_(AppKit.NSMakeSize(ICON_SIZE, ICON_SIZE))
    image.lockFocus()
    AppKit.NSColor.blackColor().set()
    path = AppKit.NSBezierPath.bezierPath()
    path.setLineWidth_(1.8)
    path.setLineCapStyle_(AppKit.NSLineCapStyleRound)
    path.setLineJoinStyle_(AppKit.NSLineJoinStyleRound)
    path.moveToPoint_(point(240, 600))
    path.lineToPoint_(point(410, 600))
    path.curveToPoint_controlPoint1_controlPoint2_(point(660, 350), point(410, 450), point(520, 350))
    path.lineToPoint_(point(740, 350))
    path.moveToPoint_(point(700, 270))
    path.lineToPoint_(point(800, 350))
    path.lineToPoint_(point(700, 430))
    path.moveToPoint_(point(520, 600))
    path.lineToPoint_(point(784, 600))
    path.stroke()
    radius = 70 * scale
    center = point(410, 600)
    dot = AppKit.NSMakeRect(center.x - radius, center.y - radius, radius * 2, radius * 2)
    AppKit.NSBezierPath.bezierPathWithOvalInRect_(dot).fill()
    image.unlockFocus()
    image.setTemplate_(True)
    return image


def install(window):
    """Add the icon to the macOS menu bar. Any failure just leaves the app without it."""
    if sys.platform != "darwin":
        return
    try:
        import AppKit
        import objc
        from PyObjCTools import AppHelper
    except ImportError:
        return

    class StatusTarget(AppKit.NSObject):
        items = ()

        @objc.typedSelector(b"v@:@")
        def run_(self, sender):
            # The page and the window answer on the main thread: waiting for them here would freeze the menu.
            threading.Thread(target=run_action, args=(self.items[sender.tag()],), daemon=True).start()

    target = StatusTarget.alloc().init()

    def bring_to_front():
        AppKit.NSApp.activateIgnoringOtherApps_(True)
        if window.native is not None:
            window.native.makeKeyAndOrderFront_(None)

    def copy_address():
        address = parse_snapshot(window.evaluate_js(SNAPSHOT_JS)).get("address") or ""
        board = AppKit.NSPasteboard.generalPasteboard()
        board.clearContents()
        board.setString_forType_(address, AppKit.NSPasteboardTypeString)

    natives = {
        "show": lambda: AppHelper.callAfter(bring_to_front),
        "copy": copy_address,
        "quit": window.destroy,
    }

    def run_action(item):
        if item["front"]:
            AppHelper.callAfter(bring_to_front)
        if item["js"]:
            window.evaluate_js(item["js"])
        if item["native"]:
            natives[item["native"]]()

    def build_menu(items, registry):
        menu = AppKit.NSMenu.alloc().init()
        menu.setAutoenablesItems_(False)
        for item in items:
            if item["kind"] == "separator":
                menu.addItem_(AppKit.NSMenuItem.separatorItem())
                continue
            row = AppKit.NSMenuItem.alloc().initWithTitle_action_keyEquivalent_(item["title"], "run:", "")
            row.setEnabled_(item["enabled"])
            if item["kind"] == "action" and item["children"]:
                row.setSubmenu_(build_menu(item["children"], registry))
            elif item["kind"] == "action":
                row.setTag_(len(registry))
                registry.append(item)
                row.setTarget_(target)
                row.setState_(AppKit.NSControlStateValueOn if item["checked"] else AppKit.NSControlStateValueOff)
            menu.addItem_(row)
        return menu

    def draw(status_item, snapshot):
        registry = []
        status_item.setMenu_(build_menu(menu_items(snapshot), registry))
        target.items = registry

    def refresh(status_item):
        last = None
        while True:
            time.sleep(REFRESH_S)
            try:
                raw = window.evaluate_js(SNAPSHOT_JS)
            except Exception:  # noqa: BLE001 - window closing, or a page without the panel
                raw = None
            if raw != last:
                last = raw
                AppHelper.callAfter(draw, status_item, parse_snapshot(raw))

    def create():
        bar = AppKit.NSStatusBar.systemStatusBar()
        status_item = bar.statusItemWithLength_(AppKit.NSVariableStatusItemLength)
        status_item.button().setImage_(_draw_icon(AppKit))
        status_item.button().setToolTip_("Tamper Proxy")
        # AppKit only keeps weak references: these two must outlive this function.
        window.tamper_status_item, window.tamper_status_target = status_item, target
        draw(status_item, {})
        threading.Thread(target=refresh, args=(status_item,), daemon=True).start()

    AppHelper.callAfter(create)
