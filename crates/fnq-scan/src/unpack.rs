//! Looks inside archives and installers. Every format here is parsed from
//! hostile input, so sizes, depth and counts are limited throughout.

use std::collections::HashSet;
use std::io::{self, Cursor, Read};

use fnq_wire::{Finding, MAX_FILE, Reason};

use crate::layout::{self, array};
use crate::Engine;

const MAX_DEPTH: u32 = 8;
const MAX_ENTRIES: u64 = 300_000;
/// Unpacked bytes for one conversation. An archive bomb stops here.
const MAX_TOTAL: u64 = 6 * 1024 * 1024 * 1024;
/// Unpacked bytes held at the same time.
const MAX_LIVE: u64 = 1024 * 1024 * 1024;
/// Disk images may start like a compressed file. This much of it is looked at.
const IMAGE_START: u64 = 64 * 1024 * 1024;
const DICTIONARY_KB: u32 = 512 * 1024;

type Report<'a> = &'a mut dyn FnMut(Finding) -> io::Result<()>;

pub struct Walk<'a> {
    engine: &'a Engine,
    report: Report<'a>,
    pub files: u64,
    total: u64,
    live: u64,
    /// Which of the sent files is being looked at.
    sent: u64,
    /// Names that already caused a warning, so a disguised app is reported once.
    warned: HashSet<String>,
}

enum Stop {
    /// The rest of this archive cannot be checked.
    Skip(Reason),
    /// The host is gone.
    Io(io::Error),
}

impl<'a> Walk<'a> {
    pub fn new(engine: &'a Engine, report: Report<'a>) -> Self {
        Walk { engine, report, files: 0, total: 0, live: 0, sent: 0, warned: HashSet::new() }
    }

    /// `mounted` says that the host opens this disk image and sends its files as well.
    pub fn top(&mut self, name: &str, data: &[u8], mounted: bool) -> io::Result<()> {
        let result = self.file(name, data, 0, mounted);
        self.sent += 1;
        result
    }

    fn file(&mut self, path: &str, data: &[u8], depth: u32, mounted: bool) -> io::Result<()> {
        self.files += 1;
        if let Some(name) = disguised(path, data)
            && self.warned.insert(name)
        {
            (self.report)(Finding::Suspicious { rule: "DISGUISED".into(), path: visible(path) })?;
        }
        if let Some(finding) = self.engine.scan(path, data) {
            (self.report)(with_visible_path(finding, self.sent))?;
        }
        let mut formats = formats(data);
        let image = formats.contains(&Format::Image);
        if mounted {
            formats.retain(|f| *f != Format::Image);
        } else if formats.is_empty() && !data.is_empty() && named_like_archive(path) && !is_mac_note(path, data) {
            formats.push(Format::Unsupported);
        }
        // This kind of disk image is a folder, and its content is cut into pieces.
        if let Some((bundle, _)) = path.split_once(".sparsebundle/bands/")
            && self.warned.insert(format!("{bundle}.sparsebundle"))
        {
            self.skipped(Reason::ImageInside, path)?;
        }
        // A file can be valid in several formats at once, and each program picks its own.
        for format in formats {
            let start_of_image = image && matches!(format, Format::Gzip | Format::Bzip2 | Format::Xz);
            let result = if depth >= MAX_DEPTH {
                Err(Stop::Skip(Reason::TooDeep))
            } else if start_of_image {
                self.start_of_image(format, path, data, depth)
            } else {
                self.open(format, path, data, depth)
            };
            match result {
                Err(Stop::Skip(reason)) => self.skipped(reason, path)?,
                Err(Stop::Io(e)) => return Err(e),
                Ok(()) => {}
            }
        }
        Ok(())
    }

    fn skipped(&mut self, reason: Reason, path: &str) -> io::Result<()> {
        (self.report)(Finding::Skipped { reason, path: visible(path) })
    }

