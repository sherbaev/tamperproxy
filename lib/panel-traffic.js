"use strict";
// Traffic, Proxyman-style: a dense table of recent calls with content-type filters, and the inspector
// below or beside it (request and response, each with Header / Query / Body / Raw tabs).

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
  focus: (r) => matchesAnyHost(state.settings.focus.hosts, urlHost(r.url)),
  case: (r) => caseRuleIds().has(r.rule),
};
const traffic = { selected: "", detail: null, req: "headers", res: "body", clearedAt: 0, hostFilter: "",
                  bodySearch: false, bodyMatches: new Set(), searchTimer: null };
const BODY_SEARCH_DELAY_MS = 250;
const REPEAT_GAP_MS = 150;

function hostOf(url) { return urlHost(url).replace(/:\d+$/, ""); }
function isFocused(url) { return matchesAnyHost(state.settings.focus.hosts, urlHost(url)); }
function caseRuleIds() {
  const item = selectedCase();
  if (!item) return new Set();
  const scenarios = new Set(caseScenarios(item.id).map((g) => g.name));
  return new Set(state.rules.filter((r) => scenarios.has(r.group)).map((r) => r.id));
}

function visibleTraffic() {
  const text = $("trafficFilter").value.trim().toLowerCase();
  const test = TYPE_FILTERS[state.filter];
  return state.recent.filter((r) => r.ts >= traffic.clearedAt
    && (!traffic.hostFilter || hostOf(r.url) === traffic.hostFilter)
    && (!test || test(r))
    && (!text || r.url.toLowerCase().includes(text) || (traffic.bodySearch && traffic.bodyMatches.has(r.id)))).slice(0, RECENT_LIMIT);
}

function ruleName(r) {
  const rule = state.rules.find((x) => x.id === r.rule);
  const group = rule && rule.group ? groupState(rule.group) : null;
  return group ? group.label || group.name : (rule && rule.note) || "";
}
function requestTags(r) {
  const tags = r.action ? [`<span class="badge b-${esc(r.action)}" title="${esc(ruleName(r))}">${esc(ruleName(r) || actionLabel(r.action))}</span>`] : [];
  if (r.paused && r.action !== "breakpoint") tags.push(`<span class="badge b-breakpoint">Paused</span>`);
  if (r.aborted) tags.push(`<span class="badge b-aborted">Aborted</span>`);
  if (r.remote) tags.push(`<span class="badge b-map_remote" title="${esc(r.remote)}">→ ${esc(urlHost(r.remote))}</span>`);
  if (r.replay_of) tags.push(`<span class="badge b-repeat">Repeat</span>`);
  return tags.join("");
}
function dotClass(r) {
  if (r.paused) return "p";
  if (r.aborted || r.status == null || r.status >= 500) return "e";
  if (r.status >= 400) return "w";
  return r.action ? "t" : "";
}
function codeClass(status) { return status ? `code c${String(status)[0]}` : "code"; }
function clock(ts) { return new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }); }

function updateCounts() {
  const shown = state.recent.filter((r) => r.ts >= traffic.clearedAt);
  const errors = shown.filter(TYPE_FILTERS.errors).length;
  $("trafficCount").textContent = String(shown.length);
  $("sbRequests").textContent = `${shown.length} request${shown.length === 1 ? "" : "s"}`;
  $("sbErrors").textContent = errors ? `${errors} error${errors === 1 ? "" : "s"}` : "";
}

