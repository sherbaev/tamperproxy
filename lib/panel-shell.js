"use strict";
// The app window around the views (Proxyman-style): sidebar lists (the QA case tree is in panel-cases.js),
// the Traffic / Rules / Endpoints switch, and the window toggles.

const TOOL_ITEMS = [
  { id: "all", label: "All rules", iconName: "rules" },
  { id: "map_local", label: "Map Local", iconName: "map" },
  { id: "map_remote", label: "Map Remote", iconName: "swap" },
  { id: "rewrite", label: "Rewrite", iconName: "edit" },
  { id: "delay", label: "Delay", iconName: "clock" },
  { id: "breakpoint", label: "Breakpoints", iconName: "pause" },
];
const MAX_DOMAINS = 40;
const WINDOW_FLAGS = new URLSearchParams(location.search);
const OPEN_NOTE_DELAY_MS = 900;
// The desktop app says why this window looks the way it does: it joined a running proxy, or moved ports.
if (WINDOW_FLAGS.get("attached")) {
  setTimeout(() => toast("Connected to the tamper-proxy already running here. Closing this window leaves it running."), OPEN_NOTE_DELAY_MS);
} else if (WINDOW_FLAGS.get("moved")) {
  setTimeout(() => toast(`Port ${WINDOW_FLAGS.get("moved")} was busy, so the proxy uses ${proxyAddress()}. Point the device there.`), OPEN_NOTE_DELAY_MS * 2);
}

function sbItem(attrs, iconHtml, label, count, selected) {
  return `<li><button class="sb-item${selected ? " sel" : ""}" ${attrs} aria-current="${Boolean(selected)}">${iconHtml}
    <span class="sb-label">${esc(label)}</span>${count !== "" ? `<span class="sb-n">${esc(count)}</span>` : ""}</button></li>`;
}

function renderSidebarLists() {
  const rulesView = !$("paneRules").hidden;
  $("toolList").innerHTML = TOOL_ITEMS.map((tool) => {
    const count = tool.id === "all" ? state.rules.length : state.rules.filter((r) => (r.action || "map_local") === tool.id).length;
    const selected = rulesView && state.view === ALL_RULES && (state.ruleAction || "all") === tool.id;
    const isOff = state.settings.tools_off.includes(tool.id);
    return sbItem(`data-tool="${tool.id}"`, icon(tool.iconName), tool.label, isOff ? "off" : count, selected);
  }).join("") + sbItem(`data-open-endpoints`, icon("list"), "Endpoints", state.endpoints.length, !$("paneEndpoints").hidden)
    + sbItem(`data-open-setup`, icon("phone"), "Device setup", "", false);

  const focus = state.settings.focus.enabled ? state.settings.focus.hosts : [];
  $("favList").innerHTML = focus.length
    ? focus.map((host) => sbItem(`data-host-pick="${esc(host)}"`, icon("pin"), host, "", traffic.hostFilter === host)).join("")
    : `<li class="sb-empty">Focus a host from the inspector to pin it here.</li>`;

  const counts = new Map();
  for (const r of state.recent) if (r.ts >= traffic.clearedAt) counts.set(hostOf(r.url), (counts.get(hostOf(r.url)) || 0) + 1);
  const hosts = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_DOMAINS);
  $("domainCount").textContent = String(counts.size);
  $("domainList").innerHTML = hosts.length
    ? hosts.map(([host, n]) => sbItem(`data-host-pick="${esc(host)}"`, icon("globe"), host, n, traffic.hostFilter === host)).join("")
    : `<li class="sb-empty">Hosts appear here as calls come in.</li>`;
}

// "This case" in the traffic filters appears while a case is open.
function renderCaseFilter() {
  const item = selectedCase();
  $("caseFilterBtn").hidden = !item;
  if (item) $("caseFilterBtn").textContent = `This case · ${item.id}`;
  else if (state.filter === "case") setFilter("all");
}

/* ---------- views ---------- */
function openRules(action) {
  state.ruleAction = action && action !== "all" ? action : "";
  if (state.view !== ALL_RULES) chooseView(ALL_RULES);
  showTab("rules");
  renderRules();
}
function pickHost(host) {
  traffic.hostFilter = traffic.hostFilter === host ? "" : host;
  showTab("traffic");
  renderTraffic();
  if (traffic.hostFilter) toast(`Showing ${host} only. Click it again to show every host`);
}

