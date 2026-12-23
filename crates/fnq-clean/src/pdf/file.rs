//! Finds the objects of a PDF through its tables. What the tables do not know is not in the file,
//! so nothing old comes back.

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::ops::Range;
use std::rc::Rc;

use flate2::read::ZlibDecoder;
use fnq_wire::clean::Problem;

use super::object::{Dict, Obj, Reader, digit, is_space};
use crate::Result;

/// A small file can hold a mountain of zeros. This much is unpacked at once, and this much is kept in all.
const MOST: usize = 512 * 1024 * 1024;
const MOST_OBJECTS: usize = 8_000_000;

#[derive(Clone, Copy)]
enum Place {
    Free,
    At(usize),
    /// Which object holds it, and at which position.
    Inside(u32, usize),
}

struct Pack {
    data: Vec<u8>,
    places: Vec<(u32, usize)>,
}

pub struct File<'a> {
    pub data: &'a [u8],
    pub trailer: Dict,
    /// How many times something was added to the end.
    pub sections: usize,
    /// Whether objects are packed together, as newer files do.
    pub packed: bool,
    places: HashMap<u32, Place>,
    packs: RefCell<HashMap<u32, Rc<Pack>>>,
    /// How much more the packs may hold, which stay in memory.
    left: Cell<usize>,
}

/// Unpacked as far as this program can. What is left needs a reader of pictures.
pub struct Unpacked {
    pub data: Vec<u8>,
    pub filters: Vec<Vec<u8>>,
}

impl<'a> File<'a> {
    pub fn open(data: &'a [u8]) -> Result<Self> {
        let mut file = File {
            data,
            trailer: Dict::default(),
            sections: 0,
            packed: false,
            places: HashMap::new(),
            packs: RefCell::default(),
            left: Cell::new(MOST),
        };
        const LAST: &[u8] = b"startxref";
        let last = data.windows(LAST.len()).rposition(|w| w == LAST).ok_or(Problem::Damaged)?;
        let mut next = Reader::new(data, last + LAST.len()).int();
        next.ok_or(Problem::Damaged)?;
        let mut seen = HashSet::new();
        while let Some(at) = next {
            if !seen.insert(at) {
                return Err(Problem::Damaged);
            }
            let (places, trailer) = file.section(at)?;
            for (number, place) in places {
                file.places.entry(number).or_insert(place);
            }
            next = trailer.get("Prev").and_then(Obj::int);
            if file.sections == 0 {
                file.trailer = trailer;
            }
            file.sections += 1;
        }
        file.packed = file.places.values().any(|p| matches!(p, Place::Inside(..)));
        Ok(file)
    }

    fn section(&mut self, at: usize) -> Result<(HashMap<u32, Place>, Dict)> {
        let mut read = Reader::new(self.data, at);
        if !read.take(b"xref") {
            return self.packed_section(at);
        }
        let mut places = HashMap::new();
        while let Some(first) = read.int() {
            let count = read.int().ok_or(Problem::Damaged)?;
            for n in 0..count {
                let (Some(at), Some(_)) = (read.int(), read.int()) else { return Err(Problem::Damaged) };
                let used = read.take(b"n");
                if !used && !read.take(b"f") {
                    return Err(Problem::Damaged);
                }
                let number = first.checked_add(n).and_then(|n| u32::try_from(n).ok()).ok_or(Problem::Damaged)?;
                places.insert(number, if used && at > 0 { Place::At(at) } else { Place::Free });
            }
        }
        if !read.take(b"trailer") {
            return Err(Problem::Damaged);
        }
        let Obj::Dict(trailer) = read.object()? else { return Err(Problem::Damaged) };
        // Files for old and new readers: the table calls packed objects free, and this knows better.
        if let Some(at) = trailer.get("XRefStm").and_then(Obj::int) {
            for (number, place) in self.packed_section(at)?.0 {
                let known = places.entry(number).or_insert(place);
                if matches!(known, Place::Free) {
                    *known = place;
                }
            }
        }
        Ok((places, trailer))
    }

