"use strict";
// The recorded session, like Charles: the Sequence table (Code, Method, Host, Path, Start, Duration, Size,
// Status, Info), the Filter row under it, selection shared with the Structure tree (panel-structure.js),
// the right-click menu on a request or host, Compose and Repeat.

const TYPE_FILTERS = {
  http: (r) => r.url.startsWith("http://"),
  https: (r) => r.url.startsWith("https://"),
  ws: (r) => r.status === 101 || /^wss?:/.test(r.url),
  json: (r) => /json/.test(r.ctype || ""),
  form: (r) => /form/.test(r.ctype || ""),
  xml: (r) => /xml/.test(r.ctype || ""),
  js: (r) => /javascript/.test(r.ctype || ""),
  css: (r) => /css/.test(r.ctype || ""),
  graphql: (r) => /graphql/i.test(r.url),
  tampered: (r) => Boolean(r.action),
  errors: (r) => r.status >= 400 || r.aborted || r.status == null,
  case: (r) => caseRuleIds().has(r.rule),
};
// selected: a request id; node: a host or folder of the Structure tree (when no request is selected).
const traffic = { selected: "", node: "", detail: null, req: "headers", res: "json", itab: stored("tamper-itab", "overview"),
                  clearedAt: 0, cleared: new Set(), focusOnly: false, bodySearch: false, bodyMatches: new Set(), searchTimer: null };
const BODY_SEARCH_DELAY_MS = 250;
const REPEAT_GAP_MS = 150;
const KB = 1024;
const AUTOSCROLL_SLACK_PX = 40;

function hostOf(url) { return urlHost(url).replace(/:\d+$/, ""); }
function isFocused(url) { return matchesAnyHost(state.settings.focus.hosts, urlHost(url)); }
function hasFocus() { return state.settings.focus.enabled && state.settings.focus.hosts.length > 0; }
function caseRuleIds() {
  const item = selectedCase();
  if (!item) return new Set();
  const scenarios = new Set(caseScenarios(item.id).map((g) => g.name));
  return new Set(state.rules.filter((r) => scenarios.has(r.group)).map((r) => r.id));
}
function inSession(r) { return r.ts >= traffic.clearedAt && !traffic.cleared.has(r.id); }

function visibleTraffic() {
  const text = $("trafficFilter").value.trim().toLowerCase();
  const test = TYPE_FILTERS[state.filter];
  const focusOnly = traffic.focusOnly && hasFocus();
  return state.recent.filter((r) => inSession(r)
    && (!test || test(r))
    && (!focusOnly || isFocused(r.url))
    && (!text || r.url.toLowerCase().includes(text) || (traffic.bodySearch && traffic.bodyMatches.has(r.id)))).slice(0, RECENT_LIMIT);
}

/* ---------- cell formats (Charles' wording) ---------- */
function formatSize(bytes) {
  if (bytes == null) return "";
  if (bytes < KB) return `${bytes} bytes`;
  if (bytes < KB * KB) return `${(bytes / KB).toFixed(2)} KB`;
  return `${(bytes / KB / KB).toFixed(2)} MB`;
}
function formatMs(ms) { return ms == null ? "" : `${ms} ms`; }
function clock(ts) { return new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }); }
function startTs(r) { return r.ts - (r.duration_ms || 0) / 1000; }
function statusText(r) {
  if (r.paused) return "Paused";
  if (r.aborted) return "Aborted";
  if (r.status == null) return "Failed";
  return "Complete";
}
function pathAndQuery(url) { try { const u = new URL(url); return u.pathname + u.search; } catch (error) { return url; } }
function ruleName(r) {
  const rule = state.rules.find((x) => x.id === r.rule);
  const group = rule && rule.group ? groupState(rule.group) : null;
  return group ? group.label || group.name : (rule && rule.note) || "";
}
function requestTags(r) {
  const name = ruleName(r);
  const tags = r.action ? [`<span class="badge b-${esc(r.action)}" title="${esc(name)}">${esc(actionLabel(r.action))}${name ? ` · ${esc(name)}` : ""}</span>`] : [];
  if (r.paused && r.action !== "breakpoint") tags.push(`<span class="badge b-breakpoint">Paused</span>`);
  if (r.remote) tags.push(`<span class="badge b-map_remote" title="${esc(r.remote)}">→ ${esc(urlHost(r.remote))}</span>`);
  if (r.replay_of) tags.push(`<span class="badge b-repeat">Repeat</span>`);
  return tags.join("");
}
// The icon in front of each request: a page, tinted by how it went (like Charles' status icons).
function flowIconClass(r) {
  if (r.paused) return "st-paused";
  if (r.aborted || r.status == null || r.status >= 500) return "st-error";
  if (r.status >= 400) return "st-warn";
  return r.action ? "st-tampered" : "st-ok";
}
function flowIcon(r) {
  const symbol = r.paused ? "hexagon" : "doc";
  return `<svg class="i fi ${flowIconClass(r)}" aria-hidden="true"><use href="#i-${symbol}"/></svg>`;
}
function codeClass(status) { return status ? `code c${String(status)[0]}` : "code"; }

