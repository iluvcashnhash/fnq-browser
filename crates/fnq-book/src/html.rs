//! Reads HTML of any quality. Only the text and its structure pass.

use std::cell::RefCell;

use html5ever::tendril::StrTendril;
use html5ever::tokenizer::states::RawKind;
use html5ever::tokenizer::{BufferQueue, Tag, TagKind, Token, TokenSink, TokenSinkResult, Tokenizer, TokenizerOpts};

use crate::css::Css;
use crate::tree::{Builder, Inline, Link};

/// How the addresses in one file are understood.
pub struct Context<'a> {
    pub css: &'a Css,
    /// Comes before `#` and the id in the names of anchors.
    pub file: &'a str,
    pub link: &'a dyn Fn(&str) -> Option<Link>,
    /// The name under which the picture can be found later.
    pub picture: &'a dyn Fn(&str) -> Option<String>,
}

/// Returns the title that the file gives itself.
pub fn read(html: &str, into: &mut Builder, context: &Context) -> String {
    into.anchor(context.file.into());
    let sink = Sink { state: RefCell::new(State { b: into, context, frames: Vec::new(), skip: None, title: None, own: Css::default(), sheet: None }) };
    let tokenizer = Tokenizer::new(sink, TokenizerOpts::default());
    let input = BufferQueue::default();
    input.push_back(StrTendril::from_slice(html));
    let _ = tokenizer.feed(&input);
    tokenizer.end();
    let mut state = tokenizer.sink.state.into_inner();
    state.pop_to(0);
    state.b.end_block();
    state.title.unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ")
}

struct Sink<'a, 'b> {
    state: RefCell<State<'a, 'b>>,
}

struct State<'a, 'b> {
    b: &'a mut Builder,
    context: &'a Context<'b>,
    frames: Vec<Frame>,
    /// Inside an element whose content is left out, and how deep.
    skip: Option<(String, usize)>,
    title: Option<String>,
    /// Rules from the file itself.
    own: Css,
    sheet: Option<String>,
}

struct Frame {
    name: String,
    /// What was started with it, in order.
    inlines: Vec<Inline>,
    holder: Option<&'static str>,
    block: bool,
    look: Option<Option<&'static str>>,
}

const FRAMES: usize = 512;

impl TokenSink for Sink<'_, '_> {
    type Handle = ();

    fn process_token(&self, token: Token, _: u64) -> TokenSinkResult<()> {
        let mut state = self.state.borrow_mut();
        match token {
            Token::CharacterTokens(text) => state.text(&text),
            Token::TagToken(tag) => return state.tag(&tag),
            _ => {}
        }
        TokenSinkResult::Continue
    }
}

fn attr<'t>(tag: &'t Tag, name: &str) -> &'t str {
    // Prefixed names such as `xlink:href` are one name for this parser.
    tag.attrs.iter().find(|a| &*a.name.local == name).map_or("", |a| &a.value)
}

impl State<'_, '_> {
    fn text(&mut self, text: &str) {
        if let Some(sheet) = &mut self.sheet {
            sheet.push_str(text);
        } else if self.frames.last().is_some_and(|f| f.name == "title") {
            self.title.get_or_insert_default().push_str(text);
        } else if self.skip.is_none() {
            self.b.text(text);
        }
    }

    fn tag(&mut self, tag: &Tag) -> TokenSinkResult<()> {
        let name = &*tag.name;
        let start = tag.kind == TagKind::StartTag;
        // A paragraph needs no end tag: the next block ends it.
        if self.skip.as_ref().is_some_and(|(skipped, _)| skipped == "p") && ends_paragraph(name) {
            self.skip = None;
        }
        if let Some((skipped, depth)) = &mut self.skip {
            // Covers are often a picture inside a drawing.
            let picture = (start && skipped == "svg" && name == "image").then(|| match attr(tag, "xlink:href") {
                "" => attr(tag, "href"),
                href => href,
            });
            if name == skipped && !tag.self_closing {
                if start { *depth += 1 } else { *depth -= 1 }
                if *depth == 0 {
                    self.skip = None;
                }
            }
            if let Some(key) = picture.and_then(|p| (self.context.picture)(p)) {
                self.b.picture(&key, "");
            }
            return TokenSinkResult::Continue;
        }
        if !start {
            if name == "style"
                && let Some(sheet) = self.sheet.take()
            {
                self.own.add(&sheet);
            }
            if name == "br" {
                self.b.line_break();
            } else if let Some(at) = self.frames.iter().rposition(|f| f.name == name) {
                self.pop_to(at);
            }
            return TokenSinkResult::Continue;
        }
        self.begin(tag, name)
    }

