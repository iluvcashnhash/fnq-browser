//! Letters as the net knows them, and what kind of sentence they make.

const KNOWN: &str = "_~|!+,-.:;?абвгдежзийклмнопрстуфхцчшщъыьэюяё–… ";
const START: i64 = 2;
const END: i64 = 1;

/// The numbers of the letters between a sign for the beginning and one for the end. Unknown letters are left out.
pub fn letters(text: &str) -> Vec<i64> {
    let mut out = vec![START];
    for c in text.trim().chars().flat_map(char::to_lowercase) {
        let c = match c {
            '—' => '–',
            '\u{2011}' => '-',
            c if c.is_whitespace() => ' ',
            c => c,
        };
        // The first three are signs of the net itself.
        if let Some(id) = KNOWN.chars().position(|k| k == c).filter(|id| *id > 2) {
            out.push(id as i64);
        }
    }
    out.push(END);
    out
}

/// The kind of sentence that each letter belongs to. Nothing when there is no letter to say.
pub fn kinds(ids: &[i64]) -> Option<Vec<i64>> {
    let known: Vec<char> = KNOWN.chars().collect();
    let text: Vec<char> = ids[1..ids.len() - 1].iter().map(|&id| known[id as usize]).collect();
    if !text.iter().any(|c| c.is_alphabetic()) {
        return None;
    }
    let mut out = Vec::with_capacity(ids.len());
    let mut from = 0;
    while from < text.len() {
        // A sentence ends with the space after its mark.
        let mut end = from + 1;
        while end < text.len() && !(text[end] != ' ' && text[end - 1] == ' ' && matches!(text[from..end].iter().rev().find(|c| **c != ' '), Some('.' | '!' | '?'))) {
            end += 1;
        }
        let sentence: String = text[from..end].iter().filter(|c| **c != '+').collect();
        out.extend(std::iter::repeat_n(kind(sentence.trim()), end - from));
        from = end;
    }
    out.insert(0, out[0]);
    out.push(*out.last()?);
    Some(out)
}

const STATEMENT: i64 = 0;
const WHO: i64 = 1;
const WHETHER: i64 = 2;
const OR: i64 = 3;
const RIGHT: i64 = 4;
const CALL: i64 = 5;

const ASKING: &str = "кто кого кому кем ком что чего чему чем чё чо где куда откуда когда почему зачем как почем отчего насколько \
    сколько скольких скольким сколькими какой какая какое какие какого каких какому каким какими каком какую \
    чей чья чье чьи чьего чьей чьих чьему чьим чьими чьем чью который которая которое которые которого которой которых \
    которому которым которыми котором которую каков какова каково каковы";
const BEFORE: &str = "а ну и так вот слышь слушай скажите скажи пожалуйста вобще вообще типа короче";
const TAGS: [&str; 9] = ["правда", "верно", "да", "не так ли", "не правда ли", "разве не так", "ведь так", "ведь", "а"];

fn kind(sentence: &str) -> i64 {
    let bare = sentence.trim_end_matches(['.', '!', '…']);
    let asks = sentence.ends_with('?') || (bare.ends_with('?') && ["?!", "?..", "?..."].iter().any(|e| sentence.ends_with(e)));
    if !asks {
        return if sentence.ends_with('!') { CALL } else { STATEMENT };
    }
    let text = bare.replace('ё', "е");
    let body = text.trim_end_matches('?').trim_end();
    let tag = |t: &str| body.strip_suffix(t).is_some_and(|rest| rest.ends_with([' ', ',']));
    if TAGS.iter().any(|t| tag(t)) {
        return RIGHT;
    }
    let words: Vec<&str> = text.split(|c: char| !c.is_alphabetic()).filter(|w| !w.is_empty()).collect();
    let among = |list: &str, word: &str| list.split_whitespace().any(|w| w == word);
    if words.iter().take(8).filter(|w| !among(BEFORE, w)).take(4).any(|w| among(ASKING, w)) {
        WHO
    } else if words.contains(&"или") {
        OR
    } else {
        WHETHER
    }
}

/// The net loses its place in a longer text.
const LONGEST: usize = 400;

/// Cuts a long text after a mark, else at a space, else anywhere.
pub fn pieces(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut rest = text.trim();
    while let Some((limit, _)) = rest.char_indices().nth(LONGEST) {
        let head = &rest[..limit];
        let half = head.char_indices().nth(LONGEST / 3).map_or(0, |(i, _)| i);
        let after = |marks: &[char]| head.rmatch_indices(' ').map(|(i, _)| i).find(|&i| i > half && (marks.is_empty() || head[..i].ends_with(marks)));
        let at = after(&['.', '!', '?', '…']).or_else(|| after(&[',', ';', ':', '—', '–'])).or_else(|| after(&[])).unwrap_or(limit);
        out.push(rest[..at].trim());
        rest = rest[at..].trim();
    }
    if !rest.is_empty() {
        out.push(rest);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn letters_have_the_numbers_of_the_net() {
        assert_eq!(letters("«Ём—я»+"), [2, 43, 23, 44, 42, 4, 1]);
        assert_eq!(kinds(&letters("123, ok!")), None);
    }

    #[test]
    fn each_sentence_has_its_kind() {
        for (text, want) in [
            ("Он пришёл.", STATEMENT), ("Как хорошо!", CALL), ("Почему он молчит?", WHO), ("А скажите, пожалуйста, где он?", WHO), ("Ты придёшь?", WHETHER),
            ("Чай или кофе?", OR), ("Ты придёшь, да?", RIGHT), ("Красиво, не правда ли?", RIGHT), ("Это беда?", WHETHER), ("Что?!", WHO), ("Ты здесь?..", WHETHER), ("Без знака", STATEMENT),
        ] {
            assert_eq!(kind(&text.to_lowercase()), want, "{text}");
        }
        let two = kinds(&letters("Кто там? Я.")).unwrap();
        assert_eq!(two, [vec![WHO; 10], vec![STATEMENT; 3]].concat());
    }

    #[test]
    fn a_long_text_is_cut_at_a_good_place() {
        let text = format!("{}, {} конец", "а".repeat(300), "б".repeat(300));
        assert_eq!(pieces(&text).iter().map(|p| p.chars().count()).collect::<Vec<_>>(), [301, 306]);
        assert_eq!(pieces(&"в".repeat(900)).len(), 3);
        assert_eq!(pieces(" да "), ["да"]);
        assert!(pieces("  ").is_empty());
    }
}
