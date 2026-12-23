import { attempt, el, explain, host, send, t, toast, translate } from "./lib/ui.js";

const $ = (s) => document.querySelector(s);
const PAGES = { origins: ["http://*/*", "https://*/*"] };
const NAMES = { codex: "Codex", claude: "Claude Code" };
translate();

let state = { on: false, wanted: false, grants: [], log: [] };

async function refresh() {
  state = await send({ action: "agents" });
  $("#on").checked = state.wanted;
  $("#state").textContent = t(state.on ? "agentsAreOn" : state.wanted ? "agentsWaiting" : "agentsAreOff");
  $("#pages").hidden = !state.wanted || await chrome.permissions.contains(PAGES);
  const { grants, log } = state;
  $("#grants").hidden = !grants.length;
  $("#grants").replaceChildren(el("h2", {}, t("agentsAllowed")), ...grants.map((g) => el("div", { class: "app" },
    el("span", {}, el("b", {}, g.name), el("small", { class: "muted" }, `${t("agentFrom", g.app)} · ${t(`agentMode_${g.mode}`)}`)),
    el("button", { class: "button", onclick: attempt(() => send({ action: "agent_grant", who: { name: g.name, app: g.app }, mode: null })) }, t("agentForget")))));
  $("#log").replaceChildren(el("h2", {}, t("agentsLog")), ...(log.length ? log.map((e) => el("div", { class: "call" },
    el("time", { class: "muted" }, new Date(e.when).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })),
    el("span", {}, el("b", {}, e.name), ` · ${t(`agentTool_${e.tool}`)}${e.place ? ` · ${e.place}` : ""}`),
    el("span", { class: "muted", data: { result: e.result } }, t(`agentResult_${e.result}`)),
    e.detail ? el("span", { class: "detail" }, e.detail) : null)) : [el("p", { class: "muted" }, t("agentsLogEmpty"))]));
}

function drawApps(apps) {
  $("#apps").replaceChildren(el("h2", {}, t("agentsConnect")), ...apps.map(({ app, found, connected, command }) => {
    const act = (op) => attempt(async (e) => {
      const button = e.currentTarget;
      button.disabled = true;
      try { drawApps(await host(op, { app })); toast(t(op === "agent_connect" ? "agentConnected" : "agentDisconnected", NAMES[app])); } finally { button.disabled = false; }
    });
    return el("div", { class: "app" },
      el("span", {}, el("b", {}, NAMES[app]), el("small", { class: "muted" }, t(connected ? "agentKnows" : found ? "agentWillRun" : "agentNotFound"))),
      connected ? el("button", { class: "button", disabled: !found, onclick: act("agent_disconnect") }, t("agentDisconnect"))
        : found ? el("button", { class: "button main", onclick: act("agent_connect") }, t("agentConnect")) : null,
      connected ? null : el("code", {}, command));
  }));
}

$("#on").addEventListener("change", attempt(async (e) => {
  const on = e.target.checked;
  try {
    // The browser shows its question only straight from a click, so it comes first.
    if (on) await chrome.permissions.request(PAGES).catch(() => false);
    await send({ action: "agents_turn", on });
  } finally { await refresh(); }
}));
$("#allow").addEventListener("click", attempt(async () => { await chrome.permissions.request(PAGES); await refresh(); }));
chrome.storage.session.onChanged.addListener((c) => { if (c.agentLog || c.agentGrants) refresh(); });

await refresh();
try { drawApps(await host("agent_apps")); } catch (e) { $("#apps").replaceChildren(el("p", {}, explain(e))); }
