use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub color: Color,
    pub order: i64,
    pub items: Vec<Item>,
    #[serde(default)]
    pub look: Look,
    /// The folder in which this one lies. None at the top. The store keeps it apart from the folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
}

/// How a folder looks on the home page, on top of its color.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Look {
    pub avatar: Option<Avatar>,
    pub cover: Cover,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Avatar {
    /// One of the signs that come with the extension.
    Sign { name: String },
    Emoji { text: String },
    Picture(Picture),
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Cover {
    #[default]
    Plain,
    Tint,
    Solid,
    Picture(Picture),
}

/// A small picture that lies encrypted next to the files of the boards.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Picture {
    pub file: String,
    pub mime: String,
    pub bytes: u64,
}

impl Look {
    pub fn pictures(&mut self) -> impl Iterator<Item = &mut Picture> {
        let avatar = match &mut self.avatar {
            Some(Avatar::Picture(p)) => Some(p),
            _ => None,
        };
        let cover = match &mut self.cover {
            Cover::Picture(p) => Some(p),
            _ => None,
        };
        avatar.into_iter().chain(cover)
    }
}

/// The colors Chromium offers for tab groups.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Color {
    Pink,
    Purple,
    Blue,
    Cyan,
    Green,
    Yellow,
    Orange,
    Red,
    Grey,
}

impl Color {
    pub const ALL: [Color; 9] = [
        Color::Pink,
        Color::Purple,
        Color::Blue,
        Color::Cyan,
        Color::Green,
        Color::Yellow,
        Color::Orange,
        Color::Red,
        Color::Grey,
    ];
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    pub title: String,
    pub target: Target,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Target {
    Site { url: String },
    Search { query: String },
    App { path: String },
    File { path: String },
    Book { book: String },
    /// A film, a sound or a folder of pictures that the player knows. It is stored as a link to the player's page,
    /// because an older fnq cannot read a folder with a kind that it does not know.
    Media { media: String },
    /// A browser window with the tabs that it had.
    Window { tabs: Vec<Site> },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Site {
    pub title: String,
    pub url: String,
}

/// A board of its own. Every folder has one too, and one is shared.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Board {
    pub id: String,
    pub name: String,
    pub color: Color,
    pub order: i64,
    /// The folder that it lies in, next to the folder's own board.
    #[serde(default)]
    pub folder: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Card {
    pub id: String,
    /// Grows with every text change. A save must name the revision it edits.
    pub rev: u64,
    /// The folder or the [`Board`] that it lies on. `None` is the shared board.
    pub folder: Option<String>,
    /// The card this one branches from on a mind map.
    pub parent: Option<String>,
    /// The words on the line that comes from the parent.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub label: String,
    /// Lines from other cards. The parent alone decides where this one belongs, so these may also go in circles.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<Link>,
    pub title: String,
    pub body: String,
    pub source: Option<Source>,
    pub x: f64,
    pub y: f64,
    /// `None` lets the content decide.
    #[serde(default)]
    pub w: Option<f64>,
    #[serde(default)]
    pub h: Option<f64>,
    /// What has a higher number lies on top.
    #[serde(default)]
    pub layer: i64,
    #[serde(default)]
    pub color: Option<Color>,
    /// `None` is a written card. Everything else on a board is one of these.
    #[serde(default)]
    pub art: Option<Art>,
    /// Milliseconds since the Unix epoch.
    pub created: i64,
    pub updated: i64,
    pub trashed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    pub from: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub label: String,
}

/// A file inside the text of a card. The text names it as `![name](fnq-file:id/mime/bytes)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Embed<'a> {
    pub name: &'a str,
    pub file: &'a str,
    /// The whole mark, to put something else in its place.
    pub mark: &'a str,
}

/// All files that a text names, in their order. Whether they exist is another question.
pub fn embeds(text: &str) -> impl Iterator<Item = Embed<'_>> {
    const LINK: &str = "](fnq-file:";
    let mut at = 0;
    std::iter::from_fn(move || {
        loop {
            let link = at + text[at..].find(LINK)?;
            let inside = link + LINK.len();
            let from = text[at..link].rfind("![").map(|n| at + n);
            at = inside;
            let (Some(from), Some(end)) = (from, text[inside..].find([')', '\n'])) else { continue };
            let end = inside + end;
            let (name, target) = (&text[from + 2..link], &text[inside..end]);
            let file = target.split('/').next().unwrap_or_default();
            if name.contains('\n') || !text[end..].starts_with(')') || file.is_empty() || !file.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
                continue;
            }
            at = end + 1;
            return Some(Embed { name, file, mark: &text[from..at] });
        }
    })
}

