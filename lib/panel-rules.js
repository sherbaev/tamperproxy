"use strict";
// Rules list and rule editor (Map Local / Rewrite / Delay / Breakpoint).

function describe(rule) {
  const delay = rule.delay_ms ? ` · +${rule.delay_ms} ms` : "";
  const action = rule.action || "map_local";
  if (action === "map_local") return `${rule.status_code || 200} · ${fileName(rule.local_file)}${delay}`;
  if (action === "breakpoint") return `pause on ${rule.pause_on || "response"}`;
  if (action === "map_remote") return `→ ${rule.target || "?"}${delay}`;
  if (action === "rewrite") {
    const rw = rule.rewrite || {};
    const parts = [];
    if (rw.status_code) parts.push(`status → ${rw.status_code}`);
    const requestHeaders = Object.keys(rw.request_headers || {}).length;
    if (requestHeaders) parts.push(`${requestHeaders} request header${requestHeaders > 1 ? "s" : ""}`);
    const headers = Object.keys(rw.headers || {}).length;
    if (headers) parts.push(`${headers} response header${headers > 1 ? "s" : ""}`);
    const replaces = (rw.body_replace || []).length;
    if (replaces) parts.push(`${replaces} body replace${replaces > 1 ? "s" : ""}`);
    return (parts.join(", ") || "no change") + delay;
  }
  return `real response${delay}`;
}

function isActive(rule) {
  const group = rule.group ? groupState(rule.group) : null;
  return rule.enabled !== false && (!group || group.enabled);
}

function ruleRow(rule, first, last) {
  const action = rule.action || "map_local";
  const on = rule.enabled !== false;
  const groupOff = on && !isActive(rule);
  const name = rule.note || rule.url_regex;
  const flash = state.flash.rules.includes(rule.id) ? " flash" : "";
  return `<li class="rule ${on ? "" : "off"}${groupOff ? " group-off" : ""}${rule.group ? " in-group" : ""}${flash}" data-rule="${esc(rule.id)}">
      <label class="switch"><input type="checkbox" role="switch" data-toggle="${esc(rule.id)}" ${on ? "checked" : ""}
        aria-label="${esc(on ? "Disable" : "Enable")} rule: ${esc(name)}"><span></span></label>
      <div class="rule-main">
        <div class="rule-line"><span class="method">${esc((rule.methods || []).join(",") || "ANY")}</span>
          <span class="rule-regex">${esc(rule.url_regex)}</span></div>
        <div class="rule-meta"><span class="badge b-${esc(action)}">${esc(actionLabel(action))}</span>
          <span class="mono">${esc(describe(rule))}</span>${rule.note ? `<span>${esc(rule.note)}</span>` : ""}
          ${groupOff ? `<span class="faint">${(groupState(rule.group) || {}).case ? "scenario is off" : "group is off"}</span>` : ""}
          ${state.settings.tools_off.includes(action) ? `<span class="faint">${esc(TOOL_NAMES[action])} is off</span>` : ""}</div>
      </div>
      <div class="rule-actions">
        <button class="icon-btn" data-move="${esc(rule.id)}:-1" ${first ? "disabled" : ""} aria-label="Move up: ${esc(name)}" title="Move up">${icon("up")}</button>
        <button class="icon-btn" data-move="${esc(rule.id)}:1" ${last ? "disabled" : ""} aria-label="Move down: ${esc(name)}" title="Move down">${icon("down")}</button>
        <button class="icon-btn" data-edit="${esc(rule.id)}" aria-label="Edit: ${esc(name)}" title="Edit">${icon("edit")}</button>
        <button class="icon-btn" data-dup="${esc(rule.id)}" aria-label="Duplicate: ${esc(name)}" title="Duplicate (disabled copy)">${icon("copy")}</button>
        <button class="icon-btn danger" data-del="${esc(rule.id)}" aria-label="Delete: ${esc(name)}" title="Delete">${icon("trash")}</button>
      </div></li>`;
}

function renderActionRules() {
  const matching = state.rules.filter((r) => (r.action || "map_local") === state.ruleAction);
  $("rulesTitle").textContent = `${actionLabel(state.ruleAction)} rules`;
  $("rulesFilterNote").hidden = false;
  $("rulesFilterNote").textContent = String(matching.length);
  $("rulesList").innerHTML = matching.length
    ? matching.map((rule, i) => ruleRow(rule, i === 0, i === matching.length - 1)).join("")
    : `<li class="empty">${icon("rules")}<strong>No ${esc(actionLabel(state.ruleAction))} rules</strong>
        <span>Pick <b>All rules</b> in the sidebar to see every rule.</span></li>`;
}

