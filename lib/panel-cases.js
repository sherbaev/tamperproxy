"use strict";
// QA cases: a searchable case tree, the selected case's scenarios, and the tampers of the scenario on
// view. Looking at a scenario changes nothing; its switch puts the app in that state (on) or back to the
// real backend (off). Only one scenario of all cases is on at a time. The case logic runs on the server (/api/op -> groups.py, shared with the MCP server).

const ALL_RULES = "__all__";
const casesView = { scenario: {}, open: {} };  // case id -> scenario name on view / folder open or closed

function caseScenarios(caseId) { return state.groups.filter((g) => g.case === caseId); }
function activeScenario() {
  const group = state.groups.find((g) => g.case && g.enabled);
  return group ? { case: group.case, label: group.label || group.name, name: group.name } : null;
}
function tampersOf(name) { return state.rules.filter((r) => r.group === name); }
function selectedCase() { return state.cases.find((c) => c.id === state.view) || null; }
function plural(count, word) { return `${count} ${word}${count === 1 ? "" : "s"}`; }

function chooseInitialView() {
  const remembered = stored("tamper-view", "");
  const active = activeScenario();
  if (remembered === ALL_RULES || state.cases.some((c) => c.id === remembered)) return remembered;
  if (active) return active.case;
  return state.cases.length ? state.cases[0].id : ALL_RULES;
}
function chooseView(view) {
  state.view = view;
  store("tamper-view", view);
  renderCases();
}

/* ---------- run a case operation on the server ---------- */
async function runOp(op, args, message, undoConfig) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      applyConfig(await api("/api/op", { op, args, version: state.version }));
      if (message) toast(message, undoConfig ? { action: { label: "Undo", run: () => saveConfig(() => undoConfig, "Restored") } } : {});
      return true;
    } catch (error) {
      if (error.status === 409 && attempt === 0) { await refreshConfig(); continue; }
      toast(error.message, { error: true });
      return false;
    }
  }
  return false;
}

/* ---------- rendering ---------- */
function renderTesting() {
  const active = activeScenario();
  $("testingChip").classList.toggle("on", Boolean(active));
  $("testingChip").innerHTML = active
    ? `<span class="dot" aria-hidden="true"></span><span>Now testing <b class="mono">${esc(active.case)}</b> · ${esc(active.label)}</span>
       <button class="btn small subtle" data-cases-off aria-label="Turn off ${esc(active.case)} ${esc(active.label)}">Turn off</button>`
    : `<span class="dot" aria-hidden="true"></span><span>No case on · real backend</span>`;
}

function scenarioSwitch(item, group, extraClass) {
  const label = group.label || group.name;
  return `<label class="switch ${extraClass}" title="${group.enabled ? "Turn off" : "Turn on"} ${esc(label)}">
    <input type="checkbox" role="switch" data-switch-case="${esc(item.id)}" data-switch-scn="${esc(label)}" ${group.enabled ? "checked" : ""}
      aria-label="${esc(label)}: ${group.enabled ? "on, the app is in this state" : "off"}"><span></span></label>`;
}
function switchScenario(caseId, label, on) {
  if (on) return runOp("activate_scenario", { case: caseId, scenario: label }, `Now testing ${caseId} · ${label}`);
  return runOp("deactivate_cases", {}, `${caseId} · ${label} off: the app talks to the real backend`);
}
function viewScenario(caseId, groupName) {
  casesView.scenario[caseId] = groupName;
  state.ruleAction = "";
  if (state.view !== caseId) chooseView(caseId);
  showTab("rules");
  renderCases();
}

