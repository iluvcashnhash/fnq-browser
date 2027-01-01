//! Requests the browser may send, and the rules each one follows.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

use crate::model::{ArchivedTab, Art, Avatar, Board, Card, Color, Folder, Item, Link, Look, Site, Source, Span, Spot, Target, embeds, readable};
use crate::lock::{self, Closed};
use crate::quarantine::free_names;
use crate::store::{Record, Removed, Store};
use crate::flash::{Day, Flash, Home, NewFlash, Seen};
use crate::shelf::{self, Vault};
use crate::{books, events, files, flash, media, picture, replay, reshape, routes, servers, stats, tables};
use base64::prelude::{BASE64_STANDARD, Engine};
use crate::{Error, Result, new_id, search::{search, snippet}};

mod gate;

const MAX_LABEL: usize = 120;
const MAX_LINKS: usize = 100;
pub const MAX_NAME: usize = 200;
pub const MAX_URL: usize = 8_192;
pub const MAX_BODY: usize = 200_000;
pub const MAX_ITEMS: usize = 200;
pub const MAX_BOARDS: usize = 200;
/// Coordinates, so half as many points.
const MAX_POINTS: usize = 20_000;
/// Measured as JSON. A folder travels in one reply, so it must fit with room to spare.
const MAX_FOLDER_BYTES: usize = 500_000;
/// Keeps replies under Chromium's 1 MB limit for native messages.
const PAGE_BYTES: usize = 600_000;
const SEARCH_LIMIT: usize = 50;
/// How many removed items can still be put back.
const MAX_REMOVED: usize = 1_000;
/// The page makes pictures for folders this small before it sends them.
const MAX_PICTURE: u64 = 400 * 1024;
/// The board behind the home page, and the card with its tasks.
pub const HOME: &str = "home";
pub const HOME_TASKS: &str = "home-tasks";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pick {
    App,
    File,
    ExportDir,
    PasswordCsv,
    /// Any folder, to be checked for malware.
    AnyFolder,
}