    fn packed_section(&self, at: usize) -> Result<(HashMap<u32, Place>, Dict)> {
        let Obj::Stream(dict, range) = self.at(at)?.1 else { return Err(Problem::Damaged) };
        if !dict.is("Type", "XRef") {
            return Err(Problem::Damaged);
        }
        let list = |name: &str| match dict.get(name) {
            Some(Obj::Array(all)) => all.iter().map(Obj::int).collect::<Option<Vec<_>>>(),
            _ => None,
        };
        let widths = list("W").filter(|w| w.len() >= 3 && w.iter().all(|w| *w <= 8)).ok_or(Problem::Damaged)?;
        let size = dict.get("Size").and_then(Obj::int).ok_or(Problem::Damaged)?;
        let index = list("Index").unwrap_or_else(|| vec![0, size]);
        let table = self.unpack(&dict, range)?.data;
        let row: usize = widths.iter().sum();
        if row == 0 {
            return Err(Problem::Damaged);
        }
        let mut rows = table.chunks_exact(row);
        let mut places = HashMap::new();
        for part in index.chunks_exact(2) {
            for number in part[0]..part[0].saturating_add(part[1]) {
                let Some(row) = rows.next() else { break };
                let mut from = 0;
                let mut field = |n: usize| {
                    let value = row[from..from + widths[n]].iter().fold(0usize, |sum, b| sum << 8 | usize::from(*b));
                    from += widths[n];
                    value
                };
                let kind = if widths[0] == 0 { 1 } else { field(0) };
                let (a, b) = (field(1), field(2));
                let place = match kind {
                    1 => Place::At(a),
                    2 => Place::Inside(u32::try_from(a).map_err(|_| Problem::Damaged)?, b),
                    _ => Place::Free,
                };
                places.insert(u32::try_from(number).map_err(|_| Problem::Damaged)?, place);
            }
        }
        if places.len() > MOST_OBJECTS {
            return Err(Problem::TooBig);
        }
        Ok((places, dict))
    }

    /// Reads the object at a place of the file, and its number.
    fn at(&self, at: usize) -> Result<(u32, Obj)> {
        let mut read = Reader::new(self.data, at);
        let (Some(number), Some(_), true) = (read.int(), read.int(), read.take(b"obj")) else { return Err(Problem::Damaged) };
        let number = u32::try_from(number).map_err(|_| Problem::Damaged)?;
        let object = match read.object()? {
            Obj::Dict(dict) if read.take(b"stream") => {
                // One line end belongs to the word. Some programs put spaces before it.
                let blank = self.data[read.at..].iter().take_while(|b| matches!(b, b' ' | b'\t')).count();
                let from = match &self.data[read.at + blank..] {
                    [b'\r', b'\n', ..] => read.at + blank + 2,
                    [b'\r' | b'\n', ..] => read.at + blank + 1,
                    _ => read.at,
                };
                let range = self.range(&dict, from)?;
                Obj::Stream(dict, range)
            }
            other => other,
        };
        Ok((number, object))
    }

    fn range(&self, dict: &Dict, from: usize) -> Result<Range<usize>> {
        const END: &[u8] = b"endstream";
        // The length can be an object of its own, but that one is only a number.
        let length = match dict.get("Length") {
            Some(Obj::Ref(n)) => match self.places.get(n) {
                Some(Place::At(at)) => Reader::new(self.data, *at).length(),
                Some(Place::Inside(..)) => self.get(*n)?.int(),
                _ => None,
            },
            other => other.and_then(Obj::int),
        };
        if let Some(end) = length.and_then(|n| from.checked_add(n)).filter(|end| *end <= self.data.len()) {
            if Reader::new(self.data, end).take(END) {
                return Ok(from..end);
            }
        }
        // Many programs count wrong. All readers then look for the end themselves.
        let rest = self.data.get(from..).ok_or(Problem::Damaged)?;
        let mut length = crate::positions(rest, END).next().ok_or(Problem::Damaged)?;
        if rest[..length].ends_with(b"\r\n") {
            length -= 2;
        } else if rest[..length].ends_with(b"\n") || rest[..length].ends_with(b"\r") {
            length -= 1;
        }
        Ok(from..from + length)
    }

