// The order of the rows in the address bar, as the browser does it, against the cases that the new tab passes too.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { plain } from "../../extension/lib/score.js";

const root = resolve(import.meta.dirname, "../..");
const compiler = ["clang++", "g++"].find((name) => spawnSync(name, ["--version"]).status === 0);
const cases = JSON.parse(readFileSync(join(root, "tests/e2e/address-order.json"), "utf8"));
const KINDS = { sum: "Sum", address: "Address", search: "Search", again: "SearchAgain", tab: "Tab", folder: "Folder", board: "Board", book: "Book", media: "Media", do: "Do", mark: "Mark", item: "Item", card: "Card", old: "Old", page: "Page" };
const text = (s) => JSON.stringify(s);

test("the browser puts the rows in the same order as the new tab", { skip: !compiler && "no C++ compiler" }, () => {
  const names = [];
  const body = cases.map((c, n) => {
    const rows = c.rows.map(([kind, title, score, more = {}]) => ({ kind, title, score, ...more, name: `${kind} ${title}` }));
    if (c.sum) rows.push({ kind: "sum", title: c.sum, name: `sum ${c.sum}` });
    if (c.address) rows.push({ kind: "address", ...c.address, name: `address ${c.address.title}` });
    const [search, again] = c.fix?.found ? [c.fix.text, c.text] : [c.text, c.fix?.text];
    rows.push({ kind: "search", title: search, name: `search ${search}` });
    if (again) rows.push({ kind: "again", title: again, name: `search ${again}` });
    names.push(rows.map((r) => r.name));
    const list = rows.map((r) => `fnq::Row{fnq::Kind::k${KINDS[r.kind]}, u${text(plain(r.title))}, ${text(r.url ?? "")}, ${r.score ?? 0}, ${r.visits ?? 0}, ${r.typed ?? false}}`);
    return `show(${n}, fnq::Order({${list.join(", ")}}, u${text(plain(search))}));`;
  });
  const tmp = mkdtempSync(join(tmpdir(), "fnq-order-"));
  try {
    writeFileSync(join(tmp, "main.cc"), `#include <iostream>
#include "components/omnibox/browser/fnq_order.h"
static void show(int n, const std::vector<size_t>& order) { std::cout << n; for (size_t i : order) std::cout << ' ' << i; std::cout << '\\n'; }
static bool letter(char16_t c) { return (c >= u'0' && c <= u'9') || (c >= u'a' && c <= u'z') || (c >= u'\\u0430' && c <= u'\\u044f'); }
int main() {
${body.join("\n")}
const auto words = fnq::Words(u"  \\u00a0физика  4 ");
std::cout << "score " << words.size() << ' ' << fnq::Score(words, u"физика, 4 лекция", u"", letter) << ' ' << fnq::Score(words, u"астрофизика", u"14", letter) << ' ' << fnq::Score(words, u"физика", u"", letter) << ' ' << fnq::Order({}, u"").size() << '\\n';
}`);
    const from = join(root, "engine/chromium");
    execFileSync(compiler, ["-std=c++20", "-Wall", "-Wextra", "-Werror", "-fsanitize=address,undefined", "-I", from, join(tmp, "main.cc"), join(from, "components/omnibox/browser/fnq_order.cc"), "-o", join(tmp, "order")], { stdio: "pipe" });
    const lines = execFileSync(join(tmp, "order"), { encoding: "utf8" }).trim().split("\n");
    assert.equal(lines.pop(), "score 2 7 3 0 0");
    lines.forEach((line) => {
      const [n, ...order] = line.split(" ").map(Number);
      assert.deepEqual(order.map((i) => names[n][i]), cases[n].want, cases[n].name);
    });
    assert.equal(lines.length, cases.length);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