function renderTraffic() {
  updateCounts();
  if (typeof renderSidebarLists === "function") renderSidebarLists();
  const rows = visibleTraffic();
  if (!rows.length) {
    const any = state.recent.some((r) => r.ts >= traffic.clearedAt);
    $("trafficList").innerHTML = `<tr class="empty-row"><td colspan="7"><div class="empty">${icon("radio")}
      <strong>${any ? "Nothing matches the filter" : "Waiting for traffic"}</strong>
      <span>${any ? "Change the filter above." : `Set the device's proxy to <span class="mono">${esc(proxyAddress())}</span>.`}</span>
      ${any ? "" : `<button class="btn small" data-open-setup>${icon("phone")}Device setup</button>`}</div></td></tr>`;
    return;
  }
  $("trafficList").innerHTML = rows.map((r) => {
    const sel = r.id === traffic.selected;
    const flash = state.flash.traffic === r.id ? " flash" : "";
    return `<tr data-id="${esc(r.id)}" class="${sel ? "sel" : ""}${flash}" aria-selected="${sel}">
      <td><span class="sd ${dotClass(r)}"></span></td><td class="num">${esc(r.seq ?? "")}</td>
      <td class="u" title="${esc(r.url)}">${esc(r.url)}</td><td>${esc(r.method)}</td>
      <td class="${codeClass(r.status)}">${esc(r.status ?? "–")}</td><td class="num">${esc(clock(r.ts))}</td>
      <td class="tags">${requestTags(r)}</td></tr>`;
  }).join("");
}

/* ---------- selection ---------- */
async function selectFlow(id) {
  traffic.selected = id;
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
function moveSelection(step) {
  const rows = visibleTraffic();
  if (!rows.length) return;
  const at = rows.findIndex((r) => r.id === traffic.selected);
  const next = rows[Math.max(0, Math.min(rows.length - 1, at < 0 ? 0 : at + step))];
  selectFlow(next.id).then(() => {
    const row = $("trafficList").querySelector(`tr[data-id="${CSS.escape(next.id)}"]`);
    if (row) row.scrollIntoView({ block: "nearest" });
  });
}

/* ---------- inspector ---------- */
function kvTable(pairs, empty) {
  if (!pairs.length) return `<p class="d-empty">${esc(empty)}</p>`;
  return `<table class="kv"><thead><tr><th>Key</th><th>Value</th></tr></thead><tbody>${
    pairs.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</tbody></table>`;
}
function bodyBlock(part) {
  if (!part) return `<p class="d-empty">No response (the call was aborted or failed).</p>`;
  if (part.binary) return `<p class="d-empty">Binary body, ${esc(part.size)} bytes.</p>`;
  if (!part.body) return `<p class="d-empty">Empty body.</p>`;
  return `${part.truncated ? `<p class="d-note">First 128 KB of ${esc(part.size)} bytes.</p>` : ""}<pre class="code">${esc(prettyBody(part.body))}</pre>`;
}
function rawText(firstLine, part) {
  const headers = (part.headers || []).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `${firstLine}\n${headers}\n\n${part.binary ? `(binary, ${part.size} bytes)` : part.body || ""}`;
}
function queryPairs(url) {
  try { return [...new URL(url).searchParams.entries()]; } catch (error) { return []; }
}
function renderRequestPane(request) {
  if (traffic.req === "headers") return kvTable(request.headers || [], "No headers.");
  if (traffic.req === "query") return kvTable(queryPairs(request.url), "No query parameters.");
  if (traffic.req === "body") return bodyBlock(request);
  return `<pre class="code">${esc(rawText(`${request.method} ${request.path || urlPath(request.url)} HTTP/1.1`, request))}</pre>`;
}
function renderResponsePane(response) {
  if (!response) return bodyBlock(null);
  if (traffic.res === "headers") return kvTable(response.headers || [], "No headers.");
  if (traffic.res === "body") return bodyBlock(response);
  return `<pre class="code">${esc(rawText(`HTTP/1.1 ${response.status} ${response.reason || ""}`, response))}</pre>`;
}
function inspectorHead(r) {
  const host = hostOf(r.url);
  const at = r.url.indexOf(urlHost(r.url));
  const url = at >= 0 ? `${esc(r.url.slice(0, at))}<em>${esc(urlHost(r.url))}</em>${esc(r.url.slice(at + urlHost(r.url).length))}` : esc(r.url);
  const reason = traffic.detail && traffic.detail.response ? traffic.detail.response.reason || "" : "";
  return `<span class="mpill">${esc(r.method)}</span><span class="spill ${codeClass(r.status)}">${esc(r.status ?? "–")} ${esc(reason)}</span>
    <span class="d-url" title="${esc(r.url)}">${url}</span>${requestTags(r)}<span class="spacer"></span>
    <button class="mini" data-act="compose" title="Change the request and send it again (once or several times)">Edit &amp; repeat</button>
    <button class="mini" data-act="mock">Mock this</button><button class="mini" data-act="rewrite">Rewrite</button>
    <button class="mini" data-act="break">Breakpoint</button><button class="mini" data-act="save">Save as mock</button>
    <span class="d-sep"></span>
    <button class="mini" data-host="focus" aria-pressed="${isFocused(r.url)}" title="Show only ${esc(host)}">${isFocused(r.url) ? "Unfocus" : "Focus"} host</button>
    <button class="mini" data-host="ssl-skip" title="Stop decrypting ${esc(host)}">SSL off</button>
    <button class="mini" data-host="block" title="Answer every call to ${esc(host)} with 403">Block</button>`;
}
function renderInspector() {
  const r = state.recent.find((x) => x.id === traffic.selected);
  for (const b of $("reqTabs").querySelectorAll("[data-req]")) b.setAttribute("aria-selected", String(b.dataset.req === traffic.req));
  for (const b of $("resTabs").querySelectorAll("[data-res]")) b.setAttribute("aria-selected", String(b.dataset.res === traffic.res));
  $("copyBodyBtn").hidden = true;
  if (!r) {
    $("inspectHead").innerHTML = `<span class="muted">Select a request to see it here. Arrow keys move through the list.</span>`;
    $("reqBody").innerHTML = "";
    $("resBody").innerHTML = "";
    return;
  }
  $("inspectHead").innerHTML = inspectorHead(r);
  const detail = traffic.detail;
  if (!detail) { $("reqBody").innerHTML = `<p class="d-empty">Loading…</p>`; $("resBody").innerHTML = ""; return; }
  if (detail.error) { $("reqBody").innerHTML = `<p class="d-empty">${esc(detail.error)}</p>`; $("resBody").innerHTML = ""; return; }
  $("reqBody").innerHTML = renderRequestPane(detail.request || {});
  $("resBody").innerHTML = renderResponsePane(detail.response);
  $("copyBodyBtn").hidden = !(detail.response && detail.response.body);
}

function ruleFromRequest(request, action) {
  const preset = { url_regex: `${escapeRegex(urlPath(request.url))}(\\?|$)`, methods: [request.method], action };
  return action === "breakpoint" ? { ...preset, pause_on: "response" } : preset;
}
async function repeatSelected() {
  if (!traffic.selected) return;
  $("repeatBtn").disabled = true;
  try {
    const { id } = await api("/api/replay", { id: traffic.selected });
    state.flash = { ...state.flash, traffic: id };
    toast("Sent again. The new call is at the top of the list");
  } catch (error) {
    toast(`Not repeated: ${error.message}`, { error: true });
  } finally {
    $("repeatBtn").disabled = !traffic.selected;
  }
}
async function saveSelectedAsMock(r) {
  const response = traffic.detail && traffic.detail.response;
  if (!response || !response.body) return toast("This response has no body to save", { error: true });
  const name = `${urlPath(r.url).split("/").filter(Boolean).pop() || "response"}_${response.status}.json`;
  try {
    const saved = await api("/api/mock", { name, content: prettyBody(response.body) });
    toast(`Saved as mocks/${saved.name}`);
    openEditor(null, { ...ruleFromRequest(r, "map_local"), local_file: saved.path, status_code: response.status });
  } catch (error) { toast(error.message, { error: true }); }
}

/* ---------- events ---------- */
/* ---------- find in session (bodies and headers) ---------- */
async function runBodySearch() {
  const text = $("trafficFilter").value.trim();
  if (!traffic.bodySearch || !text) { traffic.bodyMatches = new Set(); return renderTraffic(); }
  try { traffic.bodyMatches = new Set(await api(`/api/search?q=${encodeURIComponent(text)}`)); } catch (error) { traffic.bodyMatches = new Set(); }
  renderTraffic();
}
function scheduleBodySearch() {
  clearTimeout(traffic.searchTimer);
  traffic.searchTimer = setTimeout(runBodySearch, BODY_SEARCH_DELAY_MS);
}
$("bodySearchBtn").addEventListener("click", () => {
  traffic.bodySearch = !traffic.bodySearch;
  $("bodySearchBtn").setAttribute("aria-pressed", String(traffic.bodySearch));
  $("trafficFilter").placeholder = traffic.bodySearch ? "Find in URLs, headers and bodies" : "Filter  /";
  runBodySearch();
});

/* ---------- edit and repeat (Compose / Repeat Advanced) ---------- */
function openCompose(r) {
  const request = (traffic.detail && traffic.detail.request) || {};
  $("composeMethod").value = r.method;
  $("composeUrl").value = request.url || r.url;
  $("composeHeaders").value = headersToText(request.headers);
  $("composeBody").value = request.body || "";
  $("composeCount").value = "1";
  $("composeDlg").showModal();
  $("composeUrl").focus();
}
async function sendCompose() {
  const count = Number($("composeCount").value) || 1;
  const edits = { id: traffic.selected, method: $("composeMethod").value, url: $("composeUrl").value.trim(),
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
    toast(count > 1 ? `Sent ${count} times` : "Sent");
  } catch (error) {
    toast(`Not sent: ${error.message}`, { error: true });
  } finally {
    $("composeSend").disabled = false;
  }
}
function composeSelected() {
  const r = state.recent.find((x) => x.id === traffic.selected);
  if (!r) return toast("Select a request in Traffic first");
  return openCompose(r);
}
$("composeSend").addEventListener("click", sendCompose);
$("composeDlg").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); sendCompose(); }
});
$("harBtn").addEventListener("click", () => { $("harBtn").href = `/api/har?token=${encodeURIComponent(TOKEN)}`; });

$("trafficFilter").addEventListener("input", () => { renderTraffic(); if (traffic.bodySearch) scheduleBodySearch(); });
$("paneTraffic").querySelector(".filters").addEventListener("click", (event) => {
  const filter = event.target.closest("[data-filter]");
  if (!filter) return;
  setFilter(filter.dataset.filter);
  renderTraffic();
});
$("trafficList").addEventListener("click", (event) => {
  if (event.target.closest("[data-open-setup]")) return $("setup").showModal();
  const row = event.target.closest("tr[data-id]");
  if (row) selectFlow(row.dataset.id);
});
$("trafficList").addEventListener("dblclick", (event) => {
  const row = event.target.closest("tr[data-id]");
  const r = row && state.recent.find((x) => x.id === row.dataset.id);
  if (r) openEditor(null, ruleFromRequest(r, "map_local"));
});
$("tableWrap").addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); moveSelection(event.key === "ArrowDown" ? 1 : -1); }
});
$("reqTabs").addEventListener("click", (event) => {
  const b = event.target.closest("[data-req]");
  if (b) { traffic.req = b.dataset.req; renderInspector(); }
});
$("resTabs").addEventListener("click", (event) => {
  const b = event.target.closest("[data-res]");
  if (b) { traffic.res = b.dataset.res; renderInspector(); }
});
$("copyBodyBtn").addEventListener("click", () => {
  const body = traffic.detail && traffic.detail.response && traffic.detail.response.body;
  if (body) navigator.clipboard.writeText(body).then(() => toast("Body copied"), () => toast("Copy failed", { error: true }));
});
$("inspectHead").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  const r = state.recent.find((x) => x.id === traffic.selected);
  if (!button || !r) return;
  const act = button.dataset.act;
  if (act === "mock") return openEditor(null, ruleFromRequest(r, "map_local"));
  if (act === "rewrite") return openEditor(null, ruleFromRequest(r, "rewrite"));
  if (act === "break") return openEditor(null, ruleFromRequest(r, "breakpoint"));
  if (act === "save") return saveSelectedAsMock(r);
  if (act === "compose") return openCompose(r);
  const host = button.dataset.host;
  if (host === "focus") return toggleFocus(hostOf(r.url));
  if (host) return hostAction(host, hostOf(r.url));
});
$("repeatBtn").addEventListener("click", repeatSelected);
$("clearBtn").addEventListener("click", () => {
  traffic.clearedAt = Date.now() / 1000;
  selectFlow("");
  toast("Traffic list cleared");
});
$("pauseBtn").addEventListener("click", () => {
  state.livePaused = !state.livePaused;
  $("pauseBtn").setAttribute("aria-pressed", String(state.livePaused));
  $("pauseBtn").setAttribute("aria-label", state.livePaused ? "Resume live updates" : "Pause live updates");
  $("pauseBtn").innerHTML = `<svg class="i"><use href="#i-${state.livePaused ? "play" : "pause"}"/></svg>`;
  $("paneTraffic").classList.toggle("paused", state.livePaused);
});
