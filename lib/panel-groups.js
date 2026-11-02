"use strict";
// Rule groups in the Rules list: section headers (switch, Only this, collapse, edit), the group dialog
// and the pure config operations behind them. Rules of a group sit together (the server keeps them
// so), and the list order is still the match order.

function groupState(name) { return state.groups.find((g) => g.name === name); }
function isCollapsed(name) { return state.collapsed.includes(name); }
function setCollapsed(name, collapsed) {
  state.collapsed = collapsed ? [...state.collapsed, name] : state.collapsed.filter((n) => n !== name);
  store("tamper-collapsed", JSON.stringify(state.collapsed));
  renderRules();
}

// [{group, rules}] in list order; group null = rules without a group. Empty groups come last.
function ruleSections() {
  const sections = [];
  for (const rule of state.rules) {
    const key = rule.group || null;
    const last = sections[sections.length - 1];
    if (last && (last.group ? last.group.name : null) === key) last.rules.push(rule);
    else sections.push({ group: key ? groupState(key) || { name: key, enabled: true, note: "" } : null, rules: [rule] });
  }
  const shown = new Set(sections.filter((s) => s.group).map((s) => s.group.name));
  for (const group of state.groups) if (!shown.has(group.name)) sections.push({ group, rules: [] });
  return sections;
}

function soloAlready(name) { return state.groups.every((g) => g.enabled === (g.name === name)); }

function groupHeader(group, first, last) {
  const members = state.rules.filter((r) => r.group === group.name);
  const on = members.filter((r) => r.enabled !== false).length;
  const collapsed = isCollapsed(group.name);
  const flash = state.flash.groups.includes(group.name) ? " flash" : "";
  const name = esc(group.name);
  const count = members.length ? `${members.length} rule${members.length > 1 ? "s" : ""} · ${on} on` : "empty";
  return `<li class="group-head ${group.enabled ? "" : "off"}${flash}" data-group="${name}">
    <button class="icon-btn chevron" data-collapse="${name}" aria-expanded="${!collapsed}"
      aria-label="${collapsed ? "Expand" : "Collapse"} group ${name}" title="${collapsed ? "Expand" : "Collapse"}">${icon(collapsed ? "down" : "up")}</button>
    <label class="switch"><input type="checkbox" role="switch" data-group-toggle="${name}" ${group.enabled ? "checked" : ""}
      aria-label="${group.enabled ? "Disable" : "Enable"} group ${name}"><span></span></label>
    <div class="group-main">
      <span class="group-name">${icon("folder")}<span>${name}</span></span>
      <span class="group-meta"><span class="count">${esc(count)}</span>${group.note ? `<span>${esc(group.note)}</span>` : ""}</span>
    </div>
    <div class="rule-actions">
      <button class="btn small subtle solo" data-solo="${name}" ${soloAlready(group.name) ? "disabled" : ""}
        title="Switch this group on and every other group off" aria-label="Only this group: ${name}">${icon("solo")}Only this</button>
      <button class="icon-btn" data-group-add="${name}" aria-label="Add a rule to group ${name}" title="Add a rule to this group">${icon("plus")}</button>
      <button class="icon-btn" data-group-move="${name}:-1" ${first ? "disabled" : ""} aria-label="Move group up: ${name}" title="Move group up">${icon("up")}</button>
      <button class="icon-btn" data-group-move="${name}:1" ${last ? "disabled" : ""} aria-label="Move group down: ${name}" title="Move group down">${icon("down")}</button>
      <button class="icon-btn" data-group-edit="${name}" aria-label="Rename group ${name}" title="Rename">${icon("edit")}</button>
      <button class="icon-btn" data-group-dup="${name}" aria-label="Duplicate group ${name}" title="Duplicate (switched off copy)">${icon("copy")}</button>
      <button class="icon-btn danger" data-group-del="${name}" aria-label="Delete group ${name}, keep its rules" title="Delete group (rules are kept)">${icon("trash")}</button>
    </div></li>`;
}

