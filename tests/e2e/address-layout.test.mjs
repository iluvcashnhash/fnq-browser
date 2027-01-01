import assert from "node:assert/strict";
import { test } from "node:test";
import { mistyped, otherLayout } from "../../extension/lib/address/layout.js";

test("both ways", () => {
  for (const [text, other] of [["нщгегиу", "youtube"], ["abpbrf", "физика"], ["ghbdtn vbh", "привет мир"], ["Ghbdtn", "Привет"], ["нщгегиуюсщь", "youtube.com"], ["`;", "ёж"]]) assert.equal(otherLayout(text), other, text);
});
test("nothing to change", () => { for (const text of ["", "2027", "12 + 3", "привет hello"]) assert.equal(otherLayout(text), null, text); });
test("what can be no English word and can be a Russian one", () => { for (const text of ["ghbdtn", "rfr ltkf", "gjujlf"]) assert.equal(mistyped(text), true, text); });
test("names and words stay what they are", () => {
  for (const text of ["https", "http", "html", "nginx", "github", "hello", "mysql", "xmlns", "grpc http", "css", "rhythm", "habr.com", "привет", "оптика", "2027"]) assert.equal(mistyped(text), false, text);
});