/// What the core needs from the operating system.
pub trait Desktop {
    /// Shows the system picker. `None` means the person cancelled.
    fn pick(&self, what: Pick) -> Result<Option<PathBuf>>;
    fn open(&self, path: &Path) -> Result<()>;
    fn now_ms(&self) -> i64;
    /// The vaults that Obsidian knows on this computer.
    fn vaults(&self) -> Result<Vec<Vault>> {
        Ok(Vec::new())
    }
    fn open_vault(&self, _id: &str) -> Result<()> {
        Err(Error::NotFound)
    }
    /// Whether this computer can ask the person at it to say who they are.
    fn can_confirm(&self) -> bool {
        false
    }
    /// Whether they could answer. A lock is not put where nobody could ever open it.
    fn ready_to_confirm(&self) -> Result<bool> {
        Ok(self.can_confirm())
    }
    /// Asks them. `false` means that they did not.
    fn confirm(&self) -> Result<bool> {
        Err(Error::NotHere)
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Ping {},
    /// Continue with the returned `next` until it is null.
    FolderList {
        #[serde(default)]
        offset: usize,
    },
    FolderCreate { name: String, parent: Option<String> },
    FolderUpdate { id: String, name: String, color: Color },
    FolderLook { id: String, look: Look },
    /// Those named are put into this order. It counts among folders that lie side by side.
    FolderReorder { ids: Vec<String> },
    /// Puts a folder with everything inside into another one, or to the top.
    FolderMove { id: String, parent: Option<String> },
    /// Folders inside take its place.
    FolderDelete { id: String },
    ItemAddSite { folder: String, title: String, url: String },
    /// Adds several at once. Addresses that cannot be saved are left out.
    ItemAddSites { folder: String, sites: Vec<Site> },
    /// Keeps a whole window. Addresses that cannot be saved are left out.
    ItemAddWindow { folder: String, title: String, tabs: Vec<Site> },
    ItemAddSearch { folder: String, query: String },
    ItemPickApp { folder: String },
    ItemPickFile { folder: String },
    ItemAddBook { folder: String, book: String },
    ItemAddMedia { folder: String, media: String },
    ItemRename { folder: String, item: String, title: String },
    ItemReorder { folder: String, ids: Vec<String> },
    ItemRemove { folder: String, item: String },
    ItemsRemove { folder: String, items: Vec<String> },
    /// Puts removed items back where they were, as long as the browser is open.
    ItemsRestore { folder: String, items: Vec<String> },
    /// What the other folder holds already is only taken out of this one.
    ItemsMove { from: String, to: String, items: Vec<String> },
    ItemOpen { folder: String, item: String },
    /// All boards besides the shared one and the folders' own, and how many cards lie on each board.
    BoardList {},
    BoardCreate {
        name: String,
        #[serde(default)]
        folder: Option<String>,
    },
    BoardUpdate { id: String, name: String, color: Color },
    /// Puts it into a folder, or takes it out of every folder.
    BoardMove { id: String, folder: Option<String> },
    /// Its cards go to the trash.
    BoardDelete { id: String },
    /// Makes sure that the home page has its board and its tasks, and answers the card with the tasks.
    /// The names are used only when they are made.
    Home { board: String, tasks: String },
    /// Cards of one board. Continue with the returned `next` until it is null.
    CardList { folder: Option<String>, trashed: bool, offset: usize },
    CardCreate {
        folder: Option<String>,
        parent: Option<String>,
        title: String,
        body: String,
        source: Option<Source>,
        x: f64,
        y: f64,
        color: Option<Color>,
        w: Option<f64>,
        h: Option<f64>,
        #[serde(default)]
        label: String,
        #[serde(default)]
        layer: i64,
        art: Option<Art>,
    },
    /// Starts a new file. Its parts follow, and a card then takes it.
    FileBegin {},
    FilePut { id: String, part: u64, data: String },
    FileGet { id: String, part: u64 },
    CardSave { id: String, rev: u64, title: String, body: String },
    /// Everything about cards except their text, for all of them or none.
    CardArrange { cards: Vec<Place> },
    CardTrash { id: String },
    /// Only cards that are already in the trash.
    CardErase { ids: Vec<String> },
    CardRestore { id: String },
    Search { query: String },
    /// Keeps tabs that are about to be closed. Answers which ones were kept.
    ArchiveAdd { tabs: Vec<Site> },
    ArchiveList { offset: usize },
    ArchiveRemove { id: String },
    /// The shelf without the marks. Continue with the returned `next` until it is null.
    BookList { offset: usize },
    /// Everything about one book except its text.
    BookGet { id: String },
    BookCover { id: String },
    BookPart { id: String, part: u32 },
    /// One picture. Continue with the returned `next` until it is null.
    BookPicture { id: String, picture: u32, from: u64 },
    /// Where the person is now, how much of the book that is, and what the voice has read since the last time.
    BookPlace {
        id: String,
        place: Spot,
        done: f64,
        #[serde(default)]
        heard: Vec<Span>,
    },
    BookEdit { id: String, title: String, author: String },
    /// Adds a mark, or changes the one with this id.
    BookMark { id: String, mark: books::NewMark },
    BookUnmark { id: String, mark: String },
    BookFind { id: String, query: String },
    BookRemove { id: String },
    /// What the player remembers, the one that was opened last first.
    MediaList { offset: usize },
    MediaGet { id: String },
    MediaCover { id: String },
    /// Where it stopped and how the owner has set it. What is left out stays.
    MediaSave { id: String, save: media::Save },
    MediaRename { id: String, title: String },
    MediaMark { id: String, mark: Option<String>, at: f64, text: String },
    MediaUnmark { id: String, mark: String },
    /// Places and marks go. The files on the disk stay.
    MediaForget { ids: Vec<String> },
    MediaPlaylists { offset: usize },
    MediaPlaylistSave { id: Option<String>, name: String, items: Vec<String> },
    MediaPlaylistRemove { id: String },
    /// All flashcards. Continue with the returned `next` until it is null.
    FlashList { offset: usize },
    /// Cards of boards that flashcards were made from, each with the revision of its text.
    FlashSeen {},
    /// What is to be repeated on the day from `from` to `until`, with `more` new ones than usual.
    FlashDue {
        from: i64,
        until: i64,
        #[serde(default)]
        more: usize,
        /// Only these sets. An empty text stands for cards without a set.
        #[serde(default)]
        sets: Option<Vec<String>>,
        /// Any number shuffles them. The same one gives the same order.
        #[serde(default)]
        mix: Option<u64>,
    },
    /// The sets of flashcards with what waits in them. `main` is the name of the shared board.
    FlashSets { from: i64, until: i64, main: String },
    FlashSetAdd { name: String },
    FlashSetName { id: String, name: String },
    /// Takes the cards of the set along. It can be restored for a day.
    FlashSetRemove { id: String },
    FlashSetRestore { id: String },
    FlashMove { ids: Vec<String>, set: Home },
    /// The day of an exam, as `2026-01-31`.
    FlashSetExam { id: String, day: Option<String> },
    /// How well a card is learned, from 0 to 3.
    FlashLearn { id: String, level: u8 },
    FlashUnlearn { ids: Vec<String> },
    FlashStar { id: String, on: bool },
    /// Takes over flashcards. With `draft` they were the draft of this board, which is done now.
    FlashAdd {
        board: Option<String>,
        cards: Vec<NewFlash>,
        seen: Vec<Seen>,
        #[serde(default)]
        draft: bool,
        #[serde(default)]
        set: Option<Home>,
    },
    /// From 1 (forgotten) to 4 (easy).
    /// `day` is today by the clock of the device. With it the answer is counted.
    FlashGrade {
        id: String,
        grade: u8,
        #[serde(default)]
        day: Option<String>,
    },
    FlashPut { flash: Flash },
    FlashEdit { id: String, front: String, back: String },
    FlashRemove { id: String },
    FlashDraft { board: Option<String> },
    FlashDraftDrop { board: Option<String> },
    /// Groups and what lies in a folder besides its items, or in all folders. Continue with the returned `next` until it is null.
    ShelfList { folder: Option<String>, offset: usize },
    ShelfFind { query: String },
    /// An address that the folder has already stays where it is, and the answer names it.
    ShelfAdd { folder: String, group: Option<String>, links: Vec<shelf::Link> },
    ShelfEdit { id: String, title: String, url: Option<String> },
    /// Makes a repository of a bookmark, or a bookmark of a repository.
    ShelfTurn { id: String },
    /// Those named share out the places that they had among themselves.
    ShelfOrder { folder: String, places: Vec<shelf::Place> },
    ShelfRemove { ids: Vec<String> },
    /// What the other folder has already is only taken out of this one.
    ShelfMove { ids: Vec<String>, to: String },
    /// Puts things back as they were before they were last removed or moved, as long as the browser is open.
    ShelfRestore { ids: Vec<String> },
    ShelfGroupAdd { folder: String, name: String },
    ShelfGroupEdit { id: String, name: String, folded: bool },
    ShelfGroupOrder { folder: String, ids: Vec<String> },
    /// Its bookmarks stay in the folder.
    ShelfGroupRemove { id: String },
    /// Opens a vault in Obsidian. The browser opens everything else.
    ShelfOpen { id: String },
    ObsidianList {},
    ObsidianAdd { folder: String, vault: String },
    /// The owner's own events. Continue with the returned `next` until it is null.
    EventList { offset: usize },
    /// Saves and removes events, all of them or none.
    EventChange { save: Vec<events::Save>, remove: Vec<events::Gone> },
    /// Sums of every day, the oldest first. Continue with the returned `next` until it is null.
    StatList { offset: usize },
    /// Titles of the books in these sums, also of removed ones.
    StatBooks {},
    /// All that was counted on these days so far. The larger number wins, so a day can come again.
    StatKeep { days: Vec<stats::Keep> },
    /// An answer while learning flashcards.
    StatLearn { day: String, right: bool },
    /// Without `from` or `until` there is no limit on that side.
    StatClear { from: Option<String>, until: Option<String>, what: stats::What },
    /// What fnq repeats on web pages, each with its last runs. Continue with the returned `next` until it is null.
    ReplayList { offset: usize },
    ReplaySave { recording: replay::Save },
    ReplayRemove { id: String },
    /// Turns of the schedule up to `last` are dealt with.
    ReplayTurned { id: String, last: i64 },
    /// A run that begins, or the same one when it has ended.
    ReplayRun { run: replay::Run },
    ReplayShot { run: String },
    /// Runs without an end are broken off, except for `but`.
    ReplayBroken { but: Option<String> },
    /// Setups of live tables, of one site or of all. Continue with the returned `next` until it is null.
    TableList {
        site: Option<String>,
        #[serde(default)]
        offset: usize,
    },
    TableSites {},
    TableSave { setup: tables::Save },
    /// Without an `id` everything that is kept for the site.
    TableRemove { site: String, id: Option<String> },
    /// How sites were changed, for all sites. Continue with the returned `next` until it is null.
    ReshapeList { offset: usize },
    /// Adds rules, all of them or none. They may come from a file of somebody else.
    ReshapeAdd { rules: Vec<reshape::NewRule> },
    ReshapeChange { id: String, rule: reshape::NewRule },
    ReshapeTurn { id: String, on: bool },
    /// Whether a rule still finds something, and on which day it last did.
    ReshapeSeen { id: String, day: Option<String>, lost: bool },
    ReshapeRemove { ids: Vec<String> },
    /// Servers for tabs with a mask, without their addresses and keys.
    ServerList {},
    /// Adds servers, all of them or none.
    ServerAdd { servers: Vec<servers::NewServer> },
    ServerRename { id: String, name: String },
    ServerRemove { id: String },
    /// Puts a lock on a folder, or takes it off. Taking it off asks the person.
    LockSet { id: String, on: bool },
    /// Opens a locked folder, and the locked ones around it, until `lock_shut` or the end of the program.
    LockOpen { id: String },
    LockShut {},
    /// Every folder that is shut, also those inside, and their boards, so that their tabs can be closed.
    LockState {},
    /// Keeps the tabs that a shut folder had. It can be told, and not asked.
    LockKeep { id: String, tabs: Vec<Site> },
    /// Gives them back once it is open, and forgets them.
    LockTabs { id: String },
    /// Which sites go to which folder, without those of shut folders.
    RouteList {},
    /// Gives a site to a folder, or takes its rule away with `null`.
    RouteSet { site: String, folder: Option<String> },
    /// The folder for an address that another program opened.
    RouteFor { url: String },
    Export {},
}

/// Where a card lies and how it looks.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Place {
    id: String,
    folder: Option<String>,
    parent: Option<String>,
    x: f64,
    y: f64,
    color: Option<Color>,
    trashed: bool,
    w: Option<f64>,
    h: Option<f64>,
    #[serde(default)]
    layer: i64,
    /// Left out, the words on the line, the other lines and the drawing stay as they are.
    label: Option<String>,
    links: Option<Vec<Link>>,
    art: Option<Art>,
}