function updateCounts() {
  const shown = state.recent.filter(inSession);
  const errors = shown.filter(TYPE_FILTERS.errors).length;
  $("trafficCount").textContent = String(shown.length);
  $("sbRequests").textContent = `${shown.length} request${shown.length === 1 ? "" : "s"}`;
  $("sbErrors").textContent = errors ? `${errors} error${errors === 1 ? "" : "s"}` : "";
  const last = shown[0];
  $("sbLast").textContent = last ? `${last.method} ${last.url}` : "";
}

function emptyMessage() {
  const any = state.recent.some(inSession);
  return `<div class="empty">${icon("radio")}
    <strong>${any ? "Nothing matches the filter" : "Waiting for traffic"}</strong>
    <span>${any ? "Change the Filter below." : `Set the device's proxy to <span class="mono">${esc(proxyAddress())}</span>.`}</span>
    ${any ? "" : `<button class="btn small" data-open-setup>${icon("phone")}Device setup</button>`}</div>`;
}

// Oldest first, like Charles; the list follows new requests while you are scrolled to the bottom.
function sequenceRows() { return visibleTraffic().reverse(); }
function renderSequence(rows) {
  if (!rows.length) {
    $("trafficList").innerHTML = `<tr class="empty-row"><td colspan="10">${emptyMessage()}</td></tr>`;
    return;
  }
  const wrap = $("tableWrap");
  const atBottom = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < AUTOSCROLL_SLACK_PX;
  $("trafficList").innerHTML = [...rows].reverse().map((r) => {
    const sel = r.id === traffic.selected;
    const flash = state.flash.traffic === r.id ? " flash" : "";
    return `<tr data-id="${esc(r.id)}" class="${sel ? "sel" : ""}${flash}" aria-selected="${sel}">
      <td class="ico">${flowIcon(r)}</td><td class="${codeClass(r.status)}">${esc(r.status ?? "–")}</td><td>${esc(r.method)}</td>
      <td class="host" title="${esc(urlHost(r.url))}">${esc(urlHost(r.url))}</td>
      <td class="u" title="${esc(r.url)}">${esc(pathAndQuery(r.url))}</td>
      <td class="num">${esc(clock(startTs(r)))}</td><td class="num">${esc(formatMs(r.duration_ms))}</td>
      <td class="num">${esc(formatSize(r.size))}</td><td>${esc(statusText(r))}</td>
      <td class="tags">${requestTags(r)}</td></tr>`;
  }).join("");
  if (atBottom) wrap.scrollTop = wrap.scrollHeight;
}

function renderTraffic() {
  updateCounts();
  const rows = visibleTraffic();
  if (currentView() === "sequence") renderSequence(rows);
  else renderStructure(rows);
}

/* ---------- selection ---------- */
async function flowDetail(id) {
  if (traffic.selected === id && traffic.detail && !traffic.detail.error) return traffic.detail;
  return api(`/api/flow?id=${encodeURIComponent(id)}`);
}
async function selectFlow(id) {
  traffic.selected = id;
  traffic.node = "";
  traffic.detail = null;
  $("repeatBtn").disabled = !id;
  renderTraffic();
  renderInspector();
  if (!id) return;
  try {
    traffic.detail = await api(`/api/flow?id=${encodeURIComponent(id)}`);
  } catch (error) {
    traffic.detail = { error: error.message };
  }
  if (traffic.selected === id) renderInspector();
}
function selectNode(key) {
  traffic.selected = "";
  traffic.detail = null;
  traffic.node = key;
  $("repeatBtn").disabled = true;
  renderTraffic();
  renderInspector();
}
function moveSelection(step) {
  const rows = sequenceRows();
  if (!rows.length) return;
  const at = rows.findIndex((r) => r.id === traffic.selected);
  const next = rows[Math.max(0, Math.min(rows.length - 1, at < 0 ? 0 : at + step))];
  selectFlow(next.id).then(() => {
    const row = $("trafficList").querySelector(`tr[data-id="${CSS.escape(next.id)}"]`);
    if (row) row.scrollIntoView({ block: "nearest" });
  });
}

/* ---------- actions on a request ---------- */
function ruleFromRequest(request, action) {
  const preset = { url_regex: `${escapeRegex(urlPath(request.url))}(\\?|$)`, methods: [request.method], action };
  return action === "breakpoint" ? { ...preset, pause_on: "response" } : preset;
}
function ruleFromHost(host, action) {
  const preset = { url_regex: `^https?://${escapeRegex(host)}(:\\d+)?/`, methods: [], action };
  return action === "breakpoint" ? { ...preset, pause_on: "response" } : preset;
}
function shellQuote(text) { return `'${String(text).replace(/'/g, "'\\''")}'`; }
function curlCommand(request) {
  const parts = [`curl -X ${request.method}`, shellQuote(request.url)];
  for (const [name, value] of request.headers || []) {
    if (!/^(content-length|host)$/i.test(name)) parts.push(`-H ${shellQuote(`${name}: ${value}`)}`);
  }
  if (request.body) parts.push(`--data-raw ${shellQuote(request.body)}`);
  return parts.join(" \\\n  ");
}
function copyText(text, message) {
  navigator.clipboard.writeText(text).then(() => toast(message), () => toast("Copy failed", { error: true }));
}
async function copyFromFlow(id, what) {
  try {
    const detail = await flowDetail(id);
    if (what === "curl") return copyText(curlCommand(detail.request), "cURL request copied");
    const body = detail.response && detail.response.body;
    if (!body) return toast("This response has no text body to copy", { error: true });
    return copyText(body, "Response copied");
  } catch (error) { return toast(error.message, { error: true }); }
}
async function repeatFlow(id) {
  if (!id) return;
  $("repeatBtn").disabled = true;
  try {
    const result = await api("/api/replay", { id });
    state.flash = { ...state.flash, traffic: result.id };
    toast("Repeated. The new request is at the end of the session");
  } catch (error) {
    toast(`Not repeated: ${error.message}`, { error: true });
  } finally {
    $("repeatBtn").disabled = !traffic.selected;
  }
}
function repeatSelected() { return repeatFlow(traffic.selected); }
async function saveResponseAsMock(id) {
  const r = state.recent.find((x) => x.id === id);
  try {
    const response = (await flowDetail(id)).response;
    if (!r || !response || !response.body) return toast("This response has no body to save", { error: true });
    const name = `${urlPath(r.url).split("/").filter(Boolean).pop() || "response"}_${response.status}.json`;
    const saved = await api("/api/mock", { name, content: prettyBody(response.body) });
    toast(`Saved as mocks/${saved.name}`);
    return openEditor(null, { ...ruleFromRequest(r, "map_local"), local_file: saved.path, status_code: response.status });
  } catch (error) { return toast(error.message, { error: true }); }
}
// Charles' "Clear" on a request or a host: it leaves the session view (the proxy keeps it for HAR export).
function clearFlows(ids, label) {
  traffic.cleared = new Set([...traffic.cleared, ...ids]);
  if (ids.includes(traffic.selected)) selectFlow("");
  else renderTraffic();
  toast(`Cleared ${label}`);
}
function clearSession() {
  traffic.clearedAt = Date.now() / 1000;
  traffic.cleared = new Set();
  traffic.node = "";
  selectFlow("");
  toast("Session cleared");
}

