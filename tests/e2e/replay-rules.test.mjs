/** The rules of repeated steps that need no browser: risky words, changing values, schedules. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { risk } from "../../extension/lib/replay/words.js";
import { expand, literal, questions, suggest, tidyName } from "../../extension/lib/replay/values.js";
import { due, next } from "../../extension/lib/replay/when.js";

const button = (name, more = {}) => risk({ kind: "button", name, signs: {}, near: "", form: null, ...more });
const link = (name, more = {}) => button(name, { kind: "link", ...more });

test("whatever pays, sends, publishes, deletes, orders or confirms asks", () => {
  for (const name of ["Оплатить", "оплатить 500 ₽", "Оплата", "Купить сейчас", "Заказать", "Оформить заказ", "Отправить", "Опубликовать", "Удалить", "Подтвердить", "Подтверждаю",
    "Перевести", "Подписаться", "Отписаться", "Согласен", "Принять", "Отменить заказ", "Пополнить баланс", "Подключить услугу", "Отключить", "Забронировать", "Разместить объявление", "Да", "ОК",
    "Pay", "Pay now", "Buy", "Place order", "Checkout", "Check out", "Send", "Submit", "Publish", "Post", "Delete", "Remove", "Confirm", "Subscribe", "Unsubscribe", "Transfer", "I agree", "Accept all", "Donate", "Book now", "Cancel subscription", "Yes", "OK", "Sign up", "DELETE"]) {
    assert.equal(button(name), "words", name);
    if (!/^(оплата)$/i.test(name)) assert.equal(link(name), "words", `link ${name}`);
  }
});
test("ordinary steps do not ask", () => {
  for (const name of ["Скачать счёт", "Счета", "Показать", "Войти", "Далее", "Детализация", "Ноябрь 2026", "Загрузить PDF", "Настройки", "Дальше", "Закрыть",
    "Download bill", "Bills", "Show", "Next", "Continue", "Sign in", "Log in", "Details", "Spain", "Postal code", "Settings", "Display", "Information"]) assert.equal(button(name), null, name);
  for (const name of ["История платежей", "Мои заказы", "Платежи", "Payments", "Order history", "My orders", "Подписки"]) assert.equal(link(name, { signs: { href: "/x" } }), null, name);
});
test("a plain word asks when what surrounds it is risky", () => {
  assert.equal(button("Продолжить", { near: "Подтвердите платёж" }), "words");
  assert.equal(button("Continue", { near: "Payment" }), "words");
  assert.equal(button("", { signs: { id: "delete-account" } }), "words");
  assert.equal(button("Go", { signs: { testid: "pay_button" } }), "words");
  assert.equal(link("x", { signs: { href: "/items/5/delete" } }), "words");
});
test("a form asks unless it is a search or a sign-in, and only that can be cleared", () => {
  const form = { method: "post", search: false, password: false };
  assert.equal(button("Показать", { form }), "form");
  assert.equal(button("Показать", { form: { ...form, method: "" } }), "form");
  assert.equal(button("Показать", { form, mark: "calm" }), null);
  assert.equal(button("Найти", { form: { ...form, search: true } }), null);
  assert.equal(button("Войти", { form: { ...form, password: true } }), null);
  assert.equal(button("Оплатить", { form: { ...form, search: true }, mark: "calm" }), "words");
  assert.equal(button("Оплатить", { form: { ...form, password: true }, mark: "calm" }), "words");
  assert.equal(button("Показать", { mark: "ask" }), "own");
  assert.equal(button("", { nameless: true, mark: "calm" }), "place");
});
test("spaces, invisible letters and look-alikes do not hide a word", () => {
  for (const name of ["Оп\u00adлатить", "О\u200bплатить", "Уда\u2060лить", "  Pay ", "P\u200bay", "Подтвердить\u00a0платёж", "ОПЛАТИТЬ", "Ｐａｙ"]) assert.equal(button(name), "words", JSON.stringify(name));
});

const now = new Date(2026, 11, 24, 10, 0);
test("values follow the calendar", () => {
  const all = { "{today|dd.MM.yyyy|ru}": "24.12.2026", "{today|d MMMM yyyy|ru}": "24 декабря 2026", "{last_month|LLLL yyyy|ru}": "ноябрь 2026", "{last_month|LLLL yyyy|en}": "November 2026",
    "{last_month|dd.MM.yyyy|ru}": "01.11.2026", "{last_month_end|yyyy-MM-dd|en}": "2026-11-30", "{this_month|MM.yyyy|ru}": "12.2026", "{month_end|dd|ru}": "31", "{yesterday|dd.MM.yy|ru}": "23.12.26" };
  for (const [token, is] of Object.entries(all)) assert.equal(expand(`<${token}>`, { now }), `<${is}>`);
  assert.equal(expand("{last_month|yyyy-MM|en}", { now: new Date(2027, 0, 31) }), "2026-12");
  assert.equal(expand("{last_month_end|yyyy-MM-dd|en}", { now: new Date(2028, 2, 31) }), "2028-02-29");
});
test("braces that a person typed stay as they are", () => {
  for (const text of ["{today|dd.MM.yyyy|ru}", "{ a }", "{{x}}", "}{", "{ask|Who?}"]) assert.equal(expand(literal(text), { now }), text);
  assert.equal(expand("{nonsense|x|y}", { now }), "{nonsense|x|y}");
});
test("questions are collected once and answered", () => {
  const steps = [{ do: "type", text: "{ask|Which number?}" }, { do: "click", target: { name: "{ask|Which month?}" } }, { do: "type", text: "a {ask|Which number?}" }, { do: "type", text: literal("{ask|no}") }];
  assert.deepEqual(questions(steps), ["Which number?", "Which month?"]);
  assert.equal(expand(steps[2].text, { now, answers: { "Which number?": "{ask|x}" } }), "a {ask|x}");
  assert.throws(() => expand(steps[0].text, { now, answers: {} }), /no answer/);
});
test("a month or a day in a name is offered as a value that changes", () => {
  const offer = (text) => suggest(literal(text), now)?.text;
  assert.equal(offer("Счёт за Ноябрь 2026"), "Счёт за {last_month|LLLL yyyy|ru}");
  assert.equal(offer("Bill for November 2026, PDF"), "Bill for {last_month|LLLL yyyy|en}, PDF");
  assert.equal(offer("24.12.2026"), "{today|dd.MM.yyyy|ru}");
  assert.equal(offer("2026-11-01"), "{last_month|yyyy-MM-dd|en}");
  assert.equal(offer("bill-2026-11.pdf"), "bill-{last_month|yyyy-MM|en}.pdf");
  for (const text of ["Ноябрьский", "Счёт 124.12.20261", "Скачать", "Март 2025"]) assert.equal(offer(text), undefined, text);
});
test("a folder made of values cannot lead out of its place", () => {
  assert.equal(tidyName("Счёт: ноябрь/2026?"), "Счёт ноябрь 2026");
  assert.equal(tidyName("../../.zshrc"), "zshrc");
  assert.equal(tidyName("a\u0000b\u202egnp.exe"), "abgnp.exe");
  assert.equal(tidyName("  "), "");
});

const at = (...parts) => new Date(...parts).getTime();
test("schedules", () => {
  const month = { every: "month", on: 1, at: "09:00" };
  assert.equal(next(month, now.getTime()), at(2027, 0, 1, 9));
  assert.equal(next(month, at(2027, 0, 1, 9)), at(2027, 1, 1, 9));
  assert.equal(next({ ...month, on: 31 }, at(2027, 1, 1)), at(2027, 1, 28, 9));
  assert.equal(next({ ...month, on: 31 }, at(2027, 1, 28, 9)), at(2027, 2, 31, 9));
  assert.equal(next({ every: "week", on: 1, at: "08:30" }, now.getTime()), at(2026, 11, 28, 8, 30));
  assert.equal(next({ every: "day", on: 0, at: "10:00" }, now.getTime()), at(2026, 11, 25, 10));
});
test("missed turns become one", () => {
  const day = { every: "day", on: 0, at: "09:00" };
  assert.equal(due(day, at(2026, 11, 10, 9), now.getTime()), at(2026, 11, 24, 9));
  assert.equal(due(day, at(2026, 11, 24, 9), now.getTime()), null);
  assert.equal(due({ every: "month", on: 1, at: "09:00" }, at(2026, 10, 5), now.getTime()), at(2026, 11, 1, 9));
  assert.equal(due({ every: "month", on: 1, at: "09:00" }, at(2026, 11, 5), now.getTime()), null);
});
