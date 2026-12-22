"use strict";
// Charles' Structure view: requests as a tree of hosts → path folders → requests. Focused hosts come first,
// every other host sits under "Other Hosts". Right-click a host or request for the same menu as Sequence.

const OTHER_HOSTS = "~other";
const structure = { open: new Set(storedList("tamper-tree-open")), nodes: new Map(), flat: [], revealed: "" };

function newNode(key, label, kind, extra = {}) {
  return { key, label, kind, children: new Map(), flows: [], ...extra };
}
function addFlow(hosts, r) {
  let url;
  try { url = new URL(r.url); } catch (error) { return; }
  const hostKey = `${url.protocol}//${url.host}`;
  if (!hosts.has(hostKey)) hosts.set(hostKey, newNode(hostKey, hostKey, "host", { host: url.hostname, ssl: url.protocol === "https:" }));
  const host = hosts.get(hostKey);
  host.flows.push(r);
  const segments = url.pathname.split("/").filter(Boolean);
  let parent = host;
  let key = hostKey;
  for (const segment of segments.slice(0, -1)) {
    key = `${key}/${segment}`;
    if (!parent.children.has(key)) parent.children.set(key, newNode(key, segment, "folder", { host: url.hostname }));
    parent = parent.children.get(key);
    parent.flows.push(r);
  }
  const leaf = `${segments.length ? segments[segments.length - 1] : "/"}${url.search}`;
  parent.children.set(`#${r.id}`, newNode(r.id, leaf, "flow", { flow: r, flows: [r], host: url.hostname }));
}
// rows come newest first; the tree keeps request order inside a host, hosts sorted by name (as Charles does).
function buildTree(rows) {
  const hosts = new Map();
  for (const r of [...rows].reverse()) addFlow(hosts, r);
  const sorted = [...hosts.values()].sort((a, b) => a.host.localeCompare(b.host) || a.label.localeCompare(b.label));
  if (!hasFocus()) return sorted;
  const focused = sorted.filter((n) => matchesAnyHost(state.settings.focus.hosts, n.host));
  const others = sorted.filter((n) => !focused.includes(n));
  if (!others.length) return focused;
  const other = newNode(OTHER_HOSTS, "Other Hosts", "other");
  for (const node of others) { other.children.set(node.key, node); other.flows.push(...node.flows); }
  return [...focused, other];
}

function isOpen(key) { return structure.open.has(key); }
function setOpen(key, open) {
  const next = new Set(structure.open);
  if (open) next.add(key); else next.delete(key);
  structure.open = next;
  store("tamper-tree-open", JSON.stringify([...next]));
  renderTraffic();
}
// Opens every folder above the selected request, so selecting it from elsewhere shows it.
function revealSelection(nodes) {
  if (!traffic.selected || structure.revealed === traffic.selected) return;
  structure.revealed = traffic.selected;
  const path = [];
  const find = (list) => list.some((node) => {
    if (node.kind === "flow") return node.key === traffic.selected;
    path.push(node.key);
    if (find([...node.children.values()])) return true;
    path.pop();
    return false;
  });
  if (find(nodes) && path.some((key) => !isOpen(key))) structure.open = new Set([...structure.open, ...path]);
}
function flatten(nodes, depth = 1, parent = "") {
  const rows = [];
  for (const node of nodes) {
    rows.push({ node, depth, parent });
    if (node.kind !== "flow" && isOpen(node.key)) rows.push(...flatten([...node.children.values()], depth + 1, node.key));
  }
  return rows;
}
// Keeps every node findable for the inspector, also those inside closed folders.
function indexNodes(nodes) {
  for (const node of nodes) {
    structure.nodes.set(node.key, node);
    if (node.kind !== "flow") indexNodes([...node.children.values()]);
  }
}