    /// The first block of an image is often compressed in the same way as a plain
    /// file. Where it stops being one is not an error.
    fn start_of_image(&mut self, format: Format, path: &str, data: &[u8], depth: u32) -> Result<(), Stop> {
        let reader: &mut dyn Read = match format {
            Format::Gzip => &mut members::<flate2::bufread::GzDecoder<_>>(data),
            Format::Bzip2 => &mut members::<bzip2::bufread::BzDecoder<_>>(data),
            _ => &mut xz(data),
        };
        match self.entry(path, "start", &mut reader.take(IMAGE_START), depth) {
            Err(Stop::Skip(Reason::Broken)) => Ok(()),
            other => other,
        }
    }

    fn open(&mut self, format: Format, path: &str, data: &[u8], depth: u32) -> Result<(), Stop> {
        let stem = path.rsplit('/').next().unwrap_or(path);
        let inner = stem.rsplit_once('.').map_or(stem, |(s, _)| s).to_owned();
        match format {
            Format::Zip => self.zip(path, data, depth),
            Format::Tar => self.tar(path, data, depth),
            Format::SevenZip => self.seven_zip(path, data, depth),
            Format::Xar => self.xar(path, data, depth),
            Format::Cpio => self.cpio(path, data, depth),
            Format::Ar => self.ar(path, data, depth),
            Format::Pbzx => self.entry(path, "Payload", &mut Pbzx::new(data), depth),
            Format::Gzip => self.entry(path, &inner, &mut members::<flate2::bufread::GzDecoder<_>>(data), depth),
            Format::Bzip2 => self.entry(path, &inner, &mut members::<bzip2::bufread::BzDecoder<_>>(data), depth),
            Format::Xz => self.entry(path, &inner, &mut xz(data), depth),
            Format::Image => Err(Stop::Skip(Reason::ImageInside)),
            Format::Unsupported => Err(Stop::Skip(Reason::Unsupported)),
        }
    }

    /// Unpacks one entry into memory and checks it.
    fn entry(&mut self, parent: &str, name: &str, reader: &mut dyn Read, depth: u32) -> Result<(), Stop> {
        if self.files >= MAX_ENTRIES || self.total >= MAX_TOTAL {
            return Err(Stop::Skip(Reason::TooMany));
        }
        let path = format!("{parent}/{name}");
        let room = MAX_FILE.min(MAX_LIVE.saturating_sub(self.live)).min(MAX_TOTAL - self.total);
        let mut data = Vec::new();
        let read = reader.take(room + 1).read_to_end(&mut data);
        let size = data.len() as u64;
        self.total += size;
        if size > room {
            // Reported for this entry alone: the ones after it can still be checked.
            let reason = Reason::TooBig;
            return self.skipped(reason, &path).map_err(Stop::Io);
        }
        self.live += size;
        // What came out before an error may already be the harmful part.
        let checked = self.file(&path, &data, depth + 1, false);
        self.live -= size;
        checked.map_err(Stop::Io)?;
        read.map(drop).map_err(|e| Stop::Skip(reason_of(&e)))
    }

    fn zip(&mut self, path: &str, data: &[u8], depth: u32) -> Result<(), Stop> {
        use zip::result::ZipError;
        let skip = |e: ZipError| {
            Stop::Skip(match e {
                ZipError::UnsupportedArchive(ZipError::PASSWORD_REQUIRED) | ZipError::InvalidPassword => Reason::Encrypted,
                ZipError::UnsupportedArchive(_) | ZipError::CompressionMethodNotSupported(_) => Reason::Unsupported,
                _ => Reason::Broken,
            })
        };
        let layout = layout::zip(data);
        let whole = layout.as_ref().map_or(data, |l| &data[l.range.clone()]);
        let mut archive = zip::ZipArchive::new(Cursor::new(whole)).map_err(skip)?;
        let mut problem = None;
        for i in 0..archive.len() {
            match archive.by_index(i) {
                // A name can claim to be a folder, or a link, and still carry content.
                Ok(mut file) if file.is_file() || file.size() > 0 || file.compressed_size() > 0 => {
                    let name = String::from_utf8_lossy(file.name_raw()).into_owned();
                    match self.entry(path, &name, &mut file, depth) {
                        Err(Stop::Skip(reason)) if reason != Reason::TooMany => problem = Some(Stop::Skip(reason)),
                        other => other?,
                    }
                }
                Ok(_) => {}
                // Other entries may be readable, and one of them may be the harmful one.
                Err(e) => problem = Some(skip(e)),
            }
        }
        if problem.is_none() && layout.is_none_or(|l| l.flawed || l.entries != archive.len()) {
            problem = Some(Stop::Skip(Reason::Broken));
        }
        problem.map_or(Ok(()), Err)
    }

