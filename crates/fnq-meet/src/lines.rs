//! Joins two changes of one text line by line.

/// Larger tables are not worth their memory. The changed middle then counts as one change.
const TABLE: usize = 4_000_000;

/// These lines of the old text became those.
#[derive(Debug, PartialEq)]
struct Change<'a> {
    from: usize,
    to: usize,
    lines: Vec<&'a str>,
}

/// An empty text has no line at all, so that the first line on both sides is something added and not something changed.
fn lines(text: &str) -> Vec<&str> {
    if text.is_empty() { Vec::new() } else { text.split('\n').collect() }
}

fn changes<'a>(old: &[&str], new: &[&'a str]) -> Vec<Change<'a>> {
    let start = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    let end = old[start..].iter().rev().zip(new[start..].iter().rev()).take_while(|(a, b)| a == b).count();
    let (a, b) = (&old[start..old.len() - end], &new[start..new.len() - end]);
    if a.is_empty() && b.is_empty() {
        return Vec::new();
    }
    let wide = b.len() + 1;
    if (a.len() + 1).saturating_mul(wide) > TABLE {
        return vec![Change { from: start, to: start + a.len(), lines: b.to_vec() }];
    }
    // How many lines the rests of both have in common, in order.
    let mut common = vec![0u32; (a.len() + 1) * wide];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            common[i * wide + j] =
                if a[i] == b[j] { common[(i + 1) * wide + j + 1] + 1 } else { common[(i + 1) * wide + j].max(common[i * wide + j + 1]) };
        }
    }
    let mut out: Vec<Change> = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < a.len() || j < b.len() {
        if i < a.len() && j < b.len() && a[i] == b[j] {
            (i, j) = (i + 1, j + 1);
            continue;
        }
        let at = start + i;
        let change = match out.last_mut() {
            Some(last) if last.to == at => last,
            _ => {
                out.push(Change { from: at, to: at, lines: Vec::new() });
                let last = out.len() - 1;
                &mut out[last]
            }
        };
        if i < a.len() && (j == b.len() || common[(i + 1) * wide + j] >= common[i * wide + j + 1]) {
            change.to += 1;
            i += 1;
        } else {
            change.lines.push(b[j]);
            j += 1;
        }
    }
    out
}

/// Both changes in one text, or nothing if both have changed the same lines. Lines that both add at one place all stay.
pub fn join(old: &str, ours: &str, theirs: &str) -> Option<String> {
    let old = lines(old);
    let (a, b) = (changes(&old, &lines(ours)), changes(&old, &lines(theirs)));
    let mut all: Vec<(&Change, Vec<&str>)> = a.iter().map(|c| (c, c.lines.clone())).collect();
    'theirs: for c in &b {
        let mut new = c.lines.clone();
        for o in &a {
            if o == c {
                continue 'theirs;
            }
            let same = (o.from, o.to) == (c.from, c.to);
            if same && old[c.from..c.to].iter().all(|l| l.trim().is_empty()) {
                // Nothing was here before, so nothing is in dispute.
                // Only a common beginning is there once: further on, the same line can belong to something else.
                let begin = new.iter().zip(&o.lines).take_while(|(a, b)| a == b).count();
                new.drain(..begin);
            } else if same || (o.from < c.to && c.from < o.to) {
                return None;
            }
        }
        all.push((c, new));
    }
    // Stable, so ours comes first. What is added before a line comes before what that line has become.
    all.sort_by_key(|(c, _)| (c.from, c.to > c.from));
    let (mut out, mut at) = (Vec::new(), 0);
    for (c, new) in all {
        out.extend_from_slice(old.get(at..c.from).unwrap_or_default());
        out.extend(new);
        at = at.max(c.to);
    }
    out.extend_from_slice(&old[at..]);
    Some(out.join("\n"))
}

/// The mark and the words of a line in a checklist.
fn task(line: &str) -> Option<(char, &str)> {
    let rest = line.trim_start().strip_prefix("- [").or_else(|| line.trim_start().strip_prefix("* ["))?;
    let mark = rest.chars().next()?;
    Some((mark, rest[mark.len_utf8()..].strip_prefix("] ")?.trim()))
}