// Sidebar tree: each case is a folder; its scenarios are rows. Click a row to see its tampers; its switch turns it on.
function isCaseOpen(caseId) {
  if (casesView.open[caseId] !== undefined) return casesView.open[caseId];
  const active = activeScenario();
  return state.view === caseId || Boolean(active && active.case === caseId);
}
function setCaseOpen(caseId, open) {
  casesView.open = { ...casesView.open, [caseId]: open };
  store("tamper-open-cases", JSON.stringify(casesView.open));
  renderCaseList();
}
function scenarioRow(item, group) {
  const label = group.label || group.name;
  const viewing = state.view === item.id && casesView.scenario[item.id] === group.name && !$("paneRules").hidden;
  return `<li class="scn-item${group.enabled ? " on" : ""}${viewing ? " viewing" : ""}">
    <button class="scn-row" data-view-case="${esc(item.id)}" data-view-group="${esc(group.name)}" aria-current="${viewing}"
      title="${esc(group.note ? `${group.note} · show its tampers` : "Show its tampers")}">
      <span class="scn-dot" aria-hidden="true"></span><span class="sb-label">${esc(label)}</span>
      <span class="sb-n">${tampersOf(group.name).length}</span></button>
    ${scenarioSwitch(item, group, "mini-switch")}</li>`;
}
function caseRow(item, active) {
  const selected = state.view === item.id;
  const on = active && active.case === item.id;
  const open = isCaseOpen(item.id);
  const scenarios = caseScenarios(item.id);
  const name = esc(item.title || "Untitled case");
  const children = open ? `<ul class="tree-children" aria-label="Scenarios of ${esc(item.id)}">
      ${scenarios.map((g) => scenarioRow(item, g)).join("")}
      <li><button class="scn-row add" data-add-scn-for="${esc(item.id)}">${icon("plus")}<span class="sb-label">Add scenario</span></button></li>
    </ul>` : "";
  return `<li class="tree-case">
    <div class="case-row${selected ? " sel" : ""}">
      <button class="tri" data-toggle-case="${esc(item.id)}" aria-expanded="${open}" aria-label="${open ? "Collapse" : "Expand"} ${esc(item.id)}">${open ? "▾" : "▸"}</button>
      <button class="case-open" data-view="${esc(item.id)}" aria-current="${selected}" title="${esc(item.id)} · ${name}">
        ${icon("case")}<span class="case-num">${esc(item.id)}</span><span class="sb-label">${name}</span>
        ${on ? `<span class="on-dot" aria-label="a scenario is on"></span>` : `<span class="sb-n">${scenarios.length}</span>`}</button>
    </div>${children}</li>`;
}

function renderCaseList() {
  const text = $("caseFilter").value.trim().toLowerCase();
  const active = activeScenario();
  const shown = state.cases.filter((c) => !text || `${c.id} ${c.title || ""}`.toLowerCase().includes(text));
  $("casesCount").textContent = String(state.cases.length);
  const allRow = "";  // "All rules" lives in the sidebar's Tools section
  let rows = shown.map((c) => caseRow(c, active)).join("");
  if (!state.cases.length) {
    rows = `<li class="case-empty">${icon("case")}<strong>No cases yet</strong>
      <span>Click <b>New case</b> and type the case number from your test plan. Then add one scenario per state to check.</span></li>`;
  } else if (!shown.length) {
    rows = `<li class="case-empty"><span>No case matches “${esc(text)}”.</span></li>`;
  }
  $("caseList").innerHTML = allRow + rows;
}

function viewedScenario(item, scenarios, active) {
  const remembered = casesView.scenario[item.id];
  if (scenarios.some((g) => g.name === remembered)) return remembered;
  if (active && active.case === item.id) return active.name;
  return scenarios.length ? scenarios[0].name : null;
}

function scenarioCard(group, viewing) {
  const on = group.enabled;
  const label = group.label || group.name;
  const tampers = tampersOf(group.name);
  const flash = state.flash.groups.includes(group.name) ? " flash" : "";
  const preview = tampers.slice(0, 2).map((r) => `<li class="mono">${esc((r.methods || []).join(",") || "ANY")} ${esc(r.url_regex)}</li>`).join("");
  return `<div class="scn-card${on ? " on" : ""}${viewing === group.name ? " viewing" : ""}${flash}">
    <div class="scn-top">
      <button class="scn-pick" data-view-scn="${esc(group.name)}" title="Show its tampers">
        <span class="scn-label">${esc(label)}</span>${on ? `<span class="badge b-map_local">On</span>` : ""}</button>
      ${scenarioSwitch(selectedCase(), group, "")}
    </div>
    ${group.note ? `<p class="scn-note">${esc(group.note)}</p>` : ""}
    ${preview ? `<ul class="scn-preview">${preview}${tampers.length > 2 ? `<li class="muted">+${tampers.length - 2} more</li>` : ""}</ul>`
              : `<p class="scn-note faint">No tampers yet</p>`}
    <div class="scn-actions">
      <button class="btn small subtle" data-view-scn="${esc(group.name)}" aria-pressed="${viewing === group.name}">${esc(plural(tampers.length, "tamper"))}</button>
      <span class="spacer"></span>
      <button class="icon-btn" data-rename-scn="${esc(label)}" aria-label="Rename scenario ${esc(label)}" title="Rename">${icon("edit")}</button>
      <button class="icon-btn danger" data-del-scn="${esc(label)}" aria-label="Delete scenario ${esc(label)}" title="Delete with its tampers">${icon("trash")}</button>
    </div></div>`;
}

