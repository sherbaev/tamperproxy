"use strict";
// One tool's settings window, like Charles' "Map Local Settings": an Enable checkbox, a table of locations
// with their own checkbox, and Add / Edit / Duplicate / Remove. Rows are this tool's rules from rules.json.

const TOOL_WINDOWS = {
  map_local: { title: "Map Local Settings", enable: "Enable Map Local", cols: ["Map From", "Map To"],
               help: "Matching requests are answered from a local file; the server is not called.",
               cells: (r) => [`${r.status_code || 200} · ${fileName(r.local_file) || "?"}`] },
  map_remote: { title: "Map Remote Settings", enable: "Enable Map Remote", cols: ["Map From", "Map To"],
                help: "Matching requests are sent to another host (path and query kept).",
                cells: (r) => [r.target || "?"] },
  rewrite: { title: "Rewrite Settings", enable: "Enable Rewrite", cols: ["Location", "Rules"],
             help: "Change the status, headers or body of the real response (or request headers).",
             cells: (r) => [describe(r)] },
  breakpoint: { title: "Breakpoint Settings", enable: "Enable Breakpoints", cols: ["Location", "Request", "Response"],
                help: "Matching requests pause so you can edit them, then continue or abort.",
                cells: (r) => [r.pause_on === "request" || r.pause_on === "both" ? "✓" : "",
                               (r.pause_on || "response") !== "request" ? "✓" : ""] },
  delay: { title: "Delay Settings", enable: "Enable Delay", cols: ["Location", "Delay"],
           help: "The real response, answered later. For every host at once use Proxy → Throttle Settings.",
           cells: (r) => [`${r.delay_ms || 0} ms`] },
};
const toolWin = { action: "", selected: "" };

// "https://api\.example\.com/v1/orders/[^/]+(\?|$)" → "https://api.example.com/v1/orders/*"
function friendlyLocation(regex) {
  return String(regex || "")
    .replace(/\(\\\?\|\$\)$/, "").replace(/\(:\\d\+\)\?/g, "").replace(/\[\^\/\]\+/g, "*")
    .replace(/^\^/, "").replace(/\\(.)/g, "$1");
}
function locationCell(rule) {
  const methods = (rule.methods || []).join(", ");
  const group = rule.group ? groupState(rule.group) : null;
  const label = group ? (group.case ? `${group.case} · ${group.label || group.name}` : group.name) : "";
  return `<span class="loc" title="${esc(rule.url_regex)}">${methods ? `<b>${esc(methods)}</b> ` : ""}${esc(friendlyLocation(rule.url_regex))}</span>`
    + (label ? `<span class="loc-group">${esc(label)}</span>` : "");
}
function toolRules() { return state.rules.filter((r) => (r.action || "map_local") === toolWin.action); }

function openToolWindow(action) {
  toolWin.action = action;
  toolWin.selected = "";
  openWindow("toolWin");
  renderToolWindow();
  $("toolTableWrap").focus();
}
function toolRow(rule, spec) {
  const on = rule.enabled !== false;
  const sel = rule.id === toolWin.selected;
  const cells = spec.cells(rule).map((c) => `<td class="${c === "✓" ? "tick" : "mono"}">${esc(c)}</td>`).join("");
  return `<tr data-tool-rule="${esc(rule.id)}" class="${sel ? "sel" : ""}${on ? "" : " off"}${isActive(rule) ? "" : " inactive"}" aria-selected="${sel}">
    <td class="c-on"><input type="checkbox" data-tool-toggle="${esc(rule.id)}" ${on ? "checked" : ""}
      aria-label="${on ? "Disable" : "Enable"} ${esc(friendlyLocation(rule.url_regex))}"></td>
    <td>${locationCell(rule)}</td>${cells}</tr>`;
}
function renderToolWindow() {
  if (!toolWin.action || $("toolWin").hidden) return;
  const spec = TOOL_WINDOWS[toolWin.action];
  const rules = toolRules();
  if (!rules.some((r) => r.id === toolWin.selected)) toolWin.selected = "";
  $("toolWinTitle").textContent = spec.title;
  $("toolEnableLabel").textContent = spec.enable;
  $("toolEnable").checked = !state.settings.tools_off.includes(toolWin.action);
  $("toolHelp").textContent = spec.help;
  $("toolHead").innerHTML = `<tr><th class="c-on"><span class="sr-only">On</span></th>${spec.cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>`;
  $("toolRows").innerHTML = rules.length ? rules.map((rule) => toolRow(rule, spec)).join("")
    : `<tr class="empty-row"><td colspan="${spec.cols.length + 1}"><p class="d-empty">No locations yet. Click <b>Add</b>,
        or right-click a request in the session → ${esc(TOOL_NAMES[toolWin.action] || "")}.</p></td></tr>`;
  const index = rules.findIndex((r) => r.id === toolWin.selected);
  for (const id of ["toolEdit", "toolDup", "toolRemove"]) $(id).disabled = index < 0;
  const sameGroup = (other) => other && (other.group || "") === (rules[index].group || "");
  $("toolUp").disabled = index <= 0 || !sameGroup(rules[index - 1]);
  $("toolDown").disabled = index < 0 || !sameGroup(rules[index + 1]);
}

