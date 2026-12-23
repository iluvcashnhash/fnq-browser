//! Turns books into safe parts and pages into pictures. Knows nothing about files or the network.

mod cbz;
mod css;
mod djvu;
mod docx;
mod epub;
mod fb2;
mod html;
pub mod images;
mod kindle;
mod odt;
pub mod open;
mod pdf;
mod rtf;
mod text;
pub mod tree;
mod xml;
mod zipped;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Error {
    #[error("the book is protected")]
    Protected,
    #[error("the book asks for a password")]
    Password,
    #[error("this kind of file is not known")]
    Unknown,
    #[error("the file is broken")]
    Broken,
    #[error("the book is too large")]
    Large,
    #[error("there is nothing to read in the file")]
    Empty,
}

impl Error {
    pub fn code(self) -> &'static str {
        match self {
            Error::Protected => "book_protected",
            Error::Password => "book_password",
            Error::Unknown => "book_unknown",
            Error::Broken => "book_broken",
            Error::Large => "book_large",
            Error::Empty => "book_empty",
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;
