//! The basic things that a PDF is made of, and how they are read and written.

use std::ops::Range;

use fnq_wire::clean::Problem;

use crate::Result;

/// Nothing real is nested deeper. A trap could be, and would use up the memory for calls.
const DEEPEST: usize = 100;

#[derive(Debug, Clone, PartialEq)]
pub enum Obj {
    Null,
    Bool(bool),
    /// As it was written, so that no digit gets lost.
    Number(Vec<u8>),
    Name(Vec<u8>),
    Str(Vec<u8>),
    Array(Vec<Obj>),
    Dict(Dict),
    Ref(u32),
    /// The bytes are at this place of the file.
    Stream(Dict, Range<usize>),
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Dict(pub Vec<(Vec<u8>, Obj)>);

impl Dict {
    pub fn get(&self, name: &str) -> Option<&Obj> {
        self.0.iter().find(|(n, _)| n == name.as_bytes()).map(|(_, v)| v)
    }

    pub fn set(&mut self, name: &[u8], value: Obj) {
        match self.0.iter_mut().find(|(n, _)| n == name) {
            Some((_, old)) => *old = value,
            None => self.0.push((name.to_vec(), value)),
        }
    }

    pub fn remove(&mut self, name: &str) {
        self.0.retain(|(n, _)| n != name.as_bytes());
    }

    pub fn is(&self, name: &str, value: &str) -> bool {
        self.get(name).and_then(Obj::name) == Some(value.as_bytes())
    }
}

impl Obj {
    pub fn int(&self) -> Option<usize> {
        match self {
            Obj::Number(n) => std::str::from_utf8(n).ok()?.parse().ok(),
            _ => None,
        }
    }

    pub fn name(&self) -> Option<&[u8]> {
        match self {
            Obj::Name(n) => Some(n),
            _ => None,
        }
    }

    pub fn dict(&self) -> Option<&Dict> {
        match self {
            Obj::Dict(d) | Obj::Stream(d, _) => Some(d),
            _ => None,
        }
    }

    pub fn number(n: usize) -> Obj {
        Obj::Number(n.to_string().into_bytes())
    }

    /// Everything but the bytes of a stream, which the caller adds.
    pub fn write(&self, out: &mut Vec<u8>) {
        match self {
            Obj::Null => out.extend(b"null"),
            Obj::Bool(b) => out.extend(b.to_string().as_bytes()),
            Obj::Number(n) => out.extend(n),
            Obj::Name(n) => write_name(n, out),
            Obj::Str(s) => {
                out.push(b'(');
                for b in s {
                    match b {
                        b'(' | b')' | b'\\' => out.extend([b'\\', *b]),
                        b'\r' => out.extend(b"\\r"),
                        _ => out.push(*b),
                    }
                }
                out.push(b')');
            }
            Obj::Array(all) => {
                out.push(b'[');
                for (n, one) in all.iter().enumerate() {
                    if n > 0 {
                        out.push(b' ');
                    }
                    one.write(out);
                }
                out.push(b']');
            }
            Obj::Dict(d) | Obj::Stream(d, _) => {
                out.extend(b"<<");
                for (name, value) in &d.0 {
                    write_name(name, out);
                    out.push(b' ');
                    value.write(out);
                }
                out.extend(b">>");
            }
            Obj::Ref(n) => out.extend(format!("{n} 0 R").as_bytes()),
        }
    }
}

fn write_name(name: &[u8], out: &mut Vec<u8>) {
    out.push(b'/');
    for b in name {
        if is_plain(*b) && *b != b'#' && (b'!'..=b'~').contains(b) {
            out.push(*b);
        } else {
            out.extend(format!("#{b:02X}").as_bytes());
        }
    }
}

pub fn is_space(b: u8) -> bool {
    matches!(b, 0 | b'\t' | b'\n' | 0x0c | b'\r' | b' ')
}

fn is_plain(b: u8) -> bool {
    !is_space(b) && !b"()<>[]{}/%".contains(&b)
}

pub struct Reader<'a> {
    pub data: &'a [u8],
    pub at: usize,
}

impl<'a> Reader<'a> {
    pub fn new(data: &'a [u8], at: usize) -> Self {
        Reader { data, at }
    }

    fn peek(&self) -> Option<u8> {
        self.data.get(self.at).copied()
    }

    pub fn skip_space(&mut self) {
        while let Some(b) = self.peek() {
            if b == b'%' {
                while self.peek().is_some_and(|b| b != b'\n' && b != b'\r') {
                    self.at += 1;
                }
            } else if is_space(b) {
                self.at += 1;
            } else {
                break;
            }
        }
    }