function nodeIcon(node) {
  if (node.kind === "flow") return flowIcon(node.flow);
  if (node.kind === "host") return `<svg class="i ni" aria-hidden="true"><use href="#i-${node.ssl ? "host-ssl" : "host"}"/></svg>`;
  return `<svg class="i ni folder" aria-hidden="true"><use href="#i-folder"/></svg>`;
}
function treeRow({ node, depth }) {
  const isFlow = node.kind === "flow";
  const selected = isFlow ? node.key === traffic.selected : node.key === traffic.node && !traffic.selected;
  const open = !isFlow && isOpen(node.key);
  const flash = isFlow && state.flash.traffic === node.key ? " flash" : "";
  const twist = isFlow ? `<span class="tw"></span>`
    : `<span class="tw" data-twist="${esc(node.key)}"><svg class="i" aria-hidden="true"><use href="#i-tri"/></svg></span>`;
  const tag = isFlow && node.flow.action ? `<span class="t-tag b-${esc(node.flow.action)}">${esc(actionLabel(node.flow.action))}</span>` : "";
  return `<div class="tr-row${selected ? " sel" : ""}${flash}" role="treeitem" aria-level="${depth}" aria-selected="${selected}"
      ${isFlow ? "" : `aria-expanded="${open}"`} data-key="${esc(node.key)}" data-kind="${node.kind}" style="--d:${depth - 1}"
      title="${esc(isFlow ? node.flow.url : node.label)}">${twist}${nodeIcon(node)}<span class="tl">${esc(node.label)}</span>${tag}</div>`;
}

function renderStructure(rows) {
  const nodes = buildTree(rows);
  structure.nodes = new Map();
  indexNodes(nodes);
  revealSelection(nodes);
  structure.flat = flatten(nodes);
  $("tree").innerHTML = structure.flat.length ? structure.flat.map(treeRow).join("") : emptyMessage();
}

/* ---------- helpers for the inspector and the keyboard ---------- */
function nodeFor(key) { return structure.nodes.get(key) || null; }
function selectTreeRow(entry) {
  if (!entry) return;
  if (entry.node.kind === "flow") selectFlow(entry.node.key);
  else selectNode(entry.node.key);
  const row = $("tree").querySelector(`[data-key="${CSS.escape(entry.node.key)}"]`);
  if (row) row.scrollIntoView({ block: "nearest" });
}
function selectedTreeIndex() {
  const key = traffic.selected || traffic.node;
  return structure.flat.findIndex((entry) => entry.node.key === key);
}

/* ---------- events ---------- */
$("tree").addEventListener("click", (event) => {
  if (event.target.closest("[data-open-setup]")) return $("setup").showModal();
  const twist = event.target.closest("[data-twist]");
  if (twist) return setOpen(twist.dataset.twist, !isOpen(twist.dataset.twist));
  const row = event.target.closest(".tr-row");
  if (!row) return undefined;
  $("tree").focus({ preventScroll: true });
  return row.dataset.kind === "flow" ? selectFlow(row.dataset.key) : selectNode(row.dataset.key);
});
$("tree").addEventListener("dblclick", (event) => {
  const row = event.target.closest(".tr-row");
  if (!row || event.target.closest("[data-twist]")) return;
  if (row.dataset.kind === "flow") { traffic.itab = "contents"; renderInspector(); return; }
  setOpen(row.dataset.key, !isOpen(row.dataset.key));
});
$("tree").addEventListener("contextmenu", (event) => {
  const row = event.target.closest(".tr-row");
  const node = row && nodeFor(row.dataset.key);
  if (!node || node.kind === "other") return undefined;
  event.preventDefault();
  if (node.kind === "flow") {
    if (traffic.selected !== node.key) selectFlow(node.key);
    return showContextMenu(event, flowMenu(node.flow));
  }
  if (traffic.node !== node.key) selectNode(node.key);
  const count = node.flows.length;
  return showContextMenu(event, hostMenu(node.host, node.flows, `${count} request${count === 1 ? "" : "s"}`));
});
$("tree").addEventListener("keydown", (event) => {
  const at = selectedTreeIndex();
  const entry = structure.flat[at];
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    return selectTreeRow(structure.flat[at < 0 ? 0 : Math.max(0, Math.min(structure.flat.length - 1, at + step))]);
  }
  if (!entry) return undefined;
  const isGroup = entry.node.kind !== "flow";
  if (event.key === "ArrowRight" && isGroup) {
    event.preventDefault();
    return isOpen(entry.node.key) ? selectTreeRow(structure.flat[at + 1]) : setOpen(entry.node.key, true);
  }
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    if (isGroup && isOpen(entry.node.key)) return setOpen(entry.node.key, false);
    return selectTreeRow(structure.flat.find((e) => e.node.key === entry.parent));
  }
  if (event.key === "Enter" && isGroup) { event.preventDefault(); return setOpen(entry.node.key, !isOpen(entry.node.key)); }
  return undefined;
});
