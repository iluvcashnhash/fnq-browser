//! Draws the ink and shapes of a board as one SVG file.

use std::fmt::Write;

use crate::model::{Align, Art, Card, Color, Fill, Font, Letters, Style};

fn ink(color: Option<Color>) -> &'static str {
    match color {
        None => "#1c2140",
        Some(Color::Pink) => "#e0508a",
        Some(Color::Purple) => "#7d5be0",
        Some(Color::Blue) => "#3f78e0",
        Some(Color::Cyan) => "#1f9db0",
        Some(Color::Green) => "#2f9e6b",
        Some(Color::Yellow) => "#d9a400",
        Some(Color::Orange) => "#e07a2f",
        Some(Color::Red) => "#d9483d",
        Some(Color::Grey) => "#77748f",
    }
}

fn escape(text: &str) -> String {
    // Control characters are not allowed in XML at all.
    text.chars()
        .filter(|c| !c.is_control())
        .flat_map(|c| match c {
            '&' => "&amp;".chars().collect::<Vec<_>>(),
            '<' => "&lt;".chars().collect(),
            '>' => "&gt;".chars().collect(),
            c => vec![c],
        })
        .collect()
}

fn look(color: &str, style: &Style, soft: bool) -> String {
    let w = style.width;
    let fill = match style.fill {
        Fill::None => "fill=\"none\"".into(),
        Fill::Tint => format!("fill=\"{color}\" fill-opacity=\"0.18\""),
        Fill::Solid => format!("fill=\"{color}\""),
    };
    let dash = if style.dash { format!(" stroke-dasharray=\"{} {}\"", w * 3.0, w * 2.5) } else { String::new() };
    let soft = if soft { " stroke-opacity=\"0.4\"" } else { "" };
    format!("{fill} stroke=\"{color}\" stroke-width=\"{w}\" stroke-linecap=\"round\" stroke-linejoin=\"round\"{dash}{soft}")
}

fn face(letters: &Letters) -> String {
    let font = match letters.font {
        Font::Sans => "system-ui, sans-serif",
        Font::Serif => "Georgia, serif",
        Font::Mono => "Menlo, monospace",
        Font::Round => "ui-rounded, system-ui, sans-serif",
        Font::Hand => "'Comic Sans MS', cursive",
        Font::Poster => "Impact, sans-serif",
    };
    let mut out = format!("font-family=\"{font}\"");
    if letters.bold {
        out.push_str(" font-weight=\"700\"");
    }
    if letters.italic {
        out.push_str(" font-style=\"italic\"");
    }
    match (letters.underline, letters.strike) {
        (true, true) => out.push_str(" text-decoration=\"underline line-through\""),
        (true, false) => out.push_str(" text-decoration=\"underline\""),
        (false, true) => out.push_str(" text-decoration=\"line-through\""),
        _ => {}
    }
    out
}

/// Breaks text into lines of about so many letters.
fn flow(text: &str, most: usize) -> Vec<String> {
    let mut out = Vec::new();
    for line in text.lines() {
        let mut now = String::new();
        for word in line.split(' ') {
            if !now.is_empty() && now.chars().count() + 1 + word.chars().count() > most {
                out.push(std::mem::take(&mut now));
            }
            if !now.is_empty() {
                now.push(' ');
            }
            now.push_str(word);
        }
        out.push(now);
    }
    out
}

/// Two short strokes at the end of an arrow.
fn head(p: &[[f64; 2]], width: f64) -> String {
    let [.., a, b] = p else { return String::new() };
    let angle = (b[1] - a[1]).atan2(b[0] - a[0]);
    let long = 8.0 + width * 3.0;
    let side = |turn: f64| [b[0] - long * (angle + turn).cos(), b[1] - long * (angle + turn).sin()];
    let (l, r) = (side(0.5), side(-0.5));
    format!("M{:.1} {:.1}L{:.1} {:.1}L{:.1} {:.1}", l[0], l[1], b[0], b[1], r[0], r[1])
}

