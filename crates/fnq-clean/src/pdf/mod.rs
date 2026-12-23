//! PDF: walks from the root through everything that belongs to the document and writes a new file
//! from it. Earlier versions, notes of programs and lost objects are simply not carried over.

mod file;
mod jpx;
mod object;

use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::io::Write;

use flate2::write::ZlibEncoder;
use flate2::{Compression, Crc};
use fnq_wire::clean::{Kind, Part, Problem, Report, Shape, Stay};

use crate::{EXIF, Parts, Result, contains, exif, icc, jpeg};
use file::File;
use object::{Dict, Obj};

/// Annotations that somebody wrote. Links, form fields and the like are part of the document.
const COMMENTS: [&[u8]; 17] = [
    b"Text", b"FreeText", b"Line", b"Square", b"Circle", b"Polygon", b"PolyLine", b"Highlight", b"Underline", b"Squiggly", b"StrikeOut", b"Stamp",
    b"Caret", b"Ink", b"FileAttachment", b"Sound", b"Redact",
];
/// How many objects go into one pack.
const PACK: usize = 100;

/// Where the document begins. Some files carry a few bytes in front of it.
pub fn start(data: &[u8]) -> Option<usize> {
    data[..data.len().min(1024)].windows(5).position(|w| w == b"%PDF-")
}

fn open(data: &[u8]) -> Result<File<'_>> {
    let from = start(data).ok_or(Problem::Unsupported)?;
    match File::open(&data[from..]) {
        // Whether places count from the document or from the file differs between programs.
        Err(Problem::Damaged) if from > 0 => File::open(data),
        other => other,
    }
}

pub fn clean(data: &[u8]) -> Result<(Report, Vec<u8>)> {
    // Looked for in the bytes too, because it must not depend on understanding the file.
    let signed = contains(data, b"/ByteRange");
    let file = open(data).map_err(|e| if signed { Problem::Signed } else { e })?;
    if file.trailer.get("Encrypt").is_some_and(|e| *e != Obj::Null) {
        return Err(Problem::Locked);
    }
    if signed {
        return Err(Problem::Signed);
    }
    let root = file.trailer.get("Root").ok_or(Problem::Damaged)?.clone();
    let catalog = file.real(&root)?;
    let catalog = catalog.dict().ok_or(Problem::Damaged)?;
    check_forms(&file, catalog)?;
    let (pages, tree) = pages(&file, catalog)?;

    let mut walk = Walk { file: &file, tree, numbers: HashMap::new(), queue: VecDeque::new(), made: 0, removed: Parts::new(), stays: BTreeSet::new(), archive: false };
    walk.info()?;
    let from = start(data).unwrap_or(0);
    let linear = contains(&data[from..data.len().min(from + 1024)], b"/Linearized");
    if file.sections > 1 + usize::from(linear) {
        walk.removed.insert(Part::History);
    }
    let Obj::Ref(root) = root else { return Err(Problem::Damaged) };
    let root = walk.number(root);
    let mut out = Out::new(version(&data[from..])?, file.packed);
    while let Some(next) = walk.queue.pop_front() {
        let number = out.places.len() as u32 + 1;
        match next {
            Next::Made(text) => {
                let dict = Dict(vec![(b"Type".to_vec(), Obj::Name(b"Metadata".to_vec())), (b"Subtype".to_vec(), Obj::Name(b"XML".to_vec()))]);
                out.stream(number, dict, &text);
            }
            Next::Old(old) => match file.get(old)? {
                Obj::Stream(dict, range) => {
                    let (dict, data) = walk.stream(dict, range)?;
                    out.stream(number, dict, data.as_ref());
                }
                mut object => {
                    // A page that is not among the pages was taken out, but a link still leads to it.
                    if !walk.tree.contains(&old) && object.dict().is_some_and(|d| d.is("Type", "Page") || d.is("Type", "Pages")) {
                        walk.removed.insert(Part::History);
                        object = Obj::Null;
                    }
                    walk.tidy(&mut object)?;
                    out.object(number, &object);
                }
            },
        }
    }
    let file = out.finish(root, walk.archive);
    Ok((Report { kind: Kind::Pdf, shape: Shape::Pages(pages), removed: walk.removed, stays: walk.stays }, file))
}