function renderRules() {
  const active = state.rules.filter(isActive).length;
  $("rulesCount").textContent = `${active}/${state.rules.length}`;
  if (typeof renderSidebarLists === "function") renderSidebarLists();
  if (typeof renderToolWindow === "function") renderToolWindow();
  if (typeof renderToolbar === "function") renderToolbar();
  if (state.ruleAction) { renderCases(); return renderActionRules(); }
  $("rulesTitle").textContent = "All rules";
  $("rulesFilterNote").hidden = true;
  $("groupOptions").innerHTML = state.groups.map((g) => `<option value="${esc(g.name)}">`).join("");
  if (!state.rules.length && !state.groups.length) {
    renderCases();
    $("rulesList").innerHTML = `<li class="empty">${icon("rules")}<strong>No rules yet</strong>
      <span>Add one, pick an endpoint in <b>Endpoints</b>, or click <b>Mock</b> on a request.
        Put the rules of one test state into a <b>group</b> to switch them together.</span>
      <button class="btn primary" data-empty-add>${icon("plus")}New rule</button></li>`;
    return;
  }
  renderCases();
  const all = ruleSections();
  $("rulesList").innerHTML = all.map((section, at) => {
    const header = section.group ? groupHeader(section.group, at === 0, at === all.length - 1)
      : (state.groups.length ? `<li class="group-head plain"><span class="group-name muted">Not in a group</span></li>` : "");
    if (section.group && isCollapsed(section.group.name)) return header;
    const rows = section.rules.map((rule, i) => ruleRow(rule, i === 0, i === section.rules.length - 1)).join("");
    const empty = section.group && !section.rules.length
      ? `<li class="group-empty muted">No rules in this group yet. <button class="link-btn" data-group-add="${esc(section.group.name)}">Add one</button> or pick this group when you edit a rule.</li>` : "";
    return header + rows + empty;
  }).join("");
}

/* ---------- saving ---------- */
function currentConfig() { return { cases: state.cases, groups: state.groups, rules: state.rules }; }
function applyConfig(data) {
  state.rules = data.rules;
  state.groups = data.groups;
  state.cases = data.cases || [];
  state.version = data.version;
  $("errorBanner").hidden = true;
  renderRules();
  renderTraffic();
}
async function refreshConfig() { applyRulesState(await api("/api/state")); }

// `change(config)` returns the next {groups, rules}. When someone else (another tab, the agent, a
// hand edit) saved in between, the server refuses the stale version: re-read, re-apply, save once more.
async function saveConfig(change, message, undoConfig) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const data = await api("/api/rules", { ...change(currentConfig()), version: state.version });
      applyConfig(data);
      if (message) toast(message, undoConfig ? { action: { label: "Undo", run: () => saveConfig(() => undoConfig, "Restored") } } : {});
      return true;
    } catch (error) {
      if (error.status === 409 && attempt === 0) { await refreshConfig(); continue; }
      toast(`Not saved: ${error.message}`, { error: true });
      return false;
    }
  }
  return false;
}
function withRules(config, rules) { return { ...config, rules }; }
function mapRule(config, id, update) { return withRules(config, config.rules.map((r) => r.id === id ? update(r) : r)); }

function moveRule(config, id, step) {
  const rules = [...config.rules];
  const from = rules.findIndex((r) => r.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= rules.length || (rules[to].group || "") !== (rules[from].group || "")) return config;
  [rules[from], rules[to]] = [rules[to], rules[from]];
  return withRules(config, rules);
}

