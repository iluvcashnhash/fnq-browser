/** Turns a table into files and text. What came from a page never becomes a formula, a link that runs something, or markup. */
(() => {
const lib = (globalThis.fnqTable ??= {});
if (lib.export) return;
const { numeric } = lib.values;

const web = (href) => (/^https?:\/\//i.test(href ?? "") ? href : "");
/** Control characters, halves of emojis and line breaks have no place in a cell. */
const tidy = (s) => String(s).replace(/[\u0000-\u0008\u000e-\u001f\u007f\ufffe\uffff\u200b-\u200f\u2060\ufeff]/g, "").replace(/\p{Cs}/gu, "").replace(/\s+/g, " ").trim();

/**
 * The visible columns as `{ head, rows }`. A cell is `{ n, s, kind }`. With the name of a column for links the address of
 * each row stands at the end, if there are any.
 */
function cells(sheet, rows, link) {
  const columns = sheet.columns.filter((c) => !c.hidden);
  const linked = link && rows.some((r) => web(r.href));
  const head = columns.map((c) => ({ name: tidy(c.name), unit: tidy(c.unit ?? ""), kind: c.kind }));
  return {
    head: linked ? [...head, { name: link, unit: "", kind: "text" }] : head,
    rows: rows.map((r) => [...columns.map((c) => { const v = lib.sheet.value(sheet, c, r); return { n: numeric(v.kind ?? "text") ? v.n : null, kind: v.kind, s: tidy(lib.sheet.text(sheet, c, r)) }; }), ...(linked ? [{ n: null, s: web(r.href) }] : [])]),
    links: rows.map((r) => web(r.href)),
  };
}

const title = ({ name, unit }) => (unit ? `${name}, ${unit}` : name);
const two = (n) => String(n).padStart(2, "0");
function day(ms) {
  const d = new Date(ms);
  const s = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  return d.getHours() || d.getMinutes() ? `${s} ${two(d.getHours())}:${two(d.getMinutes())}` : s;
}
/** Numbers has no way to tell a text that begins like a formula from a formula. The apostrophe does. */
const harmless = (s) => (/^[\s|]*[=+\-@＝＋－＠]/.test(s) ? `'${s}` : s);
const written = ({ n, s, kind }, comma) => (n === null ? harmless(s) : kind === "date" ? day(n) : kind === "time" ? `${Math.floor(n / 60)}:${two(Math.round(n % 60))}`
  : String(Number(n.toPrecision(12))).replace(".", comma ? "," : "."));

function csv({ head, rows }, { comma = false } = {}) {
  const by = comma ? ";" : ",";
  const quote = (s) => (/[";,\n\r\t]/.test(s) && (s.includes(by) || /["\n\r\t]/.test(s)) ? `"${s.replaceAll('"', '""')}"` : s);
  // The mark at the beginning tells Excel that this is UTF-8.
  return `\ufeff${[head.map((h) => harmless(title(h))), ...rows.map((r) => r.map((c) => written(c, comma)))].map((r) => `${r.map(quote).join(by)}\r\n`).join("")}`;
}
const tsv = ({ head, rows }, { comma = false } = {}) => [head.map((h) => harmless(title(h))), ...rows.map((r) => r.map((c) => written(c, comma)))].map((r) => r.join("\t")).join("\n");

/** With `linked` the first cell of a row that has a text leads to the row's address. */
function markdown({ head, rows, links }, { linked = false } = {}) {
  const safe = (s) => s.replace(/[\\|[\]<`*_~=$]/g, "\\$&");
  const line = (all) => `| ${all.join(" | ")} |`;
  return [line(head.map((h) => safe(h.name))), line(head.map((h) => (numeric(h.kind ?? "text") ? "---:" : "---"))), ...rows.map((r, i) => {
    const at = linked && links[i] ? r.findIndex((c) => c.s && c.n === null) : -1;
    return line(r.map((c, n) => (n === (at < 0 && linked && links[i] ? 0 : at) ? `[${safe(c.s) || "↗"}](${links[i].replace(/[()\s<>|\\]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)})` : safe(c.s))));
  })].join("\n");
}

/* ---------- XLSX ---------- */

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
function crc(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** A ZIP file without compression. */
function zip(files) {
  const parts = [], index = [];
  let at = 0;
  for (const [name, text] of files) {
    const [label, body] = [name, text].map((s) => new TextEncoder().encode(s));
    // Version, UTF-8 names, no compression, the first day that ZIP knows, sum, sizes, length of the name.
    const about = new DataView(new ArrayBuffer(26));
    [[0, 20], [2, 0x800], [4, 0], [6, 0], [8, 33]].forEach(([p, v]) => about.setUint16(p, v, true));
    about.setUint32(10, crc(body), true); about.setUint32(14, body.length, true); about.setUint32(18, body.length, true); about.setUint16(22, label.length, true);
    const place = new DataView(new ArrayBuffer(14));
    place.setUint32(10, at, true);
    parts.push(Uint8Array.of(80, 75, 3, 4), new Uint8Array(about.buffer), label, body);
    index.push(Uint8Array.of(80, 75, 1, 2, 20, 0), new Uint8Array(about.buffer), new Uint8Array(place.buffer), label);
    at += 30 + label.length + body.length;
  }
  const size = index.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let p = 0;
  for (const part of [...parts, ...index, new Uint8Array(end.buffer)]) { out.set(part, p); p += part.length; }
  return out;
}

const xml = (s) => tidy(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const letters = (n) => (n < 26 ? "" : letters(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + n % 26);
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PACK = "http://schemas.openxmlformats.org/package/2006";
const TOP = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const STYLES = { head: 1, date: 2, moment: 3, whole: 4, part: 5, clock: 6 };

/** A file for Excel and Numbers as bytes. Texts are texts there, whatever they begin with. */
function xlsx({ head, rows }, name) {
  const text = (at, s, style) => `<c r="${at}"${style ? ` s="${style}"` : ""} t="inlineStr"><is><t xml:space="preserve">${xml(s).slice(0, 32000)}</t></is></c>`;
  const cell = ({ n, s, kind }, at) => {
    if (n === null) return s ? text(at, s) : "";
    if (kind === "date") {
      const d = new Date(n), days = (n - d.getTimezoneOffset() * 6e4) / 864e5 + 25569;
      return days < 61 ? text(at, s) : `<c r="${at}" s="${Number.isInteger(days) ? STYLES.date : STYLES.moment}"><v>${Number(days.toFixed(6))}</v></c>`;
    }
    return kind === "time" ? `<c r="${at}" s="${STYLES.clock}"><v>${n / 1440}</v></c>` : `<c r="${at}" s="${Number.isInteger(n) ? STYLES.whole : STYLES.part}"><v>${Number(n.toPrecision(15))}</v></c>`;
  };
  const wide = head.map((h, i) => Math.min(60, Math.max(title(h).length, ...rows.slice(0, 200).map((r) => r[i].s.length)) + 3));
  const all = [head.map((h, i) => text(`${letters(i)}1`, title(h), STYLES.head)), ...rows.map((r, y) => r.map((c, i) => cell(c, `${letters(i)}${y + 2}`)))];
  const safe = tidy(name.replace(/[[\]:*?/\\]/g, " ")).slice(0, 31).replace(/^'|'$/g, " ") || "fnq";
  const font = (bold) => `<font>${bold ? "<b/>" : ""}<sz val="11"/><name val="Calibri"/></font>`;
  const format = (id, more = "") => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"${more}/>`;
  return zip([
    ["[Content_Types].xml", `${TOP}<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[["workbook", "sheet.main"], ["worksheets/sheet1", "worksheet"], ["styles", "styles"]].map(([p, t]) => `<Override PartName="/xl/${p}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${t}+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${TOP}<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${TOP}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="${xml(safe).padEnd(1)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${TOP}<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${TOP}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="[h]:mm"/></numFmts><fonts count="2">${font(false)}${font(true)}</fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7">${format(0)}<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>${format(14)}${format(22)}${format(3)}${format(4)}${format(164)}</cellXfs></styleSheet>`],
    ["xl/worksheets/sheet1.xml", `${TOP}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${wide.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${all.map((r, y) => `<row r="${y + 1}">${r.join("")}</row>`).join("")}</sheetData></worksheet>`],
  ]);
}

lib.export = { cells, csv, tsv, markdown, xlsx, day };
})();