    fn begin(&mut self, tag: &Tag, name: &str) -> TokenSinkResult<()> {
        match name {
            "script" | "style" | "title" | "textarea" | "xmp" if !tag.self_closing => {
                match name {
                    "style" => self.sheet = Some(String::new()),
                    "title" if self.title.is_none() => self.frames.push(Frame::plain(name)),
                    _ => self.skip = Some((name.into(), 1)),
                }
                return TokenSinkResult::RawData(match name {
                    "script" => RawKind::ScriptData,
                    "title" | "textarea" => RawKind::Rcdata,
                    _ => RawKind::Rawtext,
                });
            }
            "svg" | "iframe" | "object" | "audio" | "video" | "canvas" | "select" | "template" | "button" | "annotation" | "annotation-xml"
                if !tag.self_closing =>
            {
                self.skip = Some((name.into(), 1));
                return TokenSinkResult::Continue;
            }
            _ => {}
        }
        let context = self.context;
        let look = context.css.look(name, attr(tag, "class"), "").with(self.own.look(name, attr(tag, "class"), attr(tag, "style")));
        let void = matches!(name, "br" | "hr" | "img" | "image" | "meta" | "link" | "input" | "col" | "wbr" | "base" | "area" | "source" | "embed" | "param");
        if (look.hidden == Some(true) || tag.attrs.iter().any(|a| &*a.name.local == "hidden")) && !void && !tag.self_closing {
            self.skip = Some((name.into(), 1));
            return TokenSinkResult::Continue;
        }
        for id in [attr(tag, "id"), if name == "a" { attr(tag, "name") } else { "" }] {
            if !id.is_empty() {
                self.b.anchor(format!("{}#{id}", context.file));
            }
        }
        match name {
            "br" => self.b.line_break(),
            "hr" => self.b.rule(),
            "img" | "image" => {
                if let Some(key) = (context.picture)(attr(tag, "src")) {
                    self.b.picture(&key, attr(tag, "alt"));
                }
            }
            _ => {}
        }
        // Kindle books mark the end of a page like this.
        if name == "mbp:pagebreak" {
            self.b.new_part();
        }
        if void || name == "mbp:pagebreak" {
            return TokenSinkResult::Continue;
        }
        self.close_open_ones(name);
        if self.frames.len() >= FRAMES {
            return TokenSinkResult::Continue;
        }
        let frame = self.enter(tag, name, look);
        self.frames.push(frame);
        if tag.self_closing {
            self.pop_to(self.frames.len() - 1);
        }
        TokenSinkResult::Continue
    }