    fn tar(&mut self, path: &str, data: &[u8], depth: u32) -> Result<(), Stop> {
        let broken = |e: io::Error| Stop::Skip(reason_of(&e));
        let mut rest = data;
        for file in tar::Archive::new(&mut rest).entries().map_err(broken)? {
            let mut file = file.map_err(broken)?;
            // Unknown types are unpacked as plain files, and so are they here.
            if file.header().entry_type().is_file() || file.size() > 0 {
                let name = String::from_utf8_lossy(&file.path_bytes()).into_owned();
                self.entry(path, &name, &mut file, depth)?;
            }
        }
        only_zeros(rest)
    }

    /// Static libraries and Debian packages.
    fn ar(&mut self, path: &str, data: &[u8], depth: u32) -> Result<(), Stop> {
        let broken = || Stop::Skip(Reason::Broken);
        let mut rest = &data[8..];
        while !rest.is_empty() && rest != b"\n" {
            let head = rest.get(..60).filter(|h| h.ends_with(b"`\n")).ok_or_else(broken)?;
            let text = |range: std::ops::Range<usize>| String::from_utf8_lossy(&head[range]).trim().to_owned();
            let end = text(48..58).parse::<usize>().ok().and_then(|n| n.checked_add(60)).ok_or_else(broken)?;
            let content = rest.get(60..end).ok_or_else(broken)?;
            self.entry(path, text(0..16).trim_end_matches('/'), &mut &*content, depth)?;
            rest = rest.get(end.next_multiple_of(2)..).unwrap_or_default();
        }
        Ok(())
    }

    fn seven_zip(&mut self, path: &str, data: &[u8], depth: u32) -> Result<(), Stop> {
        use sevenz_rust2::{ArchiveReader, Error, Password};
        let mut stopped = None;
        let result = ArchiveReader::new_with_memory_limit(Cursor::new(data), Password::empty(), DICTIONARY_KB as usize)
            .and_then(|mut archive| {
                archive.for_each_entries(|file, reader| {
                    if stopped.is_none() && file.has_stream() {
                        stopped = self.entry(path, file.name(), reader, depth).err();
                    }
                    if stopped.is_some() { Err(Error::Other("stopped".into())) } else { Ok(true) }
                })
            });
        match (stopped, result) {
            (Some(stop), _) => Err(stop),
            (None, Ok(())) => Ok(()),
            (None, Err(Error::PasswordRequired | Error::MaybeBadPassword(_))) => Err(Stop::Skip(Reason::Encrypted)),
            (None, Err(Error::UnsupportedCompressionMethod(m))) if m.contains("AES") => Err(Stop::Skip(Reason::Encrypted)),
            (None, Err(Error::UnsupportedCompressionMethod(_) | Error::Unsupported(_) | Error::UnsupportedVersion { .. })) => {
                Err(Stop::Skip(Reason::Unsupported))
            }
            (None, Err(Error::MaxMemLimited { .. })) => Err(Stop::Skip(Reason::TooBig)),
            (None, Err(_)) => Err(Stop::Skip(Reason::Broken)),
        }
    }

