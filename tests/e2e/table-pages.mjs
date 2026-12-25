/** Made-up pages with lists of several kinds. */
export const flats = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, rooms: i % 3 + 1, area: 30 + (i * 17) % 60, price: 4_000_000 + ((i * 7919) % 97) * 100_000, floor: i % 9 + 1, metro: ["Сокол", "Аэропорт", "Динамо"][i % 3], sold: i % 7 === 3, old: i % 5 === 1 }));
const spaced = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, "\u00a0");

export const card = (f) => `<article class="card${f.sold ? " card--sold" : ""} c${f.id % 2 ? "odd" : "even"}"><a class="pic" href="/flat/${f.id}"><img alt="Фото" width="80" height="60" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="></a>
${f.sold ? '<div class="badge">Бронь</div>' : ""}<h3 class="card__title"><a href="/flat/${f.id}">${f.rooms}-комн. квартира, ${f.floor}/9 эт.</a></h3>
<div class="card__price${f.old ? " card__price--sale" : ""}"><span>${spaced(f.price)}</span> <span class="cur">₽</span></div>${f.old ? `<s class="card__was">${spaced(f.price + 500000)} ₽</s>` : ""}
<ul class="facts"><li><span>Площадь</span><span>${f.area} м²</span></li><li><span>Метро</span><span>${f.metro}</span></li></ul><button class="like" onclick="window.liked = ${f.id}">Нравится</button></article>`;
const head = (title) => `<!doctype html><html lang="ru"><meta charset="utf-8"><title>${title}</title><style>body{font:15px sans-serif;margin:20px;max-width:1100px}nav a{margin-right:12px}.card{border:1px solid #ccc;border-radius:8px;padding:10px;margin:0 0 10px}.facts{display:flex;gap:16px;padding:0;margin:6px 0;list-style:none}.facts span+span{margin-left:6px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.grid .card{margin:0}td,th{border:1px solid #ccc;padding:4px 10px}.cells{display:grid;grid-template-columns:repeat(3,1fr)}.row{display:flex}.row>div{flex:1}</style><nav><a href="/a">Купить</a><a href="/b">Снять</a><a href="/c">Ипотека</a><a href="/d">Журнал</a></nav>`;

export const PAGES = {
  cards: () => `${head("Квартиры")}<h1>Сорок квартир</h1><div id="list" class="grid">${flats.map(card).join("\n")}</div><footer>Конец</footer>`,
  blocks: () => `${head("Квартиры столбиком")}<h1>Сорок квартир</h1><section id="list"><h2>Все</h2>${flats.map((f, i) => card(f) + (i === 9 ? '<aside class="ad">Реклама: ипотека 5%</aside>' : "")).join("\n<!-- между -->\n")}<p class="end">Это всё</p></section>`,
  table: () => `${head("Таблица")}<table id="list"><caption>Города</caption><thead><tr><th rowspan="2">Город</th><th rowspan="2">Округ</th><th colspan="2">Население</th></tr><tr><th>2015</th><th>2025</th></tr></thead><tbody>
<tr><td>Москва</td><td rowspan="2">Центр</td><td>12 197 596</td><td>13 258 262</td></tr><tr><td>Тула</td><td>485 930</td><td>461 692</td></tr><tr class="odd"><td>Казань</td><td>Поволжье</td><td>1 205 651</td><td>1 329 825</td></tr>
<tr><td colspan="4">Далее города поменьше</td></tr><tr><td>Псков</td><td>Северо-Запад</td><td>206 730</td><td>187 000</td></tr></tbody><tfoot><tr><td colspan="4">Источник выдуман</td></tr></tfoot></table>`,
  rows: () => `${head("Строки")}<div id="list" role="table"><div class="row" role="row"><div role="columnheader">Товар</div><div role="columnheader">Вес</div><div role="columnheader">Цена</div></div>${[["Гречка", "800 г", "89,90 ₽"], ["Рис", "1,5 кг", "149 ₽"], ["Мука", "2 кг", "78,50 ₽"], ["Соль", "500 г", "25 ₽"]].map((r) => `<div class="row" role="row">${r.map((c) => `<div role="cell">${c}</div>`).join("")}</div>`).join("")}</div>`,
  cells: () => `${head("Ячейки")}<div id="list" class="cells">${["Валюта", "Курс", "Дата", "Доллар", "79,10", "12 дек", "Евро", "92,44", "11 дек", "Юань", "11,20", "14 дек", "Тенге", "0,152", "1 дек"].map((c) => `<div>${c}</div>`).join("")}</div>`,
  turns: () => `${head("Словарь")}<dl id="list">${[["Абакан", "165 000 жителей"], ["Бийск", "181 000 жителей"], ["Вологда", "307 000 жителей"], ["Галич", "16 000 жителей"]].map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("")}</dl>`,
};

/* ---------- pages that change by themselves ---------- */

const script = (code) => `<script>${code}</script>`;
const make = "const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };";
const small = (n) => ({ ...flats[(n - 1) % 40], id: n, price: 4_000_000 + ((n * 7919) % 997) * 10_000 });