    pub fn numbers(&self) -> Vec<u32> {
        let mut all: Vec<_> = self.places.iter().filter(|(_, p)| !matches!(p, Place::Free)).map(|(n, _)| *n).collect();
        all.sort_unstable();
        all
    }

    /// An object that is not in the file counts as null, as the standard says.
    pub fn get(&self, number: u32) -> Result<Obj> {
        match self.places.get(&number) {
            None | Some(Place::Free) => Ok(Obj::Null),
            Some(Place::At(at)) => match self.at(*at)? {
                (found, object) if found == number => Ok(object),
                _ => Err(Problem::Damaged),
            },
            Some(Place::Inside(holder, index)) => {
                let pack = self.pack(*holder)?;
                let place = pack.places.get(*index).filter(|(n, _)| *n == number).or_else(|| pack.places.iter().find(|(n, _)| *n == number));
                Reader::new(&pack.data, place.ok_or(Problem::Damaged)?.1).object()
            }
        }
    }

    fn pack(&self, holder: u32) -> Result<Rc<Pack>> {
        if let Some(pack) = self.packs.borrow().get(&holder) {
            return Ok(Rc::clone(pack));
        }
        // A pack never lies inside another one. Otherwise two could hold each other.
        let Some(Place::At(at)) = self.places.get(&holder) else { return Err(Problem::Damaged) };
        let Obj::Stream(dict, range) = self.at(*at)?.1 else { return Err(Problem::Damaged) };
        let (Some(count), Some(first)) = (dict.get("N").and_then(Obj::int), dict.get("First").and_then(Obj::int)) else { return Err(Problem::Damaged) };
        let data = self.unpack(&dict, range)?.data;
        self.left.set(self.left.get().checked_sub(data.len()).ok_or(Problem::TooBig)?);
        let mut read = Reader::new(&data, 0);
        let mut places = Vec::new();
        for _ in 0..count {
            let (Some(number), Some(at)) = (read.int(), read.int()) else { return Err(Problem::Damaged) };
            places.push((u32::try_from(number).map_err(|_| Problem::Damaged)?, first.checked_add(at).ok_or(Problem::Damaged)?));
        }
        let pack = Rc::new(Pack { data, places });
        self.packs.borrow_mut().insert(holder, Rc::clone(&pack));
        Ok(pack)
    }

    /// Follows references until there is a real object.
    pub fn real(&self, object: &Obj) -> Result<Obj> {
        let mut object = object.clone();
        for _ in 0..32 {
            let Obj::Ref(number) = object else { return Ok(object) };
            object = self.get(number)?;
        }
        Err(Problem::Damaged)
    }

    /// The ways of packing, in the order in which they are undone, each with its settings.
    pub fn filters(&self, dict: &Dict) -> Result<Vec<(Vec<u8>, Obj)>> {
        let all = |name: &str| -> Result<Vec<Obj>> {
            Ok(match self.real(dict.get(name).unwrap_or(&Obj::Null))? {
                Obj::Null => Vec::new(),
                Obj::Array(all) => all.iter().map(|o| self.real(o)).collect::<Result<_>>()?,
                one => vec![one],
            })
        };
        let mut settings = all("DecodeParms")?.into_iter();
        all("Filter")?.iter().map(|f| Ok((f.name().ok_or(Problem::Damaged)?.to_vec(), settings.next().unwrap_or(Obj::Null)))).collect()
    }

    pub fn unpack(&self, dict: &Dict, range: Range<usize>) -> Result<Unpacked> {
        let mut data = self.data.get(range).ok_or(Problem::Damaged)?.to_vec();
        let mut filters = self.filters(dict)?.into_iter().peekable();
        while let Some((name, settings)) = filters.peek() {
            data = match &name[..] {
                b"FlateDecode" | b"Fl" => self.predicted(self.inflate(&data)?, settings)?,
                b"ASCIIHexDecode" | b"AHx" => hex(&data),
                b"ASCII85Decode" | b"A85" => base85(&data),
                _ => break,
            };
            filters.next();
        }
        Ok(Unpacked { data, filters: filters.map(|(name, _)| name).collect() })
    }