$("sidebar").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const data = button.dataset;
  if (data.tool !== undefined) return openRules(data.tool);
  if (data.openEndpoints !== undefined) return showTab("endpoints");
  if (data.openSetup !== undefined) return $("setup").showModal();
  if (data.hostPick !== undefined) return pickHost(data.hostPick);
});
/* ---------- window toggles ---------- */
// Wide windows: the sidebar is a column that can be hidden. Narrow ones: a drawer over the content.
const NARROW = window.matchMedia("(max-width: 820px)");
function applySidebar(shown) {
  $("workspace").classList.toggle("no-sidebar", !shown);
  $("sidebarBtn").setAttribute("aria-pressed", String(shown));
  $("sidebarBtn").setAttribute("aria-label", shown ? "Hide sidebar" : "Show sidebar");
  store("tamper-sidebar", shown ? "1" : "0");
}
function setDrawer(open) {
  $("workspace").classList.toggle("drawer-open", open);
  $("sidebarBtn").setAttribute("aria-pressed", String(open));
  $("sidebarBtn").setAttribute("aria-label", open ? "Close sidebar" : "Open sidebar");
}
function toggleSidebar() {
  if (NARROW.matches) return setDrawer(!$("workspace").classList.contains("drawer-open"));
  applySidebar($("workspace").classList.contains("no-sidebar"));
}
NARROW.addEventListener("change", () => {
  setDrawer(false);
  applySidebar(stored("tamper-sidebar", "1") === "1");
});
$("sbScrim").addEventListener("click", () => setDrawer(false));
// In the drawer, picking something closes it, so the content it opened is visible.
$("sidebar").addEventListener("click", (event) => {
  if (NARROW.matches && event.target.closest(".case-open, .scn-row:not(.add), .sb-item")) setDrawer(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && $("workspace").classList.contains("drawer-open")) setDrawer(false);
});

/* ---------- sidebar width ---------- */
const SIDEBAR = { min: 180, max: 420, initial: 228, step: 16 };
function setSidebarWidth(width, save) {
  const clamped = Math.round(Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, width)));
  document.documentElement.style.setProperty("--side-w", `${clamped}px`);
  $("sbResizer").setAttribute("aria-valuenow", String(clamped));
  if (save) store("tamper-sidebar-w", String(clamped));
}
function sidebarWidth() { return Number($("sbResizer").getAttribute("aria-valuenow")) || SIDEBAR.initial; }
$("sbResizer").addEventListener("pointerdown", (event) => {
  event.preventDefault();
  const resizer = $("sbResizer");
  const left = $("workspace").getBoundingClientRect().left;
  resizer.setPointerCapture(event.pointerId);
  document.documentElement.classList.add("resizing");
  const move = (e) => setSidebarWidth(e.clientX - left, false);
  const end = () => {
    resizer.removeEventListener("pointermove", move);
    document.documentElement.classList.remove("resizing");
    store("tamper-sidebar-w", String(sidebarWidth()));
  };
  resizer.addEventListener("pointermove", move);
  resizer.addEventListener("pointerup", end, { once: true });
  resizer.addEventListener("pointercancel", end, { once: true });
});
$("sbResizer").addEventListener("dblclick", () => setSidebarWidth(SIDEBAR.initial, true));
$("sbResizer").addEventListener("keydown", (event) => {
  const steps = { ArrowLeft: -SIDEBAR.step, ArrowRight: SIDEBAR.step };
  if (event.key in steps) { event.preventDefault(); setSidebarWidth(sidebarWidth() + steps[event.key], true); }
  if (event.key === "Home") setSidebarWidth(SIDEBAR.min, true);
  if (event.key === "End") setSidebarWidth(SIDEBAR.max, true);
});
setSidebarWidth(Number(stored("tamper-sidebar-w", String(SIDEBAR.initial))), false);
function applyLayout(layout) {
  $("trafficSplit").classList.toggle("right", layout === "right");
  $("layoutBtn").innerHTML = `<svg class="i"><use href="#i-layout-${layout === "right" ? "right" : "bottom"}"/></svg>`;
  $("layoutBtn").setAttribute("aria-label", layout === "right" ? "Inspector below the traffic" : "Inspector on the right");
  store("tamper-layout", layout);
}
$("sidebarBtn").addEventListener("click", toggleSidebar);
$("layoutBtn").addEventListener("click", () => applyLayout($("trafficSplit").classList.contains("right") ? "bottom" : "right"));
$("newRuleBtn").addEventListener("click", () => openEditor(null, { group: defaultGroup() }));
applySidebar(stored("tamper-sidebar", "1") === "1");
applyLayout(stored("tamper-layout", "bottom"));

