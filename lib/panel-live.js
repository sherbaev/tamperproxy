"use strict";
// Live view: the proxy pushes server-sent events (/api/events). A change made in another tab, by the
// MCP agent or by a hand edit of rules.json shows up at once, says who made it and briefly highlights
// what changed. Polling in panel.js stays as the fallback while the stream is down.

const AGENT_RECENT_MS = 2 * 60 * 1000;
const AGENT_TICK_MS = 5000;
const FLASH_MS = 2400;
const TRAFFIC_THROTTLE_MS = 250;
const live = { connected: false, agentAt: 0, pending: null, trafficTimer: null, agentTimer: null, flashTimer: null };

function setLive(connected) {
  live.connected = connected;
  $("liveChip").classList.toggle("down", !connected);
  $("liveText").textContent = connected ? "Live" : "Reconnecting…";
}

function who(event) { return { agent: "Agent", file: "rules.json edit", panel: "Another tab" }[event.source] || "Someone"; }

function renderAgentChip() {
  const age = Date.now() - live.agentAt;
  const visible = live.agentAt && age < AGENT_RECENT_MS;
  $("agentChip").hidden = !visible;
  if (!visible) { clearInterval(live.agentTimer); live.agentTimer = null; return; }
  const seconds = Math.round(age / 1000);
  $("agentText").textContent = seconds < 5 ? "Agent: just now" : `Agent: ${seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)}m`} ago`;
}
function markAgent() {
  live.agentAt = Date.now();
  renderAgentChip();
  if (!live.agentTimer) live.agentTimer = setInterval(renderAgentChip, AGENT_TICK_MS);
}

function flash(changed) {
  state.flash = { ...state.flash, rules: changed.rules || [], groups: changed.groups || [] };
  clearTimeout(live.flashTimer);
  live.flashTimer = setTimeout(() => {
    state.flash = { ...state.flash, rules: [], groups: [] };
    for (const el of document.querySelectorAll("#rulesList .flash")) el.classList.remove("flash");
  }, FLASH_MS);
}

async function applyLiveConfig(event) {
  const st = await api("/api/state");
  if (event.source !== "panel" && event.changed) flash(event.changed);
  state.version = st.version;
  if (!st.error) { state.rules = st.rules; state.groups = st.groups; state.cases = st.cases || []; renderRules(); }
  if (st.error !== state.rulesError) showRulesError(st.error);
  if (event.source !== "panel" && event.summary) toast(`${who(event)}: ${event.summary}`);
}

async function onConfigEvent(event) {
  if (event.source === "agent") markAgent();
  if (event.error) { showRulesError(event.error); return; }
  // Never change a list under an open editor: apply when it closes. The save itself is safe either way.
  if (document.querySelector("dialog[open]")) {
    live.pending = event;
    if (event.source !== "panel") toast(`${who(event)} changed the rules. The list updates when you close this dialog.`);
    return;
  }
  try { await applyLiveConfig(event); } catch (error) { /* the next event or poll catches up */ }
}

async function onSettingsEvent(event) {
  if (event.source === "agent") markAgent();
  if (document.querySelector("dialog[open]")) return;
  try {
    const settings = await api("/api/settings");
    if (!same(settings, state.settings)) { state.settings = settings; applySettingsToUi(); }
    if (event.source !== "panel") toast(`${who(event)} changed the proxy settings`);
  } catch (error) { /* polling catches up */ }
}

function scheduleTraffic() {
  if (live.trafficTimer || state.livePaused) return;
  live.trafficTimer = setTimeout(async () => {
    live.trafficTimer = null;
    await poll("/api/recent", (recent) => { if (!state.livePaused) { state.recent = recent; renderTraffic(); } });
  }, TRAFFIC_THROTTLE_MS);
}

function listen(source, kind, handler) {
  source.addEventListener(kind, (message) => {
    try { handler(JSON.parse(message.data)); } catch (error) { /* a malformed event is skipped */ }
  });
}

function connectLive() {
  if (!window.EventSource) { $("liveText").textContent = "Polling"; return; }
  const source = new EventSource(`/api/events?token=${encodeURIComponent(TOKEN)}`);
  source.addEventListener("open", () => setLive(true));
  source.addEventListener("error", () => setLive(false));
  listen(source, "traffic", scheduleTraffic);
  listen(source, "paused", () => poll("/api/paused", (paused) => updatePaused(paused)));
  listen(source, "config", onConfigEvent);
  listen(source, "settings", onSettingsEvent);
}

for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("close", () => {
    if (!live.pending || document.querySelector("dialog[open]")) return;
    const event = live.pending;
    live.pending = null;
    applyLiveConfig({ ...event, summary: "" }).catch(() => {});
  });
}
