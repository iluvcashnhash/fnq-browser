//! Turns text into the numbers that the two nets for homographs know.

use std::collections::HashMap;

pub type Table = HashMap<String, i64>;

/// Words, or the longest known parts of them (BERT).
pub struct WordPiece(pub Table);

impl WordPiece {
    pub fn ids(&self, text: &str) -> Vec<i64> {
        let mut out = vec![self.id("[CLS]")];
        for word in text.split_whitespace() {
            if matches!(word, "[HOMO]" | "[/HOMO]") {
                out.push(self.id(word));
                continue;
            }
            // Every mark stands alone.
            for part in word.split_inclusive(|c: char| c.is_ascii_punctuation()) {
                let end = part.trim_end_matches(|c: char| c.is_ascii_punctuation());
                for piece in [end, &part[end.len()..]] {
                    if !piece.is_empty() {
                        self.word(piece, &mut out);
                    }
                }
            }
        }
        out.push(self.id("[SEP]"));
        out
    }

    pub fn id(&self, token: &str) -> i64 {
        self.0.get(token).or_else(|| self.0.get("[UNK]")).copied().unwrap_or(0)
    }

    fn word(&self, word: &str, out: &mut Vec<i64>) {
        let chars: Vec<char> = word.chars().collect();
        let begin = out.len();
        let mut from = 0;
        while from < chars.len() && chars.len() <= 100 {
            let found = (from + 1..=chars.len()).rev().find_map(|to| {
                let part: String = if from > 0 { "##".chars().chain(chars[from..to].iter().copied()).collect() } else { chars[from..to].iter().collect() };
                self.0.get(&part).map(|id| (to, *id))
            });
            let Some((to, id)) = found else { break };
            out.push(id);
            from = to;
        }
        if from < chars.len() {
            out.truncate(begin);
            out.push(self.id("[UNK]"));
        }
    }
}

/// Pairs of bytes that were joined step by step (RoBERTa).
pub struct Bpe {
    pub pieces: Table,
    /// Which pair is joined first.
    pub merges: HashMap<(String, String), usize>,
    /// Whole words that are looked for before anything else.
    pub added: Table,
}

impl Bpe {
    /// Two texts, as the net wants them.
    pub fn pair(&self, one: &str, two: &str) -> Vec<i64> {
        let (begin, end) = (self.added.get("<s>").copied().unwrap_or(0), self.added.get("</s>").copied().unwrap_or(2));
        let mut out = vec![begin];
        self.ids(one, &mut out);
        out.extend([end, end]);
        self.ids(two, &mut out);
        out.push(end);
        out
    }

    fn ids(&self, text: &str, out: &mut Vec<i64>) {
        let longest = self.added.keys().map(|k| k.chars().count()).max().unwrap_or(0);
        let chars: Vec<char> = text.chars().collect();
        let (mut from, mut at) = (0, 0);
        while at < chars.len() {
            let found = (1..=longest.min(chars.len() - at)).rev().find_map(|n| {
                let part: String = chars[at..at + n].iter().collect();
                self.added.get(&part).map(|id| (n, *id))
            });
            if let Some((n, id)) = found {
                words(&chars[from..at]).for_each(|w| self.word(w, out));
                out.push(id);
                at += n;
                from = at;
            } else {
                at += 1;
            }
        }
        words(&chars[from..]).for_each(|w| self.word(w, out));
    }

    fn word(&self, word: &[char], out: &mut Vec<i64>) {
        let text: String = word.iter().collect();
        let mut parts: Vec<String> = text.bytes().map(|b| letter(b).to_string()).collect();
        loop {
            let first = (1..parts.len()).filter_map(|i| self.merges.get(&(parts[i - 1].clone(), parts[i].clone())).map(|rank| (*rank, i))).min();
            let Some((_, i)) = first else { break };
            let second = parts.remove(i);
            parts[i - 1].push_str(&second);
        }
        out.extend(parts.iter().filter_map(|p| self.pieces.get(p)));
    }
}

/// Bytes that cannot be printed are written as letters that can.
fn letter(byte: u8) -> char {
    let plain = |b: u8| matches!(b, b'!'..=b'~' | 0xa1..=0xac | 0xae..=0xff);
    if plain(byte) {
        return byte as char;
    }
    let before = (0..byte).filter(|b| !plain(*b)).count() as u32;
    char::from_u32(256 + before).unwrap_or(' ')
}

/// Splits into runs of letters, digits or signs, each with the space before it.
fn words(chars: &[char]) -> impl Iterator<Item = &[char]> {
    let sort = |c: char| if c.is_whitespace() { 0 } else if c.is_alphabetic() { 1 } else if c.is_numeric() { 2 } else { 3 };
    let mut from = 0;
    std::iter::from_fn(move || {
        let rest = &chars[from..];
        let run = |start: usize| rest[start..].iter().take_while(|c| sort(**c) == sort(rest[start])).count();
        let first = *rest.first()?;
        let ending = ["'s", "'t", "'re", "'ve", "'m", "'ll", "'d"].iter().find(|e| rest.iter().copied().take(e.len()).eq(e.chars()));
        let n = if let Some(e) = ending {
            e.len()
        } else if first == ' ' && rest.get(1).is_some_and(|c| !c.is_whitespace()) {
            1 + run(1)
        } else if first.is_whitespace() {
            let n = run(0);
            // The last space goes to the word after it.
            if n == rest.len() || n == 1 { n } else { n - 1 }
        } else {
            run(0)
        };
        from += n;
        Some(&rest[..n])
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(words: &[&str]) -> Table {
        words.iter().zip(0..).map(|(w, i)| (w.to_string(), i)).collect()
    }

    #[test]
    fn words_split_into_known_parts() {
        let t = WordPiece(table(&["[PAD]", "[UNK]", "[CLS]", "[SEP]", "за", "##мок", "##м", ",", "[HOMO]", "."]));
        assert_eq!(t.ids("замок,за [HOMO] ок."), [2, 4, 5, 7, 4, 8, 1, 9, 3]);
    }

    #[test]
    fn pairs_join_in_their_order() {
        let [n, o] = ["н", "о"].map(|c| c.bytes().map(letter).collect::<String>());
        let [a, b, c] = [n.chars().next().unwrap(), n.chars().nth(1).unwrap(), o.chars().nth(1).unwrap()].map(String::from);
        let on = format!("{n}{o}");
        let merges = [((a.clone(), b), 0), ((a, c), 1), ((n.clone(), o.clone()), 2)].into();
        let t = Bpe { pieces: table(&["Ġ", &n, &o, &on, "!"]), merges, added: [("н+о".to_string(), 90), ("<s>".into(), 70), ("</s>".into(), 71)].into() };
        assert_eq!(t.pair("но !", "н+о"), [70, 3, 0, 4, 71, 71, 90, 71]);
    }

    #[test]
    fn spaces_belong_to_the_word_after() {
        let split = |s: &str| words(&s.chars().collect::<Vec<_>>()).map(|w| w.iter().collect::<String>()).collect::<Vec<_>>();
        assert_eq!(split("да,  нет 12a "), ["да", ",", " ", " нет", " 12", "a", " "]);
    }
}
