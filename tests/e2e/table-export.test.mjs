/** What leaves a table: CSV, cells for the clipboard, Markdown and XLSX. Needs no browser. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import "../../extension/table/values.js";
import "../../extension/table/formula.js";
import "../../extension/table/sheet.js";
import "../../extension/table/export.js";

const { sheet, export: out } = globalThis.fnqTable;
const make = (lang = "ru") => sheet.make({ lang, columns: [{ id: "name", name: "Название" }, { id: "price", name: "Цена" }, { id: "when", name: "Дата" }], rows: [
  { id: 1, href: "https://example.org/1", cells: { name: 'Дом; "у леса"', price: "9 500 000,50 ₽", when: "12.12.2025" } },
  { id: 2, href: "https://example.org/2", cells: { name: "=HYPERLINK(\"http://evil\")", price: "по запросу", when: "13.12.2025 14:30" } },
  { id: 3, href: "javascript:alert(1)", cells: { name: " +7 999 000", price: "−500 ₽", when: "" } },
] });
const rowsOf = (s) => sheet.view(s).rows;

test("CSV for Russian settings and for English ones", () => {
  const s = make();
  const csv = out.csv(out.cells(s, rowsOf(s), "Ссылка"), { comma: true });
  assert.ok(csv.startsWith("\ufeff"));
  assert.deepEqual(csv.slice(1).split("\r\n"), ["Название;Цена, ₽;Дата;Ссылка", '"Дом; ""у леса""";9500000,5;2025-12-12;https://example.org/1',
    '"\'=HYPERLINK(""http://evil"")";по запросу;2025-12-13 14:30;https://example.org/2', "'+7 999 000;-500;;", ""]);
  const english = out.csv(out.cells(s, rowsOf(s)), { comma: false }).split("\r\n");
  assert.equal(english[0], '\ufeffНазвание,"Цена, ₽",Дата');
  assert.equal(english[1], '"Дом; ""у леса""",9500000.5,2025-12-12');
});

test("no text of a page becomes a formula", () => {
  for (const evil of ["=1+1", "+1+1", "-1+1", "@SUM(A1)", "\t=1", "\r=1", "  =1", "＝1", "\u00a0=1", "\u200b=1", "|=1"]) {
    const s = sheet.make({ columns: [{ id: "a", name: evil }], rows: [{ id: 1, cells: { a: evil } }, { id: 2, cells: { a: "x" } }] });
    for (const text of [out.csv(out.cells(s, s.rows), {}), out.tsv(out.cells(s, s.rows), {})])
      for (const line of text.replace("\ufeff", "").split(/\r?\n/)) assert.doesNotMatch(line.replace(/^"/, ""), /^[\s\u200b]*[=+\-@＝]/, JSON.stringify([evil, line]));
  }
});

test("cells for the clipboard keep to their lines", () => {
  const s = make();
  const lines = out.tsv(out.cells(s, rowsOf(s)), { comma: true }).split("\n");
  assert.equal(lines.length, 4);
  assert.ok(lines.every((l) => l.split("\t").length === 3));
});

test("Markdown escapes what a page could have put in", () => {
  const s = sheet.make({ columns: [{ id: "a", name: "A|B" }, { id: "b", name: "N" }], rows: [{ id: 1, href: "https://example.org/a)b", cells: { a: "x | [y](javascript:1) <b>`*_", b: "5" } }] });
  const md = out.markdown(out.cells(s, s.rows), { linked: true }).split("\n");
  assert.equal(md[0], "| A\\|B | N |");
  assert.equal(md[1], "| --- | ---: |");
  assert.equal(md[2], "| [x \\| \\[y\\](javascript:1) \\<b>\\`\\*\\_](https://example.org/a%29b) | 5 |");
});

test("XLSX is a sound file with typed cells and no formulas", () => {
  const s = make();
  const bytes = out.xlsx(out.cells(s, rowsOf(s), "Ссылка"), "Квартиры: [дёшево]/?*");
  const dir = mkdtempSync(join(tmpdir(), "fnq-xlsx-"));
  try {
    const file = join(dir, "t.xlsx");
    writeFileSync(file, bytes);
    execFileSync("/usr/bin/unzip", ["-tq", file]);
    const xml = execFileSync("/usr/bin/unzip", ["-p", file, "xl/worksheets/sheet1.xml"], { encoding: "utf8" });
    assert.match(xml, /<c r="B2" s="\d"><v>9500000.5<\/v><\/c>/);
    assert.match(xml, /<c r="C2" s="\d"><v>46003<\/v><\/c>/);
    assert.match(xml, /<t xml:space="preserve">=HYPERLINK\(&quot;http:\/\/evil&quot;\)<\/t>/);
    assert.doesNotMatch(xml, /<f>|javascript:/);
    const book = execFileSync("/usr/bin/unzip", ["-p", file, "xl/workbook.xml"], { encoding: "utf8" });
    assert.match(book, /name="Квартиры дёшево"/);
    execFileSync("/usr/bin/xmllint", ["--noout", "-"], { input: xml });
  } finally { rmSync(dir, { recursive: true }); }
});

test("control characters of a page do not break the file", () => {
  const s = sheet.make({ columns: [{ id: "a", name: "A" }], rows: [{ id: 1, cells: { a: "a\u0000b\u000bc\ufffe\ud800d&<" } }] });
  const text = new TextDecoder().decode(out.xlsx(out.cells(s, s.rows), "x"));
  assert.match(text, /<t xml:space="preserve">ab ?cd&amp;&lt;<\/t>/);
});
