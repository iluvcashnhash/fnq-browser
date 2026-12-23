//! The few things about looks that carry meaning: which words stand out and what is centered.

use std::collections::HashMap;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Look {
    pub italic: Option<bool>,
    pub bold: Option<bool>,
    pub under: bool,
    pub strike: bool,
    pub raised: Option<bool>,
    pub align: Option<&'static str>,
    pub hidden: Option<bool>,
}

impl Look {
    pub fn with(self, o: Look) -> Look {
        Look {
            italic: o.italic.or(self.italic),
            bold: o.bold.or(self.bold),
            under: self.under || o.under,
            strike: self.strike || o.strike,
            raised: o.raised.or(self.raised),
            align: o.align.or(self.align),
            hidden: o.hidden.or(self.hidden),
        }
    }

    pub fn of(declarations: &str) -> Look {
        let mut look = Look::default();
        for line in declarations.split(';') {
            let Some((name, value)) = line.split_once(':') else { continue };
            let value = value.trim().trim_end_matches("!important").trim().to_ascii_lowercase();
            match name.trim().to_ascii_lowercase().as_str() {
                "font-style" => look.italic = Some(value == "italic" || value == "oblique"),
                "font-weight" => look.bold = Some(value.starts_with("bold") || value.parse().is_ok_and(|n: u32| n >= 600)),
                "text-decoration" | "text-decoration-line" => {
                    look.under = value.contains("underline");
                    look.strike = value.contains("line-through");
                }
                "vertical-align" => {
                    look.raised = match value.as_str() {
                        "super" => Some(true),
                        "sub" => Some(false),
                        _ => None,
                    }
                }
                "text-align" => {
                    look.align = match value.as_str() {
                        "center" => Some("center"),
                        "right" | "end" => Some("right"),
                        _ => None,
                    }
                }
                "display" => look.hidden = Some(value == "none"),
                _ => {}
            }
        }
        look
    }
}

/// Rules with the simplest selectors: `tag`, `.class` and `tag.class`.
#[derive(Default)]
pub struct Css(HashMap<String, Look>);

impl Css {
    pub fn add(&mut self, sheet: &str) {
        let mut clean = String::with_capacity(sheet.len());
        let mut pieces = sheet.split("/*");
        clean.push_str(pieces.next().unwrap_or(""));
        for piece in pieces {
            clean.push_str(piece.split_once("*/").map_or("", |(_, after)| after));
        }
        let mut rest = clean.as_str();
        let mut media = false;
        while let Some(at) = rest.find('{') {
            let mut head = &rest[..at];
            rest = &rest[at + 1..];
            if let Some((_, after)) = head.rsplit_once('}') {
                media = false;
                head = after;
            }
            // Orders like `@charset` stand before a rule and end with this sign.
            head = head.rsplit_once(';').map_or(head, |(_, after)| after);
            if head.trim_start().starts_with("@media") {
                media = true;
                continue;
            }
            let end = rest.find('}').unwrap_or(rest.len());
            let mut look = Look::of(&rest[..end]);
            // The rules inside `@media` are looked at like any others, but what paper or an old device hides is shown here.
            if media {
                look.hidden = None;
            }
            rest = rest.get(end + 1..).unwrap_or("");
            if look == Look::default() || self.0.len() > 20_000 {
                continue;
            }
            for selector in head.split(',').map(str::trim) {
                if !selector.is_empty() && selector.chars().all(|c| c.is_alphanumeric() || ".-_".contains(c)) {
                    let known = self.0.entry(selector.into()).or_default();
                    *known = known.with(look);
                }
            }
        }
    }

    pub fn look(&self, tag: &str, class: &str, style: &str) -> Look {
        let mut look = Look::default();
        if !self.0.is_empty() {
            look = self.0.get(tag).copied().unwrap_or_default();
            for c in class.split_whitespace() {
                for key in [format!(".{c}"), format!("{tag}.{c}")] {
                    look = look.with(self.0.get(&key).copied().unwrap_or_default());
                }
            }
        }
        if style.is_empty() { look } else { look.with(Look::of(style)) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn simple_rules_are_understood() {
        let mut css = Css::default();
        css.add("/* a, b { */ .i, p.c > a { font-style: italic } @media x { .c { text-align:center !important; } } .n{font-weight:400} p.n{font-weight:700} broken {");
        assert_eq!(css.look("span", "x i", "").italic, Some(true));
        assert_eq!(css.look("p", "c", "").align, Some("center"));
        assert_eq!(css.look("p", "n", "").bold, Some(true));
        assert_eq!(css.look("b", "n", "font-weight: bold").bold, Some(true));
        assert_eq!(css.look("b", "", "display:none").hidden, Some(true));
    }

    #[test]
    fn what_another_device_hides_is_shown() {
        let mut css = Css::default();
        css.add("@charset \"utf-8\"; .a{display:none} .mobi{display:none} @media amzn-mobi { .mobi{display:block} .kf8{display:none} } .b{display:none} .a{display:block}");
        let hidden = |class| css.look("p", class, "").hidden;
        assert_eq!([hidden("a"), hidden("b"), hidden("mobi"), hidden("kf8")], [Some(false), Some(true), Some(true), None]);
    }
}