function renderTampers(viewing) {
  const group = viewing ? groupState(viewing) : null;
  $("addTamperBtn").disabled = !group;
  $("tamperTitle").textContent = group ? `Tampers in “${group.label || group.name}”` : "Tampers";
  if (!group) {
    $("tamperList").innerHTML = `<li class="case-empty"><span>Add a scenario first, then its tampers.</span></li>`;
    return;
  }
  const tampers = tampersOf(group.name);
  $("tamperList").innerHTML = tampers.length
    ? tampers.map((rule, i) => ruleRow(rule, i === 0, i === tampers.length - 1)).join("")
    : `<li class="case-empty"><span>No tampers in this scenario. Click <b>Add tamper</b>, or <b>Mock</b> a request in Traffic:
        new rules go into the scenario you have open here.</span></li>`;
}

function renderCaseView() {
  const item = selectedCase();
  $("casePanel").hidden = !item;
  $("rulesPanel").hidden = Boolean(item);
  if (!item) return;
  const scenarios = caseScenarios(item.id);
  const active = activeScenario();
  const viewing = viewedScenario(item, scenarios, active);
  $("caseNum").textContent = item.id;
  $("caseTitle").textContent = item.title || "Untitled case";
  $("caseLink").hidden = !item.link;
  if (item.link) $("caseLink").href = item.link;
  $("caseOff").hidden = !(active && active.case === item.id);
  const add = `<button class="scn-add" data-add-scn>${icon("plus")}<span>Add scenario</span>
    <small>${scenarios.length ? "another state to check" : "one per state to check, e.g. Empty list"}</small></button>`;
  $("scenarioGrid").innerHTML = scenarios.map((g) => scenarioCard(g, viewing)).join("") + add;
  renderTampers(viewing);
}

function renderCases() {
  renderTesting();
  renderCaseList();
  renderCaseView();
  if (typeof renderCaseFilter === "function") renderCaseFilter();
}

// Rules created while a case is open go into the scenario on view.
function defaultGroup() {
  const item = selectedCase();
  if (!item || $("casePanel").hidden) return "";
  return viewedScenario(item, caseScenarios(item.id), activeScenario()) || "";
}

/* ---------- actions ---------- */
function turnOffCases() { return runOp("deactivate_cases", {}, "All cases off: the app talks to the real backend"); }
$("testingChip").addEventListener("click", (event) => { if (event.target.closest("[data-cases-off]")) turnOffCases(); });
$("caseOff").addEventListener("click", turnOffCases);
$("caseFilter").addEventListener("input", renderCaseList);
$("caseList").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const data = button.dataset;
  if (data.toggleCase !== undefined) return setCaseOpen(data.toggleCase, !isCaseOpen(data.toggleCase));
  if (data.view !== undefined) {
    state.ruleAction = "";
    casesView.open = { ...casesView.open, [data.view]: true };
    return chooseView(data.view);
  }
  if (data.viewCase !== undefined) return viewScenario(data.viewCase, data.viewGroup);
  if (data.addScnFor !== undefined) {
    if (state.view !== data.addScnFor) chooseView(data.addScnFor);
    return openScenarioDialog(null);
  }
});
// Arrow keys move through the tree's rows.
$("caseList").addEventListener("keydown", (event) => {
  const keys = { ArrowDown: 1, ArrowUp: -1 };
  if (!(event.key in keys)) return;
  const rows = [...$("caseList").querySelectorAll(".case-open, .scn-row")];
  const at = rows.indexOf(document.activeElement);
  if (at < 0) return;
  event.preventDefault();
  rows[(at + keys[event.key] + rows.length) % rows.length].focus();
});
for (const container of ["caseList", "scenarioGrid"]) {
  $(container).addEventListener("change", (event) => {
    const data = event.target.dataset;
    if (data.switchCase !== undefined) switchScenario(data.switchCase, data.switchScn, event.target.checked);
  });
}
$("addCaseBtn").addEventListener("click", () => openCaseDialog(null));
$("caseEdit").addEventListener("click", () => openCaseDialog(state.view));
$("caseDelete").addEventListener("click", () => {
  const item = selectedCase();
  const before = currentConfig();
  runOp("remove_case", { case: item.id }, `Case ${item.id} deleted with its scenarios`, before)
    .then((ok) => { if (ok) chooseView(state.cases.length ? state.cases[0].id : ALL_RULES); });
});
$("addTamperBtn").addEventListener("click", () => openEditor(null, { group: defaultGroup() }));

