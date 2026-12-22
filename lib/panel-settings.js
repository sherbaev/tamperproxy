"use strict";
// Proxy settings (Charles' Proxy and Tools menus): SSL proxying, Block / Allow list, Throttle, No caching, Focus.

function linesToHosts(text) { return text.split("\n").map((h) => h.trim()).filter(Boolean); }

const TOOL_NAMES = { map_local: "Map Local", map_remote: "Map Remote", rewrite: "Rewrite", delay: "Delay", breakpoint: "Breakpoints" };

function settingsChips() {
  const s = state.settings;
  const chips = [];
  if (s.ssl.mode === "only" && s.ssl.hosts.length) chips.push(["ssl", `SSL: only ${s.ssl.hosts.length} host${s.ssl.hosts.length > 1 ? "s" : ""}`]);
  if (s.ssl.mode === "except" && s.ssl.hosts.length) chips.push(["ssl", `SSL off: ${s.ssl.hosts.length} host${s.ssl.hosts.length > 1 ? "s" : ""}`]);
  if (s.block.enabled && s.block.hosts.length) chips.push(["block", `Blocking ${s.block.hosts.length}`]);
  if (s.allow.enabled && s.allow.hosts.length) chips.push(["block", `Only ${s.allow.hosts.length} host${s.allow.hosts.length > 1 ? "s" : ""}`]);
  if (s.block_cookies) chips.push(["cache", "No cookies"]);
  if (s.no_cache) chips.push(["cache", "No cache"]);
  if (s.latency_ms) chips.push(["latency", `+${s.latency_ms} ms`]);
  return chips;
}

const SETTINGS_PANE_OF = { ssl: "ssl", block: "block", latency: "throttle", cache: "proxy" };
function applySettingsToUi() {
  const toolChips = state.settings.tools_off.map((tool) =>
    `<button class="setting-chip c-block" data-tool-on="${tool}" title="Turn ${TOOL_NAMES[tool]} back on">${TOOL_NAMES[tool]} off</button>`);
  $("settingsChips").innerHTML = settingsChips()
    .map(([kind, label]) => `<button class="setting-chip c-${kind}" data-open-settings="${SETTINGS_PANE_OF[kind] || "proxy"}" title="Open settings">${esc(label)}</button>`)
    .concat(toolChips).join("");
  renderFocus();
  renderTraffic();
  if (typeof renderToolbar === "function") renderToolbar();
  if (typeof renderToolWindow === "function") renderToolWindow();
  if (typeof renderSidebarLists === "function") renderSidebarLists();
}

// Focused hosts: Proxyman shows them as chips with a "Focused" filter; Charles as a "Focused" checkbox.
function renderFocus() {
  const focusHosts = state.settings.focus.enabled ? state.settings.focus.hosts : [];
  const focusReady = focusHosts.length > 0;
  if ($("focusBar")) {
    $("focusFilter").hidden = !focusReady;
    $("focusBar").hidden = !focusReady;
    $("focusChips").innerHTML = focusHosts.map((host) =>
      `<span class="focus-chip">${esc(host)}<button class="chip-x" data-unfocus="${esc(host)}" aria-label="Unfocus ${esc(host)}">${icon("x")}</button></span>`).join("");
    if (!focusReady && state.filter === "focus") setFilter("all");
    return;
  }
  $("focusOnlyLabel").hidden = !focusReady;
  if (!focusReady && traffic.focusOnly) { traffic.focusOnly = false; $("focusFilter").checked = false; }
}

// One dialog, shown one part at a time like Charles' separate settings windows.
const SETTINGS_PANES = { ssl: "SSL Proxying Settings", block: "Block List Settings", allow: "Allow List Settings",
                         throttle: "Throttle Settings", proxy: "Proxy Settings" };