    /// The container of macOS installer packages: a compressed XML index, then the files.
    fn xar(&mut self, path: &str, data: &[u8], depth: u32) -> Result<(), Stop> {
        const MAX_INDEX: u64 = 64 * 1024 * 1024;
        let broken = || Stop::Skip(Reason::Broken);
        let header = usize::from(u16::from_be_bytes(array(data, 4).ok_or_else(broken)?));
        let packed = usize::try_from(u64::from_be_bytes(array(data, 8).ok_or_else(broken)?)).map_err(|_| broken())?;
        let heap = header.checked_add(packed).ok_or_else(broken)?;
        let mut index = String::new();
        flate2::read::ZlibDecoder::new(data.get(header..heap).ok_or_else(broken)?)
            .take(MAX_INDEX)
            .read_to_string(&mut index)
            .map_err(|_| broken())?;
        let xml = roxmltree::Document::parse(&index).map_err(|_| broken())?;
        let child = |node: roxmltree::Node, name: &str| -> Option<String> {
            node.children().find(|c| c.has_tag_name(name)).and_then(|c| c.text()).map(|t| t.trim().to_owned())
        };
        let mut problem = None;
        for file in xml.descendants().filter(|n| n.has_tag_name("file")) {
            let Some(body) = file.children().find(|c| c.has_tag_name("data")) else { continue };
            let number = |name| child(body, name).and_then(|t| t.parse::<usize>().ok());
            let part = number("offset")
                .and_then(|o| heap.checked_add(o))
                .zip(number("length"))
                .and_then(|(start, len)| data.get(start..start.checked_add(len)?));
            let Some(part) = part else {
                problem = Some(broken());
                continue;
            };
            let style = body.children().find(|c| c.has_tag_name("encoding")).and_then(|c| c.attribute("style")).unwrap_or("");
            let mut reader: Box<dyn Read> = match style {
                "" | "application/octet-stream" => Box::new(part),
                // The name says gzip, but the data is zlib.
                "application/x-gzip" => Box::new(flate2::read::ZlibDecoder::new(part)),
                "application/x-bzip2" => Box::new(bzip2::read::MultiBzDecoder::new(part)),
                "application/x-xz" => Box::new(xz(part)),
                _ => {
                    problem = Some(Stop::Skip(Reason::Unsupported));
                    continue;
                }
            };
            let name = child(file, "name").unwrap_or_default();
            match self.entry(path, &name, &mut reader, depth) {
                Err(Stop::Skip(reason)) if reason != Reason::TooMany => problem = Some(Stop::Skip(reason)),
                other => other?,
            }
        }
        problem.map_or(Ok(()), Err)
    }

    /// The payload of installer packages, in its two text-header forms.
    fn cpio(&mut self, path: &str, mut data: &[u8], depth: u32) -> Result<(), Stop> {
        let broken = || Stop::Skip(Reason::Broken);
        loop {
            let old = data.starts_with(b"070707");
            if !old && !data.starts_with(b"070701") && !data.starts_with(b"070702") {
                return Err(broken());
            }
            let number = |from: usize, len: usize| {
                let text = data.get(from..from + len).and_then(|b| std::str::from_utf8(b).ok()).ok_or_else(broken)?;
                usize::from_str_radix(text, if old { 8 } else { 16 }).map_err(|_| broken())
            };
            let (mode, name_len, size, header, align) =
                if old { (number(18, 6)?, number(59, 6)?, number(65, 11)?, 76, 1) } else { (number(14, 8)?, number(94, 8)?, number(54, 8)?, 110, 4) };
            let body = (header + name_len).next_multiple_of(align);
            let end = body.checked_add(size).ok_or_else(broken)?;
            let name = data.get(header..header + name_len).ok_or_else(broken)?;
            let name = String::from_utf8_lossy(name.strip_suffix(b"\0").unwrap_or(name)).into_owned();
            if name == "TRAILER!!!" {
                return only_zeros(data.get(end..).unwrap_or_default());
            }
            let content = data.get(body..end).ok_or_else(broken)?;
            if mode & 0o170_000 == 0o100_000 || size > 0 {
                self.entry(path, name.trim_start_matches("./"), &mut &*content, depth)?;
            }
            data = data.get(end.next_multiple_of(align)..).ok_or_else(broken)?;
        }
    }
}

fn xz(data: &[u8]) -> lzma_rust2::XzReader<&[u8]> {
    lzma_rust2::XzReader::new_mem_limit(data, true, DICTIONARY_KB)
}

fn reason_of(e: &io::Error) -> Reason {
    match e.kind() {
        io::ErrorKind::OutOfMemory => Reason::TooBig,
        io::ErrorKind::Unsupported => Reason::Unsupported,
        _ => Reason::Broken,
    }
}