pub fn handle(store: &Store, request: Request, desktop: &dyn Desktop) -> Result<Value> {
    // A lock brought to a computer that cannot ask would never open again, so there it is not known.
    let closed = if desktop.can_confirm() { Closed::read(store)? } else { Closed::default() };
    if !closed.is_empty() {
        gate::check(store, &closed, &request)?;
    }
    match request {
        Request::Ping {} => Ok(json!({ "version": env!("CARGO_PKG_VERSION") })),

        Request::FolderList { offset } => page("folders", &lock::shown(store, &closed, store.folders()?)?, offset),
        Request::FolderCreate { name, parent } => {
            let name = short(&name)?;
            store.write(|s| {
                let folders = s.folders()?;
                if let Some(parent) = &parent {
                    get_folder(s, parent)?;
                }
                let folder = Folder {
                    id: new_id()?,
                    name,
                    color: Color::ALL[folders.len() % Color::ALL.len()],
                    order: folders.iter().map(|f| f.order + 1).max().unwrap_or(0),
                    items: Vec::new(),
                    look: Look::default(),
                    parent,
                };
                save_folder(s, &folder)
            })
        }
        Request::FolderUpdate { id, name, color } => {
            let name = short(&name)?;
            edit_folder(store, &id, |f| {
                f.name = name;
                f.color = color;
                Ok(())
            })
        }
        Request::FolderLook { id, look } => {
            let look = checked_look(store, look)?;
            drop_files_after(store, || {
                edit_folder(store, &id, |f| {
                    f.look = look;
                    Ok(())
                })
            })
        }
        Request::FolderReorder { ids } => store.write(|s| {
            for mut folder in s.folders()? {
                if let Some(at) = ids.iter().position(|id| *id == folder.id) {
                    folder.order = at as i64;
                    save_folder(s, &folder)?;
                }
            }
            Ok(Value::Null)
        }),
        Request::FolderMove { id, parent } => store.write(|s| {
            let folders = s.folders()?;
            let above = |id: &str| folders.iter().find(|f| f.id == id).and_then(|f| f.parent.as_deref());
            let mut at = parent.as_deref();
            if let Some(parent) = at {
                get_folder(s, parent)?;
            }
            while let Some(folder) = at {
                if folder == id {
                    return Err(Error::Invalid("a folder cannot lie in itself"));
                }
                at = above(folder);
            }
            let mut folder = get_folder(s, &id)?;
            if folder.parent != parent {
                folder.order = folders.iter().map(|f| f.order + 1).max().unwrap_or(0);
                folder.parent = parent;
            }
            save_folder(s, &folder)
        }),
        Request::FolderDelete { id } => drop_files_after(store, || store.write(|s| {
            let folders = s.folders()?;
            let gone = folders.iter().find(|f| f.id == id).ok_or(Error::NotFound)?;
            let (beside, inside) = (folders.iter().filter(|f| f.parent == gone.parent), folders.iter().filter(|f| f.parent.as_ref() == Some(&id)));
            if inside.clone().next().is_some() {
                let row = beside.flat_map(|f| if f.id == id { inside.clone().collect() } else { vec![f] });
                for (order, folder) in row.enumerate() {
                    save_folder(s, &Folder { order: order as i64, parent: gone.parent.clone(), ..folder.clone() })?;
                }
            }
            for mut card in s.cards()? {
                if card.folder.as_deref() == Some(&id) {
                    card.folder = None;
                    save_card(s, &card)?;
                }
            }
            for mut board in s.boards()?.into_iter().filter(|b| b.folder.as_deref() == Some(&id)) {
                board.folder = None;
                s.put(&board.id, &Record::Board(board.clone()))?;
            }
            shelf::forget(s, &id)?;
            s.put_by_folder::<()>("locks", &id, None)?;
            s.put_by_folder::<()>("routes", &id, None)?;
            s.delete(&id)?;
            Ok(Value::Null)
        })),

        Request::ItemAddSite { folder, title, url } => {
            let url = web_url(&url)?;
            let title = title_or(&title, url.host_str().unwrap_or_default());
            add_item(store, &folder, title, Target::Site { url: url.into() })
        }
        Request::ItemAddSites { folder, sites } => edit_folder(store, &folder, |f| {
            for Site { title, url } in sites.iter().filter_map(kept_site) {
                put_item(f, title, Target::Site { url })?;
            }
            Ok(())
        }),
        Request::ItemAddWindow { folder, title, tabs } => {
            let tabs: Vec<Site> = tabs.iter().filter_map(kept_site).collect();
            let first = tabs.first().ok_or(Error::Invalid("no tab can be saved"))?;
            let title = title_or(&title, &first.title);
            add_item(store, &folder, title, Target::Window { tabs })
        }
        Request::ItemRename { folder, item, title } => {
            let title = short(&title)?;
            edit_folder(store, &folder, |f| {
                f.items.iter_mut().find(|i| i.id == item).ok_or(Error::NotFound)?.title = title;
                Ok(())
            })
        }
        Request::ItemReorder { folder, ids } => edit_folder(store, &folder, |f| {
            // Items that the page does not know about yet stay at the end.
            f.items.sort_by_key(|i| ids.iter().position(|id| *id == i.id).unwrap_or(usize::MAX));
            Ok(())
        }),
        Request::ItemAddSearch { folder, query } => {
            let query = short(&query)?;
            add_item(store, &folder, query.clone(), Target::Search { query })
        }
        Request::ItemPickApp { folder } => pick_item(store, desktop, &folder, Pick::App),
        Request::ItemPickFile { folder } => pick_item(store, desktop, &folder, Pick::File),
        Request::ItemAddBook { folder, book } => {
            let title = books::get(store, &book)?.title;
            add_item(store, &folder, title, Target::Book { book })
        }
        Request::ItemAddMedia { folder, media } => {
            let title = media::get(store, &media)?.title;
            add_item(store, &folder, title, Target::Media { media })
        }
        Request::ItemRemove { folder, item } => remove_items(store, &folder, &[item]),
        Request::ItemsRemove { folder, items } => remove_items(store, &folder, &items),
        Request::ItemsRestore { folder, items } => {
            let out = edit_folder(store, &folder, |f| {
                // From the last removed to the first, so that every place is right again.
                for r in store.removed.borrow().iter().rev().filter(|r| r.folder == folder && items.contains(&r.item.id)) {
                    if f.items.iter().all(|i| i.id != r.item.id && i.target != r.item.target) {
                        insert_item(f, r.at, r.item.clone())?;
                    }
                }
                Ok(())
            })?;
            store.removed.borrow_mut().retain(|r| r.folder != folder || !items.contains(&r.item.id));
            Ok(out)
        }
        Request::ItemsMove { from, to, items } => {
            if from == to {
                return Ok(Value::Null);
            }
            let mut twice = Vec::new();
            store.write(|s| {
                let (mut source, mut target) = (get_folder(s, &from)?, get_folder(s, &to)?);
                for Removed { at, item, .. } in take_items(&mut source, &items) {
                    if target.items.iter().any(|i| i.target == item.target) {
                        twice.push(Removed { folder: from.clone(), at, item });
                    } else {
                        insert_item(&mut target, usize::MAX, item)?;
                    }
                }
                save_folder(s, &source)?;
                save_folder(s, &target)
            })?;
            keep_removed(store, twice);
            Ok(Value::Null)
        }
        Request::ItemOpen { folder, item } => {
            let folder = get_folder(store, &folder)?;
            let item = folder.items.iter().find(|i| i.id == item).ok_or(Error::NotFound)?;
            match &item.target {
                Target::App { path } | Target::File { path } => desktop.open(Path::new(path))?,
                Target::Site { .. } | Target::Search { .. } | Target::Window { .. } | Target::Book { .. } | Target::Media { .. } => {
                    return Err(Error::Invalid("the browser opens web items"));
                }
            }
            Ok(Value::Null)
        }

        Request::BoardList {} => {
            let mut counts: HashMap<String, usize> = HashMap::new();
            for card in store.cards()?.into_iter().filter(|c| !c.trashed && !closed.board(c.folder.as_deref())) {
                *counts.entry(card.folder.unwrap_or_default()).or_default() += 1;
            }
            let boards: Vec<Board> = store.boards()?.into_iter().filter(|b| !closed.board(Some(&b.id))).collect();
            Ok(json!({ "boards": boards, "counts": counts }))
        }
        Request::BoardCreate { name, folder } => {
            let name = short(&name)?;
            store.write(|s| {
                if let Some(folder) = &folder {
                    get_folder(s, folder)?;
                }
                let boards = s.boards()?;
                if boards.len() >= MAX_BOARDS {
                    return Err(Error::Invalid("too many boards"));
                }
                let board = Board {
                    id: new_id()?,
                    name,
                    color: Color::ALL[boards.len() % Color::ALL.len()],
                    order: boards.last().map_or(0, |b| b.order + 1),
                    folder,
                };
                s.put(&board.id, &Record::Board(board.clone()))?;
                Ok(json!(board))
            })
        }
        Request::BoardUpdate { id, name, color } => {
            let name = short(&name)?;
            store.write(|s| {
                let Record::Board(mut board) = s.get(&id)? else { return Err(Error::NotFound) };
                board.name = name;
                board.color = color;
                s.put(&id, &Record::Board(board.clone()))?;
                Ok(json!(board))
            })
        }
        Request::BoardMove { id, folder } => store.write(|s| {
            let Record::Board(mut board) = s.get(&id)? else { return Err(Error::NotFound) };
            if id == HOME {
                return Err(Error::Invalid("the board of the home page stays outside folders"));
            }
            if let Some(folder) = &folder {
                get_folder(s, folder)?;
            }
            board.folder = folder;
            s.put(&id, &Record::Board(board.clone()))?;
            Ok(json!(board))
        }),
        Request::BoardDelete { id } => store.write(|s| {
            let Record::Board(_) = s.get(&id)? else { return Err(Error::NotFound) };
            for mut card in s.cards()?.into_iter().filter(|c| c.folder.as_deref() == Some(&id)) {
                // From the trash they can come back to the shared board.
                card.folder = None;
                card.trashed = true;
                save_card(s, &card)?;
            }
            s.delete(&id)?;
            Ok(Value::Null)
        }),

        Request::Home { board, tasks } => {
            let (board, tasks) = (short(&board)?, short(&tasks)?);
            store.write(|s| home(s, board, tasks, desktop.now_ms()))
        }
        Request::CardList { folder, trashed, offset } => {
            let cards: Vec<Card> = store
                .cards()?
                .into_iter()
                .filter(|c| c.trashed == trashed && (trashed || c.folder == folder) && !closed.board(c.folder.as_deref()))
                .collect();
            page("cards", &cards, offset)
        }
        Request::CardCreate { folder, parent, label, title, body, source, x, y, color, w, h, layer, art } => {
            let source = source.map(checked_source).transpose()?;
            let (title, body) = (clip(title.trim(), MAX_NAME), long(body)?);
            let now = desktop.now_ms();
            let mut art = art.map(checked_art).transpose()?;
            if let Some(Art::Media { file, bytes, .. }) = &mut art {
                *bytes = files::keep(store, file)?;
            }
            keep_embeds(store, "", &body)?;
            store.write(|s| {
                check_board(s, folder.as_deref())?;
                if let Some(id) = &parent
                    && get_card(s, id)?.folder != folder
                {
                    return Err(Error::Invalid("the parent card is on another board"));
                }
                let card = Card {
                    id: new_id()?,
                    rev: 1,
                    folder,
                    parent,
                    label: line(&label),
                    links: Vec::new(),
                    title,
                    body,
                    source,
                    x: finite(x)?,
                    y: finite(y)?,
                    color,
                    w: length(w)?,
                    h: length(h)?,
                    layer,
                    art,
                    created: now,
                    updated: now,
                    trashed: false,
                };
                save_card(s, &card)
            })
        }
        Request::CardSave { id, rev, title, body } => {
            let (title, body) = (clip(title.trim(), MAX_NAME), long(body)?);
            edit_card(store, &id, |c| {
                if c.rev != rev {
                    return Err(Error::Conflict);
                }
                keep_embeds(store, &c.body, &body)?;
                c.rev += 1;
                c.title = title;
                c.body = body;
                c.updated = desktop.now_ms();
                Ok(())
            })
        }
        Request::CardArrange { cards } => store.write(|s| arrange(s, cards)),
        Request::CardTrash { id } => edit_card(store, &id, |c| {
            c.trashed = true;
            Ok(())
        }),
        Request::CardErase { ids } => drop_files_after(store, || {
            store.write(|s| {
                for id in &ids {
                    if !get_card(s, id)?.trashed {
                        return Err(Error::Invalid("only cards in the trash can be erased"));
                    }
                    s.delete(id)?;
                }
                Ok(Value::Null)
            })
        }),
        Request::FileBegin {} => Ok(json!({ "id": files::begin(store)? })),
        Request::FilePut { id, part, data } => {
            let data = BASE64_STANDARD.decode(data).map_err(|_| Error::Invalid("not base64"))?;
            files::put(store, &id, part, &data)?;
            Ok(Value::Null)
        }
        Request::FileGet { id, part } => Ok(json!({ "data": BASE64_STANDARD.encode(&*files::get(store, &id, part)?) })),
        Request::CardRestore { id } => edit_card(store, &id, |c| {
            c.trashed = false;
            Ok(())
        }),

        Request::Search { query } => {
            let cards: Vec<Card> = store.cards()?.into_iter().filter(|c| !closed.board(c.folder.as_deref())).collect();
            let hits: Vec<Value> = search(&cards, &query)
                .into_iter()
                .take(SEARCH_LIMIT)
                .map(|c| {
                    json!({
                        "id": c.id, "folder": c.folder, "title": c.title,
                        "snippet": snippet(&readable(&c.body), &query, 160), "source": c.source.as_ref().map(|s| &s.title),
                    })
                })
                .collect();
            Ok(json!(hits))
        }
        Request::ArchiveAdd { tabs } => {
            let when = desktop.now_ms();
            store.write(|s| {
                let mut known = s.archived()?;
                let kept = tabs.iter().map(|tab| {
                    let Ok(url) = web_url(&tab.url) else { return Ok(false) };
                    let title = title_or(&tab.title, url.host_str().unwrap_or_default());
                    // The same address again moves to the top instead of repeating.
                    let id = match known.iter().find(|k| k.url == url.as_str()) {
                        Some(k) => k.id.clone(),
                        None => new_id()?,
                    };
                    let entry = ArchivedTab { id, title, url: url.into(), when };
                    s.put(&entry.id, &Record::Archived(entry.clone()))?;
                    known.push(entry);
                    Ok(true)
                });
                Ok(json!(kept.collect::<Result<Vec<bool>>>()?))
            })
        }
        Request::ArchiveList { offset } => page("tabs", &store.archived()?, offset),
        Request::ArchiveRemove { id } => store.write(|s| match s.get(&id)? {
            Record::Archived(_) => s.delete(&id).map(|()| Value::Null),
            _ => Err(Error::NotFound),
        }),
        Request::BookList { offset } => {
            let books: Vec<Value> = store.books()?.iter().map(books::summary).collect();
            page("books", &books, offset)
        }
        Request::BookGet { id } => books::whole(store, &id),
        Request::BookCover { id } => books::cover(store, &id),
        Request::BookPart { id, part } => books::part(store, &id, part),
        Request::BookPicture { id, picture, from } => books::picture(store, &id, picture, from),
        Request::BookPlace { id, place, done, heard } => books::edit(store, &id, |b| {
            if !(0.0..=1.0).contains(&done) || place.0 >= b.parts {
                return Err(Error::Invalid("not a place in this book"));
            }
            books::hear(b, heard)?;
            (b.place, b.done, b.opened) = (place, done, desktop.now_ms());
            Ok(())
        }),
        Request::BookEdit { id, title, author } => {
            let (title, author) = (short(&title)?, clip(author.trim(), MAX_NAME));
            books::edit(store, &id, |b| {
                (b.title, b.author) = (title, author);
                Ok(())
            })
        }
        Request::BookMark { id, mark } => books::mark(store, &id, mark, desktop.now_ms()),
        Request::BookUnmark { id, mark } => books::edit(store, &id, |b| {
            let before = b.marks.len();
            b.marks.retain(|m| m.id != mark);
            if b.marks.len() == before { Err(Error::NotFound) } else { Ok(()) }
        }),
        Request::BookFind { id, query } => books::find(store, &id, &query),
        Request::BookRemove { id } => drop_files_after(store, || books::remove(store, &id)),
        Request::MediaList { offset } => page("media", &media::all(store)?.iter().map(media::summary).collect::<Vec<_>>(), offset),
        Request::MediaGet { id } => Ok(media::whole(&media::get(store, &id)?)),
        Request::MediaCover { id } => media::cover(store, &id),
        Request::MediaSave { id, save } => media::save(store, &id, save, desktop.now_ms()),
        Request::MediaRename { id, title } => media::rename(store, &id, &title),
        Request::MediaMark { id, mark, at, text } => media::mark(store, &id, mark, at, &text),
        Request::MediaUnmark { id, mark } => media::unmark(store, &id, &mark),
        Request::MediaForget { ids } => media::forget(store, &ids),
        Request::MediaPlaylists { offset } => page("lists", &media::playlists(store)?, offset),
        Request::MediaPlaylistSave { id, name, items } => media::save_list(store, id, &name, items, desktop.now_ms()),
        Request::MediaPlaylistRemove { id } => media::remove_list(store, &id),
        Request::FlashList { offset } => flash::list(store, &closed, offset),
        Request::FlashSeen {} => flash::seen(store),
        Request::FlashDue { from, until, more, sets, mix } => flash::due(store, &closed, &Day { from, until, more, sets, mix }, desktop.now_ms()),
        Request::FlashSets { from, until, main } => flash::sets(store, &closed, from, until, &main, desktop.now_ms()),
        Request::FlashSetAdd { name } => flash::add_set(store, name, desktop.now_ms()),
        Request::FlashSetName { id, name } => flash::name_set(store, &id, &name),
        Request::FlashSetRemove { id } => flash::remove_set(store, &id, desktop.now_ms()),
        Request::FlashSetRestore { id } => flash::restore_set(store, &id),
        Request::FlashSetExam { id, day } => flash::examine(store, &id, day),
        Request::FlashLearn { id, level } => flash::learn(store, &id, level),
        Request::FlashUnlearn { ids } => flash::unlearn(store, &ids),
        Request::FlashStar { id, on } => flash::star(store, &id, on),
        Request::FlashMove { ids, set } => flash::move_to(store, &ids, set, desktop.now_ms()),
        Request::FlashAdd { board, cards, seen, draft, set } => flash::add(store, draft.then_some(board.as_deref()), cards, seen, set, desktop.now_ms()),
        Request::FlashGrade { id, grade, day } => flash::grade(store, &id, grade, day, desktop.now_ms()),
        Request::FlashPut { flash } => flash::put(store, flash),
        Request::FlashEdit { id, front, back } => flash::rewrite(store, &id, &front, &back),
        Request::FlashRemove { id } => flash::remove(store, &id),
        Request::FlashDraft { board } => flash::draft(store, board.as_deref()),
        Request::FlashDraftDrop { board } => flash::drop_draft(store, board.as_deref()),
        Request::ShelfList { folder, offset } => shelf::list(store, &closed, folder.as_deref(), offset),
        Request::ShelfFind { query } => shelf::find(store, &closed, &query),
        Request::ShelfAdd { folder, group, links } => shelf::add(store, &folder, group, links, desktop.now_ms()),
        Request::ShelfEdit { id, title, url } => shelf::edit(store, &id, &title, url.as_deref()),
        Request::ShelfTurn { id } => shelf::turn(store, &id),
        Request::ShelfOrder { folder, places } => shelf::order(store, &folder, places),
        Request::ShelfRemove { ids } => shelf::remove(store, &ids),
        Request::ShelfMove { ids, to } => shelf::shift(store, &ids, &to),
        Request::ShelfRestore { ids } => shelf::restore(store, &ids),
        Request::ShelfGroupAdd { folder, name } => shelf::add_group(store, &folder, &name),
        Request::ShelfGroupEdit { id, name, folded } => shelf::edit_group(store, &id, &name, folded),
        Request::ShelfGroupOrder { folder, ids } => shelf::order_groups(store, &folder, &ids),
        Request::ShelfGroupRemove { id } => shelf::remove_group(store, &id),
        Request::ShelfOpen { id } => shelf::open(store, &id, desktop),
        Request::ObsidianList {} => Ok(json!({ "vaults": desktop.vaults()? })),
        Request::ObsidianAdd { folder, vault } => shelf::add_vault(store, &folder, &vault, desktop),
        Request::EventList { offset } => events::list(store, offset),
        Request::EventChange { save, remove } => events::change(store, save, remove, desktop.now_ms()),
        Request::StatList { offset } => stats::list(store, offset),
        Request::StatBooks {} => stats::books(store),
        Request::StatKeep { days } => stats::keep(store, days),
        Request::StatLearn { day, right } => stats::learned(store, &day, right),
        Request::StatClear { from, until, what } => stats::clear(store, from.as_deref(), until.as_deref(), what),
        Request::ReplayList { offset } => replay::list(store, offset),
        Request::ReplaySave { recording } => replay::save(store, recording, desktop.now_ms()),
        Request::ReplayRemove { id } => replay::remove(store, &id),
        Request::ReplayTurned { id, last } => replay::turned(store, &id, last),
        Request::ReplayRun { run } => replay::run(store, run),
        Request::ReplayShot { run } => replay::shot(store, &run),
        Request::ReplayBroken { but } => replay::broken(store, but.as_deref(), desktop.now_ms()),
        Request::TableList { site, offset } => tables::list(store, site.as_deref(), offset),
        Request::TableSites {} => tables::sites(store),
        Request::TableSave { setup } => tables::save(store, setup, desktop.now_ms()),
        Request::TableRemove { site, id } => tables::remove(store, &site, id.as_deref()),
        Request::ReshapeList { offset } => reshape::list(store, offset),
        Request::ReshapeAdd { rules } => reshape::add(store, rules, desktop.now_ms()),
        Request::ReshapeChange { id, rule } => reshape::change(store, &id, rule),
        Request::ReshapeTurn { id, on } => reshape::turn(store, &id, on),
        Request::ReshapeSeen { id, day, lost } => reshape::seen(store, &id, day, lost),
        Request::ReshapeRemove { ids } => reshape::remove(store, &ids),
        Request::ServerList {} => servers::list(store),
        Request::ServerAdd { servers } => servers::add(store, servers, desktop.now_ms()),
        Request::ServerRename { id, name } => servers::rename(store, &id, &name),
        Request::ServerRemove { id } => servers::remove(store, &id),
        Request::LockSet { id, on } => lock::set(store, &id, on, desktop),
        Request::LockOpen { id } => lock::open(store, &id, desktop),
        Request::LockShut {} => {
            store.opened.shut_all();
            Ok(Value::Null)
        }
        Request::LockState {} => lock::state(store, &closed),
        Request::LockKeep { id, tabs } => lock::keep(store, &id, tabs.iter().filter_map(kept_site).collect()),
        Request::LockTabs { id } => lock::take(store, &closed, &id),
        Request::RouteList {} => routes::list(store, &closed),
        Request::RouteSet { site, folder } => routes::set(store, &site, folder.as_deref()),
        Request::RouteFor { url } => routes::find(store, &closed, &url),
        Request::Export {} => match desktop.pick(Pick::ExportDir)? {
            None => Ok(json!({ "cancelled": true })),
            Some(dir) => export(store, &closed, &dir),
        },
    }
}