$("scenarioGrid").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  const item = selectedCase();
  if (!button || !item) return;
  const data = button.dataset;
  if (data.viewScn !== undefined) { casesView.scenario[item.id] = data.viewScn; return renderCaseView(); }
  if (data.renameScn !== undefined) return openScenarioDialog(data.renameScn);
  if (data.addScn !== undefined) return openScenarioDialog(null);
  if (data.delScn !== undefined) {
    return runOp("remove_scenario", { case: item.id, scenario: data.delScn }, `Scenario “${data.delScn}” deleted`, currentConfig());
  }
});
// Arrow keys move between the scenario cards.
$("scenarioGrid").addEventListener("keydown", (event) => {
  const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
  if (!(event.key in keys) || !event.target.matches(".scn-pick")) return;
  const radios = [...$("scenarioGrid").querySelectorAll(".scn-pick")];
  const next = radios[(radios.indexOf(event.target) + keys[event.key] + radios.length) % radios.length];
  event.preventDefault();
  next.focus();
});

/* ---------- case dialog ---------- */
let editingCase = null;
function showFieldError(input, errorEl, message) {
  errorEl.innerHTML = `${icon("alert")}<span>${esc(message)}</span>`;
  errorEl.hidden = false;
  input.setAttribute("aria-invalid", "true");
  input.focus();
}
function clearFieldError(input, errorEl) { errorEl.hidden = true; input.removeAttribute("aria-invalid"); }

function openCaseDialog(caseId) {
  const item = caseId ? state.cases.find((c) => c.id === caseId) : null;
  editingCase = item ? item.id : null;
  $("caseDlgTitle").textContent = item ? "Edit case" : "New case";
  $("caseIdInput").value = item ? item.id : "";
  $("caseTitleInput").value = item ? item.title || "" : "";
  $("caseLinkInput").value = item ? item.link || "" : "";
  clearFieldError($("caseIdInput"), $("caseIdError"));
  $("caseDlg").showModal();
  $("caseIdInput").focus();
}
function caseIdProblem(id) {
  if (!id) return "Type the case number, e.g. TC-2481.";
  if (id.includes("/")) return "A case number cannot contain “/”.";
  if (id !== editingCase && state.cases.some((c) => c.id === id)) return `Case ${id} already exists. Pick it in the list instead.`;
  return "";
}
async function saveCaseDialog() {
  const id = $("caseIdInput").value.trim();
  const problem = caseIdProblem(id);
  if (problem) return showFieldError($("caseIdInput"), $("caseIdError"), problem);
  const args = { title: $("caseTitleInput").value.trim(), link: $("caseLinkInput").value.trim() };
  const ok = editingCase
    ? await runOp("update_case", { case: editingCase, new_case: id, ...args }, `Case ${id} saved`)
    : await runOp("add_case", { case: id, ...args }, `Case ${id} created. Add its first scenario`);
  if (!ok) return;
  $("caseDlg").close();
  chooseView(id);
}
$("caseSave").addEventListener("click", saveCaseDialog);
$("caseIdInput").addEventListener("input", () => clearFieldError($("caseIdInput"), $("caseIdError")));

/* ---------- scenario dialog ---------- */
let editingScenario = null;
function openScenarioDialog(label) {
  const item = selectedCase();
  const group = label ? caseScenarios(item.id).find((g) => (g.label || g.name) === label) : null;
  editingScenario = group ? label : null;
  $("scenarioDlgTitle").textContent = group ? "Rename scenario" : `New scenario in ${item.id}`;
  $("scenarioName").value = group ? label : "";
  $("scenarioNote").value = group ? group.note || "" : "";
  clearFieldError($("scenarioName"), $("scenarioNameError"));
  $("scenarioDlg").showModal();
  $("scenarioName").focus();
}
async function saveScenarioDialog() {
  const item = selectedCase();
  const name = $("scenarioName").value.trim();
  const note = $("scenarioNote").value.trim();
  const taken = caseScenarios(item.id).some((g) => (g.label || g.name) === name);
  if (!name) return showFieldError($("scenarioName"), $("scenarioNameError"), "Give the scenario a name, e.g. Empty list.");
  if (name !== editingScenario && taken) {
    return showFieldError($("scenarioName"), $("scenarioNameError"), `${item.id} already has a scenario “${name}”.`);
  }
  const ok = editingScenario
    ? await runOp("rename_scenario", { case: item.id, scenario: editingScenario, new_scenario: name, note }, "Scenario saved")
    : await runOp("add_scenario", { case: item.id, scenario: name, note }, `Scenario “${name}” added. Add its tampers`);
  if (!ok) return;
  casesView.scenario[item.id] = `${item.id} / ${name}`;
  $("scenarioDlg").close();
  renderCaseView();
}
$("scenarioSave").addEventListener("click", saveScenarioDialog);
$("scenarioName").addEventListener("input", () => clearFieldError($("scenarioName"), $("scenarioNameError")));
for (const [dialog, save] of [["caseDlg", saveCaseDialog], ["scenarioDlg", saveScenarioDialog]]) {
  $(dialog).addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.matches("input")) { event.preventDefault(); save(); }
  });
}