function selectToolRule(id) { toolWin.selected = id; renderToolWindow(); }
function removeToolRule(id) {
  const before = currentConfig();
  return saveConfig((c) => withRules(c, c.rules.filter((r) => r.id !== id)), "Location removed", before);
}
function duplicateToolRule(id) {
  return saveConfig((c) => {
    const at = c.rules.findIndex((r) => r.id === id);
    const copyRule = { ...c.rules[at], id: undefined, enabled: false };
    return withRules(c, [...c.rules.slice(0, at + 1), copyRule, ...c.rules.slice(at + 1)]);
  }, "Duplicated (unticked)");
}
// Up / Down move among this tool's rows: swap with the neighbouring rule of the same tool.
function moveToolRule(id, step) {
  const rules = toolRules();
  const at = rules.findIndex((r) => r.id === id);
  const other = rules[at + step];
  if (!other) return undefined;
  if ((other.group || "") !== (rules[at].group || "")) return toast("That row is in another group or scenario: move it in QA Cases & Rules");
  return saveConfig((c) => {
    const a = c.rules.findIndex((r) => r.id === id);
    const b = c.rules.findIndex((r) => r.id === other.id);
    return withRules(c, c.rules.map((r, i) => (i === a ? c.rules[b] : i === b ? c.rules[a] : r)));
  });
}
function toggleSelectedToolRule() {
  const box = $("toolRows").querySelector(`[data-tool-toggle="${CSS.escape(toolWin.selected)}"]`);
  if (box) box.click();
}

$("toolEnable").addEventListener("change", () => toggleTool(toolWin.action));
$("toolAdd").addEventListener("click", () => openEditor(null, { action: toolWin.action, group: defaultGroup() }));
$("toolEdit").addEventListener("click", () => toolWin.selected && openEditor(toolWin.selected));
$("toolDup").addEventListener("click", () => toolWin.selected && duplicateToolRule(toolWin.selected));
$("toolRemove").addEventListener("click", () => toolWin.selected && removeToolRule(toolWin.selected));
$("toolUp").addEventListener("click", () => toolWin.selected && moveToolRule(toolWin.selected, -1));
$("toolDown").addEventListener("click", () => toolWin.selected && moveToolRule(toolWin.selected, 1));
$("toolRows").addEventListener("change", (event) => {
  const id = event.target.dataset.toolToggle;
  if (id === undefined) return;
  const on = event.target.checked;
  saveConfig((c) => mapRule(c, id, (r) => ({ ...r, enabled: on })), on ? "Location on" : "Location off");
});
$("toolRows").addEventListener("click", (event) => {
  const row = event.target.closest("[data-tool-rule]");
  if (row && !event.target.matches("input")) selectToolRule(row.dataset.toolRule);
});
$("toolRows").addEventListener("dblclick", (event) => {
  const row = event.target.closest("[data-tool-rule]");
  if (row && !event.target.matches("input")) openEditor(row.dataset.toolRule);
});
$("toolTableWrap").addEventListener("keydown", (event) => {
  if (event.target.matches("input")) return;
  const rules = toolRules();
  const at = rules.findIndex((r) => r.id === toolWin.selected);
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const next = rules[Math.max(0, Math.min(rules.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))];
    if (next) selectToolRule(next.id);
    return;
  }
  if (!toolWin.selected) return;
  if (event.key === "Enter") { event.preventDefault(); openEditor(toolWin.selected); }
  if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); removeToolRule(toolWin.selected); }
  if (event.key === " ") { event.preventDefault(); toggleSelectedToolRule(); }
});