/// Makes files permanent that are new in a text, and lets those that left it wait a day.
fn keep_embeds(store: &Store, old: &str, new: &str) -> Result<()> {
    let files = |text| embeds(text).map(|e| e.file).collect::<HashSet<_>>();
    let (old, new) = (files(old), files(new));
    for file in new.difference(&old) {
        match files::keep(store, file) {
            // Text can come from anywhere, and may name a file that was never here.
            Ok(_) | Err(Error::NotFound) => {}
            Err(e) => return Err(e),
        }
    }
    for file in old.difference(&new) {
        files::linger(store, file);
    }
    Ok(())
}

/// Runs a change and then removes the files that nothing uses any more because of it.
fn drop_files_after(store: &Store, change: impl FnOnce() -> Result<Value>) -> Result<Value> {
    let before = store.media()?;
    let out = change()?;
    for file in before.difference(&store.media()?) {
        files::remove(store, file)?;
    }
    Ok(out)
}

/// Pictures must have been uploaded before. Their size is taken from the file, not from the page.
fn checked_look(store: &Store, mut look: Look) -> Result<Look> {
    let ok = match &look.avatar {
        Some(Avatar::Sign { name }) => {
            !name.is_empty() && name.len() <= 40 && name.bytes().all(|b| b.is_ascii_lowercase() || b"-".contains(&b))
        }
        // Families and flags are one sign made of many characters.
        Some(Avatar::Emoji { text }) => !text.trim().is_empty() && text.chars().count() <= 16,
        _ => true,
    };
    if !ok {
        return Err(Error::Invalid("not an avatar"));
    }
    for picture in look.pictures() {
        if !matches!(picture.mime.as_str(), "image/webp" | "image/png" | "image/jpeg") {
            return Err(Error::Invalid("not a picture"));
        }
        picture.bytes = files::keep(store, &picture.file)?;
        if picture.bytes == 0 || picture.bytes > MAX_PICTURE {
            return Err(Error::Invalid("the picture is too large"));
        }
    }
    Ok(look)
}