/// Whatever follows the end of an archive has not been looked at.
fn only_zeros(rest: &[u8]) -> Result<(), Stop> {
    if rest.iter().all(|b| *b == 0) { Ok(()) } else { Err(Stop::Skip(Reason::Broken)) }
}

/// A decoder for one compressed file that can tell what comes after it.
trait Member<'a>: Read {
    fn start(data: &'a [u8]) -> Self;
    fn rest(self) -> &'a [u8];
}
impl<'a> Member<'a> for flate2::bufread::GzDecoder<&'a [u8]> {
    fn start(data: &'a [u8]) -> Self {
        Self::new(data)
    }
    fn rest(self) -> &'a [u8] {
        self.into_inner()
    }
}
impl<'a> Member<'a> for bzip2::bufread::BzDecoder<&'a [u8]> {
    fn start(data: &'a [u8]) -> Self {
        Self::new(data)
    }
    fn rest(self) -> &'a [u8] {
        self.into_inner()
    }
}

/// Compressed files may follow each other, and some tools pad the last one with zeros.
fn members<'a, D: Member<'a>>(data: &'a [u8]) -> impl Read {
    let mut now = Some(D::start(data));
    ReadWith(move |out: &mut [u8]| {
        while let Some(member) = &mut now {
            let n = member.read(out)?;
            if n > 0 || out.is_empty() {
                return Ok(n);
            }
            let rest = now.take().map(D::rest).unwrap_or_default();
            // If something else follows, starting on it fails, and so it is reported.
            now = rest.iter().any(|b| *b != 0).then(|| D::start(rest));
        }
        Ok(0)
    })
}

struct ReadWith<F>(F);
impl<F: FnMut(&mut [u8]) -> io::Result<usize>> Read for ReadWith<F> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        self.0(out)
    }
}

/// Apple's chunked wrapper around an installer payload.
struct Pbzx<'a> {
    rest: &'a [u8],
    chunk: Box<dyn Read + 'a>,
}

impl<'a> Pbzx<'a> {
    fn new(data: &'a [u8]) -> Self {
        Pbzx { rest: data.get(12..).unwrap_or_default(), chunk: Box::new(io::empty()) }
    }
}

impl Read for Pbzx<'_> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        loop {
            let n = self.chunk.read(out)?;
            if n > 0 || out.is_empty() || self.rest.is_empty() {
                return Ok(n);
            }
            let cut = || io::Error::from(io::ErrorKind::UnexpectedEof);
            let size = u64::from_be_bytes(array(self.rest, 8).ok_or_else(cut)?);
            let end = usize::try_from(size).ok().and_then(|s| s.checked_add(16)).ok_or_else(cut)?;
            let part = self.rest.get(16..end).ok_or_else(cut)?;
            self.rest = &self.rest[end..];
            // A chunk that did not shrink is stored as it was.
            self.chunk = if part.starts_with(b"\xfd7zXZ\0") { Box::new(xz(part)) } else { Box::new(part) };
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Format {
    Zip,
    Gzip,
    Bzip2,
    Xz,
    SevenZip,
    Tar,
    Xar,
    Cpio,
    Ar,
    Pbzx,
    Image,
    Unsupported,
}