    /// The next run of plain characters, which may be empty.
    fn word(&mut self) -> &'a [u8] {
        let from = self.at;
        while self.peek().is_some_and(is_plain) {
            self.at += 1;
        }
        self.data.get(from..self.at).unwrap_or_default()
    }

    /// Steps over a keyword, if it is the next thing.
    pub fn take(&mut self, keyword: &[u8]) -> bool {
        self.skip_space();
        let found = self.data.get(self.at..).is_some_and(|rest| rest.starts_with(keyword));
        if found {
            self.at += keyword.len();
        }
        found
    }

    pub fn int(&mut self) -> Option<usize> {
        self.skip_space();
        let from = self.at;
        let value = std::str::from_utf8(self.word()).ok().filter(|w| w.bytes().all(|b| b.is_ascii_digit())).and_then(|w| w.parse().ok());
        if value.is_none() {
            self.at = from;
        }
        value
    }

    pub fn object(&mut self) -> Result<Obj> {
        self.nested(0)
    }

    fn nested(&mut self, depth: usize) -> Result<Obj> {
        if depth > DEEPEST {
            return Err(Problem::Damaged);
        }
        self.skip_space();
        match self.peek().ok_or(Problem::Damaged)? {
            b'/' => {
                self.at += 1;
                Ok(Obj::Name(self.name()))
            }
            b'(' => self.text(),
            b'<' if self.data.get(self.at + 1) == Some(&b'<') => {
                self.at += 2;
                let mut dict = Dict::default();
                loop {
                    self.skip_space();
                    if self.take(b">>") {
                        return Ok(Obj::Dict(dict));
                    }
                    if self.peek() != Some(b'/') {
                        return Err(Problem::Damaged);
                    }
                    self.at += 1;
                    let name = self.name();
                    let value = self.nested(depth + 1)?;
                    dict.set(&name, value);
                }
            }
            b'<' => self.hex(),
            b'[' => {
                self.at += 1;
                let mut all = Vec::new();
                loop {
                    if self.take(b"]") {
                        return Ok(Obj::Array(all));
                    }
                    all.push(self.nested(depth + 1)?);
                }
            }
            b'0'..=b'9' | b'+' | b'-' | b'.' => {
                let word = self.word();
                if !word.iter().all(|b| matches!(b, b'0'..=b'9' | b'+' | b'-' | b'.')) {
                    return Err(Problem::Damaged);
                }
                Ok(self.reference(word).unwrap_or_else(|| Obj::Number(word.to_vec())))
            }
            _ => match self.word() {
                b"null" => Ok(Obj::Null),
                b"true" => Ok(Obj::Bool(true)),
                b"false" => Ok(Obj::Bool(false)),
                _ => Err(Problem::Damaged),
            },
        }
    }

    /// `12 0 R` starts like a number.
    fn reference(&mut self, word: &[u8]) -> Option<Obj> {
        let from = self.at;
        let mut read = || {
            let number = std::str::from_utf8(word).ok().filter(|w| w.bytes().all(|b| b.is_ascii_digit()))?.parse().ok()?;
            self.int()?;
            self.skip_space();
            (self.word() == b"R").then_some(Obj::Ref(number))
        };
        let found = read();
        if found.is_none() {
            self.at = from;
        }
        found
    }

    fn name(&mut self) -> Vec<u8> {
        let word = self.word();
        let mut out = Vec::with_capacity(word.len());
        let mut at = 0;
        while at < word.len() {
            let code = (word[at] == b'#').then(|| word.get(at + 1..at + 3)).flatten().and_then(|h| Some(digit(h[0])? << 4 | digit(h[1])?));
            out.push(code.unwrap_or(word[at]));
            at += if code.is_some() { 3 } else { 1 };
        }
        out
    }

    fn hex(&mut self) -> Result<Obj> {
        self.at += 1;
        let mut digits = Vec::new();
        loop {
            let b = self.peek().ok_or(Problem::Damaged)?;
            self.at += 1;
            match digit(b) {
                Some(d) => digits.push(d),
                None if b == b'>' => break,
                None if is_space(b) => {}
                None => return Err(Problem::Damaged),
            }
        }
        Ok(Obj::Str(digits.chunks(2).map(|d| d[0] << 4 | d.get(1).unwrap_or(&0)).collect()))
    }

    fn text(&mut self) -> Result<Obj> {
        self.at += 1;
        let mut out = Vec::new();
        let mut open = 1;
        loop {
            let b = self.peek().ok_or(Problem::Damaged)?;
            self.at += 1;
            match b {
                b'(' => open += 1,
                b')' => {
                    open -= 1;
                    if open == 0 {
                        return Ok(Obj::Str(out));
                    }
                }
                b'\\' => {
                    self.escaped(&mut out)?;
                    continue;
                }
                // Every kind of line end counts as this one.
                b'\r' => {
                    if self.peek() == Some(b'\n') {
                        self.at += 1;
                    }
                    out.push(b'\n');
                    continue;
                }
                _ => {}
            }
            out.push(b);
        }
    }

    fn escaped(&mut self, out: &mut Vec<u8>) -> Result<()> {
        let b = self.peek().ok_or(Problem::Damaged)?;
        self.at += 1;
        out.push(match b {
            b'n' => b'\n',
            b'r' => b'\r',
            b't' => b'\t',
            b'b' => 8,
            b'f' => 12,
            b'0'..=b'7' => {
                let mut code = u32::from(b - b'0');
                for _ in 0..2 {
                    let Some(next @ b'0'..=b'7') = self.peek() else { break };
                    code = code * 8 + u32::from(next - b'0');
                    self.at += 1;
                }
                code as u8
            }
            // A line that goes on.
            b'\r' => {
                if self.peek() == Some(b'\n') {
                    self.at += 1;
                }
                return Ok(());
            }
            b'\n' => return Ok(()),
            _ => b,
        });
        Ok(())
    }
}

pub fn digit(b: u8) -> Option<u8> {
    char::from(b).to_digit(16).map(|d| d as u8)
}
