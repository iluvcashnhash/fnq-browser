import { attempt, el, icon, send, t, translate } from "./lib/ui.js";

translate();
const WAIT = 700; // a click or a key meant for another window must not answer
const box = document.querySelector("#ask");
let shown = null;

const button = (label, answer, look = "") => el("button", { class: `button ${look}`, disabled: true, onclick: attempt(async () => {
  for (const b of box.querySelectorAll("button")) b.disabled = true;
  await send({ action: "agent_answer", id: shown, answer });
}) }, t(label));

function draw(asks) {
  const ask = asks[0];
  if (ask?.id === shown) return;
  shown = ask?.id ?? null;
  if (!ask) return box.replaceChildren();
  const who = el("p", { class: "who" }, icon("robot"), el("span", {}, el("b", {}, ask.name), el("small", { class: "muted" }, t("agentFrom", ask.app))));
  const [first, last] = ask.kind === "access"
    ? [[el("h1", {}, t("agentAccess")), el("p", {}, t("agentAccessNote")), el("p", { class: "muted" }, t("agentSecretsNote"))],
      [button("agentAsk", "ask", "main"), button("agentFree", "free"), button("agentRefuse", "no", "danger")]]
    : [[el("h1", {}, t(`agentTool_${ask.tool}`)), ask.place ? el("p", { class: "place" }, ask.place) : null, ask.detail ? el("pre", { class: "detail" }, ask.detail) : null,
      ...(ask.also ?? []).map((line) => el("p", { class: "also" }, icon("alert"), line)), ask.always ? el("p", { class: "muted" }, t("agentLoginNote")) : null],
    [button("agentYes", "yes", "main"), button("agentNo", "no"), ask.always ? null : button("agentFree", "free")]];
  box.replaceChildren(who, ...first.filter(Boolean), el("div", { class: "answers" }, ...last.filter(Boolean)));
  setTimeout(() => { if (shown === ask.id) for (const b of box.querySelectorAll("button")) b.disabled = false; }, WAIT);
}

chrome.storage.session.onChanged.addListener((c) => { if (c.agentAsks) draw(c.agentAsks.newValue ?? []); });
draw((await chrome.storage.session.get("agentAsks")).agentAsks ?? []);