    /// Damage at the end is common, and every reader then shows what came before it.
    fn inflate(&self, data: &[u8]) -> Result<Vec<u8>> {
        let mut out = Vec::new();
        let _ = ZlibDecoder::new(data).take(MOST as u64 + 1).read_to_end(&mut out);
        if out.len() > MOST { Err(Problem::TooBig) } else { Ok(out) }
    }

    fn predicted(&self, data: Vec<u8>, settings: &Obj) -> Result<Vec<u8>> {
        let number = |name: &str, usual: usize| -> Result<usize> {
            Ok(match settings.dict().and_then(|d| d.get(name)) {
                Some(value) => self.real(value)?.int().ok_or(Problem::Damaged)?,
                None => usual,
            })
        };
        let kind = number("Predictor", 1)?;
        if kind < 10 {
            // The old kind is only used for pictures, whose pixels nobody looks at here.
            return Ok(data);
        }
        let bits = number("Colors", 1)?.checked_mul(number("BitsPerComponent", 8)?).filter(|b| (1..=1024).contains(b)).ok_or(Problem::Damaged)?;
        let row = number("Columns", 1)?.checked_mul(bits).filter(|r| *r > 0).ok_or(Problem::Damaged)?.div_ceil(8);
        let step = bits.div_ceil(8);
        let mut out: Vec<u8> = Vec::with_capacity(data.len());
        for line in data.chunks(row + 1) {
            let from = out.len();
            for (n, b) in line[1..].iter().enumerate() {
                let left = if n >= step { out[from + n - step] } else { 0 };
                let up = if from > 0 { out[from - row + n] } else { 0 };
                let corner = if n >= step && from > 0 { out[from - row + n - step] } else { 0 };
                out.push(b.wrapping_add(match line[0] {
                    1 => left,
                    2 => up,
                    3 => ((u16::from(left) + u16::from(up)) / 2) as u8,
                    4 => nearest(left, up, corner),
                    _ => 0,
                }));
            }
        }
        Ok(out)
    }
}

impl Reader<'_> {
    /// `7 0 obj 1234`
    fn length(&mut self) -> Option<usize> {
        self.int()?;
        self.int()?;
        self.take(b"obj").then(|| self.int()).flatten()
    }
}

fn nearest(left: u8, up: u8, corner: u8) -> u8 {
    let guess = i32::from(left) + i32::from(up) - i32::from(corner);
    let far = |b: u8| (guess - i32::from(b)).abs();
    if far(left) <= far(up) && far(left) <= far(corner) {
        left
    } else if far(up) <= far(corner) {
        up
    } else {
        corner
    }
}

fn hex(data: &[u8]) -> Vec<u8> {
    let digits: Vec<u8> = data.iter().take_while(|b| **b != b'>').filter_map(|b| digit(*b)).collect();
    digits.chunks(2).map(|d| d[0] << 4 | d.get(1).unwrap_or(&0)).collect()
}

fn base85(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len());
    let mut group = Vec::with_capacity(5);
    let mut put = |group: &mut Vec<u8>| {
        let used = group.len();
        if used > 1 {
            group.resize(5, 84);
            let value = group.iter().fold(0u32, |sum, d| sum.wrapping_mul(85).wrapping_add(u32::from(*d)));
            out.extend(&value.to_be_bytes()[..used - 1]);
        }
        group.clear();
    };
    for b in data {
        match b {
            b'z' if group.is_empty() => {
                group.resize(5, 0);
                put(&mut group);
            }
            b'!'..=b'u' => {
                group.push(b - b'!');
                if group.len() == 5 {
                    put(&mut group);
                }
            }
            b if is_space(*b) || *b == b'<' => {}
            _ => break,
        }
    }
    put(&mut group);
    out
}