function onRuleChange(event) {
  const id = event.target.dataset.toggle;
  if (id !== undefined) {
    const on = event.target.checked;
    return saveConfig((c) => mapRule(c, id, (r) => ({ ...r, enabled: on })), on ? "Rule enabled" : "Rule disabled");
  }
  const group = event.target.dataset.groupToggle;
  if (group !== undefined) {
    const on = event.target.checked;
    return saveConfig((c) => groupOps.setEnabled(c, group, on), `Group “${group}” ${on ? "on" : "off"}`);
  }
}
function onRuleClick(event) {
  const button = event.target.closest("button");
  if (!button) return;
  const data = button.dataset;
  if (data.emptyAdd !== undefined) return openEditor(null);
  if (handleGroupClick(data)) return;
  if (data.edit !== undefined) return openEditor(data.edit);
  if (data.dup !== undefined) {
    return saveConfig((c) => {
      const at = c.rules.findIndex((r) => r.id === data.dup);
      const copyRule = { ...c.rules[at], id: undefined, enabled: false };
      return withRules(c, [...c.rules.slice(0, at + 1), copyRule, ...c.rules.slice(at + 1)]);
    }, "Duplicated (disabled)");
  }
  if (data.del !== undefined) {
    const before = currentConfig();
    return saveConfig((c) => withRules(c, c.rules.filter((r) => r.id !== data.del)), "Rule deleted", before);
  }
  if (data.move !== undefined) {
    const [id, step] = data.move.split(":");
    return saveConfig((c) => moveRule(c, id, Number(step)));
  }
}
// The same rule rows appear in All rules and in a case's tamper list.
for (const list of ["rulesList", "tamperList"]) {
  $(list).addEventListener("change", onRuleChange);
  $(list).addEventListener("click", onRuleClick);
}
$("addBtn").addEventListener("click", () => openEditor(null));

/* ---------- editor ---------- */
function setAction(action) {
  state.action = action;
  setPressed($("actionChoice"), "action", action);
  $("mapLocalBox").hidden = action !== "map_local";
  $("rewriteBox").hidden = action !== "rewrite";
  $("mapRemoteBox").hidden = action !== "map_remote";
  $("breakpointBox").hidden = action !== "breakpoint";
  $("timingBox").hidden = action === "breakpoint";
  $("timingNum").textContent = action === "delay" ? "3" : "4";
}
function setSource(source) {
  state.source = source;
  for (const button of $("sourceTabs").querySelectorAll("button")) button.setAttribute("aria-selected", String(button.dataset.source === source));
  $("stockBox").hidden = source !== "stock";
  $("fileBox").hidden = source !== "file";
  $("pasteBox").hidden = source !== "paste";
  $("selectedLine").hidden = source === "paste";
  if (source === "paste") $("filePreview").hidden = true;
  if (source === "file") refreshFiles();
}
async function selectFile(path, setStatus) {
  state.localFile = path;
  $("selectedFile").textContent = path ? fileName(path) : "none";
  renderStock();
  if (setStatus) $("statusInput").value = statusFromName(path);
  if (!path) { $("filePreview").hidden = true; return; }
  try {
    const data = await api(`/api/file?path=${encodeURIComponent(path)}`);
    $("filePreview").textContent = data.content || "(empty body)";
  } catch (error) {
    $("filePreview").textContent = `Cannot preview: ${error.message}`;
  }
  $("filePreview").hidden = false;
}
function stockLabel(file) { return file.name.replace(/\.json$/, "").replace(/^\d{3}_?/, "").replace(/_/g, " ") || "body"; }
function renderStock() {
  $("stockList").innerHTML = state.stock.map((file) =>
    `<button data-path="${esc(file.path)}" aria-pressed="${file.path === state.localFile}"><b>${esc(statusFromName(file.name))}</b>${esc(stockLabel(file))}</button>`
  ).join("") || `<span class="muted">No files in responses/</span>`;
}
$("stockList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-path]");
  if (button) selectFile(button.dataset.path, true);
});
function renderFileResults(files) {
  $("fileResults").innerHTML = files.map((f) => {
    const size = f.size != null ? ` · ${Math.ceil(f.size / 1024)} KB` : "";
    return `<button data-path="${esc(f.path)}" aria-pressed="${f.path === state.localFile}"><span>${esc(f.name)}</span><small>${esc(f.root)}${size}</small></button>`;
  }).join("") || `<p class="help" style="padding:8px 10px;margin:0">Nothing found. Start <span class="mono">proxy.sh --library &lt;your tamper folder&gt;</span> to search it here.</p>`;
}
async function searchFiles() {
  try {
    renderFileResults(await api(`/api/files?q=${encodeURIComponent($("fileSearch").value)}`));
  } catch (error) { toast(error.message, { error: true }); }
}
// state.presetFiles: the tamper files of one endpoint (from the Endpoints tab), shown until the user types.
function refreshFiles() { return state.presetFiles ? renderFileResults(state.presetFiles) : searchFiles(); }
let searchTimer;
$("fileSearch").addEventListener("input", () => {
  state.presetFiles = null;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchFiles, 200);
});
$("fileResults").addEventListener("click", (event) => {
  const row = event.target.closest("[data-path]");
  if (row) { selectFile(row.dataset.path, false); refreshFiles(); }
});
$("actionChoice").addEventListener("click", (event) => { const b = event.target.closest("[data-action]"); if (b) setAction(b.dataset.action); });
$("sourceTabs").addEventListener("click", (event) => { const b = event.target.closest("[data-source]"); if (b) setSource(b.dataset.source); });
$("pauseOn").addEventListener("click", (event) => {
  const b = event.target.closest("[data-pause]");
  if (!b) return;
  state.pauseOn = b.dataset.pause;
  setPressed($("pauseOn"), "pause", state.pauseOn);
});