/* ---------- right-click menu ---------- */
function flowMenu(r) {
  const host = hostOf(r.url);
  return [
    { label: "Copy URL", run: () => copyText(r.url, "URL copied") },
    { label: "Copy cURL Request", run: () => copyFromFlow(r.id, "curl") },
    { label: "Copy Response", run: () => copyFromFlow(r.id, "response") },
    { label: "Save Response as Mock…", run: () => saveResponseAsMock(r.id) },
    { sep: true },
    { label: "Compose", run: () => openCompose(r) },
    { label: "Repeat", run: () => repeatFlow(r.id) },
    { sep: true },
    { label: isFocused(r.url) && hasFocus() ? "Unfocus" : "Focus", run: () => toggleFocus(host) },
    { sep: true },
    { label: "Breakpoints", run: () => openEditor(null, ruleFromRequest(r, "breakpoint")) },
    { label: "Map Remote…", run: () => openEditor(null, ruleFromRequest(r, "map_remote")) },
    { label: "Map Local…", run: () => openEditor(null, ruleFromRequest(r, "map_local")) },
    { label: "Rewrite…", run: () => openEditor(null, ruleFromRequest(r, "rewrite")) },
    { label: "Delay…", run: () => openEditor(null, ruleFromRequest(r, "delay")) },
    { sep: true },
    { label: "Block List", run: () => hostAction("block", host) },
    { label: "Disable SSL Proxying", run: () => hostAction("ssl-skip", host), disabled: !r.url.startsWith("https://") },
    { sep: true },
    { label: "Clear", run: () => clearFlows([r.id], "1 request") },
  ];
}
function hostMenu(host, flows, label) {
  const origin = flows.length ? new URL(flows[0].url).origin : `https://${host}`;
  const focused = matchesAnyHost(state.settings.focus.hosts, host) && hasFocus();
  return [
    { label: "Copy URL", run: () => copyText(`${origin}/`, "URL copied") },
    { sep: true },
    { label: focused ? "Unfocus" : "Focus", run: () => toggleFocus(host) },
    { sep: true },
    { label: "Breakpoints", run: () => openEditor(null, ruleFromHost(host, "breakpoint")) },
    { label: "Map Remote…", run: () => openEditor(null, ruleFromHost(host, "map_remote")) },
    { label: "Rewrite…", run: () => openEditor(null, ruleFromHost(host, "rewrite")) },
    { sep: true },
    { label: "Block List", run: () => hostAction("block", host) },
    { label: "Disable SSL Proxying", run: () => hostAction("ssl-skip", host), disabled: origin.startsWith("http://") },
    { sep: true },
    { label: "Clear", run: () => clearFlows(flows.map((r) => r.id), label) },
  ];
}

