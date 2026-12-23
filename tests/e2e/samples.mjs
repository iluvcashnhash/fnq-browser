/** Makes small books for the tests, so that nobody's real books are needed. */
import { crc32, deflateSync } from "node:zlib";

/** An archive without compression. */
export function zip(files) {
  const [parts, list] = [[], []];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const [path, bytes] = [Buffer.from(name), Buffer.from(content)];
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x800, 2);
    head.writeUInt32LE(crc32(bytes), 10);
    head.writeUInt32LE(bytes.length, 14);
    head.writeUInt32LE(bytes.length, 18);
    head.writeUInt16LE(path.length, 22);
    const where = Buffer.alloc(14);
    where.writeUInt32LE(at, 10);
    parts.push(Buffer.from("PK\x03\x04", "latin1"), head, path, bytes);
    list.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), head, where, path);
    at += 30 + path.length + bytes.length;
  }
  const end = Buffer.alloc(18);
  const count = Object.keys(files).length;
  end.writeUInt16LE(count, 4);
  end.writeUInt16LE(count, 6);
  end.writeUInt32LE(Buffer.concat(list).length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, ...list, Buffer.from("PK\x05\x06", "latin1"), end]);
}

export function png(width, height, [r, g, b]) {
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: width }, () => Buffer.from([r, g, b])))]);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => line)))), chunk("IEND", Buffer.alloc(0))]);
}

const cp1251 = (text) => Buffer.from([...text].map((c) => {
  const n = c.codePointAt(0);
  if (n < 128) return n;
  if (n >= 0x410 && n <= 0x44f) return n - 0x350;
  return { "ё": 0xb8, "Ё": 0xa8, "«": 0xab, "»": 0xbb, "—": 0x97, "…": 0x85 }[c] ?? 0x3f;
}));

const SAID = ["Лиса вышла на пустую улицу и прислушалась.", "Где-то далеко стучал трамвай, и окна отвечали ему тихим звоном.", "Она не торопилась, потому что в городе ночью торопиться некуда.", "Фонари стояли ровно, как сосны, только без запаха."];
export const paragraph = (chapter, n) => `Глава ${chapter}, абзац ${n}. ${SAID.map((_, i) => SAID[(i + n) % SAID.length]).join(" ")}`;

/** Three chapters in the old Russian encoding, with a cover, a footnote and a link to another chapter. */
export function fb2() {
  const chapter = (c) => `<section id="c${c}"><title><p>${["Вечер", "Ночь", "Утро"][c - 1]}</p></title>${c === 1 ? '<p>Начало истории<a l:href="#n1" type="note">1</a> и <a l:href="#c3">сразу утро</a>.</p>' : ""}${Array.from({ length: 24 }, (_, i) => `<p>${paragraph(c, i + 1)}</p>`).join("\n")}</section>`;
  return cp1251(`<?xml version="1.0" encoding="windows-1251"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><author><first-name>Имя</first-name><last-name>Выдуманное</last-name></author><book-title>Лиса в городе</book-title><coverpage><image l:href="#cover.png"/></coverpage><lang>ru</lang></title-info></description>
<body>${[1, 2, 3].map(chapter).join("\n")}</body><body name="notes"><section id="n1"><title><p>1</p></title><p>Эта история придумана для проверки.</p></section></body>
<binary id="cover.png" content-type="image/png">${png(200, 300, [214, 108, 66]).toString("base64")}</binary></FictionBook>`);
}

/** Five chapters of a few sentences, with what a voice must not say as it stands. */
export function tale(title = "Лодки") {
  const chapter = (c) => `<section><title><p>Глава ${["I", "II", "III", "IV", "V"][c - 1]}</p></title><p>Это глава ${c}, и случилась она в XIX в.<a l:href="#n1" type="note">1</a> на берегу.</p><p>Лиса ${c} шла вдоль воды и считала лодки.</p><p>Потом лиса ${c} вернулась домой и уснула.</p></section>`;
  return Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><author><nickname>Никто</nickname></author><book-title>${title}</book-title><coverpage><image l:href="#cover.png"/></coverpage><lang>ru</lang></title-info></description>
<body>${[1, 2, 3, 4, 5].map(chapter).join("\n")}</body><body name="notes"><title><p>Примечания</p></title><section id="n1"><title><p>1</p></title><p>Этого никто не услышит.</p></section></body>
<binary id="cover.png" content-type="image/png">${png(200, 300, [66, 128, 160]).toString("base64")}</binary></FictionBook>`);
}

export const epub = (extra = {}) => zip({
  mimetype: "application/epub+zip",
  "META-INF/container.xml": '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
  "book.opf": '<package><metadata><dc:title>The Quiet Harbour</dc:title><dc:creator>Nobody Real</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>',
  "a.xhtml": '<html><body><h1>Harbour</h1><p>The boats were asleep.</p><script>document.title = "HACKED"</script><p><img src="https://example.com/spy.png"/>Nothing moved.</p></body></html>',
  ...extra,
});
export const protectedEpub = () => epub({ "META-INF/encryption.xml": '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#"><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><CipherData><CipherReference URI="a.xhtml"/></CipherData></EncryptedData></encryption>' });

/** `pages` pages with a heading and some lines on each. */
export function pdf(pages) {
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", `<</Type/Pages/Count ${pages}/Kids[${Array.from({ length: pages }, (_, i) => `${4 + 2 * i} 0 R`).join(" ")}]>>`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>"];
  for (let p = 1; p <= pages; p++) {
    const lines = Array.from({ length: 30 }, (_, i) => `(Page ${p}, line ${i + 1}. The harbour was quiet and the boats were asleep.) Tj 0 -20 Td`).join("\n");
    const stream = `BT /F 26 Tf 72 740 Td (Chapter ${p}) Tj /F 12 Tf 0 -40 Td\n${lines}\nET`;
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F 3 0 R>>>>/Contents ${5 + 2 * (p - 1)} 0 R>>`, `<</Length ${stream.length}>>stream\n${stream}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const places = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}