const DEFAULT_THROTTLE_MS = 1000;
function showSettingsPane(pane) {
  const key = SETTINGS_PANES[pane] ? pane : "proxy";
  const sections = $("settingsDlg").querySelectorAll("[data-pane]");
  if (!sections.length) return;
  $("settingsTitle").textContent = SETTINGS_PANES[key];
  for (const section of $("settingsDlg").querySelectorAll("[data-pane]")) section.hidden = section.dataset.pane !== key;
}
function openSettings(pane) {
  const s = state.settings;
  showSettingsPane(typeof pane === "string" ? pane : "proxy");
  for (const radio of document.querySelectorAll('input[name="sslMode"]')) radio.checked = radio.value === s.ssl.mode;
  $("sslHosts").value = s.ssl.hosts.join("\n");
  $("blockOn").checked = s.block.enabled;
  $("blockHosts").value = s.block.hosts.join("\n");
  $("noCache").checked = s.no_cache;
  $("allowOn").checked = s.allow.enabled;
  $("allowHosts").value = s.allow.hosts.join("\n");
  $("blockCookies").checked = s.block_cookies;
  for (const box of document.querySelectorAll("[data-tool-box]")) box.checked = !s.tools_off.includes(box.dataset.toolBox);
  $("exportSettings").href = `/api/export?token=${encodeURIComponent(TOKEN)}`;
  if ($("throttleOn")) {
    $("throttleOn").checked = s.latency_ms > 0 || pane === "throttle";
    $("latencyMs").value = s.latency_ms || Number(stored("tamper-throttle-ms", String(DEFAULT_THROTTLE_MS)));
  } else {
    $("latencyMs").value = s.latency_ms;
  }
  for (const b of $("designPick").querySelectorAll("[data-design-pick]")) b.setAttribute("aria-pressed", String(b.dataset.designPick === currentDesign()));
  $("appTimeout").value = s.app_timeout_s;
  $("settingsDlg").showModal();
}

async function saveSettings(next, message) {
  try {
    state.settings = await api("/api/settings", next);
    applySettingsToUi();
    if (message) toast(message);
    return true;
  } catch (error) {
    toast(`Not saved: ${error.message}`, { error: true });
    return false;
  }
}

function settingsFromDialog() {
  const mode = document.querySelector('input[name="sslMode"]:checked');
  return {
    ssl: { mode: mode ? mode.value : "all", hosts: linesToHosts($("sslHosts").value) },
    focus: state.settings.focus,  // managed from the Traffic list
    block: { enabled: $("blockOn").checked, hosts: linesToHosts($("blockHosts").value) },
    allow: { enabled: $("allowOn").checked, hosts: linesToHosts($("allowHosts").value) },
    no_cache: $("noCache").checked,
    block_cookies: $("blockCookies").checked,
    latency_ms: !$("throttleOn") || $("throttleOn").checked ? Number($("latencyMs").value) || 0 : 0,
    app_timeout_s: Number($("appTimeout").value) || 30,
    tools_off: [...document.querySelectorAll("[data-tool-box]")].filter((box) => !box.checked).map((box) => box.dataset.toolBox),
    design: state.settings.design || currentDesign(),
  };
}

function setFilter(filter) {
  state.filter = filter;
  if ($("typeFilter")) $("typeFilter").value = filter;
  else setPressed($("paneTraffic").querySelector(".filters"), "filter", filter);
}

// Focus / unfocus a host from the Traffic list (like Charles' "Focus" on a host).
function toggleFocus(host) {
  const s = state.settings;
  const focused = s.focus.enabled && s.focus.hosts.includes(host);
  const hosts = focused ? s.focus.hosts.filter((h) => h !== host) : [...new Set([...(s.focus.enabled ? s.focus.hosts : []), host])];
  if (!focused && $("focusBar")) setFilter("focus");
  return saveSettings({ ...s, focus: { enabled: hosts.length > 0, hosts } }, focused ? `Unfocused ${host}` : `Focusing on ${host}`);
}


if ($("focusChips")) {
  $("focusChips").addEventListener("click", (event) => {
    const button = event.target.closest("[data-unfocus]");
    if (button) toggleFocus(button.dataset.unfocus);
  });
  $("unfocusAll").addEventListener("click", () => {
    setFilter("all");
    saveSettings({ ...state.settings, focus: { enabled: false, hosts: [] } }, "Focus cleared");
  });
}
$("designPick").addEventListener("click", (event) => {
  const button = event.target.closest("[data-design-pick]");
  if (!button) return;
  $("settingsDlg").close();
  setDesign(button.dataset.designPick);
});

