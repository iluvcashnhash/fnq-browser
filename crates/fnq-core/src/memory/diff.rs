//! What is new in a page, or in a piece of it, against an earlier version.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Heading,
    Text,
    Item,
    Quote,
    Code,
    Row,
}

/// Words are divided by single spaces. The page has seen to that.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Block {
    pub kind: Kind,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum How {
    Same,
    New,
    Gone,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Part {
    pub how: How,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum What {
    Added,
    Changed,
    Removed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Change {
    pub what: What,
    /// The block of the new version. For something removed, the one that now stands in its place.
    pub at: usize,
    pub parts: Vec<Part>,
    /// The new words, as places in the text of the block in UTF-16 units.
    pub spans: Vec<[usize; 2]>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "found", rename_all = "snake_case")]
pub enum Found {
    Nothing,
    /// Nearly everything is new, so marks would say nothing.
    Everything,
    Changes { changes: Vec<Change>, more: usize },
}

const MOST: usize = 200;
/// More than this part of the text is new.
const NEARLY_ALL: f64 = 0.6;
/// So much of two blocks has to agree for one to be the other, changed.
const KIN: f64 = 0.5;
/// Larger tables are not worth their memory.
const TABLE: usize = 4_000_000;
const SHOWN: usize = 2_000;
const MASK: &str = "·";

/* ---------- what is no news ---------- */

const UNITS: [&str; 34] = [
    "s", "sec", "second", "seconds", "m", "min", "mins", "minute", "minutes", "h", "hr", "hour", "hours", "d", "day", "days", "week", "weeks", "month", "months", "year", "years",
    "с", "сек", "мин", "ч", "час", "часа", "часов", "дн", "день", "дня", "дней", "г",
];
const UNIT_STARTS: [&str; 6] = ["секунд", "минут", "недел", "месяц", "год", "лет"];
const COUNTERS: [&str; 20] = [
    "view", "comment", "like", "share", "repost", "follower", "subscriber", "reader", "reply", "replies", "просмотр", "комментари", "лайк", "репост", "подписчик", "ответ", "отзыв", "review", "оценк", "читател",
];
const DAYS: [&str; 5] = ["today", "yesterday", "сегодня", "вчера", "позавчера"];

fn bare(word: &str) -> String {
    word.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()
}
fn is_unit(word: &str) -> bool {
    UNITS.contains(&word) || UNIT_STARTS.iter().any(|s| word.starts_with(s))
}
fn is_number(word: &str) -> bool {
    word.starts_with(|c: char| c.is_ascii_digit()) && word.chars().all(|c| c.is_ascii_digit() || ".,:kmк".contains(c))
}
fn is_clock(word: &str) -> bool {
    let mut parts = word.split(':');
    let short = |p: Option<&str>| p.is_some_and(|p| (1..=2).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()));
    short(parts.next()) && short(parts.next()) && parts.all(|p| short(Some(p)))
}
/// `5m` and `3ч`.
fn is_short_age(word: &str) -> bool {
    let unit = word.trim_start_matches(|c: char| c.is_ascii_digit());
    unit.len() < word.len() && is_unit(unit)
}

/// What each word stands for. Words that change by themselves all stand for the same.
fn aligned(text: &str) -> Vec<String> {
    let words: Vec<String> = text.split(' ').map(bare).collect();
    let mut out: Vec<String> = text.split(' ').zip(&words).map(|(raw, w)| if w.is_empty() { raw.to_owned() } else { w.clone() }).collect();
    let counts = |w: &str| COUNTERS.iter().any(|c| w.starts_with(c));
    for (i, word) in words.iter().enumerate() {
        if is_clock(word) || DAYS.contains(&word.as_str()) {
            out[i] = MASK.into();
        }
        let after = words.get(i + 1).map_or("", |w| w);
        if (word == "ago" || word == "назад") && i > 0 {
            // "5 minutes ago", "an hour ago", "5m ago"
            if is_unit(&words[i - 1]) || is_short_age(&words[i - 1]) {
                out[i - 1] = MASK.into();
                out[i] = MASK.into();
                if i > 1 && (is_number(&words[i - 2]) || matches!(words[i - 2].as_str(), "a" | "an" | "one" | "один" | "одну")) {
                    out[i - 2] = MASK.into();
                }
            }
        }
        if (word == "just" && after == "now") || (word == "только" && after == "что") {
            out[i] = MASK.into();
            out[i + 1] = MASK.into();
        }
        if counts(word) {
            let mut before = i;
            while before > 0 && is_number(&words[before - 1]) {
                before -= 1;
                out[before] = MASK.into();
            }
            if before == i {
                for (n, _) in words.iter().enumerate().skip(i + 1).take_while(|(_, w)| is_number(w)) {
                    out[n] = MASK.into();
                }
            }
        }
    }
    // A short line such as "Discussion (12)" or a bare number counts something.
    if words.len() <= 6 {
        for (i, raw) in text.split(' ').enumerate() {
            let followed = text.split(' ').skip(i + 1).any(|w| !is_number(&bare(w)));
            if is_number(&words[i]) && !followed && raw.chars().all(|c| c.is_ascii_digit() || ".,:()[]".contains(c)) {
                out[i] = MASK.into();
            }
        }
    }
    out
}

/// The same without regard to how many words a time or a count takes.
fn essence(text: &str) -> Vec<String> {
    let mut out = aligned(text);
    out.dedup_by(|a, b| a == MASK && b == MASK);
    out
}

/// Equal for two texts if nothing in them is news.
pub fn meaning(text: &str) -> String {
    essence(text).join(" ")
}

/* ---------- comparing ---------- */

/// Pairs of equal entries, in order: a longest common part, or a good one if the lists are very long.
fn common<T: Eq + std::hash::Hash>(a: &[T], b: &[T]) -> Vec<(usize, usize)> {
    let front = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let back = a[front..].iter().rev().zip(b[front..].iter().rev()).take_while(|(x, y)| x == y).count();
    let (x, y) = (&a[front..a.len() - back], &b[front..b.len() - back]);
    let mut out: Vec<(usize, usize)> = (0..front).map(|i| (i, i)).collect();
    let inner = if x.len().saturating_mul(y.len()) <= TABLE { table(x, y) } else { anchors(x, y) };
    out.extend(inner.into_iter().map(|(i, j)| (i + front, j + front)));
    out.extend((0..back).map(|i| (a.len() - back + i, b.len() - back + i)));
    out
}

fn table<T: Eq>(a: &[T], b: &[T]) -> Vec<(usize, usize)> {
    let wide = b.len() + 1;
    let mut best = vec![0u32; (a.len() + 1) * wide];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            best[i * wide + j] = if a[i] == b[j] { best[(i + 1) * wide + j + 1] + 1 } else { best[(i + 1) * wide + j].max(best[i * wide + j + 1]) };
        }
    }
    let (mut i, mut j, mut out) = (0, 0, Vec::new());
    while i < a.len() && j < b.len() {
        if a[i] == b[j] {
            out.push((i, j));
            i += 1;
            j += 1;
        } else if best[(i + 1) * wide + j] >= best[i * wide + j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

/// Entries that both lists have exactly once, as many of them as stand in the same order.
fn anchors<T: Eq + std::hash::Hash>(a: &[T], b: &[T]) -> Vec<(usize, usize)> {
    let mut seen: HashMap<&T, [(usize, usize); 2]> = HashMap::new();
    for (side, list) in [a, b].into_iter().enumerate() {
        for (i, entry) in list.iter().enumerate() {
            let slot = &mut seen.entry(entry).or_default()[side];
            *slot = (slot.0 + 1, i);
        }
    }
    let mut pairs: Vec<(usize, usize)> = seen.values().filter(|s| s[0].0 == 1 && s[1].0 == 1).map(|s| (s[0].1, s[1].1)).collect();
    pairs.sort_unstable();
    // The longest rising row of places in `b`.
    let mut ends: Vec<usize> = Vec::new();
    let mut before = vec![usize::MAX; pairs.len()];
    for (n, &(_, j)) in pairs.iter().enumerate() {
        let at = ends.partition_point(|&e| pairs[e].1 < j);
        if at > 0 {
            before[n] = ends[at - 1];
        }
        if at == ends.len() { ends.push(n) } else { ends[at] = n }
    }
    let mut out = Vec::new();
    let mut at = ends.last().copied().unwrap_or(usize::MAX);
    while at != usize::MAX {
        out.push(pairs[at]);
        at = before[at];
    }
    out.reverse();
    out
}

fn kinship(a: &[String], b: &[String]) -> f64 {
    let mut left: HashMap<&str, usize> = HashMap::new();
    for w in a {
        *left.entry(w).or_default() += 1;
    }
    let shared = b.iter().filter(|w| left.get_mut(w.as_str()).filter(|n| **n > 0).map(|n| *n -= 1).is_some()).count();
    if a.len() + b.len() == 0 { 1.0 } else { 2.0 * shared as f64 / (a.len() + b.len()) as f64 }
}

fn push(parts: &mut Vec<Part>, how: How, word: &str) {
    match parts.last_mut() {
        Some(last) if last.how == how => {
            last.text.push(' ');
            last.text.push_str(word);
        }
        _ => parts.push(Part { how, text: word.to_owned() }),
    }
}

/// Compares two texts word by word.
pub fn words(old: &str, new: &str) -> Vec<Part> {
    let (a, b): (Vec<&str>, Vec<&str>) = (old.split(' ').collect(), new.split(' ').collect());
    let (was, is) = (aligned(old), aligned(new));
    let mut parts = Vec::new();
    let (mut i, mut j) = (0, 0);
    for (x, y) in common(&was, &is).into_iter().chain([(a.len(), b.len())]) {
        // A time that takes more words now is no news either.
        (i..x).filter(|&n| was[n] != MASK).for_each(|n| push(&mut parts, How::Gone, a[n]));
        (j..y).for_each(|n| push(&mut parts, if is[n] == MASK { How::Same } else { How::New }, b[n]));
        if y < b.len() {
            push(&mut parts, How::Same, b[y]);
        }
        (i, j) = (x + 1, y + 1);
    }
    parts.retain(|p| !p.text.is_empty());
    parts
}

fn units(text: &str) -> usize {
    text.encode_utf16().count()
}

fn spans(parts: &[Part]) -> Vec<[usize; 2]> {
    let (mut at, mut out) = (0, Vec::new());
    for part in parts.iter().filter(|p| p.how != How::Gone) {
        let end = at + units(&part.text);
        if part.how == How::New {
            out.push([at, end]);
        }
        at = end + 1;
    }
    out
}

fn cut(parts: Vec<Part>) -> Vec<Part> {
    let mut left = SHOWN;
    let mut out = Vec::new();
    for mut part in parts {
        if left == 0 {
            break;
        }
        if part.text.chars().count() > left {
            part.text = part.text.chars().take(left).chain(['…']).collect();
            left = 0;
        } else {
            left -= part.text.chars().count();
        }
        out.push(part);
    }
    out
}

pub fn compare(old: &[Block], new: &[Block]) -> Found {
    let essences = |blocks: &[Block]| blocks.iter().map(|b| essence(&b.text)).collect::<Vec<_>>();
    let (before, after) = (essences(old), essences(new));
    let pairs = common(&before, &after);
    // What only stands somewhere else now is no news.
    let mut moved: HashMap<&[String], [usize; 2]> = HashMap::new();
    let (mut gone, mut fresh) = (vec![true; old.len()], vec![true; new.len()]);
    for &(i, j) in &pairs {
        (gone[i], fresh[j]) = (false, false);
    }
    for (side, (list, flags)) in [(&before, &gone), (&after, &fresh)].into_iter().enumerate() {
        for (e, _) in list.iter().zip(flags).filter(|(_, flag)| **flag) {
            moved.entry(e).or_default()[side] += 1;
        }
    }
    for (list, words, side) in [(&mut gone, &before, 1), (&mut fresh, &after, 0)] {
        for (flag, e) in list.iter_mut().zip(words) {
            if let Some(count) = moved.get_mut(e.as_slice()).filter(|_| *flag)
                && count[side] > 0
            {
                count[side] -= 1;
                *flag = false;
            }
            // Nothing to read in it.
            if !e.iter().any(|w| w != MASK && w.chars().any(char::is_alphanumeric)) {
                *flag = false;
            }
        }
    }

    let mut changes = Vec::new();
    let mut weight = 0;
    let (mut i, mut j) = (0, 0);
    for (x, y) in pairs.into_iter().chain([(old.len(), new.len())]) {
        let lost: Vec<usize> = (i..x).filter(|&n| gone[n]).collect();
        let came: Vec<usize> = (j..y).filter(|&n| fresh[n]).collect();
        let mut kin: Vec<(f64, usize, usize)> = Vec::new();
        if lost.len() * came.len() <= 40_000 {
            for &a in &lost {
                kin.extend(came.iter().map(|&b| (kinship(&before[a], &after[b]), a, b)).filter(|k| k.0 >= KIN));
            }
        }
        kin.sort_by(|p, q| q.0.total_cmp(&p.0).then((p.1, p.2).cmp(&(q.1, q.2))));
        let mut from: HashMap<usize, usize> = HashMap::new();
        let mut used = Vec::new();
        for (_, a, b) in kin {
            if !used.contains(&a) && !from.contains_key(&b) {
                used.push(a);
                from.insert(b, a);
            }
        }
        for &a in lost.iter().filter(|a| !used.contains(a)) {
            changes.push(Change { what: What::Removed, at: j.min(new.len().saturating_sub(1)), parts: vec![Part { how: How::Gone, text: old[a].text.clone() }], spans: Vec::new() });
        }
        for &b in &came {
            let text = &new[b].text;
            let (what, parts) = match from.get(&b) {
                Some(&a) => (What::Changed, words(&old[a].text, text)),
                None => (What::Added, vec![Part { how: How::New, text: text.clone() }]),
            };
            let spans = spans(&parts);
            weight += spans.iter().map(|[a, b]| b - a).sum::<usize>();
            changes.push(Change { what, at: b, parts, spans });
        }
        (i, j) = (x + 1, y + 1);
    }
    if changes.is_empty() {
        return Found::Nothing;
    }
    let all: usize = new.iter().map(|b| units(&b.text)).sum();
    if weight as f64 > all as f64 * NEARLY_ALL {
        return Found::Everything;
    }
    let more = changes.len().saturating_sub(MOST);
    changes.truncate(MOST);
    for change in &mut changes {
        change.parts = cut(std::mem::take(&mut change.parts));
    }
    Found::Changes { changes, more }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(texts: &[&str]) -> Vec<Block> {
        texts.iter().map(|t| Block { kind: Kind::Text, text: (*t).to_owned() }).collect()
    }
    fn terms() -> Vec<String> {
        (1..=40).map(|n| format!("Paragraph {n} says that the customer number {n} keeps every right of section {n} without any limit.")).collect()
    }
    fn found(old: &[Block], new: &[Block]) -> Vec<Change> {
        match compare(old, new) {
            Found::Changes { changes, .. } => changes,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn two_changed_paragraphs_of_forty_are_found() {
        let old = terms();
        let mut new = old.clone();
        new[6] = "Paragraph 7 says that the customer number 7 loses every right of section 7 without any limit.".into();
        new[29] = new[29].replace("section 30", "section 31");
        let block = |v: &[String]| page(&v.iter().map(String::as_str).collect::<Vec<_>>());
        let changes = found(&block(&old), &block(&new));
        assert_eq!(changes.iter().map(|c| (c.what, c.at)).collect::<Vec<_>>(), [(What::Changed, 6), (What::Changed, 29)]);
        let part = |how, text: &str| Part { how, text: text.into() };
        assert_eq!(changes[0].parts, [part(How::Same, "Paragraph 7 says that the customer number 7"), part(How::Gone, "keeps"), part(How::New, "loses"), part(How::Same, "every right of section 7 without any limit.")]);
        let [from, to] = changes[0].spans[0];
        assert_eq!(&new[6][from..to], "loses");
        assert_eq!(&new[29][changes[1].spans[0][0]..changes[1].spans[0][1]], "31");
    }

    #[test]
    fn a_new_term_in_days_is_news() {
        let old = page(&["Вы можете вернуть товар в течение 30 дней со дня покупки.", "Прочее остаётся как было, без изменений и дополнений."]);
        let mut new = old.clone();
        new[0].text = "Вы можете вернуть товар в течение 14 дней со дня покупки.".into();
        let changes = found(&old, &new);
        assert_eq!(changes[0].parts[1..3], [Part { how: How::Gone, text: "30".into() }, Part { how: How::New, text: "14".into() }]);
    }

    #[test]
    fn times_and_counters_are_no_news() {
        for (a, b) in [
            ("Posted 5 minutes ago by Ann", "Posted 3 hours ago by Ann"), ("Опубликовано 5 минут назад", "Опубликовано час назад"), ("5m ago", "2h ago"), ("Updated just now", "Updated an hour ago"),
            ("Сегодня в 12:40", "Вчера в 9:05"), ("1 234 просмотра и 5 комментариев", "1 301 просмотра и 17 комментариев"), ("Просмотры: 1234", "Просмотры: 5678"),
            ("Обсуждение (12)", "Обсуждение (15)"), ("12", "15"), ("12.4k views", "13k views"),
        ] {
            assert_eq!(meaning(a), meaning(b), "{a} / {b}");
            assert_eq!(compare(&page(&["The story itself stays.", a]), &page(&["The story itself stays.", b])), Found::Nothing, "{a} / {b}");
        }
        for (a, b) in [("Цена 14 200 ₽", "Цена 11 900 ₽"), ("Fee: 5%", "Fee: 7%"), ("30 days", "14 days"), ("In stock", "Sold out")] {
            assert_ne!(meaning(a), meaning(b), "{a} / {b}");
        }
    }

    #[test]
    fn moved_added_and_removed_blocks() {
        let old = page(&["Alpha is the first letter here.", "Beta follows right behind it.", "Gamma closes the little row.", "Delta stands apart from them."]);
        let new = page(&["Beta follows right behind it.", "Gamma closes the little row.", "Alpha is the first letter here.", "Something wholly different arrives."]);
        let changes = found(&old, &new);
        assert_eq!(changes.iter().map(|c| (c.what, c.at)).collect::<Vec<_>>(), [(What::Removed, 2), (What::Added, 3)]);
        assert_eq!(changes[0].parts[0].text, "Delta stands apart from them.");
        assert_eq!(compare(&old, &old), Found::Nothing);
        // The end of a page can be what went away.
        let changes = found(&old, &old[..3]);
        assert_eq!((changes[0].what, changes[0].at), (What::Removed, 2));
        assert_eq!(compare(&page(&["Only this."]), &[]), found_removed("Only this."));
    }
    fn found_removed(text: &str) -> Found {
        Found::Changes { changes: vec![Change { what: What::Removed, at: 0, parts: vec![Part { how: How::Gone, text: text.into() }], spans: vec![] }], more: 0 }
    }

    #[test]
    fn a_page_that_is_new_altogether_is_not_marked() {
        let old = page(&["Yesterday it rained in the hills.", "The river rose by a metre."]);
        let new = page(&["A new bakery opened downtown.", "It sells rye bread and buns.", "The river rose by a metre."]);
        assert_eq!(compare(&old, &new), Found::Everything);
    }

    #[test]
    fn places_count_like_the_page_does() {
        let old = page(&["🦊 lives here now, says the sign at the gate."]);
        let new = page(&["🦊 lived here now, says the sign at the gate."]);
        assert_eq!(found(&old, &new)[0].spans, [[3, 8]]);
    }

    #[test]
    fn very_long_pages_are_compared_too() {
        let old: Vec<Block> = (0..5_000).map(|n| Block { kind: Kind::Text, text: format!("Line w{n} of the very long page x{n}") }).collect();
        let mut new = old.clone();
        for block in new.iter_mut().step_by(1_000) {
            block.text = format!("{} indeed", block.text);
        }
        new[1].text = "Line one is different here y".into();
        new[4_998].text = "Line two is different here z".into();
        assert_eq!(found(&old, &new).iter().filter(|c| c.what == What::Changed).count(), 5);
    }
}
