"use strict";
// The window around the views, laid out like Charles: Structure / Sequence session views with a splitter,
// and tool windows (QA Cases & Rules, Endpoints, one tool's settings) over the session.
// Public names kept for the desktop menus: showTab, openRules, showView.

const WINDOW_FLAGS = new URLSearchParams(location.search);
const OPEN_NOTE_DELAY_MS = 900;
const TOOL_ITEMS = [
  { id: "all", label: "All rules", iconName: "rules" },
  { id: "map_local", label: "Map Local", iconName: "map" },
  { id: "map_remote", label: "Map Remote", iconName: "swap" },
  { id: "rewrite", label: "Rewrite", iconName: "edit" },
  { id: "delay", label: "Delay", iconName: "clock" },
  { id: "breakpoint", label: "Breakpoints", iconName: "hexagon" },
];
const TOOL_IDS = TOOL_ITEMS.map((t) => t.id).filter((id) => id !== "all");
const WINDOWS = ["rulesWin", "endpointsWin", "toolWin"];
const SPLIT = { structure: { key: "tamper-split-structure", initial: 320, min: 180 },
                sequence: { key: "tamper-split-sequence", initial: 300, min: 110 }, step: 24, keep: 160 };
const windowFocus = { opener: null };

// The desktop app says why this window looks the way it does: it joined a running proxy, or moved ports.
if (WINDOW_FLAGS.get("attached")) {
  setTimeout(() => toast("Connected to the tamper-proxy already running here. Closing this window leaves it running."), OPEN_NOTE_DELAY_MS);
} else if (WINDOW_FLAGS.get("moved")) {
  setTimeout(() => toast(`Port ${WINDOW_FLAGS.get("moved")} was busy, so the proxy uses ${proxyAddress()}. Point the device there.`), OPEN_NOTE_DELAY_MS * 2);
}

/* ---------- tool windows ---------- */
function isWindowOpen() { return !$("winLayer").hidden; }
function openWindow(id) {
  if (!isWindowOpen()) windowFocus.opener = document.activeElement;
  $("winLayer").hidden = false;
  for (const win of WINDOWS) $(win).hidden = win !== id;
  $("paneRules").hidden = id !== "rulesWin";
  renderSidebarLists();
  const first = $(id).querySelector("input, select, .grid-table, button:not(.win-x)");
  if (first) first.focus();
}
function closeWindow() {
  const wasOpen = isWindowOpen();
  $("winLayer").hidden = true;
  for (const win of WINDOWS) $(win).hidden = true;
  $("paneRules").hidden = true;
  const opener = windowFocus.opener;
  windowFocus.opener = null;
  if (wasOpen && opener && document.contains(opener)) opener.focus();
}
function closeTopWindow() { if (isWindowOpen() && !document.querySelector("dialog[open]")) closeWindow(); }
$("winLayer").addEventListener("click", (event) => {
  if (event.target === $("winLayer") || event.target.closest("[data-win-close]")) closeWindow();
});

// Old view names still work: "traffic" is the session, the others open their window.
function showTab(name) {
  if (name === "rules") return openWindow("rulesWin");
  if (name === "endpoints") return openWindow("endpointsWin");
  return closeWindow();
}
// A tool name opens that tool's settings window (Charles: Tools → Map Local…); "all" opens QA Cases & Rules.
function openRules(action) {
  if (TOOL_IDS.includes(action)) return openToolWindow(action);
  return openRulesList("all");
}
function openRulesList(action) {
  state.ruleAction = action && action !== "all" ? action : "";
  if (state.view !== ALL_RULES) chooseView(ALL_RULES);
  showTab("rules");
  renderRules();
}

