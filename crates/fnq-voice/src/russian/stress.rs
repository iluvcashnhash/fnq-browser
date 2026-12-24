//! Puts a "+" before the vowel that is stressed, and "ё" where only "е" was written.
//!
//! Three steps: words that differ only in "е" and "ё" are chosen by their sentence, then every word gets
//! its usual stress, and at last homographs such as "замок" get theirs from the sentence.

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;
use tract_onnx::prelude::*;

use super::tokens::{Bpe, Table, WordPiece};
use super::{Net, net, numbers, row, run};

/// `russian-words.json`.
#[derive(Deserialize)]
struct Words {
    /// Parts of words for the net of ordinary words, in the order of their numbers.
    parts: Vec<String>,
    /// Words that this net gets wrong: the letters that are stressed and that are "ё", or -1.
    exceptions: HashMap<String, (usize, isize)>,
    yo: HashMap<String, [String; 2]>,
    words: Vec<String>,
    homographs: HashMap<String, Vec<String>>,
    pieces: Vec<String>,
    merges: Vec<String>,
    added: Table,
}

pub struct Stress {
    parts: Table,
    /// Letters in the longest part.
    longest: usize,
    exceptions: HashMap<String, (usize, isize)>,
    yo: HashMap<String, [String; 2]>,
    homographs: HashMap<String, Vec<String>>,
    words: WordPiece,
    pairs: Bpe,
    accent_net: Net,
    yo_net: Net,
    homograph_net: Net,
}

const VOWELS: &str = "аоуыэиеяёю";
fn vowel(c: char) -> bool {
    VOWELS.contains(c)
}
fn cyrillic(c: char) -> bool {
    matches!(c, 'а'..='я' | 'А'..='Я' | 'ё' | 'Ё')
}
fn small(c: char) -> char {
    c.to_lowercase().next().unwrap_or(c)
}
fn like(sample: char, c: char) -> char {
    if sample.is_uppercase() { c.to_uppercase().next().unwrap_or(c) } else { small(c) }
}

impl Stress {
    pub fn open(folder: &Path) -> Result<Self, String> {
        let bytes = std::fs::read(folder.join("russian-words.json")).map_err(|_| "russian-words.json is missing")?;
        let load = |name: &str| net(&folder.join(name));
        let (words, accent_net, yo_net, homograph_net) = std::thread::scope(|s| {
            let nets = ["russian-accent.onnx", "russian-yo.onnx", "russian-homographs.onnx"].map(|n| s.spawn(move || load(n)));
            let words: Result<Words, String> = serde_json::from_slice(&bytes).map_err(|_| "russian-words.json is damaged".into());
            let [a, b, c] = nets.map(|t| t.join().unwrap_or_else(|_| Err("the model did not load".into())));
            Ok::<_, String>((words?, a?, b?, c?))
        })?;
        let table = |list: Vec<String>| list.into_iter().zip(0..).collect::<Table>();
        let merges = words.merges.iter().enumerate().filter_map(|(i, m)| m.split_once(' ').map(|(a, b)| ((a.into(), b.into()), i))).collect();
        Ok(Stress {
            longest: words.parts.iter().map(|p| p.chars().count()).max().unwrap_or(0),
            parts: table(words.parts),
            exceptions: words.exceptions,
            yo: words.yo,
            homographs: words.homographs,
            words: WordPiece(table(words.words)),
            pairs: Bpe { pieces: table(words.pieces), merges, added: words.added },
            accent_net,
            yo_net,
            homograph_net,
        })
    }

    pub fn mark(&self, text: &str) -> Result<String, String> {
        let text: Vec<char> = text.chars().filter(|c| *c != '+').collect();
        let text = self.usual(&self.choose_yo(&text)?)?;
        self.choose_stress(&text)
    }

