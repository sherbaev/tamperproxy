"use strict";
// Charles' menus in the page: File, Edit, View, Proxy, Tools, Help (hidden in the desktop app, which has the
// same menus natively), the right-click menu, and the toolbar buttons that hold state (record, throttle,
// breakpoints) with the matching flags in the status bar.

const THROTTLE_KEY = "tamper-throttle-ms";
const menuState = { open: -1, anchor: null, items: [] };

/* ---------- toolbar state ---------- */
function isThrottling() { return Number(state.settings.latency_ms) > 0; }
function breakpointsOn() { return !state.settings.tools_off.includes("breakpoint"); }
function renderToolbar() {
  const throttling = isThrottling();
  const breaking = breakpointsOn();
  $("throttleBtn").setAttribute("aria-pressed", String(throttling));
  $("throttleBtn").title = throttling ? `Stop Throttling (+${state.settings.latency_ms} ms)` : "Start Throttling";
  $("throttleBtn").setAttribute("aria-label", throttling ? "Stop Throttling" : "Start Throttling");
  $("breakBtn").setAttribute("aria-pressed", String(breaking));
  $("breakBtn").title = breaking ? "Disable Breakpoints" : "Enable Breakpoints";
  $("breakBtn").setAttribute("aria-label", $("breakBtn").title);
  const armed = breaking && state.rules.some((r) => r.action === "breakpoint" && isActive(r));
  $("breakBtn").classList.toggle("armed", armed);
  $("sbThrottling").hidden = !throttling;
  $("sbBreakpoints").hidden = !armed;
}
function toggleThrottling() {
  const now = Number(state.settings.latency_ms) || 0;
  if (now) {
    store(THROTTLE_KEY, String(now));
    return saveSettings({ ...state.settings, latency_ms: 0 }, "Throttling stopped");
  }
  const ms = Number(stored(THROTTLE_KEY, "0"));
  if (!ms) return openSettings("throttle");
  return saveSettings({ ...state.settings, latency_ms: ms }, `Throttling: +${ms} ms on every call`);
}