fn home(store: &Store, board: String, tasks: String, now: i64) -> Result<Value> {
    match store.get(HOME) {
        Ok(_) => {}
        Err(Error::NotFound) => {
            let order = store.boards()?.last().map_or(0, |b| b.order + 1);
            let board = Board { id: HOME.into(), name: board, color: Color::Yellow, order, folder: None };
            store.put(HOME, &Record::Board(board))?;
        }
        Err(e) => return Err(e),
    }
    let mut card = match get_card(store, HOME_TASKS) {
        Ok(card) if !card.trashed && card.folder.as_deref() == Some(HOME) => return Ok(json!(card)),
        // Thrown away or moved, it comes back with everything that is on it.
        Ok(card) => card,
        Err(Error::NotFound) => Card {
            id: HOME_TASKS.into(),
            rev: 1,
            folder: None,
            parent: None,
            label: String::new(),
            links: Vec::new(),
            title: tasks,
            body: String::new(),
            source: None,
            x: 0.0,
            y: 0.0,
            w: None,
            h: None,
            layer: 0,
            color: None,
            art: None,
            created: now,
            updated: now,
            trashed: false,
        },
        Err(e) => return Err(e),
    };
    (card.folder, card.parent, card.trashed) = (Some(HOME.into()), None, false);
    save_card(store, &card)
}

