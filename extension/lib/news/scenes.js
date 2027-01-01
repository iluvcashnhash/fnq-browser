/**
 * The scenes on the page with the news. Each fills its place on the stage and is played by hand. They are toys: all data
 * is made up or stays on the page, and nothing in the browser changes.
 */
import { PLACES } from "../mask/data.js";
import { MAC } from "../system.js";
import { el, icon, t } from "../ui.js";

const still = matchMedia("(prefers-reduced-motion: reduce)");
const press = (buttons, pressed) => { for (const b of buttons) b.setAttribute("aria-pressed", String(b === pressed)); };
const hint = (name) => el("p", { class: "hint", role: "status" }, t(name));

/* ---------- what a site sees ---------- */

const SYSTEMS = ["Windows", "macOS", "Linux"];
const LETTERS = "·×+*";

/** The page of a site, and the masks that one can put on in front of it. */
export function masks(stage) {
  const language = chrome.i18n.getUILanguage(), russian = language.startsWith("ru");
  const spoken = (tag) => new Intl.DisplayNames(language, { type: "language" }).of(tag.split("-")[0]);
  const clock = (timeZone) => new Date().toLocaleTimeString(language, { timeZone, hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  const city = ({ name }) => name[russian ? 1 : 0];
  const face = (place, system) => [city(place), clock(place.timezone), spoken(place.languages[0]), system];
  const own = () => [t("newsOwnPlace"), clock(), spoken(navigator.language), MAC ? "macOS" : navigator.userAgentData?.platform ?? ""];
  const place = (id) => PLACES.find((p) => p.id === id);

  const values = ["maskPlace", "newsTime", "maskLanguage", "maskSystem"].map((name) => ({ name, node: el("dd") }));
  const list = el("dl", {}, ...values.flatMap(({ name, node }) => [el("dt", {}, t(name)), node]), el("dt", {}, t("maskAddress")), el("dd", { class: "stays" }, t("maskReal")));
  let turn = 0, last = null;
  function wear(button, says, masked) {
    const mine = ++turn, began = performance.now();
    press(buttons, button);
    list.classList.toggle("masked", masked);
    const step = (now) => {
      if (mine !== turn) return;
      const share = still.matches ? 1 : Math.max(0, now - began) / 520;
      for (const [i, { node }] of values.entries()) {
        const sure = Math.ceil(says[i].length * Math.max(0, share * 1.5 - i * .12));
        node.textContent = says[i].slice(0, sure) + [...says[i].slice(sure)].map(() => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join("");
      }
      if (share < 1) requestAnimationFrame(step);
    };
    step(began);
  }
  const any = () => {
    const others = PLACES.filter((p) => p !== last && !["tokyo", "berlin"].includes(p.id));
    last = others[Math.floor(Math.random() * others.length)];
    return face(last, SYSTEMS[Math.floor(Math.random() * SYSTEMS.length)]);
  };
  const choice = (name, says, masked = true) => el("button", { type: "button", onclick: (e) => wear(e.currentTarget, says(), masked) }, name);
  const buttons = [choice(t("maskNone"), own, false), choice(city(place("tokyo")), () => face(place("tokyo"), "Windows")), choice(city(place("berlin")), () => face(place("berlin"), "Linux")), choice(t("newsAny"), any)];
  stage.append(el("div", { class: "card face" }, el("h3", {}, t("maskSeen")), list, el("div", { class: "picks" }, ...buttons)), hint("newsMasksHint"));
  buttons[0].click();
}

/* ---------- one tab with a way of its own ---------- */

const WAYS = [["vpn", "M27 20H37"], ["vpn", "M63 20H73"], ["", "M27 50H73"], ["", "M27 80H73"]];

/** Three tabs on their way to three sites. Only the first goes through a server, and that can be switched off. */
export function vpn(stage) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.append(...WAYS.map(([kind, d]) => {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("class", kind);
    path.setAttribute("d", d);
    return path;
  }));
  const state = el("small", { class: "state" }), works = el("small", { class: "state" }), sees = el("small"), said = hint("newsVpnHint");
  const stop = (kind, row, name, small) => el("div", { class: `stop ${kind} row-${row}` }, name, small);
  const plain = () => el("small", {}, t("newsUsual")), mine = () => el("small", {}, t("newsSeesYou"));
  const server = el("button", { type: "button", role: "switch", class: "stop server row-1", onclick: () => set(stage.classList.contains("off")) }, t("newsServer"), works);
  function set(on) {
    stage.classList.toggle("off", !on);
    server.setAttribute("aria-checked", String(on));
    state.textContent = t(on ? "newsByVpn" : "newsNoNet");
    works.textContent = t(on ? "newsServerOn" : "newsServerOff");
    sees.textContent = t(on ? "newsSeesServer" : "newsSeesNothing");
    said.textContent = t(on ? "newsVpnHint" : "newsVpnShut");
  }
  stage.append(svg, el("div", { class: "field" },
    stop("tab masked", 1, t("newsMasked"), state), stop("tab", 2, t("newsMail"), plain()), stop("tab", 3, t("newsMaps"), plain()), server,
    stop("site", 1, t("newsSite"), sees), stop("site", 2, t("newsSite"), mine()), stop("site", 3, t("newsSite"), mine())), said);
  set(true);
}

/* ---------- a file opens in the browser ---------- */

/** A folder with three files, and the window in which they open. */
export function pdf(stage) {
  const bar = (name) => el("div", { class: "bar" }, el("i"), el("i"), el("i"), name);
  const title = el("span"), heading = el("h3"), said = hint("newsPdfHint");
  const reader = el("div", { class: "card reader shut" }, bar(title), el("div", { class: "sheet" }, heading, ...Array.from({ length: 6 }, () => el("i"))));
  const files = ["newsTicket", "newsContract", "newsLecture"].map((name) => el("button", { type: "button", onclick: (e) => {
    press(files, e.currentTarget);
    reader.classList.add("shut");
    setTimeout(() => {
      title.textContent = `${t(name)}.pdf`;
      heading.textContent = t(name);
      reader.classList.remove("shut");
    }, still.matches ? 0 : 180);
    said.textContent = t("newsPdfOpen");
  } }, el("span", { class: "paper" }), t(name)));
  press(files, null);
  stage.append(reader, el("div", { class: "card finder" }, bar(el("span", {}, t("newsDownloads"))), el("div", { class: "files" }, ...files)), said);
}

/* ---------- one line for everything ---------- */

/** What is typed, and the rows under it: the best find first, the search right below. `n` numbers the texts. */
const EXAMPLES = [["folder", 1], ["equals", 2], ["equals", 3], ["folder", 4]];

/** An address bar that types examples by itself. */
export function address(stage) {
  const typed = el("span"), rows = el("div", { class: "rows" }), said = hint("newsAddressHint");
  let turn = 0;
  function type([sign, n], button) {
    const mine = ++turn, text = t(`newsType${n}`);
    press(buttons, button);
    const row = (picture, name, about) => el("div", {}, picture, el("b", {}, name), el("small", {}, about));
    const done = () => {
      typed.textContent = text;
      rows.replaceChildren(
        row(sign === "equals" ? el("i", {}, "=") : icon("folder"), t(`newsFind${n}`), t(sign === "equals" ? "newsCopies" : "newsOpens")),
        row(icon("search"), text, t("newsSearch")));
      said.textContent = t(`newsSays${n}`);
    };
    rows.replaceChildren();
    if (still.matches) return done();
    let at = 0;
    const step = () => {
      if (mine !== turn) return;
      typed.textContent = text.slice(0, ++at);
      if (at < text.length) setTimeout(step, 55); else done();
    };
    step();
  }
  const buttons = EXAMPLES.map((one) => el("button", { type: "button", onclick: (e) => type(one, e.currentTarget) }, t(`newsType${one[1]}`)));
  press(buttons, null);
  stage.append(el("div", { class: "card line" }, el("div", { class: "typed" }, icon("search"), typed), rows), el("div", { class: "picks" }, ...buttons), said);
}

/* ---------- a folder that is shut ---------- */

/** A folder with made-up tabs, which go out of sight when it is locked. */
export function lock(stage) {
  const inside = el("ul", {}, ...["newsTaxes", "newsDoctor", "newsGift"].map((name) => el("li", {}, icon("file"), t(name))));
  const shut = el("p", { class: "shut" }, icon("lock"), t("newsLocked")), said = hint("newsLockHint");
  const button = el("button", { type: "button", onclick: () => set(!stage.classList.contains("locked")) });
  function set(locked) {
    stage.classList.toggle("locked", locked);
    inside.hidden = locked;
    shut.hidden = !locked;
    button.textContent = t(locked ? "newsUnlock" : "newsLeave");
    said.textContent = t(locked ? "newsLockShut" : "newsLockHint");
  }
  stage.append(el("div", { class: "card safe" }, el("h3", {}, icon("folder"), t("newsPrivate")), el("div", { class: "inside" }, inside, shut), button), said);
  set(false);
}