function validateRegex() {
  const value = $("regexInput").value.trim();
  const error = $("regexError");
  const matches = $("regexMatches");
  error.hidden = true;
  $("regexInput").removeAttribute("aria-invalid");
  matches.innerHTML = "";
  if (!value) return true;
  let pattern;
  try {
    pattern = new RegExp(value);
  } catch (exc) {
    error.innerHTML = `${icon("alert")}<span>${esc(exc.message.split(": ").pop())}</span>`;
    error.hidden = false;
    $("regexInput").setAttribute("aria-invalid", "true");
    return false;
  }
  const method = $("methodSel").value;
  const hits = [...new Set(state.recent.filter((r) => (!method || r.method === method) && pattern.test(r.url)).map((r) => r.url))];
  matches.innerHTML = hits.length
    ? `<span class="ok">Matches ${hits.length} recent request${hits.length > 1 ? "s" : ""}</span><ul>${hits.slice(0, 3).map((u) => `<li>${esc(u)}</li>`).join("")}</ul>`
    : `<span class="none">No recent request matches yet</span>`;
  return true;
}
$("regexInput").addEventListener("input", validateRegex);
$("methodSel").addEventListener("change", validateRegex);

function renderReplaces() {
  $("rwReplaces").innerHTML = state.replaces.map((r, i) => `<div class="rep">
    <input data-rep="${i}" data-key="find" placeholder="find" aria-label="Find text ${i + 1}" value="${esc(r.find)}">
    <input data-rep="${i}" data-key="replace" placeholder="replace with" aria-label="Replace with ${i + 1}" value="${esc(r.replace)}">
    <button class="icon-btn danger" data-rep-del="${i}" aria-label="Remove replace ${i + 1}">${icon("x")}</button></div>`).join("");
}
$("rwReplaces").addEventListener("input", (event) => {
  const { rep, key } = event.target.dataset;
  if (rep === undefined) return;
  state.replaces = state.replaces.map((r, i) => i === Number(rep) ? { ...r, [key]: event.target.value } : r);
});
$("rwReplaces").addEventListener("click", (event) => {
  const button = event.target.closest("[data-rep-del]");
  if (!button) return;
  state.replaces = state.replaces.filter((_, i) => i !== Number(button.dataset.repDel));
  renderReplaces();
});
$("addReplace").addEventListener("click", () => { state.replaces = [...state.replaces, { find: "", replace: "" }]; renderReplaces(); });

$("endpointInput").addEventListener("change", () => {
  const typed = $("endpointInput").value.trim();
  const match = /^(GET|POST|PUT|PATCH|DELETE)\s+(\S+)/.exec(typed);
  if (match) {
    $("methodSel").value = match[1];
    $("regexInput").value = pathToRegex(match[2]);
  } else if (typed) {
    $("regexInput").value = escapeRegex(typed);
  }
  validateRegex();
});

function rewriteHeadersToText(headers) { return Object.entries(headers || {}).map(([k, v]) => `${k}: ${v ?? ""}`).join("\n"); }
function textToRewriteHeaders(text) {
  return Object.fromEntries(textToPairs(text).map(([name, value]) => [name, value === "" ? null : value]));
}