pub(crate) fn get_folder(store: &Store, id: &str) -> Result<Folder> {
    match store.get(id)? {
        Record::Folder(f) => Ok(f),
        _ => Err(Error::NotFound),
    }
}

fn check_board(store: &Store, id: Option<&str>) -> Result<()> {
    match id.map(|id| store.get(id)).transpose()? {
        None | Some(Record::Folder(_) | Record::Board(_)) => Ok(()),
        Some(_) => Err(Error::NotFound),
    }
}

fn arrange(store: &Store, places: Vec<Place>) -> Result<Value> {
    let mut cards: HashMap<String, Card> = store.cards()?.into_iter().map(|c| (c.id.clone(), c)).collect();
    let mut changed = Vec::new();
    let mut boards = HashSet::new();
    for place in places {
        if boards.insert(place.folder.clone()) {
            check_board(store, place.folder.as_deref())?;
        }
        let card = cards.get_mut(&place.id).ok_or(Error::NotFound)?;
        (card.x, card.y) = (finite(place.x)?, finite(place.y)?);
        (card.folder, card.parent) = (place.folder, place.parent);
        (card.color, card.trashed) = (place.color, place.trashed);
        (card.w, card.h, card.layer) = (length(place.w)?, length(place.h)?, place.layer);
        if let Some(label) = place.label {
            card.label = line(&label);
        }
        if let Some(links) = place.links {
            if links.len() > MAX_LINKS {
                return Err(Error::Invalid("too many lines"));
            }
            card.links = links.into_iter().map(|l| Link { label: line(&l.label), from: l.from }).collect();
        }
        if let Some(art) = place.art.map(checked_art).transpose()? {
            let file = |a: &Option<Art>| match a {
                Some(Art::Media { file, bytes, .. }) => Some((file.clone(), *bytes)),
                _ => None,
            };
            // A card and a picture stay what they are.
            let art = Some(art);
            if card.art.is_none() || file(&art) != file(&card.art) {
                return Err(Error::Invalid("not the same kind of thing"));
            }
            card.art = art;
        }
        changed.push(place.id);
    }
    for id in &changed {
        // A branch holds only inside one board, and never leads back to itself.
        let own = &cards[id];
        if own.parent.as_ref().is_some_and(|p| cards.get(p).is_none_or(|p| p.folder != own.folder)) {
            cards.entry(id.clone()).and_modify(|c| c.parent = None);
        }
        // So do the other lines. Two cards have one line in the same direction at most.
        let own = &cards[id];
        let mut from: HashSet<&str> = own.parent.as_deref().into_iter().chain([id.as_str()]).collect();
        let links: Vec<Link> = own.links.iter().filter(|l| cards.get(&l.from).is_some_and(|c| c.folder == own.folder) && from.insert(&l.from)).cloned().collect();
        if links.len() != own.links.len() {
            cards.entry(id.clone()).and_modify(|c| c.links = links);
        }
        let mut seen = HashSet::new();
        let mut at = Some(id);
        while let Some(card) = at.and_then(|id| cards.get(id)) {
            if !seen.insert(&card.id) {
                return Err(Error::Invalid("a card cannot branch from itself"));
            }
            at = card.parent.as_ref();
        }
    }
    for id in &changed {
        save_card(store, &cards[id])?;
    }
    Ok(Value::Null)
}

