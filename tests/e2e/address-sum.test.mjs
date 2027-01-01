import assert from "node:assert/strict";
import { test } from "node:test";
import { sum } from "../../extension/lib/address/sum.js";

const shown = (text, language = "ru") => sum(text, language)?.text.replace(/[\u00a0\u202f]/g, " ") ?? null;
const all = (cases, language) => { for (const [text, result] of Object.entries(cases)) assert.equal(shown(text, language), result, text); };

test("sums", () => all({
  "2+2*2": "6", "2 + 2 =": "4", "(1+2)^2": "9", "2^3^2": "512", "-2^2": "-4", "-5+2": "-3", "1,5*2": "3", "1.5*2": "3", "4 500 / 3": "1 500", "7 × 8": "56", "7 х 8": "56", "9 ÷ 2": "4,5", "0,1+0,2": "0,3", "10 − 4": "6",
}));
test("percent", () => all({ "12% от 4500": "540", "12,5% от 4 500": "562,5", "100 + 10%": "110", "100 - 10%": "90", "200*10%": "20" }));
test("English numbers", () => all({ "1,000 * 2": "2,000", "12% of 4500": "540", "1.5*2": "3" }, "en"));
test("a comma is a point in Russian", () => assert.equal(shown("1,000 * 2"), "2"));
test("units", () => all({ "5 миль в км": "8,0467 км", "3,5 кг в г": "3 500 г", "100 f в c": "37,7778 °C", "-40 c в f": "-40 °F", "90 мин в ч": "1,5 ч", "100 км/ч в м/с": "27,7778 м/с", "2 л в галлоны": "0,5283 галл." }));
test("units in English", () => all({ "5 miles in km": "8.0467 km", "5 in in cm": "12.7 cm", "10 cm to inches": "3.937 in", "0 c to f": "32 °F" }, "en"));
test("what is copied has no spaces and no unit", () => {
  assert.equal(sum("3000000/2", "ru").copy, "1500000");
  assert.equal(sum("3000000/2", "en").copy, "1500000");
  assert.equal(sum("5 миль в км", "ru").copy, "8,0467");
});
test("what is no sum", () => {
  for (const text of ["", "2027", "-5", "50%", "физика", "8-800-555-35-35", "+7 999 123-45-67", "8 (800) 555-35-35", "2027-01-01", "2027-01", "01/02/2027", "1/2/2027", "24/7", "192.168.1.1/24", "1.2.3+1", "1/0", "2^99999", "c++", "2+", "2==", "=", "(2+3", "5 км в кг", "5 км в км", "5 миль", "iPhone 15 в кредит"]) assert.equal(sum(text, "ru"), null, text);
});
test("long and deep text does no harm", () => {
  assert.equal(sum("(".repeat(50000), "ru"), null);
  assert.equal(sum("1+".repeat(50000) + "1", "ru"), null);
  assert.equal(sum("1" + " ".repeat(50000) + "x", "ru"), null);
});