    /// "все" or "всё".
    fn choose_yo(&self, text: &[char]) -> Result<Vec<char>, String> {
        let mut out = Vec::with_capacity(text.len() + 8);
        let mut at = 0;
        while at < text.len() {
            let n = text[at..].iter().take_while(|c| cyrillic(**c)).count();
            let word: String = text[at..at + n].iter().copied().map(small).collect();
            let Some(ways) = self.yo.get(&word) else {
                out.extend_from_slice(&text[at..at + n.max(1)]);
                at += n.max(1);
                continue;
            };
            let sentence = format!("{} [HOMO] {word} [/HOMO] {}", before(&text[..at]), after(&text[at + n..]));
            let ids = self.words.ids(&sentence);
            let place = |sign: &str| ids.iter().position(|id| *id == self.words.id(sign)).ok_or("the sign is lost");
            let (begin, end) = (place("[HOMO]")?, place("[/HOMO]")?);
            let (mut mark, mut spread) = (vec![0f32; ids.len()], vec![0f32; ids.len()]);
            mark[begin] = 1.0;
            spread[begin + 1..end].fill(1.0 / (end - begin - 1) as f32);
            let second = numbers(&run(&self.yo_net, [row(ids), tensor1(&mark), tensor1(&spread)])?[0])?[0] > 0.0;
            let mut letters = text[at..at + n].iter();
            for c in ways[usize::from(second)].chars() {
                out.push(if c == '+' { c } else { letters.next().map_or(c, |l| like(*l, c)) });
            }
            at += n;
        }
        Ok(out)
    }

    /// The stress that a word has wherever it stands.
    fn usual(&self, text: &[char]) -> Result<Vec<char>, String> {
        let divides = |c: char| c.is_whitespace() || ".,!?;:<>=()/\\".contains(c);
        let mut out = Vec::with_capacity(text.len() * 5 / 4);
        for chunk in text.split_inclusive(|c| divides(*c)) {
            let parts: Vec<&[char]> = chunk.split_inclusive(|c| *c == '-').collect();
            for (i, part) in parts.iter().enumerate() {
                let word: Vec<char> = part.iter().copied().filter(|c| cyrillic(*c)).map(small).collect();
                // "что-то": the end of such a word has no stress of its own.
                if part.contains(&'+') || word.is_empty() || (i > 0 && word == ['т', 'о']) {
                    out.extend_from_slice(part);
                    continue;
                }
                let (stressed, yo) = self.vowels(&word)?;
                let mut n = 0;
                for &c in *part {
                    if !cyrillic(c) {
                        out.push(c);
                        continue;
                    }
                    if stressed.contains(&n) {
                        out.push('+');
                    }
                    out.push(if yo == Some(n) { like(c, 'ё') } else { c });
                    n += 1;
                }
            }
        }
        Ok(out)
    }