pub fn svg(cards: &[Card]) -> String {
    let mut cards: Vec<&Card> = cards.iter().collect();
    cards.sort_by_key(|c| (c.layer, c.created));
    let (mut left, mut top, mut right, mut bottom) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    let mut out = String::new();
    for c in cards {
        let color = ink(c.color);
        let (mut w, mut h) = (c.w.unwrap_or(0.0), c.h.unwrap_or(0.0));
        let _ = match &c.art {
            Some(Art::Path { points, smooth, closed, arrow, soft, style }) => {
                let p: Vec<[f64; 2]> = points.chunks_exact(2).map(|p| [c.x + p[0], c.y + p[1]]).collect();
                let mut d = format!("M{:.1} {:.1}", p[0][0], p[0][1]);
                if *smooth {
                    for pair in p[1..].windows(2) {
                        let (a, b) = (pair[0], pair[1]);
                        let _ = write!(d, "Q{:.1} {:.1} {:.1} {:.1}", a[0], a[1], (a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0);
                    }
                    let end = p[p.len() - 1];
                    let _ = write!(d, "L{:.1} {:.1}", end[0], end[1]);
                } else {
                    for q in &p[1..] {
                        let _ = write!(d, "L{:.1} {:.1}", q[0], q[1]);
                    }
                }
                if *closed {
                    d.push('Z');
                }
                let tip = if *arrow { head(&p, style.width) } else { String::new() };
                writeln!(out, "<path d=\"{d}{tip}\" {}/>", look(color, style, *soft))
            }
            Some(Art::Rect { style }) => {
                writeln!(out, "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{w:.1}\" height=\"{h:.1}\" rx=\"6\" {}/>", c.x, c.y, look(color, style, false))
            }
            Some(Art::Ellipse { style }) => {
                let (rx, ry) = (w / 2.0, h / 2.0);
                writeln!(out, "<ellipse cx=\"{:.1}\" cy=\"{:.1}\" rx=\"{rx:.1}\" ry=\"{ry:.1}\" {}/>", c.x + rx, c.y + ry, look(color, style, false))
            }
            _ => Ok(()),
        };
        if !c.body.is_empty() {
            let free = match c.art { Some(Art::Text { size, look }) => Some((size, look)), _ => None };
            let (size, letters) = free.unwrap_or((16.0, Letters::default()));
            let lines = match (free, c.w) {
                (Some(_), Some(w)) => flow(&c.body, (w / (size * 0.55)).max(1.0) as usize),
                _ => c.body.lines().map(str::to_owned).collect(),
            };
            let tall = lines.len() as f64 * size * 1.3;
            let longest = lines.iter().map(|l| l.chars().count()).max().unwrap_or(0);
            // The width that the words take is only known to the browser, so without one it is guessed.
            let wide = c.w.unwrap_or(longest as f64 * size * 0.55);
            if let Some(back) = letters.back {
                let see = if letters.solid { "1" } else { "0.24" };
                let _ = writeln!(out, "<rect x=\"{:.1}\" y=\"{:.1}\" width=\"{wide:.1}\" height=\"{tall:.1}\" rx=\"{:.1}\" fill=\"{}\" fill-opacity=\"{see}\"/>", c.x, c.y, size * 0.28, ink(Some(back)));
            }
            let (x, y, anchor) = match free {
                Some(_) => match letters.align {
                    Align::Left => (c.x, c.y + size, "start"),
                    Align::Center => (c.x + wide / 2.0, c.y + size, "middle"),
                    Align::Right => (c.x + wide, c.y + size, "end"),
                },
                None => (c.x + w / 2.0, c.y + h / 2.0 - tall / 2.0 + size, "middle"),
            };
            for (n, line) in lines.iter().enumerate() {
                let _ = writeln!(out, "<text x=\"{x:.1}\" y=\"{:.1}\" font-size=\"{size}\" {} text-anchor=\"{anchor}\" fill=\"{color}\">{}</text>", y + n as f64 * size * 1.3, face(&letters), escape(line));
            }
            (w, h) = (w.max(longest as f64 * size * 0.6), h.max(tall));
        }
        (left, top) = (left.min(c.x), top.min(c.y));
        (right, bottom) = (right.max(c.x + w), bottom.max(c.y + h));
    }
    let edge = 24.0;
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"{:.1} {:.1} {:.1} {:.1}\">\n{out}</svg>\n",
        left - edge, top - edge, right - left + 2.0 * edge, bottom - top + 2.0 * edge
    )
}