/* ---------- operations: each returns a new {groups, rules}; the server normalizes and validates ---------- */
const groupOps = {
  setEnabled: (config, name, enabled) => ({ ...config, groups: config.groups.map((g) => g.name === name ? { ...g, enabled } : g) }),
  solo: (config, name) => ({ ...config, groups: config.groups.map((g) => ({ ...g, enabled: g.name === name })) }),
  add: (config, name, note) => ({ ...config, groups: [...config.groups, { name, note, enabled: true }] }),
  rename: (config, from, to, note) => ({
    ...config,
    groups: config.groups.map((g) => g.name === from ? { ...g, name: to, note } : g),
    rules: config.rules.map((r) => r.group === from ? { ...r, group: to } : r),
  }),
  remove: (config, name) => ({
    ...config,
    groups: config.groups.filter((g) => g.name !== name),
    rules: config.rules.map((r) => { if (r.group !== name) return r; const { group, ...rest } = r; return rest; }),
  }),
  duplicate: (config, name) => {
    const taken = new Set(config.groups.map((g) => g.name));
    let copyName = `${name} copy`;
    for (let n = 2; taken.has(copyName); n += 1) copyName = `${name} copy ${n}`;
    const members = config.rules.filter((r) => r.group === name);
    const at = members.length ? config.rules.lastIndexOf(members[members.length - 1]) + 1 : config.rules.length;
    const copies = members.map((r) => ({ ...r, id: undefined, group: copyName }));
    const groupAt = config.groups.findIndex((g) => g.name === name);
    const copyGroup = { ...config.groups[groupAt], name: copyName, enabled: false };
    return {
      ...config,
      groups: [...config.groups.slice(0, groupAt + 1), copyGroup, ...config.groups.slice(groupAt + 1)],
      rules: [...config.rules.slice(0, at), ...copies, ...config.rules.slice(at)],
    };
  },
  move: (config, name, step) => {
    const keys = [];
    for (const rule of config.rules) { const key = rule.group || ""; if (!keys.includes(key)) keys.push(key); }
    for (const group of config.groups) if (!keys.includes(group.name)) keys.push(group.name);
    const at = keys.indexOf(name);
    const to = at + step;
    if (at < 0 || to < 0 || to >= keys.length) return config;
    [keys[at], keys[to]] = [keys[to], keys[at]];
    const rules = keys.flatMap((key) => config.rules.filter((r) => (r.group || "") === key));
    const byName = Object.fromEntries(config.groups.map((g) => [g.name, g]));
    return { ...config, groups: keys.filter((k) => byName[k]).map((k) => byName[k]), rules };
  },
};

// Click on a group header control; returns true when it handled the click.
function handleGroupClick(data) {
  if (data.collapse !== undefined) { setCollapsed(data.collapse, !isCollapsed(data.collapse)); return true; }
  if (data.solo !== undefined) {
    saveConfig((c) => groupOps.solo(c, data.solo), `Only “${data.solo}” is on`, currentConfig());
    return true;
  }
  if (data.groupAdd !== undefined) { openEditor(null, { group: data.groupAdd }); return true; }
  if (data.groupMove !== undefined) {
    const at = data.groupMove.lastIndexOf(":");
    saveConfig((c) => groupOps.move(c, data.groupMove.slice(0, at), Number(data.groupMove.slice(at + 1))));
    return true;
  }
  if (data.groupEdit !== undefined) { openGroupDialog(data.groupEdit); return true; }
  if (data.groupDup !== undefined) { saveConfig((c) => groupOps.duplicate(c, data.groupDup), "Group duplicated (switched off)"); return true; }
  if (data.groupDel !== undefined) {
    saveConfig((c) => groupOps.remove(c, data.groupDel), `Group “${data.groupDel}” deleted, its rules kept`, currentConfig());
    return true;
  }
  return false;
}

/* ---------- group dialog ---------- */
let editingGroup = null;
function openGroupDialog(name) {
  const group = name ? groupState(name) : null;
  editingGroup = group ? group.name : null;
  $("groupTitle").textContent = group ? "Rename group" : "New group";
  $("groupName").value = group ? group.name : "";
  $("groupNote").value = group ? group.note || "" : "";
  $("groupNameError").hidden = true;
  $("groupName").removeAttribute("aria-invalid");
  $("groupDlg").showModal();
  $("groupName").focus();
}
function groupNameProblem(name) {
  if (!name) return "Give the group a name.";
  if (name !== editingGroup && state.groups.some((g) => g.name === name)) return `A group named “${name}” already exists.`;
  return "";
}
async function saveGroupDialog() {
  const name = $("groupName").value.trim();
  const note = $("groupNote").value.trim();
  const problem = groupNameProblem(name);
  if (problem) {
    $("groupNameError").innerHTML = `${icon("alert")}<span>${esc(problem)}</span>`;
    $("groupNameError").hidden = false;
    $("groupName").setAttribute("aria-invalid", "true");
    $("groupName").focus();
    return;
  }
  const from = editingGroup;
  const change = from ? (c) => groupOps.rename(c, from, name, note) : (c) => groupOps.add(c, name, note);
  if (await saveConfig(change, from ? "Group saved" : `Group “${name}” created`)) $("groupDlg").close();
}
$("addGroupBtn").addEventListener("click", () => openGroupDialog(null));
$("groupSave").addEventListener("click", saveGroupDialog);
$("groupDlg").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target.matches("input")) { event.preventDefault(); saveGroupDialog(); }
});
$("groupName").addEventListener("input", () => { $("groupNameError").hidden = true; $("groupName").removeAttribute("aria-invalid"); });