/// Every format that the content fits. Names do not matter here.
fn formats(data: &[u8]) -> Vec<Format> {
    const STARTS: [(&[u8], Format); 26] = [
        (b"PK\x03\x04", Format::Zip),
        (b"PK\x05\x06", Format::Zip),
        (b"PK\x07\x08", Format::Zip),
        (b"\x1f\x8b", Format::Gzip),
        (b"BZh", Format::Bzip2),
        (b"\xfd7zXZ\0", Format::Xz),
        (b"7z\xbc\xaf\x27\x1c", Format::SevenZip),
        (b"xar!", Format::Xar),
        (b"070707", Format::Cpio),
        (b"070701", Format::Cpio),
        (b"070702", Format::Cpio),
        (b"!<arch>\n", Format::Ar),
        (b"pbzx", Format::Pbzx),
        (b"Rar!\x1a\x07", Format::Unsupported),
        (b"\x28\xb5\x2f\xfd", Format::Unsupported), // Zstandard
        (b"\x04\x22\x4d\x18", Format::Unsupported), // LZ4
        (b"\x02\x21\x4c\x18", Format::Unsupported), // LZ4, older
        (b"LZIP", Format::Unsupported),
        (b"AA01", Format::Unsupported), // Apple Archive, and its encrypted form
        (b"AEA1", Format::Unsupported),
        (b"YAA1", Format::Unsupported),
        (b"\x1f\x9d", Format::Unsupported), // compress
        (b"bv41", Format::Unsupported), // Apple's own compression
        (b"bvx1", Format::Unsupported),
        (b"bvx2", Format::Unsupported),
        (b"bvxn", Format::Unsupported),
    ];
    let mut out: Vec<Format> = STARTS.iter().filter(|(start, _)| data.starts_with(start)).map(|(_, f)| *f).collect();
    if is_tar(data) {
        out.push(Format::Tar);
    }
    let other = data.starts_with(b"pbz") && data.get(3) != Some(&b'x');
    if other || is_binary_cpio(data) || is_lzma(data) {
        out.push(Format::Unsupported);
    }
    if fnq_wire::is_image(data.len() as u64, |at, len| {
        let at = usize::try_from(at).ok()?;
        Some(data.get(at..at.checked_add(len)?)?.to_vec())
    }) {
        out.push(Format::Image);
    }
    // A ZIP is found by its end, so anything may stand in front of it.
    if !out.contains(&Format::Zip) && layout::zip(data).is_some_and(|l| l.entries > 0 && (out.is_empty() || l.range.end == data.len())) {
        out.push(Format::Zip);
    }
    out
}

/// By the checksum of the first header, as the programs that unpack it do. The oldest
/// form has no other sign, and the word `ustar` alone also stands in ordinary texts.
fn is_tar(data: &[u8]) -> bool {
    let Some(head) = data.get(..512) else { return false };
    let text = String::from_utf8_lossy(&head[148..156]);
    let Ok(promised) = i64::from_str_radix(text.trim_matches(['\0', ' ']), 8) else { return false };
    let sum = |value: fn(u8) -> i64| -> i64 {
        head.iter().enumerate().map(|(i, b)| if (148..156).contains(&i) { 32 } else { value(*b) }).sum()
    };
    // Some old programs counted the bytes as signed numbers.
    head[0] != 0 && (promised == sum(i64::from) || promised == sum(|b| i64::from(b.cast_signed())))
}

fn is_binary_cpio(data: &[u8]) -> bool {
    let name_len = match data {
        [0xc7, 0x71, ..] => array(data, 20).map(u16::from_le_bytes),
        [0x71, 0xc7, ..] => array(data, 20).map(u16::from_be_bytes),
        _ => None,
    };
    name_len.map(usize::from).filter(|n| (2..=1024).contains(n)).and_then(|n| data.get(26..26 + n)).is_some_and(|name| {
        name.iter().position(|b| *b == 0) == Some(name.len() - 1)
    })
}

/// The bare LZMA format has no signature, only a header with likely values.
fn is_lzma(data: &[u8]) -> bool {
    let (Some(dictionary), Some(size)) = (array(data, 1).map(u32::from_le_bytes), array(data, 5).map(u64::from_le_bytes)) else {
        return false;
    };
    data[0] == 0x5d && dictionary >= 4096 && dictionary.is_power_of_two() && (size == u64::MAX || size < 1 << 40)
}

/// With such a name, content that fnq does not recognise must not pass as checked.
fn named_like_archive(path: &str) -> bool {
    const ENDINGS: [&str; 19] = [
        "zip", "rar", "7z", "aar", "xip", "pkg", "mpkg", "tar", "tgz", "tbz", "txz", "gz", "bz2", "xz", "dmg", "iso", "cdr", "toast",
        "sparseimage",
    ];
    path.rsplit('/').next().and_then(|n| n.rsplit_once('.')).is_some_and(|(_, e)| ENDINGS.contains(&e.to_lowercase().as_str()))
}