    /// Which letters of a small word are stressed, and which "е" is "ё".
    fn vowels(&self, word: &[char]) -> Result<(Vec<usize>, Option<usize>), String> {
        let places = |test: &dyn Fn(char) -> bool| (0..word.len()).filter(|i| test(word[*i])).collect::<Vec<_>>();
        let yo = places(&|c| c == 'ё');
        if !yo.is_empty() {
            return Ok((yo, None));
        }
        let whole: String = word.iter().collect();
        if let Some(&(stressed, yo)) = self.exceptions.get(&whole) {
            return Ok((vec![stressed], usize::try_from(yo).ok()));
        }
        let all = places(&vowel);
        if all.is_empty() {
            return Ok((all, None));
        }
        let answer = run(&self.accent_net, [tensor1(&self.split(word))])?;
        let best = |i: usize| -> Result<(usize, bool), String> {
            let chances = numbers(&answer[i])?;
            let (at, chance) = chances.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)).ok_or("no answer")?;
            Ok((at, *chance > 0.5))
        };
        let ((which, sure), (which_yo, sure_yo)) = (best(0)?, best(1)?);
        let stressed = all.get(which).copied();
        // The answer counts from 1, and 0 stands for none.
        let yo = places(&|c| c == 'е').get(which_yo.wrapping_sub(1)).copied().filter(|p| sure_yo && Some(*p) == stressed);
        let stressed = if all.len() == 1 { Some(all[0]) } else { stressed.filter(|_| sure) };
        Ok((stressed.into_iter().collect(), yo))
    }

    /// The numbers of all known parts of a word, however long they are.
    fn split(&self, word: &[char]) -> Vec<i64> {
        let framed: Vec<char> = std::iter::once('<').chain(word.iter().copied()).chain(['>']).collect();
        let mut out = Vec::new();
        for n in 1..=self.longest.min(framed.len()) {
            out.extend(framed.windows(n).filter_map(|w| self.parts.get(&w.iter().collect::<String>())));
        }
        if out.is_empty() {
            out.extend(self.parts.get("UNK"));
        }
        out
    }

    /// "замок" on a hill or on a door.
    fn choose_stress(&self, marked: &[char]) -> Result<String, String> {
        let plain: Vec<char> = marked.iter().copied().filter(|c| *c != '+').collect();
        // Which letters of the plain text are stressed.
        let mut stressed = vec![false; plain.len()];
        let mut n = 0;
        for c in marked {
            if *c == '+' {
                if let Some(s) = stressed.get_mut(n) {
                    *s = true;
                }
            } else {
                n += 1;
            }
        }
        let tokens = tokens(&plain);
        for (i, token) in tokens.iter().enumerate() {
            let Some(ways) = token.at.and_then(|_| self.homographs.get(&token.text.to_lowercase())) else { continue };
            let mut words: Vec<String> = tokens.iter().map(|t| if shouted(&t.text) { t.text.to_lowercase() } else { t.text.clone() }).collect();
            words[i] = format!(" <w>{}</w> ", token.text.to_lowercase());
            let sentence = join(&words);
            let mut best = (f32::NEG_INFINITY, None);
            for way in ways {
                let ids = self.pairs.pair(&sentence, way);
                let mask = vec![1i64; ids.len()];
                let answer = numbers(&run(&self.homograph_net, [row(ids), row(mask)])?[0])?;
                let chance = answer[1] - answer[0];
                if chance > best.0 {
                    best = (chance, Some(way));
                }
            }
            let (Some(way), Some(at)) = (best.1, token.at) else { continue };
            let long = token.text.chars().count();
            if way.chars().filter(|c| *c != '+').count() != long {
                continue;
            }
            stressed[at..at + long].fill(false);
            let mut n = at;
            for c in way.chars() {
                if c == '+' { stressed[n] = true } else { n += 1 }
            }
        }
        Ok(plain.iter().zip(stressed).flat_map(|(c, s)| s.then_some('+').into_iter().chain([*c])).collect())
    }
}

struct Token {
    text: String,
    /// Where it stands, if the text there is exactly this word.
    at: Option<usize>,
}

/// Words and marks, without the signs that the net has never seen.
fn tokens(text: &[char]) -> Vec<Token> {
    let known = |c: char| c.is_ascii_alphanumeric() || c.is_whitespace() || cyrillic(c) || "—.,!?:;\"'(){}[]«»„“”-".contains(c);
    let kept: Vec<usize> = (0..text.len()).filter(|i| known(text[*i])).collect();
    let mut seen: Vec<char> = kept.iter().map(|i| text[*i]).collect();
    // A dash between spaces keeps them.
    let mut i = 0;
    while i + 2 < seen.len() {
        if seen[i..i + 3] == [' ', '-', ' '] {
            seen[i + 1] = '~';
            i += 3;
        } else {
            i += 1;
        }
    }
    let mut out = Vec::new();
    let mut from = 0;
    while from < seen.len() {
        let sort = |c: char| (c.is_whitespace(), c.is_alphanumeric());
        let n = seen[from..].iter().take_while(|c| sort(**c) == sort(seen[from])).count();
        if !seen[from].is_whitespace() {
            let whole = seen[from].is_alphanumeric() && kept[from + n - 1] - kept[from] == n - 1;
            out.push(Token { text: seen[from..from + n].iter().collect(), at: whole.then_some(kept[from]) });
        }
        from += n;
    }
    out
}

fn shouted(word: &str) -> bool {
    word.chars().count() > 1 && word.chars().all(|c| c.is_ascii_uppercase() || (cyrillic(c) && c.is_uppercase()))
}

/// Puts the words together as the net saw them when it learned.
fn join(words: &[String]) -> String {
    let mut text = words.join(" ");
    for c in "!\"#$%&'()*,./:;<=>?@[\\]^_`{|}-".chars() {
        if c == '-' {
            text = text.replace(" -", "-").replace("- ", "-");
        }
        text = text.replace(&format!(" {c}"), &c.to_string());
    }
    let mut out = String::with_capacity(text.len());
    for c in text.replace('~', "-").chars() {
        if ",.?!:;…".contains(c) {
            out.truncate(out.trim_end().len());
        }
        out.push(c);
    }
    out
}