/* ---------- profile: which app's rules, mocks and endpoints (desktop app switches; proxy.sh shows its --profile) ---------- */
function desktopApi() { return window.pywebview && window.pywebview.api; }
function renderProfile() {
  $("profileName").textContent = (state.proxy && state.proxy.profile) || "Default";
  $("profilePick").hidden = false;
  const canSwitch = Boolean(desktopApi()) && !WINDOW_FLAGS.get("attached");
  $("profileBtn").disabled = !canSwitch;
  $("profileBtn").title = canSwitch ? "Switch profile" : "Profile of this proxy (started with proxy.sh --profile)";
}
function closeProfileMenu() {
  $("profileMenu").hidden = true;
  $("profileBtn").setAttribute("aria-expanded", "false");
}
async function openProfileMenu() {
  const bridge = desktopApi();
  if (!bridge) return toast("Switch profiles in the Tamper Proxy app, or restart proxy.sh with --profile <folder>");
  const { current, attached, profiles } = await bridge.list_profiles();
  if (attached) return toast("This window shows a proxy started with proxy.sh: stop it to switch profiles here.");
  $("profileMenu").innerHTML = profiles.map((p) => `<button role="menuitemradio" aria-checked="${p.path === current}" data-profile="${esc(p.path)}">
      ${icon("folder")}<span><b>${esc(p.name)}</b><br><span class="pm-path">${esc(p.path || "the app's own data folder")}</span></span></button>`).join("")
    + `<hr><button role="menuitem" data-profile-add>${icon("plus")}<span>Open profile folder…</span></button>`;
  $("profileMenu").hidden = false;
  $("profileBtn").setAttribute("aria-expanded", "true");
  const first = $("profileMenu").querySelector("button");
  if (first) first.focus();
}
async function switchProfile(path) {
  closeProfileMenu();
  const result = await desktopApi().switch_profile(path);
  if (result && result.error) return toast(result.error, { error: true });
  toast("Switching profile: the proxy restarts in a second");
}
async function addProfileFolder() {
  const bridge = desktopApi();
  if (!bridge) return toast("Open a profile folder from the Tamper Proxy app");
  closeProfileMenu();
  const path = await bridge.add_profile();
  if (path) switchProfile(path);
}
$("profileBtn").addEventListener("click", () => ($("profileMenu").hidden ? openProfileMenu() : closeProfileMenu()));
$("profileMenu").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.profileAdd !== undefined) return addProfileFolder();
  if (button.dataset.profile !== undefined) {
    if (button.getAttribute("aria-checked") === "true") return closeProfileMenu();
    return switchProfile(button.dataset.profile);
  }
});
document.addEventListener("click", (event) => { if (!event.target.closest("#profilePick")) closeProfileMenu(); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeProfileMenu(); });
window.addEventListener("pywebviewready", renderProfile);

/* ---------- theme button and Traffic / Rules / Endpoints tabs (this design only) ---------- */
function onThemeChange(theme) {
  $("themeBtn").setAttribute("aria-label", `Switch to ${theme === "dark" ? "light" : "dark"} theme`);
  $("themeBtn").innerHTML = `<svg class="i"><use href="#i-${theme === "dark" ? "sun" : "moon"}"/></svg>`;
}
$("themeBtn").addEventListener("click", toggleTheme);
onThemeChange(document.documentElement.dataset.theme);

const VIEWS = { traffic: ["tabTraffic", "paneTraffic"], rules: ["tabRules", "paneRules"], endpoints: ["tabEndpoints", "paneEndpoints"] };
function showTab(name) {
  const view = VIEWS[name] ? name : "traffic";
  for (const [key, [tab, pane]] of Object.entries(VIEWS)) {
    $(tab).setAttribute("aria-selected", String(key === view));
    $(pane).hidden = key !== view;
  }
  store("tamper-tab", view);
  renderSidebarLists();
}
for (const [key, [tab]] of Object.entries(VIEWS)) $(tab).addEventListener("click", () => showTab(key));
function initShell() { showTab(stored("tamper-tab", "traffic")); }
function toggleLayout() { applyLayout($("trafficSplit").classList.contains("right") ? "bottom" : "right"); }