/// Words on a line stay on one line of text.
fn line(label: &str) -> String {
    clip(&label.split_whitespace().collect::<Vec<_>>().join(" "), MAX_LABEL)
}

fn length(value: Option<f64>) -> Result<Option<f64>> {
    match value {
        Some(v) if !(0.0..=100_000.0).contains(&v) => Err(Error::Invalid("not a size")),
        other => Ok(other),
    }
}

fn checked_art(mut art: Art) -> Result<Art> {
    let sane = |v: f64, max: f64| v > 0.0 && v <= max;
    let ok = match &mut art {
        Art::Path { points, style, .. } => {
            let whole = points.len() >= 4 && points.len() <= MAX_POINTS && points.len() % 2 == 0;
            for p in points.iter_mut() {
                // Tenths of a pixel are enough and keep long strokes short.
                *p = (finite(*p)? * 10.0).round() / 10.0;
            }
            whole && sane(style.width, 200.0)
        }
        Art::Rect { style } | Art::Ellipse { style } => sane(style.width, 200.0),
        Art::Text { size, .. } => sane(*size, 1_000.0),
        Art::Media { name, mime, .. } => {
            *name = clip(name.trim(), MAX_NAME);
            mime.len() <= 100 && mime.bytes().all(|b| b.is_ascii_alphanumeric() || b"/+-.".contains(&b))
        }
    };
    if ok { Ok(art) } else { Err(Error::Invalid("not a drawing")) }
}

fn get_card(store: &Store, id: &str) -> Result<Card> {
    match store.get(id)? {
        Record::Card(c) => Ok(c),
        _ => Err(Error::NotFound),
    }
}

pub(crate) fn save_folder(store: &Store, folder: &Folder) -> Result<Value> {
    store.put(&folder.id, &Record::Folder(folder.clone()))?;
    Ok(json!(folder))
}

fn save_card(store: &Store, card: &Card) -> Result<Value> {
    store.put(&card.id, &Record::Card(card.clone()))?;
    Ok(json!(card))
}

fn edit_folder(store: &Store, id: &str, f: impl FnOnce(&mut Folder) -> Result<()>) -> Result<Value> {
    store.write(|s| {
        let mut folder = get_folder(s, id)?;
        f(&mut folder)?;
        save_folder(s, &folder)
    })
}

fn edit_card(store: &Store, id: &str, f: impl FnOnce(&mut Card) -> Result<()>) -> Result<Value> {
    store.write(|s| {
        let mut card = get_card(s, id)?;
        f(&mut card)?;
        save_card(s, &card)
    })
}

/// A site as it is stored, or nothing if its address is not one of the web.
fn kept_site(site: &Site) -> Option<Site> {
    let url = web_url(&site.url).ok()?;
    Some(Site { title: title_or(&site.title, url.host_str().unwrap_or_default()), url: url.into() })
}

fn add_item(store: &Store, folder: &str, title: String, target: Target) -> Result<Value> {
    edit_folder(store, folder, |f| put_item(f, title, target))
}

/// Takes items out, each with the place that it had at that moment.
fn take_items(folder: &mut Folder, ids: &[String]) -> Vec<Removed> {
    let mut out = Vec::new();
    while let Some(at) = folder.items.iter().position(|i| ids.contains(&i.id)) {
        out.push(Removed { folder: folder.id.clone(), at, item: folder.items.remove(at) });
    }
    out
}

fn keep_removed(store: &Store, more: Vec<Removed>) {
    let mut kept = store.removed.borrow_mut();
    kept.extend(more);
    let extra = kept.len().saturating_sub(MAX_REMOVED);
    kept.drain(..extra);
}

fn remove_items(store: &Store, folder: &str, ids: &[String]) -> Result<Value> {
    let mut taken = Vec::new();
    let out = edit_folder(store, folder, |f| {
        taken = take_items(f, ids);
        Ok(())
    })?;
    keep_removed(store, taken);
    Ok(out)
}

fn put_item(folder: &mut Folder, title: String, target: Target) -> Result<()> {
    if folder.items.iter().any(|i| i.target == target) {
        return Ok(());
    }
    insert_item(folder, usize::MAX, Item { id: new_id()?, title, target })
}

fn insert_item(folder: &mut Folder, at: usize, item: Item) -> Result<()> {
    if folder.items.len() >= MAX_ITEMS {
        return Err(Error::Invalid("the folder is full"));
    }
    folder.items.insert(at.min(folder.items.len()), item);
    if serde_json::to_string(folder)?.len() > MAX_FOLDER_BYTES {
        return Err(Error::Invalid("the folder is full"));
    }
    Ok(())
}

fn pick_item(store: &Store, desktop: &dyn Desktop, folder: &str, what: Pick) -> Result<Value> {
    let current = get_folder(store, folder)?;
    let Some(path) = desktop.pick(what)? else {
        return Ok(json!(current));
    };
    let title = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(Error::Invalid("unsupported file name"))?;
    let title = [".app", ".desktop", ".lnk", ".exe"].iter().filter(|_| what == Pick::App).find_map(|end| title.strip_suffix(end)).unwrap_or(title).to_owned();
    let path = path.to_str().ok_or(Error::Invalid("unsupported file name"))?.to_owned();
    let target = match what {
        Pick::App => Target::App { path },
        _ => Target::File { path },
    };
    add_item(store, folder, title, target)
}