/// Whether anything is left inside the streams, which a look at the plain bytes would miss.
pub fn marks(data: &[u8]) -> Result<bool> {
    let file = open(data)?;
    if file.trailer.get("Info").is_some() {
        return Ok(true);
    }
    for number in file.numbers() {
        let Obj::Stream(dict, range) = file.get(number)? else { continue };
        if dict.is("Type", "EmbeddedFile") {
            continue; // The person was asked about these.
        }
        let inside = file.unpack(&dict, range)?;
        let picture = !inside.filters.is_empty();
        if !picture && dict.is("Subtype", "Image") {
            continue; // Nothing but pixels.
        }
        let left = if dict.is("Type", "Metadata") || dict.is("Subtype", "XML") {
            claim(&inside.data).is_none_or(|text| text != inside.data)
        } else if picture {
            crate::marks(&inside.data)
        } else {
            // A document may write about these things, so only what cannot be text counts.
            contains(&inside.data, EXIF) || contains(&inside.data, b"Photoshop 3.0\0")
        };
        if left {
            return Ok(true);
        }
    }
    Ok(false)
}

fn version(data: &[u8]) -> Result<[u8; 3]> {
    match data.get(5..8) {
        Some(&[a @ b'1'..=b'2', b'.', b @ b'0'..=b'9']) => Ok([a, b'.', b]),
        _ => Err(Problem::Damaged),
    }
}

fn check_forms(file: &File, catalog: &Dict) -> Result<()> {
    if catalog.get("Perms").is_some() || catalog.get("DSS").is_some() {
        return Err(Problem::Signed);
    }
    let Some(form) = catalog.get("AcroForm") else { return Ok(()) };
    let form = file.real(form)?;
    let Some(form) = form.dict() else { return Ok(()) };
    if file.real(form.get("SigFlags").unwrap_or(&Obj::Null))?.int().is_some_and(|flags| flags & 1 == 1) {
        return Err(Problem::Signed);
    }
    // A second form in a language of its own, with places for names and dates that are not known here.
    if form.get("XFA").is_some() {
        return Err(Problem::Unsupported);
    }
    Ok(())
}

/// How many pages there are, and which objects they and their groups are.
fn pages(file: &File, catalog: &Dict) -> Result<(u64, HashSet<u32>)> {
    let mut count = 0;
    let mut tree = HashSet::new();
    let mut seen = HashSet::new();
    let mut open = vec![catalog.get("Pages").ok_or(Problem::Damaged)?.clone()];
    while let Some(next) = open.pop() {
        if let Obj::Ref(number) = next {
            tree.insert(number);
        }
        let node = file.real(&next)?;
        let Some(dict) = node.dict() else { continue };
        match dict.get("Kids") {
            Some(kids) => {
                if let Obj::Ref(number) = next {
                    if !seen.insert(number) {
                        return Err(Problem::Damaged);
                    }
                }
                if let Obj::Array(kids) = file.real(kids)? {
                    open.extend(kids);
                }
            }
            None => count += 1,
        }
    }
    if count == 0 { Err(Problem::Damaged) } else { Ok((count, tree)) }
}

enum Next {
    Old(u32),
    /// A note that fnq writes itself.
    Made(Vec<u8>),
}

struct Walk<'a> {
    file: &'a File<'a>,
    tree: HashSet<u32>,
    /// Old numbers and the new ones.
    numbers: HashMap<u32, u32>,
    queue: VecDeque<Next>,
    made: u32,
    removed: Parts,
    stays: BTreeSet<Stay>,
    /// Whether this is a PDF/A.
    archive: bool,
}