// id: the rule to edit, or null for a new one. options.files: open Map Local on the "Tamper file" tab
// showing just these files (an endpoint's tampers).
function openEditor(id, preset, options = {}) {
  const existing = id !== null ? state.rules.find((r) => r.id === id) : null;
  const rule = existing || { action: "map_local", status_code: 200, ...preset };
  state.editing = existing ? id : null;
  $("editorTitle").textContent = existing ? "Edit rule" : "New rule";
  $("endpointInput").value = "";
  $("methodSel").value = (rule.methods || [])[0] || "";
  $("regexInput").value = rule.url_regex || "";
  $("noteInput").value = rule.note || "";
  $("groupInput").value = rule.group || (existing ? "" : defaultGroup());
  $("statusInput").value = rule.status_code || 200;
  $("ctypeInput").value = rule.content_type || "application/json";
  $("delayInput").value = rule.delay_ms || 0;
  $("remoteTarget").value = rule.target || "";
  const rw = rule.rewrite || {};
  $("rwStatus").value = rw.status_code || "";
  $("rwHeaders").value = rewriteHeadersToText(rw.headers);
  $("rwReqHeaders").value = rewriteHeadersToText(rw.request_headers);
  state.replaces = (rw.body_replace || []).map((r) => ({ ...r }));
  renderReplaces();
  state.pauseOn = rule.pause_on || "response";
  setPressed($("pauseOn"), "pause", state.pauseOn);
  $("pasteName").value = "";
  $("pasteBody").value = "";
  setAction(rule.action || "map_local");
  state.presetFiles = options.files || null;
  $("fileSearch").value = "";
  $("fileSearch").placeholder = state.presetFiles
    ? `${state.presetFiles.length} tamper files for this endpoint. Type to search all files`
    : "Words in the file name, e.g. orders empty";
  const isStock = !rule.local_file || state.stock.some((f) => f.path === rule.local_file);
  setSource(state.presetFiles ? "file" : (isStock ? "stock" : "file"));
  selectFile(rule.local_file || "", false);
  validateRegex();
  $("editor").showModal();
  (rule.url_regex ? $("noteInput") : $("endpointInput")).focus();
}

async function mapLocalFile() {
  if (state.source !== "paste") return state.localFile;
  if (!$("pasteBody").value.trim()) throw new Error("Paste a body first");
  const saved = await api("/api/mock", { name: $("pasteName").value || "mock.json", content: $("pasteBody").value });
  return saved.path;
}
async function buildRule() {
  const base = (state.editing !== null && state.rules.find((r) => r.id === state.editing)) || { enabled: true };
  const method = $("methodSel").value;
  const { rewrite, local_file, status_code, content_type, pause_on, target, group: _oldGroup, ...rest } = {
    ...base, url_regex: $("regexInput").value.trim(), methods: method ? [method] : [],
    note: $("noteInput").value.trim(), action: state.action, delay_ms: Number($("delayInput").value) || 0,
  };
  const group = $("groupInput").value.trim();
  const common = group ? { ...rest, group } : rest;
  if (!common.url_regex) { $("regexInput").focus(); throw new Error("URL regex is empty"); }
  if (!validateRegex()) { $("regexInput").focus(); throw new Error("Fix the URL regex first"); }
  if (state.action === "map_local") {
    const file = await mapLocalFile();
    if (!file) throw new Error("Pick a response body");
    return { ...common, local_file: file, status_code: Number($("statusInput").value) || 200,
             content_type: $("ctypeInput").value.trim() || "application/json" };
  }
  if (state.action === "rewrite") {
    const status = $("rwStatus").value;
    return { ...common, rewrite: { status_code: status ? Number(status) : null,
                                   request_headers: textToRewriteHeaders($("rwReqHeaders").value),
                                   headers: textToRewriteHeaders($("rwHeaders").value),
                                   body_replace: state.replaces.filter((r) => r.find) } };
  }
  if (state.action === "breakpoint") return { ...common, delay_ms: 0, pause_on: state.pauseOn };
  if (state.action === "map_remote") {
    const remote = $("remoteTarget").value.trim();
    if (!/^https?:\/\/[^/\s]+/.test(remote)) { $("remoteTarget").focus(); throw new Error("Target must look like https://staging.example.com"); }
    return { ...common, target: remote };
  }
  return common;
}
// A new rule goes to the top of its group (or of the list): first match wins, so new rules win.
function insertRule(config, rule) {
  const at = rule.group ? config.rules.findIndex((r) => r.group === rule.group) : 0;
  const index = at < 0 ? config.rules.length : at;
  return withRules(config, [...config.rules.slice(0, index), rule, ...config.rules.slice(index)]);
}
async function saveEditor() {
  try {
    const rule = await buildRule();
    const editing = state.editing;
    const change = editing !== null ? (c) => mapRule(c, editing, () => rule) : (c) => insertRule(c, rule);
    if (await saveConfig(change, editing !== null ? "Rule updated" : "Rule added")) $("editor").close();
  } catch (error) { toast(error.message, { error: true }); }
}
$("saveBtn").addEventListener("click", saveEditor);
$("editor").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); saveEditor(); }
});