/// macOS keeps the extended attributes of `x.zip` beside it in `._x.zip`, which is no
/// archive. Only the whole of such a note counts: a table, and then exactly the two
/// parts it names, so that nothing else fits into the file.
fn is_mac_note(path: &str, data: &[u8]) -> bool {
    const SIGN: &[u8] = b"\0\x05\x16\x07\0\x02\0\0";
    const ATTRIBUTES: u32 = 9;
    const RESOURCES: u32 = 2;
    let number = |at| array(data, at).map(u32::from_be_bytes);
    if !path.rsplit('/').next().is_some_and(|n| n.starts_with("._")) || !data.starts_with(SIGN) {
        return false;
    }
    let Some(count) = array(data, 24).map(u16::from_be_bytes).map(usize::from) else { return false };
    let mut end = 26 + 12 * count;
    for at in (26..end).step_by(12) {
        let (Some(id), Some(from), Some(len)) = (number(at), number(at + 4), number(at + 8)) else { return false };
        if !matches!(id, ATTRIBUTES | RESOURCES) || from as usize != end {
            return false;
        }
        end += len as usize;
    }
    end == data.len()
}

/// A program that pretends to be a document: `invoice.pdf.app`, or `photo.jpg`
/// that is really a program. Returns the name that gives it away.
fn disguised(path: &str, data: &[u8]) -> Option<String> {
    const DOCUMENTS: [&str; 20] = [
        "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "rtf", "pages", "txt", "jpg", "jpeg", "png", "gif", "heic", "webp",
        "mp3", "mp4", "mov", "epub",
    ];
    const PROGRAMS: [&str; 14] = [
        "app", "command", "tool", "terminal", "scpt", "applescript", "workflow", "pkg", "mpkg", "sh", "jar", "inetloc", "fileloc",
        "exe",
    ];
    let split = |name: &str| -> Option<(String, String)> {
        let (stem, ending) = name.rsplit_once('.')?;
        Some((stem.trim_end().to_lowercase(), ending.trim().to_lowercase()))
    };
    for name in path.split('/') {
        // These characters make the name read backwards, so `fdp.app` looks like `ppa.pdf`.
        if name.contains(['\u{202e}', '\u{202d}', '\u{2067}']) {
            return Some(name.to_owned());
        }
        if let Some((stem, ending)) = split(name)
            && PROGRAMS.contains(&ending.as_str())
            && split(&stem).is_some_and(|(_, inner)| DOCUMENTS.contains(&inner.as_str()))
        {
            return Some(name.to_owned());
        }
    }
    let name = path.rsplit('/').next()?;
    let (_, ending) = split(name)?;
    // A text file may well hold a script, and opening it does not run it.
    (ending != "txt" && DOCUMENTS.contains(&ending.as_str()) && is_program(data)).then(|| name.to_owned())
}

fn is_program(data: &[u8]) -> bool {
    let Some(start) = array::<4>(data, 0) else { return false };
    match start {
        [0xfe, 0xed, 0xfa, 0xce | 0xcf] | [0xce | 0xcf, 0xfa, 0xed, 0xfe] => true,
        // Java classes share this number; there the next field is a version of 45 or more.
        [0xca, 0xfe, 0xba, 0xbe] => array(data, 4).is_some_and(|n| u32::from_be_bytes(n) < 45),
        _ => data.starts_with(b"#!") || data.starts_with(b"FasdUAS"),
    }
}

/// Characters that could make a report lie about a name are replaced.
fn visible(path: &str) -> String {
    let hidden = |c: char| c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}');
    let text: String = path.chars().map(|c| if hidden(c) { '\u{fffd}' } else { c }).collect();
    match text.char_indices().rev().nth(399) {
        Some((at, _)) if at > 0 => format!("…{}", &text[at..]),
        _ => text,
    }
}

fn with_visible_path(finding: Finding, file: u64) -> Finding {
    match finding {
        Finding::Match { rule, path, .. } => Finding::Match { rule, path: visible(&path), file },
        Finding::Suspicious { rule, path } => Finding::Suspicious { rule, path: visible(&path) },
        Finding::Skipped { reason, path } => Finding::Skipped { reason, path: visible(&path) },
        done => done,
    }
}