impl Walk<'_> {
    fn number(&mut self, old: u32) -> u32 {
        if let Some(new) = self.numbers.get(&old) {
            return *new;
        }
        let new = self.next(Next::Old(old));
        self.numbers.insert(old, new);
        new
    }

    /// New numbers follow the order in which things are written.
    fn next(&mut self, next: Next) -> u32 {
        self.queue.push_back(next);
        self.made += 1;
        self.made
    }

    /// The card of the document: author, title and so on. It is not carried over.
    fn info(&mut self) -> Result<()> {
        let Some(info) = self.file.trailer.get("Info") else { return Ok(()) };
        let info = self.file.real(info)?;
        for (name, value) in info.dict().map(|d| &d.0[..]).unwrap_or_default() {
            if matches!(self.file.real(value)?, Obj::Str(text) if text.is_empty()) {
                continue;
            }
            self.removed.insert(match &name[..] {
                b"Author" => Part::Author,
                b"Title" => Part::Title,
                b"Subject" | b"Keywords" => Part::Comment,
                b"Creator" | b"Producer" => Part::Program,
                b"CreationDate" | b"ModDate" => Part::Date,
                b"Trapped" => continue,
                _ => Part::Other,
            });
        }
        Ok(())
    }

    /// Takes private fields out of an object and gives new numbers to what it points to.
    fn tidy(&mut self, object: &mut Obj) -> Result<()> {
        match object {
            Obj::Ref(number) => *number = self.number(*number),
            Obj::Array(all) => {
                for one in all {
                    self.tidy(one)?;
                }
            }
            Obj::Dict(dict) => self.tidy_dict(dict)?,
            _ => {}
        }
        Ok(())
    }

    fn tidy_dict(&mut self, dict: &mut Dict) -> Result<()> {
        if dict.get("ByteRange").is_some() {
            return Err(Problem::Signed);
        }
        if dict.get("Rect").is_some() && dict.get("Subtype").and_then(Obj::name).is_some_and(|name| COMMENTS.contains(&name)) {
            self.stays.insert(Stay::Comments);
        }
        if dict.get("EF").is_some() || dict.is("Type", "EmbeddedFile") {
            self.stays.insert(Stay::Attachments);
        }
        let old = std::mem::take(dict);
        for (name, value) in &old.0 {
            if let Some(kept) = self.field(&old, name, value)? {
                dict.0.push((name.clone(), kept));
            }
        }
        Ok(())
    }

    /// One field of an object, or nothing if it is private. The name alone is not enough: a page may
    /// call one of its fonts "Author". So the value has to look right too.
    fn field(&mut self, dict: &Dict, name: &[u8], value: &Obj) -> Result<Option<Obj>> {
        let whole = dict.is("Type", "Catalog");
        let page = dict.is("Type", "Page");
        let part = match name {
            b"Metadata" => match self.file.real(value)? {
                Obj::Stream(d, range) => {
                    let text = self.file.unpack(&d, range)?.data;
                    if whole && let Some(note) = claim(&text) {
                        self.archive = true;
                        if note != text {
                            self.removed.extend(exif::xmp(&text));
                        }
                        return Ok(Some(Obj::Ref(self.next(Next::Made(note)))));
                    }
                    self.removed.extend(exif::xmp(&text));
                    return Ok(None);
                }
                _ => None,
            },
            b"Author" => self.is_text(value)?.then_some(Part::Author),
            b"Creator" | b"Producer" => self.is_text(value)?.then_some(Part::Program),
            b"Keywords" => self.is_text(value)?.then_some(Part::Comment),
            b"CreationDate" | b"ModDate" | b"LastModified" | b"SourceModified" => self.is_text(value)?.then_some(Part::Date),
            b"M" => matches!(self.file.real(value)?, Obj::Str(text) if text.starts_with(b"D:")).then_some(Part::Date),
            // What programs keep for themselves: whole drawings, names of files, settings.
            b"PieceInfo" | b"CreatorInfo" => matches!(self.file.real(value)?, Obj::Dict(_)).then_some(Part::Other),
            b"SpiderInfo" if whole => Some(Part::Other),
            b"OPI" => matches!(self.file.real(value)?, Obj::Dict(_)).then_some(Part::Other),
            b"ID" if page || dict.is("Subtype", "Image") => Some(Part::Other),
            b"Thumb" if page => Some(Part::Preview),
            // TeX writes down the names of the files that it put in, and even their authors.
            _ if name.starts_with(b"PTEX.") => Some(Part::Other),
            _ => None,
        };
        if let Some(part) = part {
            self.removed.insert(part);
            return Ok(None);
        }
        let mut value = value.clone();
        if PATHS.contains(&name) && let Obj::Str(text) = self.file.real(&value)? && let Some(short) = without_folders(&text) {
            self.removed.insert(Part::Other);
            value = Obj::Str(short);
        }
        self.tidy(&mut value)?;
        Ok(Some(value))
    }

    fn is_text(&self, value: &Obj) -> Result<bool> {
        Ok(matches!(self.file.real(value)?, Obj::Str(_)))
    }

    /// Pictures inside a PDF are files of their own, with their own private data.
    fn stream(&mut self, mut dict: Dict, range: std::ops::Range<usize>) -> Result<(Dict, std::borrow::Cow<'_, [u8]>)> {
        dict.remove("Length");
        if dict.get("F").is_some() {
            return Err(Problem::Unsupported); // The content is in another file.
        }
        let filters = self.file.filters(&dict)?;
        if filters.iter().any(|(name, _)| name == b"Crypt") {
            return Err(Problem::Locked);
        }
        let picture = filters.iter().any(|(name, _)| matches!(&name[..], b"DCTDecode" | b"DCT" | b"JPXDecode"));
        let data = if picture {
            let inside = self.file.unpack(&dict, range)?;
            let [filter] = &inside.filters[..] else { return Err(Problem::Unsupported) };
            let (removed, data) = if filter == b"JPXDecode" {
                jpx::clean(&inside.data)?
            } else {
                let picture = jpeg::clean(&inside.data, jpeg::Use::Pdf)?;
                (picture.removed, picture.file)
            };
            self.removed.extend(removed);
            dict.set(b"Filter", Obj::Name(filter.clone()));
            match filters.into_iter().next_back() {
                Some((_, settings @ Obj::Dict(_))) => dict.set(b"DecodeParms", settings),
                _ => dict.remove("DecodeParms"),
            }
            data.into()
        } else if dict.get("N").is_some() && dict.get("Type").is_none() && !filters.iter().any(|(name, _)| matches!(&name[..], b"LZWDecode" | b"LZW" | b"RunLengthDecode" | b"RL")) {
            // Only color profiles say how many colors they have.
            let old = self.file.unpack(&dict, range.clone())?.data;
            let new = icc::clean(&old).ok_or(Problem::Damaged)?;
            if new == old {
                self.file.data.get(range).ok_or(Problem::Damaged)?.into()
            } else {
                self.removed.insert(Part::Other);
                dict.set(b"Filter", flate());
                dict.remove("DecodeParms");
                deflate(&new).into()
            }
        } else {
            self.file.data.get(range).ok_or(Problem::Damaged)?.into()
        };
        self.tidy_dict(&mut dict)?;
        Ok((dict, data))
    }
}

