/** A made-up phone operator: a sign-in, a slow page, a list of bills to download and a button that pays. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { start, until, url } from "./browser.mjs";

const page = (title, body) => `<!doctype html><html lang="ru"><title>${title}</title><meta charset="utf-8"><body>${body}</body></html>`;
export const month = (n, now = new Date()) => { const d = new Date(now.getFullYear(), now.getMonth() + n, 1); return `${new Intl.DateTimeFormat("ru", { month: "long" }).format(d)} ${d.getFullYear()}`; };
export const seen = { paid: 0, deleted: 0, asked: [] };
/** What a test changes about the site: `layout`, `button`, `captcha`, `away`, `rows`. */
export const how = { layout: "old", button: "Скачать", captcha: false, away: "", rows: 3, slow: 900 };

const NEEDS = `<script>if (!document.cookie.includes("in=1")) location.replace("/login");</script>`;
const PAGES = {
  "/login": () => page("Вход", `<script>if (document.cookie.includes("in=1")) location.replace("/account");</script><h1>Вход</h1><form onsubmit="event.preventDefault(); if (pass.value) { document.cookie = 'in=1'; location.href = '/account'; }">
    <label>Телефон <input name="phone"></label><label>Пароль <input type="password" id="pass" name="pass"></label><button>Войти</button></form>`),
  "/account": () => page("Кабинет", `${NEEDS}<h1>Кабинет</h1><div id="menu">Загрузка…</div><script>setTimeout(() => { menu.innerHTML = ${JSON.stringify(how.layout === "old"
    ? "<nav><a href='/tariff'>Тариф</a> <a href='/bills' id='bills'>Счета</a></nav>" : "<section><h2>Разделы</h2><ul><li><p>Новое</p></li><li><div><a class='x9' href='/bills'>Счета</a></div></li></ul></section>")}; }, ${how.slow});</script>`),
  "/bills": () => page("Счета", `${how.captcha ? "<div class='g-recaptcha' style='width:300px;height:80px;background:#ccc'>robot?</div>" : ""}<h1>Счета</h1><table>${Array.from({ length: how.rows }, (_, i) => `<tr><td>${month(-1 - i)}</td><td><a href="/files/bill-${i}.html" download>${how.button}</a></td></tr>`).join("")}</table>`),
  "/pay": () => page("Оплата", `<h1>Оплата</h1><label>Сумма <input name="sum" id="sum"></label><button id="go" onclick="fetch('/paid?sum=' + sum.value); document.title = 'Оплачено'">Оплатить</button>`),
  "/card": () => page("Карта", `<h1>Карта</h1><form onsubmit="return false"><label>Имя <input name="who"></label><label>Номер карты <input name="cardnumber" autocomplete="cc-number"></label><label>CVC <input name="cvc"></label></form>
    <form onsubmit="return false"><p>Код из SMS</p><input name="x1" inputmode="numeric" maxlength="6"></form><label>Заметка <input name="note"></label><p id="fake">Обычный текст</p><button id="b">Показать</button>`),
  "/form": () => page("Заявка", `<h1>Заявка</h1><form method="post" onsubmit="event.preventDefault(); document.title = 'Отправлено'"><label>Тема <input name="topic"></label><button>Дальше</button></form>
    <form role="search" onsubmit="event.preventDefault(); document.title = 'Найдено ' + q.value"><input type="search" id="q" aria-label="Поиск"></form><label><input type="checkbox" id="all"> Все</label><select aria-label="Год"><option>2025</option><option>2026</option></select><div role="button" tabindex="0" style="width:30px;height:30px;background:#aaa"></div>`),
  "/open": () => page("Окна", `<h1>Окна</h1><button onclick="window.open('/form')">Открыть окно</button>`),
  "/jump": () => page("Прыжок", how.away ? `<script>location.href = ${JSON.stringify(how.away)};</script>` : "<h1>Прыжок</h1><button>Показать</button>"),
};
export const answer = (path) => {
  const at = path.split("?")[0];
  seen.asked.push(path);
  if (at === "/paid") seen.paid++;
  if (at.startsWith("/files/")) return `Счёт ${at}`;
  return PAGES[at]?.() ?? page("Страница", "<h1>Страница</h1><p>Просто текст.</p>");
};

/** The browser with fnq, the site, and a download folder of its own. The limits are short, so that a test need not wait long. */
export async function begin({ dl }) {
  const b = await start({ answer, settings: { download: { default_directory: dl, prompt_for_download: false } }, ignore: ["--disable-popup-blocking"], prepare: (ext) => {
    const file = join(ext, "lib/replay/play.js");
    const text = readFileSync(file, "utf8").replace("const LIMIT = 30_000", "const LIMIT = 4_000").replace("const SIGN = 2_500", "const SIGN = 1_200");
    writeFileSync(file, text);
  } });
  const ours = await b.open(url("replay.html"));
  const cdp = await b.context.newCDPSession(ours);
  await cdp.send("Browser.setDownloadBehavior", { behavior: "default" }); // or Playwright takes every file for itself
  const errors = [];
  b.worker.on("console", (m) => errors.push(m.text()));
  ours.on("pageerror", (e) => errors.push(String(e)));
  const ask = async (action, more = {}) => {
    const reply = await b.send(ours, { action, ...more });
    if (reply?.error) throw Object.assign(new Error(reply.error.message), { code: reply.error.code });
    return reply?.ok;
  };
  const text = (key, ...values) => ours.evaluate(([k, v]) => chrome.i18n.getMessage(k, v), [key, values]);
  const now = () => ask("replay");
  const phase = (name) => until(async () => (await now()).run?.phase === name, `the run is at ${name}: ${errors.slice(-5)}`);
  const over = async (id) => { let last; await until(async () => { last = (await ask("replay_list")).find((r) => r.id === id)?.runs[0]; return last && last.result !== "running" && !(await now()).run; }, `the run ends: ${errors.slice(-5)}`); return last; };
  /** The tab in which the run works. */
  const place = async () => { const { tab } = (await now()).run; const address = await ours.evaluate(async (id) => (await chrome.tabs.get(id)).url, tab); let found; await until(() => (found = b.context.pages().filter((p) => p !== ours && p.url() === address).at(-1)), "the tab of the run"); return found; };
  return { ...b, ours, errors, ask, text, now, phase, over, place };
}