/* ---------- popup menus (menu bar and right click share one) ---------- */
function menuItemHtml(item, index) {
  if (item.sep) return `<div class="mi-sep" role="separator"></div>`;
  const role = item.checked === undefined ? "menuitem" : "menuitemcheckbox";
  const checked = item.checked === undefined ? "" : ` aria-checked="${Boolean(item.checked)}"`;
  return `<button class="mi" role="${role}"${checked} data-mi="${index}" ${item.disabled ? "disabled" : ""} tabindex="-1">
    <span class="mi-check" aria-hidden="true">${item.checked ? "✓" : ""}</span><span class="mi-label">${esc(item.label)}</span></button>`;
}
function showPopup(items, x, y) {
  const pop = $("ctxMenu");
  pop.innerHTML = items.map(menuItemHtml).join("");
  pop.hidden = false;
  menuState.items = items;
  const box = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(4, Math.min(x, window.innerWidth - box.width - 4))}px`;
  pop.style.top = `${Math.max(4, Math.min(y, window.innerHeight - box.height - 4))}px`;
  const first = pop.querySelector(".mi:not([disabled])");
  if (first) first.focus();
}
function hidePopup() {
  if ($("ctxMenu").hidden) return;
  $("ctxMenu").hidden = true;
  const anchor = menuState.anchor;
  menuState.open = -1;
  menuState.anchor = null;
  for (const b of $("menubar").querySelectorAll("[data-menu]")) b.setAttribute("aria-expanded", "false");
  if (anchor && document.contains(anchor)) anchor.focus();
}
function showContextMenu(event, items) {
  hidePopup();
  menuState.anchor = document.activeElement;
  showPopup(items, event.clientX, event.clientY);
}
$("ctxMenu").addEventListener("click", (event) => {
  const button = event.target.closest("[data-mi]");
  if (!button || button.disabled) return;
  const item = menuState.items[Number(button.dataset.mi)];
  hidePopup();
  if (item && item.run) item.run();
});
$("ctxMenu").addEventListener("keydown", (event) => {
  const items = [...$("ctxMenu").querySelectorAll(".mi:not([disabled])")];
  const at = items.indexOf(document.activeElement);
  const moves = { ArrowDown: 1, ArrowUp: -1 };
  if (event.key in moves && items.length) { event.preventDefault(); items[(at + moves[event.key] + items.length) % items.length].focus(); return; }
  if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); hidePopup(); return; }
  if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && menuState.open >= 0 && !$("menubar").hidden) {
    event.preventDefault();
    openMenu((menuState.open + (event.key === "ArrowRight" ? 1 : -1) + MENUS.length) % MENUS.length);
  }
});
document.addEventListener("pointerdown", (event) => {
  if (!event.target.closest("#ctxMenu, #menubar, #toolsBtn")) hidePopup();
});
window.addEventListener("blur", hidePopup);
window.addEventListener("resize", hidePopup);

/* ---------- menu bar ---------- */
function selectedFlow() { return state.recent.find((r) => r.id === traffic.selected) || null; }
function needFlow(run) {
  return () => { const r = selectedFlow(); return r ? run(r) : toast("Select a request first"); };
}
function exportSession() { $("harBtn").href = `/api/har?token=${encodeURIComponent(TOKEN)}`; $("harBtn").click(); }
function exportSettingsFile() {
  $("exportSettings").href = `/api/export?token=${encodeURIComponent(TOKEN)}`;
  $("exportSettings").click();
}
function findInSession() {
  closeWindow();
  $("bodySearchBtn").checked = true;
  traffic.bodySearch = true;
  $("trafficFilter").focus();
  runBodySearch();
}
function toggleFocusOnly() {
  $("focusFilter").checked = !traffic.focusOnly;
  $("focusFilter").dispatchEvent(new Event("change"));
}
const MENUS = [
  { label: "File", items: () => [
    { label: "Clear Session", run: clearSession },
    { label: "Export Session (HAR)…", run: exportSession },
    { sep: true },
    { label: "Import Settings…", run: () => $("importFile").click() },
    { label: "Export Settings…", run: exportSettingsFile },
    { sep: true },
    { label: "Switch Profile…", run: openProfileMenu, disabled: !desktopApi() },
  ] },
  { label: "Edit", items: () => [
    { label: "Copy URL", run: needFlow((r) => copyText(r.url, "URL copied")), disabled: !traffic.selected },
    { label: "Copy cURL Request", run: needFlow((r) => copyFromFlow(r.id, "curl")), disabled: !traffic.selected },
    { label: "Copy Response", run: needFlow((r) => copyFromFlow(r.id, "response")), disabled: !traffic.selected },
    { sep: true },
    { label: "Find…", run: findInSession },
    { label: "Filter", run: () => { closeWindow(); $("trafficFilter").focus(); } },
  ] },
  { label: "View", items: () => [
    { label: "Structure", checked: currentView() === "structure", run: () => showView("structure") },
    { label: "Sequence", checked: currentView() === "sequence", run: () => showView("sequence") },
    { sep: true },
    { label: "Focused Hosts Only", checked: traffic.focusOnly, disabled: !hasFocus(), run: toggleFocusOnly },
    { label: "Clear Focus", disabled: !hasFocus(),
      run: () => saveSettings({ ...state.settings, focus: { enabled: false, hosts: [] } }, "Focus cleared") },
    { sep: true },
    { label: "Design: Charles Proxy", checked: currentDesign() === "charles", run: () => setDesign("charles") },
    { label: "Design: Proxyman", checked: currentDesign() === "proxyman", run: () => setDesign("proxyman") },
    { sep: true },
    { label: "Dark Appearance", checked: document.documentElement.dataset.theme === "dark", run: toggleTheme },
    { label: "Smaller Text", run: () => applyTextSize("small") },
    { label: "Default Text Size", run: () => applyTextSize("default") },
    { label: "Larger Text", run: () => applyTextSize("large") },
  ] },
  { label: "Proxy", items: () => [
    { label: state.livePaused ? "Start Recording" : "Stop Recording", run: () => setRecording(state.livePaused) },
    { label: isThrottling() ? "Stop Throttling" : "Start Throttling", run: toggleThrottling },
    { label: breakpointsOn() ? "Disable Breakpoints" : "Enable Breakpoints", run: () => toggleTool("breakpoint") },
    { sep: true },
    { label: "Throttle Settings…", run: () => openSettings("throttle") },
    { label: "Breakpoint Settings…", run: () => openToolWindow("breakpoint") },
    { label: "SSL Proxying Settings…", run: () => openSettings("ssl") },
    { sep: true },
    { label: "Proxy Settings…", run: () => openSettings("proxy") },
  ] },
  { label: "Tools", items: () => [
    { label: "No Caching", checked: state.settings.no_cache, run: () => toggleSetting("no_cache") },
    { label: "Block Cookies", checked: state.settings.block_cookies, run: () => toggleSetting("block_cookies") },
    { sep: true },
    { label: "Map Remote…", run: () => openToolWindow("map_remote") },
    { label: "Map Local…", run: () => openToolWindow("map_local") },
    { label: "Rewrite…", run: () => openToolWindow("rewrite") },
    { label: "Delay…", run: () => openToolWindow("delay") },
    { label: "Block List…", run: () => openSettings("block") },
    { label: "Allow List…", run: () => openSettings("allow") },
    { sep: true },
    { label: "Compose", run: composeSelected, disabled: !traffic.selected },
    { label: "Repeat", run: repeatSelected, disabled: !traffic.selected },
    { sep: true },
    { label: "QA Cases & Rules…", run: () => openRulesList("all") },
    { label: "Endpoints…", run: () => showTab("endpoints") },
    { label: "New Rule…", run: () => openEditor(null, { group: defaultGroup() }) },
  ] },
  { label: "Help", items: () => [
    { label: "Install Certificate on a Device…", run: () => $("setup").showModal() },
    { label: "Local IP Address", run: () => toast(`Device proxy: ${proxyAddress()}`) },
    { label: "Raw mitmproxy Inspector", disabled: !state.proxy.web_url, run: () => window.open(state.proxy.web_url, "_blank", "noopener") },
  ] },
];

function renderMenubar() {
  $("menubar").innerHTML = MENUS.map((menu, i) =>
    `<button class="mb" data-menu="${i}" aria-haspopup="menu" aria-expanded="false">${esc(menu.label)}</button>`).join("");
}
function openMenu(index, anchorEl) {
  const button = anchorEl || $("menubar").querySelector(`[data-menu="${index}"]`);
  const anchor = menuState.anchor || document.activeElement;
  hidePopup();
  const box = button.getBoundingClientRect();
  menuState.anchor = anchor;
  menuState.open = index;
  if (!anchorEl) button.setAttribute("aria-expanded", "true");
  showPopup(MENUS[index].items(), box.left, box.bottom + 1);
}
$("menubar").addEventListener("click", (event) => {
  const button = event.target.closest("[data-menu]");
  if (!button) return;
  const index = Number(button.dataset.menu);
  if (menuState.open === index) hidePopup();
  else openMenu(index);
});
$("menubar").addEventListener("pointerover", (event) => {
  const button = event.target.closest("[data-menu]");
  if (button && menuState.open >= 0 && Number(button.dataset.menu) !== menuState.open) openMenu(Number(button.dataset.menu));
});
$("menubar").addEventListener("keydown", (event) => {
  const button = event.target.closest("[data-menu]");
  if (button && (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    openMenu(Number(button.dataset.menu));
  }
});

/* ---------- toolbar buttons ---------- */
const TOOLS_MENU = MENUS.findIndex((m) => m.label === "Tools");
$("toolsBtn").addEventListener("click", () => {
  if (menuState.open === TOOLS_MENU) return hidePopup();
  return openMenu(TOOLS_MENU, $("toolsBtn"));
});
$("sslBtn").addEventListener("click", () => openSettings("ssl"));
$("throttleBtn").addEventListener("click", toggleThrottling);
$("breakBtn").addEventListener("click", () => toggleTool("breakpoint"));

// The desktop app shows these menus natively, so the page does not repeat them.
window.addEventListener("pywebviewready", () => { $("menubar").hidden = true; });
renderMenubar();
renderToolbar();