    fn enter(&mut self, tag: &Tag, name: &str, look: crate::css::Look) -> Frame {
        let mut frame = Frame::plain(name);
        let number = |n| attr(tag, n).parse().unwrap_or(1);
        let kind = attr(tag, "epub:type");
        let role = attr(tag, "role");
        let note = ["footnote", "endnote", "rearnote"].iter().any(|n| kind.contains(n) || role.contains(n));
        let holder = match name {
            "blockquote" => Some("blockquote"),
            "ul" | "menu" | "dir" => Some("ul"),
            "ol" => Some("ol"),
            "li" => Some("li"),
            "table" => Some("table"),
            "tr" => Some("tr"),
            "td" => Some("td"),
            "th" => Some("th"),
            "dd" => Some("dd"),
            // An `aside` of a book is a note, which the voice leaves out. A box beside the text is not.
            "aside" | "section" | "div" if note => Some("aside"),
            "aside" => Some("blockquote"),
            _ => None,
        };
        let align = look.align.or(match attr(tag, "align") {
            a if a.eq_ignore_ascii_case("center") => Some("center"),
            a if a.eq_ignore_ascii_case("right") => Some("right"),
            _ if name == "center" => Some("center"),
            _ => None,
        });
        if let Some(holder) = holder {
            self.b.open_sized(holder, number("colspan"), number("rowspan"));
            frame.holder = Some(holder);
        }
        let leaf = match name {
            "p" | "dt" | "summary" => Some("p"),
            "h1" => Some("h1"),
            "h2" => Some("h2"),
            "h3" => Some("h3"),
            "h4" => Some("h4"),
            "h5" => Some("h5"),
            "h6" => Some("h6"),
            "pre" => Some("pre"),
            "figcaption" | "caption" => Some("figcaption"),
            _ => None,
        };
        let flat = matches!(
            name,
            "div" | "section" | "article" | "main" | "header" | "footer" | "nav" | "figure" | "body" | "html" | "head" | "center" | "address" | "form"
                | "fieldset" | "details" | "dl" | "tbody" | "thead" | "tfoot"
        );
        if let Some(leaf) = leaf {
            self.b.block(leaf, align);
            frame.block = true;
        } else if flat {
            self.b.end_block();
            frame.block = true;
        }
        if (leaf.is_some() || flat || holder.is_some()) && align.is_some() {
            frame.look = Some(std::mem::replace(&mut self.b.look, align));
        }
        let mut inlines = Vec::new();
        match name {
            "em" | "i" | "cite" | "dfn" | "var" => inlines.push(Inline::Em),
            "strong" | "b" | "dt" => inlines.push(Inline::Strong),
            "u" | "ins" => inlines.push(Inline::Under),
            "s" | "del" | "strike" => inlines.push(Inline::Strike),
            "sub" => inlines.push(Inline::Sub),
            "sup" => inlines.push(Inline::Sup),
            "code" | "kbd" | "samp" | "tt" => inlines.push(Inline::Code),
            "a" => {
                let href = attr(tag, "href");
                if let Some(to) = (!href.is_empty()).then(|| (self.context.link)(href)).flatten() {
                    let note = kind.contains("noteref") || attr(tag, "role") == "doc-noteref";
                    inlines.push(Inline::Link { to, note });
                }
            }
            _ => {}
        }
        // A heading is bold anyway.
        let heading = leaf.is_some_and(|l| l.starts_with('h'));
        let mut add = |on: bool, inline: Inline| {
            if on && !inlines.contains(&inline) {
                inlines.push(inline);
            }
        };
        add(look.italic == Some(true), Inline::Em);
        add(look.bold == Some(true) && !heading, Inline::Strong);
        add(look.under && name != "a", Inline::Under);
        add(look.strike, Inline::Strike);
        add(look.raised == Some(true), Inline::Sup);
        add(look.raised == Some(false), Inline::Sub);
        for inline in &inlines {
            self.b.start(inline.clone());
        }
        frame.inlines = inlines;
        frame
    }

    /// Many end tags may be left out.
    fn close_open_ones(&mut self, name: &str) {
        let (ends, stops): (&[&str], &[&str]) = match name {
            "li" => (&["li"], &["ul", "ol", "menu", "dir"]),
            "dt" | "dd" => (&["dt", "dd"], &["dl"]),
            "td" | "th" => (&["td", "th"], &["tr", "table"]),
            "tr" => (&["tr"], &["table"]),
            "tbody" | "thead" | "tfoot" => (&["tbody", "thead", "tfoot"], &["table"]),
            "a" => (&["a"], &["td", "th", "li"]),
            name if ends_paragraph(name) => (&["p"], &["td", "th", "li", "div", "section", "blockquote", "table", "body"]),
            _ => return,
        };
        for at in (0..self.frames.len()).rev() {
            let frame = self.frames[at].name.as_str();
            if ends.contains(&frame) {
                self.pop_to(at);
                return;
            }
            if stops.contains(&frame) {
                return;
            }
        }
    }