/// The text as a person reads it: files are only their names.
pub fn readable(text: &str) -> String {
    let mut out = text.to_owned();
    for e in embeds(text) {
        out = out.replacen(e.mark, e.name, 1);
    }
    out
}

/// A thing on a board that is not a written card. Its text, if any, is the card's body.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Art {
    /// Ink, lines and polygons.
    Path {
        /// x and y in turn, from the card's own corner.
        points: Vec<f64>,
        smooth: bool,
        closed: bool,
        arrow: bool,
        /// A see-through marker.
        soft: bool,
        style: Style,
    },
    Rect { style: Style },
    Ellipse { style: Style },
    Text {
        size: f64,
        #[serde(default, skip_serializing_if = "Letters::is_plain")]
        look: Letters,
    },
    /// Bytes that lie encrypted in a file of their own.
    Media { file: String, name: String, mime: String, bytes: u64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Style {
    pub width: f64,
    pub dash: bool,
    pub fill: Fill,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Fill {
    None,
    Tint,
    Solid,
}

/// How the letters of a text on a board look. Its color is the one of the card.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Letters {
    pub font: Font,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub align: Align,
    /// The color behind the text, see-through unless it is `solid`.
    pub back: Option<Color>,
    pub solid: bool,
}

impl Letters {
    fn is_plain(&self) -> bool {
        *self == Letters::default()
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Font {
    #[default]
    Sans,
    Serif,
    Mono,
    Round,
    Hand,
    Poster,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Source {
    pub url: String,
    pub title: String,
    pub quote: String,
}

/// A tab that was put away because nobody looked at it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchivedTab {
    pub id: String,
    pub title: String,
    pub url: String,
    pub when: i64,
}

/// A letter in a book: the part and the place in its text, counted like JavaScript counts letters.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Spot(pub u32, pub u32);

/// A piece of one part of a book: the part, the first letter and the one behind the last.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Span(pub u32, pub u32, pub u32);

/// A book on the shelf. Its text lies in leaves of its own.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Book {
    pub id: String,
    pub title: String,
    pub author: String,
    pub lang: String,
    /// What kind of file it was, as people call it.
    pub format: String,
    /// The pages look as they were printed. Otherwise the text flows.
    pub paged: bool,
    /// The file as it came, and its name.
    pub file: String,
    pub name: String,
    pub bytes: u64,
    /// Tells whether the same file is on the shelf already.
    pub hash: String,
    /// All pictures of the text, one after another.
    pub pictures: Option<String>,
    pub cover: bool,
    pub parts: u32,
    pub units: u64,
    pub place: Spot,
    /// How much has been read, from 0 to 1.
    pub done: f64,
    /// What the voice has read to the end: the part, and from where to where in it. In order, and nothing twice.
    #[serde(default)]
    pub heard: Vec<Span>,
    pub marks: Vec<Mark>,
    /// Milliseconds since the Unix epoch.
    pub added: i64,
    /// Zero until it is opened.
    pub opened: i64,
}

impl Book {
    pub fn files(&self) -> impl Iterator<Item = &str> {
        std::iter::once(self.file.as_str()).chain(self.pictures.as_deref())
    }
}

/// A bookmark, or a marked piece of text with or without a note.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    pub id: String,
    pub from: Spot,
    pub to: Spot,
    pub text: String,
    /// `None` is a bookmark.
    pub color: Option<Color>,
    pub note: String,
    pub when: i64,
}