/// So many letters around a word are looked at.
const AROUND: usize = 150;

fn before(text: &[char]) -> String {
    let text = tidy(text);
    let text = text.trim_start_matches([' ', '.', ',', '!', '?', '-']);
    let mut letters = text.chars();
    let text: Vec<char> = letters.next().into_iter().flat_map(char::to_uppercase).chain(letters.flat_map(char::to_lowercase)).collect();
    text[text.len().saturating_sub(AROUND)..].iter().collect()
}

fn after(text: &[char]) -> String {
    let text = tidy(text);
    let mut letters = text.chars();
    let mut text: String = letters.next().into_iter().chain(letters.flat_map(char::to_lowercase)).collect();
    if !text.is_empty() && !text.ends_with(['.', '!', '?']) {
        text.push('.');
    }
    text.chars().take(AROUND).collect()
}

/// Only letters, digits and plain marks, with one space between words.
fn tidy(text: &[char]) -> String {
    let mut out = String::new();
    let mut dashes = 0;
    let close = |out: &mut String, dashes: &mut usize| {
        match dashes {
            0 => {}
            1 => out.push('-'),
            _ => out.push_str(" - "),
        }
        *dashes = 0;
    };
    // Marks first: doubled ones become one, and no space stands before them.
    for &c in text.iter().filter(|c| c.is_ascii_alphanumeric() || cyrillic(**c) || c.is_whitespace() || ".!?,-".contains(**c)) {
        if c == '-' {
            dashes += 1;
            continue;
        }
        close(&mut out, &mut dashes);
        if ".,!?".contains(c) {
            out.truncate(out.trim_end().len());
            if out.ends_with(c) {
                continue;
            }
        }
        out.push(c);
    }
    close(&mut out, &mut dashes);
    let mut spaced = String::with_capacity(out.len() + 8);
    for c in out.chars() {
        if !c.is_whitespace() && spaced.ends_with(['.', ',', '!', '?']) {
            spaced.push(' ');
        }
        spaced.push(c);
    }
    spaced.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chars(text: &str) -> Vec<char> {
        text.chars().collect()
    }

    #[test]
    fn the_text_around_a_word_is_tidied() {
        assert_eq!(before(&chars("...«ОН» пришёл ,, и--")), "Он пришёл, и -");
        assert_eq!(after(&chars(" знают,что-то  … ДА")), "знают, что-то да.");
        assert_eq!(after(&[]), "");
    }

    #[test]
    fn words_are_joined_as_the_net_saw_them() {
        let list = tokens(&chars("Он - «друг», кто-то № 5"));
        let words: Vec<String> = list.iter().map(|t| t.text.clone()).collect();
        assert_eq!(words, ["Он", "~", "«", "друг", "»,", "кто", "-", "то", "5"]);
        assert_eq!(join(&words), "Он - « друг », кто-то 5");
        assert_eq!(list[3].at, Some(6));
    }

    #[test]
    fn it_marks_like_the_originals() {
        let Some(folder) = std::env::var_os("FNQ_RUSSIAN") else { return eprintln!("skipped: FNQ_RUSSIAN is not set") };
        let folder = Path::new(&folder);
        let stress = Stress::open(folder).unwrap();
        #[derive(Deserialize)]
        struct Check {
            marks: Vec<(String, String)>,
        }
        let check: Check = serde_json::from_slice(&std::fs::read(folder.join("check/marks.json")).unwrap()).unwrap();
        assert!(check.marks.len() > 90);
        let wrong: Vec<_> = check.marks.iter().map(|(text, want)| (want, stress.mark(text).unwrap())).filter(|(want, got)| *want != got).collect();
        assert!(wrong.is_empty(), "{wrong:#?}");
        // Marks around a word do not move its stress.
        assert_eq!(stress.mark("«Его» (кто-то) ЗАМОЛЧАЛ…").unwrap(), "«Ег+о» (кт+о-то) ЗАМОЛЧ+АЛ…");
    }
}
