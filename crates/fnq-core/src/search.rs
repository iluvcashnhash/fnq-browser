//! Case-insensitive search over cards. Every word must appear somewhere.

use crate::model::{Card, readable};

pub(crate) fn fold(text: &str) -> String {
    text.to_lowercase().replace('ё', "е")
}

/// Best matches first: title hits outrank text hits, then newer cards win.
/// Only when nothing matches exactly are typing mistakes forgiven.
pub fn search<'a>(cards: &'a [Card], query: &str) -> Vec<&'a Card> {
    let query = fold(query);
    let words: Vec<&str> = query.split_whitespace().collect();
    if words.is_empty() {
        return Vec::new();
    }
    let texts: Vec<(&Card, String, String)> = cards.iter().filter(|c| !c.trashed).map(|c| (c, fold(&c.title), rest(c))).collect();
    let find = |has: fn(&str, &str) -> bool| {
        let mut hits: Vec<(usize, &Card)> = texts
            .iter()
            .filter(|(_, title, rest)| words.iter().all(|w| has(title, w) || has(rest, w)))
            .map(|(c, title, _)| (words.iter().filter(|w| has(title, w)).count(), *c))
            .collect();
        hits.sort_by(|(a, ca), (b, cb)| b.cmp(a).then(cb.updated.cmp(&ca.updated)));
        hits.into_iter().map(|(_, c)| c).collect::<Vec<_>>()
    };
    let exact = find(|text, word| text.contains(word));
    if exact.is_empty() { find(nearly) } else { exact }
}

fn rest(card: &Card) -> String {
    let mut text = fold(&readable(&card.body));
    text.push('\n');
    text.push_str(&fold(&card.label));
    for link in &card.links {
        text.push('\n');
        text.push_str(&fold(&link.label));
    }
    if let Some(s) = &card.source {
        for part in [&s.quote, &s.title, &s.url] {
            text.push('\n');
            text.push_str(&fold(part));
        }
    }
    text
}

/// Whether some word in the text begins like `word`, with a mistake or two.
fn nearly(text: &str, word: &str) -> bool {
    let word: Vec<char> = word.chars().collect();
    let allowed = match word.len() {
        0..4 => 0,
        4..8 => 1,
        _ => 2,
    };
    text.split(|c: char| !c.is_alphanumeric()).filter(|t| !t.is_empty()).any(|token| {
        let token: Vec<char> = token.chars().take(word.len() + allowed).collect();
        distance(&word, &token) <= allowed
    })
}

/// The fewest edits that turn `word` into some beginning of `token`. Two swapped letters count once.
fn distance(word: &[char], token: &[char]) -> usize {
    let mut rows: Vec<Vec<usize>> = vec![(0..=token.len()).collect()];
    for (i, a) in word.iter().enumerate() {
        let mut row = vec![i + 1];
        for (j, b) in token.iter().enumerate() {
            let mut best = (rows[i][j] + usize::from(a != b)).min(rows[i][j + 1] + 1).min(row[j] + 1);
            if i > 0 && j > 0 && *a == token[j - 1] && word[i - 1] == *b {
                best = best.min(rows[i - 1][j - 1] + 1);
            }
            row.push(best);
        }
        rows.push(row);
    }
    rows[word.len()].iter().copied().min().unwrap_or(usize::MAX)
}

/// The part of a text where the first found word stands.
pub fn snippet(text: &str, query: &str, chars: usize) -> String {
    const BEFORE: usize = 40;
    let simple = |c: char| match c.to_lowercase().next() {
        Some('ё') => 'е',
        other => other.unwrap_or(c),
    };
    let text: Vec<char> = text.chars().collect();
    let low: Vec<char> = text.iter().map(|c| simple(*c)).collect();
    let at = query
        .split_whitespace()
        .map(|w| w.chars().map(simple).collect::<Vec<char>>())
        .filter_map(|w| low.windows(w.len()).position(|part| part == w))
        .min()
        .unwrap_or(0);
    let from = if at > chars / 2 { at - BEFORE } else { 0 };
    let part: String = text[from..].iter().take(chars).collect();
    if from > 0 { format!("…{part}") } else { part }
}