export const LIVE = {
  /** Twenty more rows whenever the end comes into sight, up to four hundred. */
  endless: () => `${head("Лента")}<div id="list">${flats.slice(0, 20).map(card).join("\n")}</div><div id="end" style="height:40px">…</div>${script(`${make}
    const all = ${JSON.stringify(Array.from({ length: 400 }, (_, i) => card(small(i + 1))))}; let n = 20;
    new IntersectionObserver(([e]) => { if (!e.isIntersecting || n >= 400) return; setTimeout(() => { list.append(...all.slice(n, n += 20).map(el)); }, 60); }, { rootMargin: "200px" }).observe(end);
    setInterval(() => { const r = end.getBoundingClientRect(); if (r.top < innerHeight + 200 && n < 400) list.append(...all.slice(n, n += 20).map(el)); }, 300);`)}`,
  /** `change()` writes one price anew, `swap()` gives one card new elements, `add()` puts one on top, `renew()` draws the whole list again. */
  redraws: () => `${head("Перерисовка")}<main><div id="list">${flats.map(card).join("\n")}</div></main>${script(`${make}
    const nodes = [...list.children], html = (id, price) => ${JSON.stringify(card({ ...flats[0], id: 777, price: 1 }))}.replaceAll("777", id).replace('<span>1</span>', '<span>' + price + '</span>');
    window.change = () => { nodes[5].querySelector('.card__price span').firstChild.data = '1 000 000'; };
    window.swap = () => { const fresh = el(html(3, '2 000 000')); nodes[2].replaceWith(fresh); nodes[2] = fresh; };
    window.add = () => { const fresh = el(html(500, '3 000 000')); list.insertBefore(fresh, nodes[0]); nodes.unshift(fresh); };
    window.renew = () => { const box = document.createElement('div'); box.id = 'list'; box.append(...nodes.map((n) => n.cloneNode(true))); document.getElementById('list').replaceWith(box); };`)}`,
  /** Puts its own order back all the time. */
  stubborn: () => `${head("Упрямая")}<div id="list">${flats.slice(0, 12).map(card).join("\n")}</div>${script(`const own = [...list.children]; new MutationObserver(() => { if (own.some((n, i) => list.children[i] !== n)) list.append(...own); }).observe(list, { childList: true });`)}`,
  /** Draws only the rows in sight, each at a place of its own. */
  sight: () => `${head("Окно")}<style>#list{position:relative;height:6000px}#list .card{position:absolute;left:0;right:0;height:130px;overflow:hidden}</style><div id="list"></div>${script(`${make}
    const all = ${JSON.stringify(flats.map(card))}; const drawn = new Map();
    const draw = () => { const from = Math.max(0, Math.floor((scrollY - 200) / 150)), to = Math.min(40, from + 9); for (const [i, n] of drawn) if (i < from || i >= to) { n.remove(); drawn.delete(i); } for (let i = from; i < to; i++) if (!drawn.has(i)) { const n = el(all[i]); n.style.top = i * 150 + 'px'; list.append(n); drawn.set(i, n); } };
    addEventListener('scroll', draw); draw();`)}`,
  /** Ten rows on each of fourteen pages, which link to the next one. */
  paged: (page) => `${head(`Страница ${page}`)}<div id="list">${Array.from({ length: 10 }, (_, i) => card(small((page - 1) * 10 + i + 1))).join("\n")}</div><nav class="pages">${page > 1 ? `<a href="/paged?p=${page - 1}">Назад</a>` : ""}<span aria-current="page">${page}</span>${page < 14 ? `<a href="/paged?p=${page + 1}">Далее</a>` : ""}</nav>${script("window.ran = (window.ran ?? 0) + 1;")}`,
  button: () => `${head("Кнопка")}<div id="list">${flats.slice(0, 10).map(card).join("\n")}</div><button id="more" onclick="grow()">Показать ещё</button>${script(`${make} const all = ${JSON.stringify(flats.map(card))}; let n = 10; window.grow = () => setTimeout(() => { list.append(...all.slice(n, n += 10).map(el)); if (n >= 40) more.remove(); }, 100);`)}`,
  /** Runs nothing from a string, and has names that would be markup. */
  strict: () => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'unsafe-inline'; require-trusted-types-for 'script'"><title>Strict</title><table id="list"><thead><tr><th>&lt;img src=x onerror=alert(1)&gt;</th><th>Formula</th></tr></thead><tbody>${["=1+1", "@SUM(A1)", "+7 900", "&lt;script&gt;alert(1)&lt;/script&gt;"].map((s, i) => `<tr><td>${s}</td><td>${i} | \`x\` [y](javascript:alert(1))</td></tr>`).join("")}</tbody></table>`,
  big: () => `${head("Две тысячи")}<div id="list">${Array.from({ length: 2000 }, (_, i) => card(small(i + 1))).join("\n")}</div>`,
};