// One-click host actions from Inspect, like Charles' right-click menu on a host.
function hostAction(kind, host) {
  const s = state.settings;
  const add = (list) => (list.includes(host) ? list : [...list, host]);
  if (kind === "block") {
    return saveSettings({ ...s, block: { enabled: true, hosts: add(s.block.hosts) } }, `Blocking ${host} (403)`);
  }
  // SSL off for this host: drop it from an "only" list, otherwise add it to the "except" list.
  const ssl = s.ssl.mode === "only"
    ? { mode: "only", hosts: s.ssl.hosts.filter((h) => h !== host) }
    : { mode: "except", hosts: add(s.ssl.mode === "except" ? s.ssl.hosts : []) };
  return saveSettings({ ...s, ssl }, `${host} is no longer decrypted (new connections)`);
}

$("settingsBtn").addEventListener("click", () => openSettings("proxy"));
// One-click switches from the app's Tools menu (Charles: Tools → No Caching / Block Cookies).
function toggleSetting(key) {
  const on = !state.settings[key];
  const label = { no_cache: "No caching", block_cookies: "Block cookies" }[key] || key;
  return saveSettings({ ...state.settings, [key]: on }, `${label} ${on ? "on" : "off"}`);
}

// A tool's master switch, like Charles' Enable Map Local: its rules stay as they are, they just do nothing.
function toggleTool(tool) {
  const off = state.settings.tools_off;
  const isOff = off.includes(tool);
  const message = isOff ? `${TOOL_NAMES[tool]} on` : `${TOOL_NAMES[tool]} off: its rules do nothing until you turn it back on`;
  return saveSettings({ ...state.settings, tools_off: isOff ? off.filter((t) => t !== tool) : [...off, tool] }, message);
}

/* ---------- display: text size (this window only) ---------- */
const TEXT_SIZES = { small: "12px", default: "13px", large: "15px" };
function applyTextSize(size) {
  const key = TEXT_SIZES[size] ? size : "default";
  document.documentElement.style.setProperty("--ui-size", TEXT_SIZES[key]);
  setPressed($("textSize"), "size", key);
  store("tamper-text-size", key);
}
$("textSize").addEventListener("click", (event) => { const b = event.target.closest("[data-size]"); if (b) applyTextSize(b.dataset.size); });
applyTextSize(stored("tamper-text-size", "default"));

/* ---------- import / export ---------- */
$("importFile").addEventListener("change", async () => {
  const file = $("importFile").files[0];
  $("importFile").value = "";
  if (!file) return;
  let bundle;
  try { bundle = JSON.parse(await file.text()); } catch (error) { return toast("That file is not JSON", { error: true }); }
  const ruleCount = bundle && bundle.rules ? (Array.isArray(bundle.rules) ? bundle.rules : bundle.rules.rules || []).length : 0;
  toast(`Replace everything here with ${file.name} (${ruleCount} rules${bundle && bundle.settings ? " + settings" : ""})?`, {
    action: { label: "Replace", run: async () => {
      try {
        await api("/api/import", bundle);
        $("settingsDlg").close();
        toast("Imported");
      } catch (error) { toast(error.message, { error: true }); }
    } },
  });
});
$("settingsChips").addEventListener("click", (event) => {
  const toolChip = event.target.closest("[data-tool-on]");
  if (toolChip) return toggleTool(toolChip.dataset.toolOn);
  if (event.target.closest("[data-open-settings]")) openSettings(event.target.closest("[data-open-settings]").dataset.openSettings || "proxy");
});
$("settingsSave").addEventListener("click", async () => {
  if (await saveSettings(settingsFromDialog(), "Settings saved")) $("settingsDlg").close();
});
$("settingsDlg").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); $("settingsSave").click(); }
});
