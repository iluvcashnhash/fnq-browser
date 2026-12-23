//! One small book of every kind, made here.

use std::io::{Cursor, Write};

use fnq_book::Error;
use fnq_book::open::{Book, Flow, PageTo, Paged, open};
use zip::write::SimpleFileOptions;

const PARAGRAPH: &str = "Однажды весною, в час небывало жаркого заката, в городе появилась лиса.";

fn zip(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in files {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn png(width: u32, height: u32) -> Vec<u8> {
    let mut out = Vec::new();
    image::DynamicImage::new_rgb8(width, height).write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png).unwrap();
    out
}

fn flow(name: &str, bytes: Vec<u8>) -> (&'static str, Flow) {
    match open(name, bytes) {
        Ok((format, Book::Flow(flow))) => (format, flow),
        Ok((format, _)) => panic!("{format} is paged"),
        Err(e) => panic!("{name}: {e}"),
    }
}

/// Bodies and texts of all parts, with all pictures known.
fn parts(flow: &mut Flow) -> (Vec<String>, Vec<String>) {
    let known = vec![true; flow.done.pictures.len()];
    (0..flow.done.len()).map(|i| flow.done.take(i, &known)).map(|p| (p.body, p.text)).unzip()
}

fn refused(name: &str, bytes: Vec<u8>) -> Error {
    match open(name, bytes) {
        Err(e) => e,
        Ok((format, _)) => panic!("opened as {format}"),
    }
}

fn epub(extra: &[(&str, &[u8])]) -> Vec<u8> {
    epub_with("a b.png", extra)
}

fn epub_with(picture_name: &str, extra: &[(&str, &[u8])]) -> Vec<u8> {
    let href = picture_name.replace(' ', "%20");
    let picture_path = format!("OEBPS/img/{picture_name}");
    let picture = png(30, 40);
    let one = format!(
        r##"<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title/><link rel="stylesheet" href="s.css"/></head>
        <body><h1 id="top">Глава первая</h1><p class="it">{PARAGRAPH}<a href="two.xhtml#n1" epub:type="noteref">1</a></p><img src="../img/{href}" alt="Лиса"/><script>x()</script></body></html>"##
    );
    let two = r##"<html><body><h1>Глава вторая</h1><p>Конец.</p><aside id="n1"><p>Сноска 🦊 <a href="one.xhtml">назад</a></p></aside></body></html>"##;
    let package = format!(
        r#"<package><metadata><dc:title>Лиса в городе</dc:title><dc:creator>Имя Выдуманное</dc:creator><dc:language>ru</dc:language><meta name="cover" content="pic"/></metadata>
        <manifest><item id="a" href="text/one.xhtml" media-type="application/xhtml+xml"/><item id="b" href="text/two.xhtml" media-type="application/xhtml+xml"/>
        <item id="pic" href="img/{href}" media-type="image/png"/><item id="css" href="text/s.css" media-type="text/css"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest>
        <spine toc="ncx"><itemref idref="a"/><itemref idref="b"/></spine></package>"#
    );
    let ncx = r#"<ncx><navMap><navPoint><navLabel><text>Первая</text></navLabel><content src="text/one.xhtml"/><navPoint><navLabel><text>Сноски</text></navLabel><content src="text/two.xhtml#n1"/></navPoint></navPoint></navMap></ncx>"#;
    let mut files: Vec<(&str, &[u8])> = vec![
        ("mimetype", b"application/epub+zip"),
        ("META-INF/container.xml", br#"<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>"#),
        ("OEBPS/book.opf", package.as_bytes()),
        ("OEBPS/toc.ncx", ncx.as_bytes()),
        ("OEBPS/text/one.xhtml", one.as_bytes()),
        ("OEBPS/text/two.xhtml", two.as_bytes()),
        ("OEBPS/text/s.css", b".it { font-style: italic }"),
        (&picture_path, &picture),
    ];
    files.extend(extra);
    zip(&files)
}

#[test]
fn epub_with_contents_notes_pictures_and_styles() {
    let (format, mut book) = flow("a.epub", epub(&[]));
    assert_eq!((format, book.meta.title.as_str(), book.meta.author.as_str(), book.meta.lang.as_str()), ("EPUB", "Лиса в городе", "Имя Выдуманное", "ru"));
    assert_eq!(book.cover.as_deref(), Some(&png(30, 40)[..]));
    assert_eq!(book.done.pictures, ["OEBPS/img/a b.png"]);
    assert_eq!((book.load)("OEBPS/img/a b.png"), Some(png(30, 40)));
    let toc: Vec<_> = book.toc.iter().map(|t| (t.title.as_str(), t.level, book.done.place(t.to.as_ref().unwrap()))).collect();
    assert_eq!(toc, [("Первая", 0, Some((0, 0))), ("Сноски", 1, Some((1, 20)))]);
    let (bodies, texts) = parts(&mut book);
    assert!(bodies[0].contains(&format!(r#"["em",{{}},"{PARAGRAPH}",["a",{{"n":1,"to":[1,20]}},"1"]]"#)), "{}", bodies[0]);
    assert!(!bodies[0].contains("x()"));
    assert_eq!(texts[1], "Глава вторая\nКонец.\nСноска 🦊 назад\n");
}

#[test]
fn protected_books_are_refused() {
    let locked = br#"<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc"/></EncryptedData></encryption>"#;
    assert_eq!(refused("a.epub", epub(&[("META-INF/encryption.xml", locked)])), Error::Protected);
    assert_eq!(refused("a.epub", epub(&[("META-INF/rights.xml", b"<rights/>")])), Error::Protected);
    // Hidden fonts are no protection.
    let fonts = br#"<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/></EncryptedData></encryption>"#;
    assert!(open("a.epub", epub(&[("META-INF/encryption.xml", fonts)])).is_ok());
    assert_eq!(refused("a.kfx", b"\xeaDRMION\xee1234".to_vec()), Error::Protected);
    let mut mobi = palm(b"<html><body>x</body></html>");
    let record = u32::from_be_bytes(mobi[78..82].try_into().unwrap()) as usize;
    mobi[record + 13] = 2;
    assert_eq!(refused("a.mobi", mobi), Error::Protected);
}

#[test]
fn other_files_say_that_they_are_unknown() {
    for (name, bytes) in [("a.doc", &b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"[..]), ("a.cbr", b"Rar!\x1a\x07\x00"), ("a.bin", &[0, 1, 2, 3, 0, 0, 7])] {
        assert_eq!(refused(name, bytes.to_vec()), Error::Unknown, "{name}");
    }
    assert_eq!(refused("a.zip", zip(&[("x.exe", b"MZ")])), Error::Unknown);
    assert_eq!(refused("a.txt", Vec::new()), Error::Empty);
    assert_eq!(refused("a.pdf", b"%PDF-1.7 nothing".to_vec()), Error::Broken);
    assert_eq!(refused("a.djvu", b"AT&TFORM\x00\x00".to_vec()), Error::Broken);
    assert_eq!(refused("a.epub", b"PK\x03\x04broken".to_vec()), Error::Broken);
}

const FB2: &str = r##"<?xml version="1.0" encoding="windows-1251"?><FictionBook xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><author><first-name>Имя</first-name><last-name>Выдуманное</last-name></author>
<book-title>Сказка</book-title><lang>ru</lang><coverpage><image l:href="#c.png"/></coverpage></title-info></description>
<body><title><p>Сказка</p></title><epigraph><p>Эпиграф</p></epigraph><section id="s1"><title><p>Часть</p><p>первая</p></title><p>Текст <emphasis>важный</emphasis><a l:href="#n1" type="note">[1]</a></p>
<poem><stanza><v>Строка</v><v>другая</v></stanza></poem><empty-line/><cite><p>Цитата</p></cite></section><section><title><p>Вторая</p></title><p>Ещё</p></section></body>
<body name="notes"><section id="n1"><title><p>1</p></title><p>Примечание</p></section></body><binary id="c.png" content-type="image/png">iVBORw0K</binary></FictionBook>"##;

#[test]
fn fb2_in_windows_1251_also_zipped() {
    let bytes = encoding_rs::WINDOWS_1251.encode(FB2).0.into_owned();
    for bytes in [bytes.clone(), zip(&[("сказка.fb2", &bytes)])] {
        let (format, mut book) = flow("a.fb2.zip", bytes);
        assert_eq!((format, book.meta.title.as_str(), book.meta.author.as_str()), ("FB2", "Сказка", "Имя Выдуманное"));
        assert_eq!(book.cover.as_deref(), Some(&b"\x89PNG\r\n"[..]));
        let heads: Vec<_> = book.done.heads.iter().map(|h| (h.title.as_str(), h.level, h.place)).collect();
        assert_eq!(heads, [("Сказка", 1, (0, 0)), ("Часть первая", 2, (1, 0)), ("Вторая", 2, (2, 0))]);
        let (bodies, texts) = parts(&mut book);
        assert_eq!(texts[1], "Часть\nпервая\nТекст важный[1]\nСтрока\nдругая\nЦитата\n");
        assert!(bodies[1].contains(r#"["a",{"n":1,"to":[3,0]},"[1]"]"#), "{}", bodies[1]);
        assert!(bodies[0].contains(r#"{"c":"epigraph","o":7}"#));
        assert_eq!(texts[3], "1\nПримечание\n");
        assert!(bodies[3].starts_with(r#"[["aside",{},"#), "{}", bodies[3]);
    }
}

/// A MOBI file of the old kind, without compression.
fn palm(text: &[u8]) -> Vec<u8> {
    let mut first = vec![0u8; 16 + 232];
    first[0..2].copy_from_slice(&1u16.to_be_bytes());
    first[4..8].copy_from_slice(&(text.len() as u32).to_be_bytes());
    first[8..10].copy_from_slice(&1u16.to_be_bytes());
    first[10..12].copy_from_slice(&4096u16.to_be_bytes());
    first[16..20].copy_from_slice(b"MOBI");
    for (at, value) in [(20, 232u32), (24, 2), (28, 65001), (36, 6), (80, 2), (84, 16 + 232), (88, 5), (104, 6), (108, 2)] {
        first[at..at + 4].copy_from_slice(&value.to_be_bytes());
    }
    first.extend("Сказка".as_bytes());
    let mut out = vec![0u8; 78];
    out[..4].copy_from_slice(b"book");
    out[60..68].copy_from_slice(b"BOOKMOBI");
    out[76..78].copy_from_slice(&2u16.to_be_bytes());
    let start = 78 + 16 + 2;
    for (i, at) in [start, start + first.len()].into_iter().enumerate() {
        out.extend((at as u32).to_be_bytes());
        out.extend((i as u32).to_be_bytes());
    }
    out.extend([0, 0]);
    out.extend(first);
    out.extend(text);
    out
}

#[test]
fn kindle_books_of_both_kinds() {
    let text = format!("<html><body><h1>Глава первая</h1><p>{PARAGRAPH}</p><mbp:pagebreak/><h1>Вторая</h1><p>Конец</p></body></html>");
    let (format, mut book) = flow("a.mobi", palm(text.as_bytes()));
    assert_eq!(format, "MOBI");
    let (_, texts) = parts(&mut book);
    assert_eq!(texts.concat(), format!("Глава первая\n{PARAGRAPH}\nВторая\nКонец\n"));

    // The program that writes AZW3 here does not find pictures with a space in the name.
    let source = boko::Book::from_bytes(&epub_with("ab.png", &[]), boko::Format::Epub).unwrap();
    let mut azw3 = Cursor::new(Vec::new());
    source.export(boko::Format::Azw3, &mut azw3).unwrap();
    let (format, mut book) = flow("a.azw3", azw3.into_inner());
    assert_eq!((format, book.meta.title.as_str(), book.meta.author.as_str()), ("AZW3", "Лиса в городе", "Имя Выдуманное"));
    assert!(book.cover.is_some());
    assert_eq!(book.done.pictures.len(), 1);
    assert_eq!(book.toc.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["Первая", "Сноски"]);
    let (bodies, texts) = parts(&mut book);
    assert!(texts.concat().contains(&format!("Глава первая\n{PARAGRAPH}1\n")), "{texts:?}");
    assert!(bodies[0].contains(r#""to":["#), "{}", bodies[0]);
}

#[test]
fn rtf_with_cyrillic_marks_links_and_pictures() {
    let picture: String = png(3, 3).iter().map(|b| format!("{b:02x}")).collect();
    let rtf = format!(
        r#"{{\rtf1\ansi\ansicpg1252{{\fonttbl{{\f0\fnil\fcharset204 Times;}}{{\f1\fcharset0 Arial;}}}}{{\info{{\title Title}}{{\author Name}}}}{{\*\generator x;}}{{\header no}}
\pard\outlinelevel0\f0\b \'c3\'eb\'e0\'e2\'e0\b0\par\pard \u1051?\u1080?\u1089?\u1072? {{\i \'ee\'e4\'ed\'e0}}\line \u-10178?\u-8822?{{\field{{\*\fldinst HYPERLINK "https://e.org/a"}}{{\fldrslt link}}}}\par
\trowd\intbl a\cell b\cell\row\pard{{\*\shppict{{\pict\pngblip {picture}}}}}\par}}"#
    );
    let (format, mut book) = flow("a.rtf", rtf.into_bytes());
    assert_eq!((format, book.meta.title.as_str(), book.meta.author.as_str()), ("RTF", "Title", "Name"));
    assert_eq!((book.load)("0"), Some(png(3, 3)));
    let (bodies, texts) = parts(&mut book);
    assert_eq!(texts[0], "Глава\nЛиса одна\n🦊link\na\nb\n\n");
    assert!(bodies[0].starts_with(r#"[["h1",{"o":0},["strong",{},"Глава"]],"#), "{}", bodies[0]);
    assert!(bodies[0].contains(r#"["em",{},"одна""#), "{}", bodies[0]);
    assert!(bodies[0].contains(r#"["a",{"to":"https://e.org/a"},"link"]"#));
    assert!(bodies[0].contains(r#"["table",{},["tr",{},["td",{},["p",{"o":23},"a"]],["td",{},["p",{"o":25},"b"]]]],["p",{"o":27},["img""#), "{}", bodies[0]);
}

#[test]
fn docx_with_styles_lists_notes_and_pictures() {
    let picture = png(5, 5);
    let document = r#"<w:document><w:body><w:p><w:pPr><w:pStyle w:val="1"/></w:pPr><w:r><w:t>Глава</w:t></w:r></w:p>
        <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Жирно </w:t></w:r><w:r><w:rPr><w:b w:val="0"/></w:rPr><w:t>и нет</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del></w:p>
        <w:moveTo><w:p><w:moveTo><w:r><w:t>moved</w:t></w:r></w:moveTo><w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent><w:p><w:r><w:t>in a box</w:t></w:r></w:p></w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent><w:p><w:r><w:t>in a box</w:t></w:r></w:p></w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p></w:moveTo>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>один</w:t></w:r></w:p><w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>два</w:t></w:r></w:p>
        <w:p><w:hyperlink r:id="r1"><w:r><w:t>link</w:t></w:r></w:hyperlink><w:r><w:drawing><a:blip r:embed="r2"/></w:drawing></w:r></w:p>
        <w:tbl><w:tr><w:tc><w:p><w:r><w:t>x</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl></w:body></w:document>"#;
    let bytes = zip(&[
        ("word/document.xml", document.as_bytes()),
        ("word/styles.xml", r#"<w:styles><w:style w:styleId="1"><w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr></w:style></w:styles>"#.as_bytes()),
        ("word/numbering.xml", br#"<w:numbering><w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="3"><w:abstractNumId w:val="7"/></w:num></w:numbering>"#),
        ("word/footnotes.xml", "<w:footnotes><w:footnote w:id=\"2\"><w:p><w:r><w:t>Сноска</w:t></w:r></w:p></w:footnote></w:footnotes>".as_bytes()),
        ("word/_rels/document.xml.rels", br#"<Relationships><Relationship Id="r1" Target="https://e.org" TargetMode="External"/><Relationship Id="r2" Target="media/a.png"/></Relationships>"#),
        ("word/media/a.png", &picture),
        ("docProps/core.xml", "<cp:coreProperties><dc:title>Договор</dc:title><dc:creator>Имя</dc:creator></cp:coreProperties>".as_bytes()),
    ]);
    let (format, mut book) = flow("a.docx", bytes);
    assert_eq!((format, book.meta.title.as_str(), book.meta.author.as_str()), ("DOCX", "Договор", "Имя"));
    assert_eq!((book.load)(&book.done.pictures[0]), Some(picture));
    let (bodies, _) = parts(&mut book);
    assert_eq!(
        bodies[0],
        r#"[["h1",{"o":0},"Глава"],["p",{"c":"center","o":6},["strong",{},"Жирно"]," и нет",["a",{"n":1,"to":[0,50]},"1"]],["p",{"o":19},"moved"],["p",{"o":25},"in a box"],["ol",{},["li",{},["p",{"o":34},"один"],["ul",{},["li",{},["p",{"o":39},"два"]]]]],["p",{"o":43},["a",{"to":"https://e.org"},"link"],["img",{"alt":"","src":0}]],["table",{},["tr",{},["td",{},["p",{"o":48},"x"]],["td",{}]]],["aside",{},["p",{"o":50},"1. Сноска"]]]"#
    );
}

#[test]
fn odt_with_styles_lists_and_notes() {
    let content = r#"<office:document-content><office:automatic-styles><style:style style:name="T1"><style:text-properties fo:font-weight="bold"/></style:style>
        <text:list-style style:name="L1"><text:list-level-style-number text:level="1"/></text:list-style></office:automatic-styles><office:body><office:text>
        <text:h text:outline-level="1">Глава</text:h><text:p>Слово <text:span text:style-name="T1">жирно</text:span><text:note><text:note-citation>1</text:note-citation><text:note-body><text:p>Сноска</text:p></text:note-body></text:note><text:s text:c="3"/><text:a xlink:href="https://e.org">l</text:a></text:p>
        <text:list text:style-name="L1"><text:list-item><text:p>один</text:p></text:list-item></text:list></office:text></office:body></office:document-content>"#;
    let bytes = zip(&[("mimetype", b"application/vnd.oasis.opendocument.text"), ("content.xml", content.as_bytes()), ("meta.xml", "<m><dc:title>Письмо</dc:title></m>".as_bytes())]);
    let (format, mut book) = flow("a.odt", bytes);
    assert_eq!((format, book.meta.title.as_str()), ("ODT", "Письмо"));
    let (bodies, _) = parts(&mut book);
    assert_eq!(
        bodies[0],
        r#"[["h1",{"o":0},"Глава"],["p",{"o":6},"Слово ",["strong",{},"жирно"],["a",{"n":1,"to":[0,26]},"1"]," ",["a",{"to":"https://e.org"},"l"]],["ol",{},["li",{},["p",{"o":21},"один"]]],["aside",{},["p",{"o":26},"1. Сноска"]]]"#
    );
}

fn pages(name: &str, bytes: Vec<u8>) -> (&'static str, Box<dyn Paged>) {
    match open(name, bytes) {
        Ok((format, Book::Pages(pages))) => (format, pages),
        Ok((format, _)) => panic!("{format} is not paged"),
        Err(e) => panic!("{name}: {e}"),
    }
}

/// Two pages with text, a link from the first to the second, and contents.
fn pdf() -> Vec<u8> {
    let stream = "BT /F1 20 Tf 50 700 Td (Hello fox) Tj 0 -30 Td (Second line) Tj ET 1 0 0 rg 50 500 100 50 re f";
    let objects = [
        "<</Type/Catalog/Pages 2 0 R/Outlines 7 0 R/Names<</Dests<</Names[(two)[4 0 R/Fit]]>>>>>>".to_owned(),
        "<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2/MediaBox[0 0 500 800]/Resources<</Font<</F1 6 0 R>>>>>>".into(),
        "<</Type/Page/Parent 2 0 R/Contents 5 0 R/Annots[<</Type/Annot/Subtype/Link/Rect[50 695 150 720]/Dest(two)>><</Type/Annot/Subtype/Link/Rect[0 0 10 10]/A<</S/URI/URI(javascript:x)>>>>]>>".into(),
        "<</Type/Page/Parent 2 0 R/Rotate 90>>".into(),
        format!("<</Length {}>>stream\n{stream}\nendstream", stream.len()),
        "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>".into(),
        "<</First 8 0 R>>".into(),
        "<</Title<FEFF04130430>/Dest[3 0 R/Fit]/First 9 0 R>>".into(),
        "<</Title(Inner)/A<</S/GoTo/D(two)>>/Next 8 0 R>>".into(),
        "<</Title<FEFF041B0438044104300029>/Author(Some One)>>".into(),
    ];
    let mut out = b"%PDF-1.7\n".to_vec();
    let mut places = Vec::new();
    for (i, object) in objects.iter().enumerate() {
        places.push(out.len());
        out.extend(format!("{} 0 obj{object}endobj\n", i + 1).bytes());
    }
    let table = out.len();
    out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).bytes());
    places.iter().for_each(|p| out.extend(format!("{p:010} 00000 n \n").bytes()));
    out.extend(format!("trailer<</Size {}/Root 1 0 R/Info 10 0 R>>\nstartxref\n{table}\n%%EOF", objects.len() + 1).bytes());
    out
}

#[test]
fn pdf_text_links_contents_and_pictures() {
    let (format, doc) = pages("a.pdf", pdf());
    assert_eq!((format, doc.pages(), doc.meta().title.as_str(), doc.meta().author.as_str()), ("PDF", 2, "Лиса)", "Some One"));
    assert_eq!(doc.toc(), [("Га".to_owned(), 0, Some(0)), ("Inner".to_owned(), 1, Some(1))]);
    let page = doc.text(0);
    assert_eq!(page.spans.iter().map(|s| (s.text.as_str(), s.joined)).collect::<Vec<_>>(), [("Hello fox", false), ("Second line", false)]);
    let first = &page.spans[0];
    assert!((first.x - 0.1).abs() < 0.001 && (first.y - (100.0 - 17.0) / 500.0).abs() < 0.002 && first.width > 0.15 && first.width < 0.2, "{first:?}");
    assert_eq!(page.links.len(), 1);
    assert!(matches!(page.links[0].to, PageTo::Page(1)));
    assert_eq!((doc.text(1).width, doc.text(1).height), (800.0, 500.0));
    let drawn = doc.draw(0, 1000).unwrap().into_rgb8();
    assert_eq!(drawn.dimensions(), (1000, 1600));
    assert_eq!(drawn.get_pixel(150, 540).0, [255, 0, 0]);
    assert_eq!(drawn.get_pixel(900, 1500).0, [255, 255, 255]);
}

#[test]
fn djvu_text_and_pictures() {
    use djvu_rs::text::{Rect, TextLayer, TextZone, TextZoneKind};
    let mut picture = djvu_rs::Pixmap::white(200, 300);
    for i in 0..(200 * 100) {
        picture.data[i * 4..i * 4 + 3].copy_from_slice(&[0, 0, 0]);
    }
    let zone = |kind, x, y, width, height, text: &str, children| TextZone { kind, rect: Rect { x, y, width, height }, text: text.into(), children };
    let words = vec![zone(TextZoneKind::Word, 20, 120, 60, 20, "Привет", vec![]), zone(TextZoneKind::Word, 90, 120, 60, 20, "лиса", vec![])];
    let line = zone(TextZoneKind::Line, 20, 120, 130, 20, "Привет лиса", words);
    let layer = TextLayer { text: "Привет лиса".into(), zones: vec![zone(TextZoneKind::Page, 0, 0, 200, 300, "Привет лиса", vec![line])] };
    let bytes = djvu_rs::djvu_encode::PageEncoder::from_pixmap(&picture).with_text_layer(layer).encode().unwrap();
    let (format, doc) = pages("a.djvu", bytes);
    assert_eq!((format, doc.pages()), ("DjVu", 1));
    let page = doc.text(0);
    assert_eq!(page.spans.iter().map(|s| (s.text.as_str(), s.joined)).collect::<Vec<_>>(), [("Привет", false), ("лиса", true)]);
    assert!((page.spans[1].x - 0.45).abs() < 0.02 && (page.spans[1].y - 0.6).abs() < 0.02, "{:?}", page.spans[1]);
    let drawn = doc.draw(0, 100).unwrap().into_rgb8();
    assert_eq!(drawn.dimensions(), (100, 150));
    assert!(drawn.get_pixel(50, 20).0[0] < 40 && drawn.get_pixel(50, 120).0[0] > 215);
}

#[test]
fn comics_in_the_order_of_their_numbers() {
    let (a, b) = (png(20, 30), png(40, 30));
    let (format, doc) = pages("a.cbz", zip(&[("p10.png", &b), ("p9.png", &a), ("__MACOSX/._p9.png", b"x"), ("ComicInfo.xml", b"<ComicInfo><Series>Fox</Series><Number>2</Number></ComicInfo>")]));
    assert_eq!((format, doc.pages(), doc.meta().title.as_str()), ("CBZ", 2, "Fox 2"));
    assert_eq!((doc.text(0).width, doc.text(1).width), (20.0, 40.0));
    assert_eq!(doc.draw(1, 1000).unwrap().width(), 40);
}