/// Two checklists that have never met: every task once, done if it is done anywhere. Nothing if there is other text.
pub fn join_tasks(ours: &str, theirs: &str) -> Option<String> {
    let known = |text: &str| lines(text).iter().all(|l| l.trim().is_empty() || task(l).is_some());
    if !known(ours) || !known(theirs) {
        return None;
    }
    let (a, b) = (lines(ours), lines(theirs));
    let done = |list: &[&str], words: &str| list.iter().filter_map(|l| task(l)).any(|(mark, w)| w == words && mark != ' ');
    let mut out: Vec<String> = Vec::new();
    for line in &a {
        out.push(match task(line) {
            Some((' ', words)) if done(&b, words) => line.replacen("[ ]", "[x]", 1),
            _ => (*line).to_owned(),
        });
    }
    let here = |words: &str| a.iter().filter_map(|l| task(l)).any(|(_, w)| w == words);
    out.extend(b.iter().filter(|l| task(l).is_some_and(|(_, words)| !here(words))).map(|l| (*l).to_owned()));
    Some(out.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_same_line_in_two_lists_stays_in_both() {
        let joined = join("", "Shop:\n- bread\n- milk", "Trip:\n- bread\n- tent").unwrap();
        assert_eq!(joined, "Shop:\n- bread\n- milk\nTrip:\n- bread\n- tent");
        assert_eq!(join("a", "a\nb\nc", "a\nb\nd").unwrap(), "a\nb\nc\nd");
        assert_eq!(join("a", "a\nb", "a\nb").unwrap(), "a\nb");
    }

    #[test]
    fn changes_of_different_lines_both_stay() {
        assert_eq!(join("a\nb\nc", "A\nb\nc", "a\nb\nC").as_deref(), Some("A\nb\nC"));
        assert_eq!(join("a\nb", "A\nb", "a\nB").as_deref(), Some("A\nB"), "neighbours, as when two tasks get ticked");
        assert_eq!(join("a\nb\nc", "a\nc", "a\nb\nc\nd").as_deref(), Some("a\nc\nd"));
        assert_eq!(join("a\nb", "x\na\nb", "A\nb").as_deref(), Some("x\nA\nb"));
        assert_eq!(join("a", "a", "b").as_deref(), Some("b"));
        assert_eq!(join("a", "b", "a").as_deref(), Some("b"));
        assert_eq!(join("a\nb", "a\nB", "a\nB").as_deref(), Some("a\nB"));
        assert_eq!(join("a\nb", "", "a\nb").as_deref(), Some(""));
    }

    #[test]
    fn lines_added_at_one_place_all_stay() {
        assert_eq!(join("- [ ] a", "- [ ] a\n- [ ] milk", "- [ ] a\n- [ ] bread").as_deref(), Some("- [ ] a\n- [ ] milk\n- [ ] bread"));
        assert_eq!(join("", "one", "two").as_deref(), Some("one\ntwo"));
        assert_eq!(join("a", "a\nsame\nx", "a\nsame\ny").as_deref(), Some("a\nsame\nx\ny"));
        assert_eq!(join("a\n", "a\nb", "a\nc").as_deref(), Some("a\nb\nc"));
    }

    #[test]
    fn the_same_line_changed_twice_is_told() {
        assert_eq!(join("a\nb", "a\nB", "a\nbb"), None);
        assert_eq!(join("a\nb\nc", "a", "a\nB\nc"), None, "removed here, changed there");
        assert_eq!(join("a\nb\nc\nd", "x", "a\nb\nnew\nc\nd"), None, "something new in the middle of what was replaced");
        assert_eq!(join("a", "", "ab"), None);
    }

    #[test]
    fn long_texts_do_not_need_much_memory() {
        let old: Vec<String> = (0..20_000).map(|n| n.to_string()).collect();
        let new: Vec<String> = (0..20_000).map(|n| (n * 2 + 1).to_string()).collect();
        let (old, new) = (old.join("\n"), new.join("\n"));
        assert_eq!(join(&old, &new, &old).as_deref(), Some(new.as_str()));
        assert_eq!(join(&old, &new, &format!("{old}\nend")).as_deref(), Some(format!("{new}\nend").as_str()));
    }

    /// Small texts in every combination: whatever is joined holds every line that somebody added.
    #[test]
    fn no_added_line_is_ever_missing() {
        let texts: Vec<Vec<&str>> = (0..81u32).map(|n| (0..4).filter_map(|i| ["", "a", "b", "c"].get((n / 3u32.pow(i) % 3) as usize + usize::from(i % 2 == 0)).copied()).collect()).collect();
        let mut joined = 0;
        for old in texts.iter().step_by(3) {
            for ours in &texts {
                for theirs in &texts {
                    let mark = |list: &[&str], who: &str| -> Vec<String> { list.iter().map(|l| if old.contains(l) { (*l).to_owned() } else { format!("{l}{who}") }).collect() };
                    let (o, t) = (mark(ours, "1"), mark(theirs, "2"));
                    let Some(out) = join(&old.join("\n"), &o.join("\n"), &t.join("\n")) else { continue };
                    joined += 1;
                    let out: Vec<&str> = out.split('\n').collect();
                    for line in o.iter().chain(&t).filter(|l| l.ends_with(['1', '2'])) {
                        assert!(out.contains(&line.as_str()), "{old:?} {o:?} {t:?} {out:?}");
                    }
                }
            }
        }
        assert!(joined > 10_000, "{joined}");
    }

    #[test]
    fn two_checklists_become_one() {
        assert_eq!(join_tasks("- [ ] a\n- [ ] b", "- [x] b\n- [ ] c 📅 2027-01-01").as_deref(), Some("- [ ] a\n- [x] b\n- [ ] c 📅 2027-01-01"));
        assert_eq!(join_tasks("", "- [ ] a").as_deref(), Some("- [ ] a"));
        assert_eq!(join_tasks("words", "- [ ] a"), None);
    }
}