/* ---------- find in session (bodies and headers) ---------- */
async function runBodySearch() {
  const text = $("trafficFilter").value.trim();
  if (!traffic.bodySearch || !text) { traffic.bodyMatches = new Set(); return renderTraffic(); }
  try { traffic.bodyMatches = new Set(await api(`/api/search?q=${encodeURIComponent(text)}`)); } catch (error) { traffic.bodyMatches = new Set(); }
  return renderTraffic();
}
function scheduleBodySearch() {
  clearTimeout(traffic.searchTimer);
  traffic.searchTimer = setTimeout(runBodySearch, BODY_SEARCH_DELAY_MS);
}

/* ---------- Compose (edit the request, send it once or several times) ---------- */
async function openCompose(r) {
  let request = {};
  try { request = (await flowDetail(r.id)).request || {}; } catch (error) { request = {}; }
  $("composeMethod").value = r.method;
  $("composeUrl").value = request.url || r.url;
  $("composeHeaders").value = headersToText(request.headers);
  $("composeBody").value = request.body || "";
  $("composeCount").value = "1";
  $("composeDlg").dataset.flow = r.id;
  $("composeDlg").showModal();
  $("composeUrl").focus();
}
async function sendCompose() {
  const count = Number($("composeCount").value) || 1;
  const edits = { id: $("composeDlg").dataset.flow, method: $("composeMethod").value, url: $("composeUrl").value.trim(),
                  headers: textToPairs($("composeHeaders").value), body: $("composeBody").value };
  if (!/^https?:\/\//.test(edits.url)) return toast("The URL must start with http:// or https://", { error: true });
  $("composeSend").disabled = true;
  try {
    for (let i = 0; i < count; i += 1) {
      const { id } = await api("/api/replay", edits);
      state.flash = { ...state.flash, traffic: id };
      if (i < count - 1) await new Promise((done) => setTimeout(done, REPEAT_GAP_MS));
    }
    $("composeDlg").close();
    return toast(count > 1 ? `Sent ${count} times` : "Sent");
  } catch (error) {
    return toast(`Not sent: ${error.message}`, { error: true });
  } finally {
    $("composeSend").disabled = false;
  }
}
function composeSelected() {
  const r = state.recent.find((x) => x.id === traffic.selected);
  if (!r) return toast("Select a request first, then Compose");
  return openCompose(r);
}

/* ---------- recording (Charles' red record button) ---------- */
function setRecording(on) {
  state.livePaused = !on;
  const button = $("pauseBtn");
  button.setAttribute("aria-pressed", String(on));
  button.setAttribute("aria-label", on ? "Stop Recording" : "Start Recording");
  button.title = on ? "Stop Recording" : "Start Recording";
  $("session").classList.toggle("paused", !on);
  $("sbRecording").textContent = on ? "Recording" : "Not Recording";
  $("sbRecording").classList.toggle("rec", on);
}

/* ---------- events ---------- */
$("composeSend").addEventListener("click", sendCompose);
$("composeDlg").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); sendCompose(); }
});
$("harBtn").addEventListener("click", () => { $("harBtn").href = `/api/har?token=${encodeURIComponent(TOKEN)}`; });
$("trafficFilter").addEventListener("input", () => { renderTraffic(); if (traffic.bodySearch) scheduleBodySearch(); });
$("bodySearchBtn").addEventListener("change", () => {
  traffic.bodySearch = $("bodySearchBtn").checked;
  runBodySearch();
});
$("focusFilter").addEventListener("change", () => { traffic.focusOnly = $("focusFilter").checked; renderTraffic(); });
$("typeFilter").addEventListener("change", () => { setFilter($("typeFilter").value); renderTraffic(); });
$("trafficList").addEventListener("click", (event) => {
  if (event.target.closest("[data-open-setup]")) return $("setup").showModal();
  const row = event.target.closest("tr[data-id]");
  if (row) selectFlow(row.dataset.id);
});
$("trafficList").addEventListener("dblclick", (event) => {
  const row = event.target.closest("tr[data-id]");
  if (row) { traffic.itab = "contents"; selectFlow(row.dataset.id); }
});
$("trafficList").addEventListener("contextmenu", (event) => {
  const row = event.target.closest("tr[data-id]");
  const r = row && state.recent.find((x) => x.id === row.dataset.id);
  if (!r) return;
  event.preventDefault();
  if (traffic.selected !== r.id) selectFlow(r.id);
  showContextMenu(event, flowMenu(r));
});
$("tableWrap").addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); moveSelection(event.key === "ArrowDown" ? 1 : -1); }
});
$("repeatBtn").addEventListener("click", repeatSelected);
$("composeBtn").addEventListener("click", composeSelected);
$("clearBtn").addEventListener("click", clearSession);
$("pauseBtn").addEventListener("click", () => setRecording(state.livePaused));