/// Where programs write down the place of a file: links, descriptions of pictures, other documents.
const PATHS: [&[u8]; 8] = [b"URI", b"Base", b"Alt", b"F", b"UF", b"Unix", b"DOS", b"Mac"];

/// Folders have the name of their owner in them. Of a path on somebody's computer only the last part
/// stays. Nothing, if this is no such path.
fn without_folders(text: &[u8]) -> Option<Vec<u8>> {
    // Either one byte for a letter, or two with a mark in front.
    let wide = text.starts_with(&[0xfe, 0xff]);
    let plain: Vec<u8> = if wide { text[2..].chunks(2).map(|c| if c[0] == 0 { *c.get(1).unwrap_or(&0) } else { b'?' }).collect() } else { text.to_vec() };
    let low = plain.to_ascii_lowercase();
    let local = [&b"file:"[..], b"/users/", b"/home/", b"/volumes/", b"/private/", b"/var/", b"/tmp/", b"/c/", b"/d/", b"\\\\"].iter().any(|start| low.starts_with(start))
        || matches!(low[..], [b'a'..=b'z', b':', b'/' | b'\\', ..]);
    if !local {
        return None;
    }
    let from = plain.iter().rposition(|b| matches!(b, b'/' | b'\\')).map_or(plain.len(), |at| at + 1);
    Some(if wide { [&text[..2], &text[(2 + from * 2).min(text.len())..]].concat() } else { text[from..].to_vec() })
}