/// One reply's worth of a list, and the offset to ask for next.
pub(crate) fn page<T: Serialize>(name: &str, all: &[T], offset: usize) -> Result<Value> {
    let mut out = Vec::new();
    let mut size = 0;
    for entry in all.iter().skip(offset) {
        let value = json!(entry);
        size += value.to_string().len();
        if size > PAGE_BYTES && !out.is_empty() {
            break;
        }
        out.push(value);
    }
    let end = offset + out.len();
    Ok(json!({ name: out, "next": (end < all.len()).then_some(end) }))
}

fn export(store: &Store, closed: &Closed, dir: &Path) -> Result<Value> {
    let mut names: HashMap<String, String> = store.folders()?.into_iter().map(|f| (f.id, f.name)).collect();
    for board in store.boards()? {
        let name = match board.folder.and_then(|f| names.get(&f)) {
            Some(folder) => format!("{folder} / {}", board.name),
            None => board.name,
        };
        names.insert(board.id, name);
    }
    let cards: Vec<Card> = store.cards()?.into_iter().filter(|c| !c.trashed && !closed.board(c.folder.as_deref())).collect();
    let flashes = flash::csv(store, closed)?;
    if cards.is_empty() && flashes.is_empty() {
        return Ok(json!({ "count": 0 }));
    }
    // Every export gets a folder of its own, so it never meets files from an earlier one.
    let dir = free_names("fnq export")
        .map(|name| dir.join(name))
        .find_map(|dir| match std::fs::create_dir(&dir) {
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => None,
            made => Some(made.map(|()| dir)),
        })
        .unwrap_or(Err(std::io::ErrorKind::AlreadyExists.into()))
        .map_err(|e| Error::Desktop(e.to_string()))?;
    let create = |name: &str, id: &str, ending: &str| {
        let name: String =
            name.chars().map(|c| if c.is_alphanumeric() || " -_".contains(c) { c } else { '_' }).take(60).collect();
        let name = format!("{} {}{ending}", name.trim(), &id[..id.len().min(8)]);
        let file = std::fs::File::create_new(dir.join(&name)).map_err(|e| Error::Desktop(e.to_string()))?;
        Ok::<_, Error>((name, file))
    };
    let write = |file: &mut std::fs::File, bytes: &[u8]| {
        std::io::Write::write_all(file, bytes).map_err(|e| Error::Desktop(e.to_string()))
    };
    // Writes one stored file under its own name, and tells which name it got.
    let copy = |name: &str, id: &str, own: &str, bytes: u64| {
        let (stem, ending) = match name.rsplit_once('.') {
            Some((stem, end)) if !stem.is_empty() && end.len() <= 10 && end.chars().all(char::is_alphanumeric) => (stem, format!(".{end}")),
            _ => (name, String::new()),
        };
        let (path, mut file) = create(&title_or(stem, "file"), own, &ending)?;
        for part in 0..bytes.div_ceil(files::PART as u64) {
            write(&mut file, &files::get(store, id, part)?)?;
        }
        Ok::<_, Error>(path)
    };
    let mut count = 0;
    for (i, (name, table)) in flashes.into_iter().enumerate() {
        // The number keeps names apart that look the same in a file name.
        let number = if name.is_empty() { String::new() } else { (i + 1).to_string() };
        write(&mut create(format!("flashcards {name}").trim(), &number, ".csv")?.1, &table)?;
        count += 1;
    }
    let titles: HashMap<String, String> = cards.iter().map(|c| (c.id.clone(), title_or(&c.title, "card"))).collect();
    let mut inside: HashMap<String, String> = HashMap::new(); // files of the texts, and their names here
    let mut drawings: HashMap<Option<String>, Vec<Card>> = HashMap::new();
    for card in cards {
        match &card.art {
            None => {}
            Some(Art::Media { file: id, name, bytes, .. }) => {
                copy(name, id, &card.id, *bytes)?;
                count += 1;
                continue;
            }
            Some(_) => {
                drawings.entry(card.folder.clone()).or_default().push(card);
                continue;
            }
        }
        let mut text = format!("# {}\n\n", card.title);
        if let Some(name) = card.folder.as_ref().and_then(|id| names.get(id)) {
            text += &format!("Board: {name}\n\n");
        }
        if let Some(from) = card.parent.as_ref().and_then(|id| titles.get(id)).filter(|_| !card.label.is_empty()) {
            text += &format!("{from} → {}\n\n", card.label);
        }
        for link in &card.links {
            if let Some(from) = titles.get(&link.from) {
                text += format!("{from} → {}", link.label).trim_end();
                text += "\n\n";
            }
        }
        if let Some(s) = &card.source {
            let quote = s.quote.replace('\n', "\n> ");
            text += &format!("> {quote}\n\n[{}]({})\n\n", s.title, s.url);
        }
        let mut body = card.body.clone();
        for e in embeds(&card.body) {
            if !inside.contains_key(e.file) {
                match files::size(store, e.file) {
                    Ok(bytes) => inside.insert(e.file.to_owned(), copy(e.name, e.file, e.file, bytes)?),
                    Err(Error::NotFound) => continue, // the text only names a file, as one from elsewhere may
                    Err(e) => return Err(e),
                };
                count += 1;
            }
            // Next to the text, so that any other program for Markdown shows it too.
            if let Some(path) = inside.get(e.file) {
                body = body.replace(e.mark, &format!("![{}](<{path}>)", e.name));
            }
        }
        text += &body;
        write(&mut create(&title_or(&card.title, "card"), &card.id, ".md")?.1, text.as_bytes())?;
        count += 1;
    }
    // Everything drawn on one board becomes one picture.
    for (board, cards) in drawings {
        let id = board.unwrap_or_else(|| "shared".into());
        let name = names.get(&id).map_or("drawing", String::as_str);
        write(&mut create(name, &id, ".svg")?.1, picture::svg(&cards).as_bytes())?;
        count += 1;
    }
    Ok(json!({ "count": count }))
}

pub(crate) fn web_url(text: &str) -> Result<Url> {
    if text.len() > MAX_URL {
        return Err(Error::Invalid("the address is too long"));
    }
    let url = Url::parse(text.trim()).map_err(|_| Error::Invalid("not a web address"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(Error::Invalid("only http and https addresses can be saved"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(Error::Invalid("the address contains a login"));
    }
    Ok(url)
}

fn checked_source(s: Source) -> Result<Source> {
    Ok(Source {
        url: if books::is_link(&s.url) || media::is_link(&s.url) { s.url } else { web_url(&s.url)?.into() },
        title: clip(s.title.trim(), MAX_NAME),
        quote: long(s.quote)?,
    })
}

pub(crate) fn short(text: &str) -> Result<String> {
    let text = text.trim();
    if text.is_empty() {
        return Err(Error::Invalid("the text is empty"));
    }
    Ok(clip(text, MAX_NAME))
}

/// Measured as JSON, because escaping can make a message many times longer.
fn long(text: String) -> Result<String> {
    if serde_json::to_string(&text)?.len() > MAX_BODY {
        return Err(Error::Invalid("the text is too long"));
    }
    Ok(text)
}

pub(crate) fn title_or(title: &str, fallback: &str) -> String {
    let title = title.trim();
    clip(if title.is_empty() { fallback } else { title }, MAX_NAME)
}

pub(crate) fn clip(text: &str, chars: usize) -> String {
    text.chars().take(chars).collect()
}

fn finite(n: f64) -> Result<f64> {
    if n.is_finite() { Ok(n.clamp(-1e6, 1e6)) } else { Err(Error::Invalid("bad position")) }
}
