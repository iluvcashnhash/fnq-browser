/** A board to look at and to move around in. Cards are written in the app; a tap on one opens it there. */
"use strict";
const world = document.querySelector("#world");
const lines = document.querySelector("#lines");
const told = document.querySelector("#told");
const folder = new URLSearchParams(location.search).get("folder") || null;
const t = (name) => browser.i18n.getMessage(name);
document.documentElement.lang = browser.i18n.getUILanguage();

async function ask(op, fields = {}) {
  const answer = JSON.parse(await fnqTransport.send(JSON.stringify({ op, ...fields })));
  if (answer.error) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
  return answer.ok;
}
async function allCards() {
  const cards = [];
  for (let offset = 0; offset !== null;) { const page = await ask("card_list", { folder, trashed: false, offset }); cards.push(...page.cards); offset = page.next; }
  return cards;
}

const view = { x: 0, y: 0, scale: 1 };
function place() {
  world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  document.body.style.setProperty("--x", `${view.x}px`);
  document.body.style.setProperty("--y", `${view.y}px`);
}

/** Texts of cards are data: they only ever become text. */
function el(name, fields, ...inside) { const e = Object.assign(document.createElement(name), fields); e.append(...inside); return e; }
function cardOf(card) {
  const e = el("article", { className: "card", tabIndex: 0 });
  e.dataset.id = card.id;
  e.dataset.color = card.color ?? "";
  e.setAttribute("aria-label", card.title || card.body.slice(0, 80) || card.source?.title || t("card"));
  e.style.left = `${card.x}px`; e.style.top = `${card.y}px`;
  if (card.w) e.style.width = `${card.w}px`;
  if (card.h) e.style.height = `${card.h}px`;
  if (card.title) e.append(el("b", {}, card.title));
  if (card.body) e.append(el("span", {}, card.body));
  if (card.source?.quote) e.append(el("q", {}, card.source.quote));
  const host = card.source && URL.canParse(card.source.url) ? new URL(card.source.url).hostname.replace(/^www\./, "") : null;
  if (host) e.append(el("a", { href: "#" }, host));
  return e;
}

let shown = false;
let links = new Map();
async function draw() {
  let cards;
  try { cards = await allCards(); } catch { told.textContent = t("failed"); return; }
  links = new Map(cards.map((card) => [card.id, card.source?.url]));
  told.textContent = cards.length ? "" : t("boardEmpty");
  const made = new Map(cards.map((card) => [card.id, { card, e: cardOf(card) }]));
  world.replaceChildren(lines, ...[...made.values()].map(({ e }) => e));
  lines.replaceChildren(...cards.filter((c) => made.has(c.parent)).map((c) => {
    const [from, to] = [made.get(c.parent), made.get(c.id)];
    const [x1, y1] = [from.card.x + from.e.offsetWidth / 2, from.card.y + from.e.offsetHeight];
    const [x2, y2] = [to.card.x + to.e.offsetWidth / 2, to.card.y];
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", `M${x1} ${y1} C ${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`);
    return path;
  }));
  if (!shown && cards.length) {
    shown = true;
    view.scale = 1;
    view.x = 18 - Math.min(...cards.map((c) => c.x));
    view.y = 130 - Math.min(...cards.map((c) => c.y));
    place();
  }
}

// One finger moves the board, two make it larger or smaller, a tap opens a card or its page.
const fingers = new Map();
let far = 0;
addEventListener("pointerdown", (e) => { fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size === 1) far = 0; });
addEventListener("pointermove", (e) => {
  const before = fingers.get(e.pointerId);
  if (!before) return;
  const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
  const now = [e.clientX, e.clientY];
  far += Math.hypot(now[0] - before[0], now[1] - before[1]);
  if (other) {
    const by = Math.hypot(now[0] - other[0], now[1] - other[1]) / Math.max(1, Math.hypot(before[0] - other[0], before[1] - other[1]));
    const scale = Math.min(3, Math.max(.2, view.scale * by));
    view.x = other[0] - (other[0] - view.x) * scale / view.scale;
    view.y = other[1] - (other[1] - view.y) * scale / view.scale;
    view.scale = scale;
  } else { view.x += now[0] - before[0]; view.y += now[1] - before[1]; }
  fingers.set(e.pointerId, now);
  place();
});
// A press by TalkBack comes without a finger, so a movement is forgotten soon after it has ended.
for (const end of ["pointerup", "pointercancel"]) addEventListener(end, (e) => { fingers.delete(e.pointerId); if (!fingers.size) setTimeout(() => { if (!fingers.size) far = 0; }, 300); });

async function open(target) {
  const card = target.closest?.(".card");
  if (!card) return;
  if (!target.closest("a")) return void ask("phone_card", { id: card.dataset.id });
  ask("phone_open", { url: links.get(card.dataset.id) });
}
addEventListener("click", (e) => { e.preventDefault(); if (far < 12) open(e.target); });
addEventListener("keydown", (e) => { if (e.key === "Enter") open(e.target); });

fnqTransport.onEvent((event) => { if (event.event === "changed") draw(); });
draw();