/// A PDF/A must say so in its metadata, or offices refuse it. This finds the claim and writes a
/// note with nothing else in it.
fn claim(text: &[u8]) -> Option<Vec<u8>> {
    let value = |name: &str| {
        let at = crate::positions(text, name.as_bytes()).next()? + name.len();
        let rest = text.get(at..)?.trim_ascii_start();
        // Either an element or an attribute.
        let rest = rest.strip_prefix(b">").or_else(|| rest.strip_prefix(b"=")?.trim_ascii_start().get(1..))?.trim_ascii_start();
        Some(char::from(*rest.first()?)).filter(char::is_ascii_alphanumeric)
    };
    let part = value("pdfaid:part")?;
    let level = value("pdfaid:conformance").map(|l| format!(r#" pdfaid:conformance="{l}""#)).unwrap_or_default();
    // The fourth part names its year.
    let year = if part == '4' { r#" pdfaid:rev="2020""# } else { "" };
    Some(format!(
        "<?xpacket begin=\"\u{feff}\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?>\n<x:xmpmeta xmlns:x=\"adobe:ns:meta/\"><rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"><rdf:Description rdf:about=\"\" xmlns:pdfaid=\"http://www.aiim.org/pdfa/ns/id/\" pdfaid:part=\"{part}\"{level}{year}/></rdf:RDF></x:xmpmeta>\n<?xpacket end=\"r\"?>"
    ).into_bytes())
}

/// The new file.
struct Out {
    data: Vec<u8>,
    /// Where each object is: a place in the file, or a pack and the position in it.
    places: Vec<(u8, u32, u16)>,
    /// Objects without a stream that wait for being packed, if this file packs them.
    small: Option<Vec<(u32, Vec<u8>)>>,
}

impl Out {
    fn new(version: [u8; 3], packed: bool) -> Self {
        let version = if packed { version.max(*b"1.5") } else { version };
        let data = [b"%PDF-", &version[..], b"\n%\xe2\xe3\xcf\xd3\n"].concat();
        Out { data, places: Vec::new(), small: packed.then(Vec::new) }
    }

    fn begin(&mut self, number: u32) {
        self.places.push((1, self.data.len() as u32, 0));
        self.data.extend(format!("{number} 0 obj\n").as_bytes());
    }

    fn object(&mut self, number: u32, object: &Obj) {
        if let Some(small) = &mut self.small {
            let mut text = Vec::new();
            object.write(&mut text);
            small.push((number, text));
            self.places.push((2, 0, 0)); // filled in when it is packed
            return;
        }
        self.begin(number);
        object.write(&mut self.data);
        self.data.extend(b"\nendobj\n");
    }

    fn stream(&mut self, number: u32, mut dict: Dict, data: &[u8]) {
        dict.set(b"Length", Obj::number(data.len()));
        self.begin(number);
        Obj::Dict(dict).write(&mut self.data);
        self.data.extend(b"\nstream\n");
        self.data.extend(data);
        self.data.extend(b"\nendstream\nendobj\n");
    }

    fn finish(mut self, root: u32, archive: bool) -> Vec<u8> {
        let small = self.small.take();
        for objects in small.iter().flat_map(|s| s.chunks(PACK)) {
            let number = self.places.len() as u32 + 1;
            let (mut head, mut body) = (String::new(), Vec::new());
            for (index, (one, text)) in objects.iter().enumerate() {
                head += &format!("{one} {} ", body.len());
                body.extend(text);
                body.push(b'\n');
                self.places[*one as usize - 1] = (2, number, index as u16);
            }
            let fields = [("Type", Obj::Name(b"ObjStm".to_vec())), ("N", Obj::number(objects.len())), ("First", Obj::number(head.len())), ("Filter", flate())];
            self.stream(number, dict(fields), &deflate(&[head.as_bytes(), &body].concat()));
        }
        let mut trailer = dict([("Root", Obj::Ref(root))]);
        if archive {
            // Required there. It is made from the content, so it says nothing new.
            let id = Obj::Str((0..4u8).flat_map(|salt| { let mut crc = Crc::new(); crc.update(&[salt]); crc.update(&self.data); crc.sum().to_be_bytes() }).collect());
            trailer.set(b"ID", Obj::Array(vec![id.clone(), id]));
        }
        let at = self.data.len();
        if small.is_some() {
            let number = self.places.len() as u32 + 1;
            let mut table = vec![0, 0, 0, 0, 0, 0xff, 0xff];
            for (kind, a, b) in self.places.iter().chain([&(1, at as u32, 0)]) {
                table.push(*kind);
                table.extend(a.to_be_bytes());
                table.extend(b.to_be_bytes());
            }
            let widths = [1, 4, 2].map(Obj::number).to_vec();
            for (name, value) in [("Type", Obj::Name(b"XRef".to_vec())), ("Size", Obj::number(number as usize + 1)), ("W", Obj::Array(widths)), ("Filter", flate())] {
                trailer.set(name.as_bytes(), value);
            }
            self.stream(number, trailer, &deflate(&table));
        } else {
            self.data.extend(format!("xref\n0 {}\n0000000000 65535 f \n", self.places.len() + 1).as_bytes());
            for (_, at, _) in &self.places {
                self.data.extend(format!("{at:010} 00000 n \n").as_bytes());
            }
            trailer.set(b"Size", Obj::number(self.places.len() + 1));
            self.data.extend(b"trailer\n");
            Obj::Dict(trailer).write(&mut self.data);
            self.data.push(b'\n');
        }
        self.data.extend(format!("startxref\n{at}\n%%EOF\n").as_bytes());
        self.data
    }
}

fn dict<const N: usize>(fields: [(&str, Obj); N]) -> Dict {
    Dict(fields.into_iter().map(|(name, value)| (name.as_bytes().to_vec(), value)).collect())
}

fn flate() -> Obj {
    Obj::Name(b"FlateDecode".to_vec())
}

fn deflate(data: &[u8]) -> Vec<u8> {
    let mut out = ZlibEncoder::new(Vec::new(), Compression::default());
    // Writing into memory does not fail.
    let _ = out.write_all(data);
    out.finish().unwrap_or_default()
}
