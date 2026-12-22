"use strict";
// The inspector under (Sequence) or beside (Structure) the session, with Charles' tabs:
// Overview (name / value, Timing and Size folded), Contents (request on top, response below, each with its
// viewer tabs along the bottom edge), Summary (one line per request), Chart (timeline) and Notes.

const ITABS = ["overview", "contents", "summary", "chart", "notes"];
const GROUP_ITABS = ["overview", "summary", "chart", "notes"];
const HEX_ROW = 16;
const HEX_MAX_BYTES = 64 * 1024;
const NOTES_KEY = "tamper-notes";
const inspect = { folded: new Set(["Size"]) };

/* ---------- formatting ---------- */
function stamp(epoch) {
  if (!epoch) return "–";
  const d = new Date(epoch * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}
function span(from, to) { return from && to && to >= from ? `${Math.round((to - from) * 1000)} ms` : "–"; }
function speed(bytes, from, to) {
  if (!from || !to || to <= from) return "–";
  return `${formatSize(Math.round(bytes / (to - from)))}/s`;
}
// HTTP/2 has no reason phrase: show the standard one, as Charles does ("200 OK").
const REASONS = { 200: "OK", 201: "Created", 202: "Accepted", 204: "No Content", 206: "Partial Content", 301: "Moved Permanently",
                  302: "Found", 304: "Not Modified", 307: "Temporary Redirect", 308: "Permanent Redirect", 400: "Bad Request",
                  401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 409: "Conflict",
                  410: "Gone", 422: "Unprocessable Entity", 429: "Too Many Requests", 500: "Internal Server Error",
                  502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout" };
function statusLine(response) {
  return response ? `${response.status} ${response.reason || REASONS[response.status] || ""}`.trim() : "–";
}
function urlSearch(url) { try { return new URL(url).search; } catch (error) { return ""; } }

/* ---------- name / value table with foldable sections ---------- */
function ovRow(name, value, extraClass = "") {
  return `<tr${extraClass ? ` class="${extraClass}"` : ""}><th scope="row">${esc(name)}</th><td>${value == null || value === "" ? "–" : esc(value)}</td></tr>`;
}
function ovSection(name, rows) {
  const open = !inspect.folded.has(name);
  return `<tr class="ov-sec"><th scope="row" colspan="2"><button class="ov-fold" data-fold="${esc(name)}" aria-expanded="${open}">
      <svg class="i" aria-hidden="true"><use href="#i-tri"/></svg>${esc(name)}</button></th></tr>
    ${open ? rows.map(([n, v]) => ovRow(n, v, "ov-sub")).join("") : ""}`;
}
function ovTable(body) {
  return `<table class="ov"><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody>${body}</tbody></table>`;
}

function flowSizes(r, detail) {
  const ov = detail.overview || {};
  const reqBody = r.req_size ?? (detail.request ? detail.request.size : 0) ?? 0;
  const resBody = r.size ?? (detail.response ? detail.response.size : 0) ?? 0;
  const reqHead = ov.request_header_size || 0;
  const resHead = ov.response_header_size || 0;
  return { reqBody, resBody, reqHead, resHead, req: reqHead + reqBody, res: resHead + resBody };
}
function flowOverview(r, detail) {
  const ov = detail.overview || {};
  const t = ov.timing || {};
  const res = detail.response;
  const s = flowSizes(r, detail);
  const tamper = r.action ? `${actionLabel(r.action)}${ruleName(r) ? ` · ${ruleName(r)}` : ""}` : "";
  // A connection opened before this request (keep-alive, HTTP/2) did its connect and handshake for an earlier one.
  const reused = Boolean(t.connect_start && t.request_start && t.connect_start < t.request_start);
  const tls = ov.tls ? `${ov.tls}${ov.alpn ? ` · ALPN ${ov.alpn}` : ""}` : (r.url.startsWith("https://") ? "–" : "No");
  const body = [
    ovRow("URL", r.url),
    ovRow("Status", statusText(r)),
    ovRow("Notes", tamper || (r.replay_of ? "Repeat" : "")),
    ovRow("Response Code", statusLine(res)),
    ovRow("Protocol", ov.protocol),
    ovRow("TLS", tls),
    ovRow("Method", r.method),
    ovRow("Content-Type", res ? res.content_type : ""),
    ovRow("Client Address", ov.client_address),
    ovRow("Remote Address", r.action === "map_local" ? "Map Local (server not called)" : ov.remote_address),
    ...(r.remote ? [ovRow("Mapped To", r.remote)] : []),
  ].join("");
  const timing = [
    ["Request Start Time", stamp(t.request_start)], ["Request End Time", stamp(t.request_end)],
    ["Response Start Time", stamp(t.response_start)], ["Response End Time", stamp(t.response_end)],
    ["Duration", span(t.request_start, t.response_end)],
    ["Connect", reused ? "– (connection reused)" : span(t.connect_start, t.tcp_setup)],
    ["TLS Handshake", reused ? "– (connection reused)" : span(t.tcp_setup, t.tls_setup)],
    ["Request", span(t.request_start, t.request_end)], ["Response", span(t.response_start, t.response_end)],
    ["Latency", span(t.request_end, t.response_start)],
    ["Speed", speed(s.req + s.res, t.request_start, t.response_end)],
    ["Request Speed", speed(s.req, t.request_start, t.request_end)],
    ["Response Speed", speed(s.res, t.response_start, t.response_end)],
  ];
  const size = [
    ["Request", formatSize(s.req)], ["Response", formatSize(s.res)], ["Total", formatSize(s.req + s.res)],
    ["Request Header", formatSize(s.reqHead)], ["Request Body", formatSize(s.reqBody)],
    ["Response Header", formatSize(s.resHead)], ["Response Body", formatSize(s.resBody)],
  ];
  return ovTable(body + ovSection("Timing", timing) + ovSection("Size", size));
}

function sum(list) { return list.reduce((a, b) => a + b, 0); }
function groupOverview(node) {
  const flows = node.flows;
  const durations = flows.map((r) => r.duration_ms).filter((d) => d != null);
  const first = flows.length ? Math.min(...flows.map(startTs)) : 0;
  const last = flows.length ? Math.max(...flows.map((r) => r.ts)) : 0;
  const received = sum(flows.map((r) => r.size || 0));
  const sent = sum(flows.map((r) => r.req_size || 0));
  const body = [
    ovRow(node.kind === "host" ? "Host" : "Path", node.kind === "host" ? node.label : node.key),
    ovRow("Requests", String(flows.length)),
    ovRow("Completed", String(flows.filter((r) => r.status != null && !r.aborted).length)),
    ovRow("Failed", String(flows.filter(TYPE_FILTERS.errors).length)),
    ovRow("Tampered", String(flows.filter((r) => r.action).length)),
    ovRow("Repeated", String(flows.filter((r) => r.replay_of).length)),
  ].join("");
  const timing = [
    ["Start", stamp(first)], ["End", stamp(last)], ["Timespan", span(first, last)],
    ["Duration (total)", durations.length ? `${sum(durations)} ms` : "–"],
    ["Duration (mean)", durations.length ? `${Math.round(sum(durations) / durations.length)} ms` : "–"],
    ["Duration (max)", durations.length ? `${Math.max(...durations)} ms` : "–"],
  ];
  const size = [["Requests", formatSize(sent)], ["Responses", formatSize(received)], ["Combined", formatSize(sent + received)]];
  return ovTable(body + ovSection("Timing", timing) + ovSection("Size", size));
}

/* ---------- Contents: request and response viewers ---------- */
function parseJson(body) {
  if (!body) return undefined;
  try { return JSON.parse(body); } catch (error) { return undefined; }
}
function cookiePairs(headers, name) {
  return (headers || []).filter(([k]) => k.toLowerCase() === name)
    .flatMap(([, v]) => (name === "cookie" ? v.split(/;\s*/) : [v.split(";")[0]]))
    .map((c) => { const at = c.indexOf("="); return at > 0 ? [c.slice(0, at), c.slice(at + 1)] : [c, ""]; });
}
function formPairs(part) {
  if (!/x-www-form-urlencoded/.test(part.content_type || "") || !part.body) return null;
  return [...new URLSearchParams(part.body).entries()];
}
function queryPairs(url) { try { return [...new URL(url).searchParams.entries()]; } catch (error) { return []; } }
function bodyTabs(part) {
  const tabs = part.body || part.binary ? [["text", "Text"], ["hex", "Hex"]] : [];
  return parseJson(part.body) !== undefined ? [...tabs, ["json", "JSON"], ["jsontext", "JSON Text"]] : tabs;
}
function requestTabs(req) {
  return [
    ["headers", "Headers"],
    ...(queryPairs(req.url).length ? [["query", "Query String"]] : []),
    ...(cookiePairs(req.headers, "cookie").length ? [["cookies", "Cookies"]] : []),
    ...(formPairs(req) ? [["form", "Form"]] : []),
    ...bodyTabs(req),
    ["raw", "Raw"],
  ];
}
function responseTabs(res) {
  if (!res) return [["raw", "Raw"]];
  return [
    ["headers", "Headers"],
    ...(cookiePairs(res.headers, "set-cookie").length ? [["cookies", "Set Cookie"]] : []),
    ...bodyTabs(res),
    ["raw", "Raw"],
  ];
}
function pickTab(tabs, wanted, fallback) {
  const ids = tabs.map(([id]) => id);
  if (ids.includes(wanted)) return wanted;
  return ids.includes(fallback) ? fallback : ids[0];
}
function kvTable(pairs, head, empty) {
  if (!pairs.length) return `<p class="d-empty">${esc(empty)}</p>`;
  return `<table class="kv"><thead><tr><th>${esc(head[0])}</th><th>${esc(head[1])}</th></tr></thead><tbody>${
    pairs.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</tbody></table>`;
}
function hexDump(text) {
  const bytes = new TextEncoder().encode(text || "").slice(0, HEX_MAX_BYTES);
  const lines = [];
  for (let at = 0; at < bytes.length; at += HEX_ROW) {
    const chunk = [...bytes.slice(at, at + HEX_ROW)];
    const hex = chunk.map((b) => b.toString(16).padStart(2, "0")).join(" ").padEnd(HEX_ROW * 3 - 1, " ");
    const ascii = chunk.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
    lines.push(`${at.toString(16).padStart(8, "0")}  ${hex}  ${ascii}`);
  }
  return lines.join("\n");
}
function jsonNode(key, value, depth) {
  const label = key === null ? "" : `<span class="jk">${esc(key)}</span>: `;
  if (value === null || typeof value !== "object") {
    const kind = value === null ? "jn" : { string: "js", number: "jnum" }[typeof value] || "jb";
    const text = typeof value === "string" ? `"${value}"` : String(value);
    return `<li>${label}<span class="${kind}">${esc(text)}</span></li>`;
  }
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : Object.entries(value);
  const summary = Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`;
  return `<li><details ${depth < 2 ? "open" : ""}><summary>${label}<span class="jsum">${summary}</span></summary>
    <ul>${entries.map(([k, v]) => jsonNode(k, v, depth + 1)).join("")}</ul></details></li>`;
}
function bodyNote(part) {
  if (!part) return `<p class="d-empty">No response (the call was aborted or failed).</p>`;
  if (part.binary) return `<p class="d-empty">Binary body, ${esc(formatSize(part.size))}.</p>`;
  if (!part.body) return `<p class="d-empty">No body.</p>`;
  return part.truncated ? `<p class="d-note">First 128 KB of ${esc(formatSize(part.size))}.</p>` : "";
}
function rawText(firstLine, part) {
  const headers = (part.headers || []).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `${firstLine}\n${headers}\n\n${part.binary ? `(binary, ${part.size} bytes)` : part.body || ""}`;
}
function viewPart(part, tab, firstLine, isRequest) {
  if (!part) return bodyNote(null);
  if (tab === "headers") return kvTable([[firstLine, ""], ...(part.headers || [])], ["Name", "Value"], "No headers.");
  if (tab === "query") return kvTable(queryPairs(part.url), ["Name", "Value"], "No query string.");
  if (tab === "cookies") return kvTable(cookiePairs(part.headers, isRequest ? "cookie" : "set-cookie"), ["Name", "Value"], "No cookies.");
  if (tab === "form") return kvTable(formPairs(part) || [], ["Name", "Value"], "No form fields.");
  if (tab === "raw") return `<pre class="code">${esc(rawText(firstLine, part))}</pre>`;
  const note = bodyNote(part);
  if (!part.body) return note;
  if (tab === "hex") return `${note}<pre class="code hex">${esc(hexDump(part.body))}</pre>`;
  if (tab === "jsontext") return `${note}<pre class="code">${esc(prettyBody(part.body))}</pre>`;
  if (tab === "json") return `${note}<ul class="json-tree">${jsonNode(null, parseJson(part.body), 0)}</ul>`;
  return `${note}<pre class="code">${esc(part.body)}</pre>`;
}
function tabStrip(tabs, current, attr, label) {
  return `<div class="c-tabs" role="tablist" aria-label="${esc(label)}">${tabs.map(([id, name]) =>
    `<button role="tab" data-${attr}="${id}" aria-selected="${id === current}">${esc(name)}</button>`).join("")}</div>`;
}
function contentsView(r, detail) {
  const req = detail.request || {};
  const res = detail.response;
  const protocol = (detail.overview && detail.overview.protocol) || "HTTP/1.1";
  const reqTabs = requestTabs(req);
  const resTabs = responseTabs(res);
  const reqTab = pickTab(reqTabs, traffic.req, "headers");
  const resTab = pickTab(resTabs, traffic.res, parseJson(res && res.body) !== undefined ? "json" : "text");
  const reqLine = `${req.method || r.method} ${req.path || urlPath(r.url)}${urlSearch(r.url)} ${protocol}`;
  const resLine = res ? `${protocol} ${statusLine(res)}` : "";
  return `<div class="contents">
    <div class="c-pane"><div class="c-view">${viewPart(req, reqTab, reqLine, true)}</div>${tabStrip(reqTabs, reqTab, "req", "Request")}</div>
    <div class="c-pane"><div class="c-view">${viewPart(res, resTab, resLine, false)}</div>${tabStrip(resTabs, resTab, "res", "Response")}</div>
  </div>`;
}

/* ---------- Summary and Chart ---------- */
function summaryView(flows) {
  if (!flows.length) return `<p class="d-empty">No requests.</p>`;
  const rows = [...flows].sort((a, b) => a.ts - b.ts).map((r) => `<tr data-pick="${esc(r.id)}">
      <td title="${esc(r.url)}">${esc(pathAndQuery(r.url))}</td><td class="${codeClass(r.status)}">${esc(r.status ?? "–")}</td>
      <td>${esc(r.method)}</td><td class="num">${esc(formatSize(r.size))}</td><td class="num">${esc(formatMs(r.duration_ms))}</td>
      <td class="num">${esc(clock(startTs(r)))}</td><td>${requestTags(r)}</td></tr>`).join("");
  return `<table class="grid summary"><thead><tr><th>Resource</th><th>Code</th><th>Method</th><th>Size</th><th>Duration</th><th>Start</th><th>Info</th></tr></thead>
    <tbody>${rows}<tr class="total"><td>Total (${flows.length})</td><td></td><td></td>
      <td class="num">${esc(formatSize(sum(flows.map((r) => r.size || 0))))}</td><td></td><td></td><td></td></tr></tbody></table>`;
}
function chartView(flows) {
  if (!flows.length) return `<p class="d-empty">No requests.</p>`;
  const ordered = [...flows].sort((a, b) => startTs(a) - startTs(b));
  const first = startTs(ordered[0]);
  const range = Math.max(Math.max(...ordered.map((r) => r.ts)) - first, 0.001);
  const rangeMs = Math.round(range * 1000);
  const bars = ordered.map((r) => {
    const left = ((startTs(r) - first) / range) * 100;
    const width = Math.min(Math.max(((r.duration_ms || 0) / 1000 / range) * 100, 0.6), 100 - left);
    return `<div class="ch-row" data-pick="${esc(r.id)}" title="${esc(`${r.method} ${r.url} · ${formatMs(r.duration_ms)}`)}">
      <span class="ch-label">${esc(pathAndQuery(r.url))}</span>
      <span class="ch-track"><span class="ch-bar ${flowIconClass(r)}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></span></span>
      <span class="ch-ms">${esc(formatMs(r.duration_ms))}</span></div>`;
  }).join("");
  return `<div class="chart" role="img" aria-label="Timeline of ${ordered.length} requests over ${rangeMs} ms">
    <div class="ch-head"><b>Timeline</b><span class="muted">${ordered.length} requests over ${rangeMs} ms</span></div>${bars}</div>`;
}

/* ---------- Notes (kept in this browser) ---------- */
function notes() { try { return JSON.parse(stored(NOTES_KEY, "{}")) || {}; } catch (error) { return {}; } }
function notesView(key) {
  const what = traffic.selected ? "request" : "host or folder";
  return `<div class="notes"><label for="noteText" class="sr-only">Notes</label>
    <textarea id="noteText" data-note-key="${esc(key)}" placeholder="Notes about this ${what}, kept in this browser">${esc(notes()[key] || "")}</textarea></div>`;
}

/* ---------- render ---------- */
function inspectorTarget() {
  if (traffic.selected) {
    const r = state.recent.find((x) => x.id === traffic.selected);
    return r ? { kind: "flow", r, flows: [r], key: r.id } : null;
  }
  const node = traffic.node && nodeFor(traffic.node);
  return node ? { kind: "group", node, flows: node.flows, key: node.key } : null;
}
function renderTabs(allowed, tab) {
  for (const b of $("inspTabs").querySelectorAll("[data-itab]")) {
    b.hidden = !allowed.includes(b.dataset.itab);
    b.setAttribute("aria-selected", String(b.dataset.itab === tab));
  }
}
function inspectorHtml(target, tab) {
  if (!target) return `<p class="d-empty center">Select a host or a request to see it here.</p>`;
  if (tab === "summary") return summaryView(target.flows);
  if (tab === "chart") return chartView(target.flows);
  if (tab === "notes") return notesView(target.key);
  if (target.kind === "group") return groupOverview(target.node);
  const detail = traffic.detail;
  if (!detail) return `<p class="d-empty">Loading…</p>`;
  if (detail.error) return `<p class="d-empty">${esc(detail.error)}</p>`;
  return tab === "contents" ? contentsView(target.r, detail) : flowOverview(target.r, detail);
}
function renderInspector() {
  const target = inspectorTarget();
  const allowed = target && target.kind === "group" ? GROUP_ITABS : ITABS;
  // A host has no Contents: show Overview there, but keep the remembered tab for the next request.
  const tab = allowed.includes(traffic.itab) ? traffic.itab : "overview";
  renderTabs(allowed, tab);
  // Typing a note must not be wiped by live traffic re-rendering the same view.
  const typing = document.activeElement && document.activeElement.id === "noteText" && tab === "notes";
  if (typing && $("noteText").dataset.noteKey === (target && target.key)) return;
  $("inspBody").dataset.tab = tab;
  $("inspBody").innerHTML = inspectorHtml(target, tab);
}

$("inspTabs").addEventListener("click", (event) => {
  const tab = event.target.closest("[data-itab]");
  if (!tab) return;
  traffic.itab = tab.dataset.itab;
  store("tamper-itab", traffic.itab);
  renderInspector();
});
$("inspTabs").addEventListener("keydown", (event) => {
  const steps = { ArrowRight: 1, ArrowLeft: -1 };
  if (!(event.key in steps)) return;
  const tabs = [...$("inspTabs").querySelectorAll("[data-itab]:not([hidden])")];
  const at = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
  const next = tabs[(at + steps[event.key] + tabs.length) % tabs.length];
  event.preventDefault();
  next.click();
  next.focus();
});
$("inspBody").addEventListener("click", (event) => {
  const fold = event.target.closest("[data-fold]");
  if (fold) {
    const name = fold.dataset.fold;
    inspect.folded = inspect.folded.has(name)
      ? new Set([...inspect.folded].filter((n) => n !== name)) : new Set([...inspect.folded, name]);
    return renderInspector();
  }
  const reqTab = event.target.closest("[data-req]");
  if (reqTab) { traffic.req = reqTab.dataset.req; return renderInspector(); }
  const resTab = event.target.closest("[data-res]");
  if (resTab) { traffic.res = resTab.dataset.res; return renderInspector(); }
  const pick = event.target.closest("[data-pick]");
  return pick ? selectFlow(pick.dataset.pick) : undefined;
});
$("inspBody").addEventListener("input", (event) => {
  const key = event.target.dataset.noteKey;
  if (key === undefined) return;
  const text = event.target.value;
  const rest = Object.fromEntries(Object.entries(notes()).filter(([k]) => k !== key));
  store(NOTES_KEY, JSON.stringify(text ? { ...rest, [key]: text } : rest));
});