function sbItem(attrs, iconHtml, label, count, selected) {
  return `<li><button class="sb-item${selected ? " sel" : ""}" ${attrs} aria-current="${Boolean(selected)}">${iconHtml}
    <span class="sb-label">${esc(label)}</span>${count !== "" ? `<span class="sb-n">${esc(count)}</span>` : ""}</button></li>`;
}
function renderSidebarLists() {
  $("toolList").innerHTML = TOOL_ITEMS.map((tool) => {
    const count = tool.id === "all" ? state.rules.length : state.rules.filter((r) => (r.action || "map_local") === tool.id).length;
    const selected = state.view === ALL_RULES && (state.ruleAction || "all") === tool.id;
    const isOff = state.settings.tools_off.includes(tool.id);
    return sbItem(`data-tool="${tool.id}"`, icon(tool.iconName), tool.label, isOff ? "off" : count, selected);
  }).join("");
}
$("toolList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-tool]");
  if (button) openRulesList(button.dataset.tool);
});

// "This case" in the Show menu appears while a case is open.
function renderCaseFilter() {
  const item = selectedCase();
  $("caseFilterOpt").hidden = !item;
  if (item) $("caseFilterOpt").textContent = `This case · ${item.id}`;
  else if (state.filter === "case") setFilter("all");
}

/* ---------- Structure / Sequence ---------- */
function currentView() { return $("sessionBody").classList.contains("sequence") ? "sequence" : "structure"; }
function showView(view) {
  const next = view === "sequence" ? "sequence" : "structure";
  $("sessionBody").classList.toggle("sequence", next === "sequence");
  $("sessionBody").classList.toggle("structure", next === "structure");
  $("tabStructure").setAttribute("aria-selected", String(next === "structure"));
  $("tabSequence").setAttribute("aria-selected", String(next === "sequence"));
  store("tamper-view", next);
  closeWindow();
  applySplit(Number(stored(SPLIT[next].key, String(SPLIT[next].initial))), false);
  if (typeof renderTraffic === "function") renderTraffic();
  if (typeof renderInspector === "function") renderInspector();
}
function initShell() { showView(stored("tamper-view", "structure")); }
$("tabStructure").addEventListener("click", () => showView("structure"));
$("tabSequence").addEventListener("click", () => showView("sequence"));

/* ---------- splitter: tree width (Structure) or table height (Sequence) ---------- */
function splitLimit() {
  const box = $("sessionBody").getBoundingClientRect();
  return (currentView() === "structure" ? box.width : box.height) - SPLIT.keep;
}
function applySplit(size, save) {
  const view = currentView();
  const max = Math.max(SPLIT[view].min, splitLimit());
  const clamped = Math.round(Math.max(SPLIT[view].min, Math.min(size || SPLIT[view].initial, max)));
  document.documentElement.style.setProperty(view === "structure" ? "--nav-w" : "--nav-h", `${clamped}px`);
  $("splitter").setAttribute("aria-orientation", view === "structure" ? "vertical" : "horizontal");
  $("splitter").setAttribute("aria-valuenow", String(clamped));
  if (save) store(SPLIT[view].key, String(clamped));
}
function splitSize() { return Number($("splitter").getAttribute("aria-valuenow")) || SPLIT[currentView()].initial; }
$("splitter").addEventListener("pointerdown", (event) => {
  event.preventDefault();
  const splitter = $("splitter");
  const box = $("navPane").getBoundingClientRect();
  const vertical = currentView() === "structure";
  splitter.setPointerCapture(event.pointerId);
  document.documentElement.classList.add("resizing");
  const move = (e) => applySplit(vertical ? e.clientX - box.left : e.clientY - box.top, false);
  const end = () => {
    splitter.removeEventListener("pointermove", move);
    document.documentElement.classList.remove("resizing");
    applySplit(splitSize(), true);
  };
  splitter.addEventListener("pointermove", move);
  splitter.addEventListener("pointerup", end, { once: true });
  splitter.addEventListener("pointercancel", end, { once: true });
});
$("splitter").addEventListener("dblclick", () => applySplit(SPLIT[currentView()].initial, true));
$("splitter").addEventListener("keydown", (event) => {
  const steps = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
  if (event.key in steps) { event.preventDefault(); applySplit(splitSize() + steps[event.key] * SPLIT.step, true); }
});
window.addEventListener("resize", () => applySplit(Number(stored(SPLIT[currentView()].key, String(splitSize()))), false));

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
closeWindow();