    /// Ends all elements from this one on.
    fn pop_to(&mut self, at: usize) {
        while self.frames.len() > at {
            let Some(frame) = self.frames.pop() else { return };
            for inline in frame.inlines.iter().rev() {
                self.b.stop(|i| i == inline);
            }
            if frame.block {
                self.b.end_block();
            }
            if let Some(holder) = frame.holder {
                self.b.close(holder);
            }
            if let Some(look) = frame.look {
                self.b.look = look;
            }
        }
    }
}

fn ends_paragraph(name: &str) -> bool {
    matches!(
        name,
        "p" | "div" | "section" | "article" | "blockquote" | "ul" | "ol" | "dl" | "table" | "pre" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "aside"
            | "figure" | "header" | "footer" | "center"
    )
}

impl Frame {
    fn plain(name: &str) -> Self {
        Frame { name: name.into(), inlines: Vec::new(), holder: None, block: false, look: None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tree::web;

    fn body(html: &str) -> String {
        let mut b = Builder::new();
        let css = Css::default();
        let link = |href: &str| web(href).or_else(|| href.strip_prefix('#').map(|id| Link::Inside(format!("f#{id}"))));
        read(html, &mut b, &Context { css: &css, file: "f", link: &link, picture: &|src| (!src.contains(':')).then(|| src.into()) });
        let mut done = b.done();
        (0..done.len()).map(|i| done.take(i, &[true; 9]).body).collect()
    }

    #[test]
    fn nothing_that_runs_or_loads_passes() {
        let html = r##"<body onload="x()"><script>evil("<p>a</p>")</script><style>p{color:red}</style><p onclick="x()" style="background:url(http://a)">Text
            <img src="http://a/b.png"><img src="a.png" onerror="x()"><a href="javascript:x()">one</a> <a href="https://b.org">two</a></p>
            <iframe src="http://a"><p>in</p></iframe><object data="x"></object><svg><script>1</script><image xlink:href="cover.jpg"/></svg><form><input value="v"><button>b</button></form>"##;
        assert_eq!(
            body(html),
            r#"[["p",{"o":0},"Text ",["img",{"alt":"","src":0}],"one ",["a",{"to":"https://b.org"},"two"]],["p",{"c":"picture","o":13},["img",{"alt":"","src":1}]]]"#
        );
    }

    #[test]
    fn missing_end_tags_and_closed_anchors_do_no_harm() {
        assert_eq!(
            body(r##"<ul><li>a<li>b</ul><p>c<p>d<a id="x"/>e <a href="#x">f</a><table><tr><td>1<td>2<tr><td>3</table>"##),
            r#"[["ul",{},["li",{},["p",{"o":0},"a"]],["li",{},["p",{"o":2},"b"]]],["p",{"o":4},"c"],["p",{"o":6},"de ",["a",{"to":[0,7]},"f"]],["table",{},["tr",{},["td",{},["p",{"o":11},"1"]],["td",{},["p",{"o":13},"2"]]],["tr",{},["td",{},["p",{"o":15},"3"]]]]]"#
        );
    }

    #[test]
    fn a_hidden_paragraph_without_its_end_hides_only_itself() {
        assert_eq!(body(r#"<div><p hidden>no <b>no</b><p>one</div><p style="display:none">no<h2>two</h2><div><p hidden>no</div>three"#), r#"[["p",{"o":0},"one"],["h2",{"o":4},"two"],["p",{"o":8},"three"]]"#);
    }

    #[test]
    fn looks_that_carry_meaning_stay() {
        assert_eq!(
            body(r#"<style>.i{font-style:italic}.c{text-align:center}</style><div class="c"><p>A <span class="i">b</span></p></div><p>c</p><p style="display:none">no</p>"#),
            r#"[["p",{"c":"center","o":0},"A ",["em",{},"b"]],["p",{"o":4},"c"]]"#
        );
    }
}
