//! One gate in front of every request: nothing about a shut folder gets through it.
//! Lists let the request pass and leave the shut things out themselves.

use super::{Request, get_card};
use crate::flash::Home;
use crate::lock::Closed;
use crate::store::Store;
use crate::{Error, Result, flash, routes, shelf};

/// What a request is about.
struct Gate<'a> {
    store: &'a Store,
    closed: &'a Closed,
}

impl Gate<'_> {
    fn folder(&self, id: Option<&str>) -> Result<()> {
        if id.is_some_and(|id| self.closed.folder(id)) { Err(Error::Shut) } else { Ok(()) }
    }

    fn board(&self, id: Option<&str>) -> Result<()> {
        if self.closed.board(id) { Err(Error::Shut) } else { Ok(()) }
    }

    /// A card that is not there is for the request itself to say.
    fn card(&self, id: Option<&str>) -> Result<()> {
        match id.map(|id| get_card(self.store, id)) {
            Some(Ok(card)) => self.board(card.folder.as_deref()),
            None | Some(Err(Error::NotFound)) => Ok(()),
            Some(Err(e)) => Err(e),
        }
    }

    fn entry(&self, id: &str) -> Result<()> {
        self.folder(shelf::folder_of(self.store, id)?.as_deref())
    }

    /// Flashcards as they are kept, whatever the request says about them.
    fn flashes(&self, ids: &[String]) -> Result<()> {
        let shut = flash::Shut::read(self.store, self.closed)?;
        if ids.iter().any(|id| shut.flashes.contains(id)) { Err(Error::Shut) } else { Ok(()) }
    }

    /// A set goes with all its flashcards, also those that are not shown now.
    fn whole_set(&self, id: &str) -> Result<()> {
        self.set(&Home::Id(id.to_owned()))?;
        if flash::Shut::read(self.store, self.closed)?.holed.contains(id) { Err(Error::Shut) } else { Ok(()) }
    }

    fn set(&self, set: &Home) -> Result<()> {
        self.board(flash::board_of(self.store, set)?.as_deref())
    }
}

/// Every kind of request is named, so that a new one cannot slip past unnoticed.
pub(super) fn check(store: &Store, closed: &Closed, request: &Request) -> Result<()> {
    use Request as R;
    let gate = Gate { store, closed };
    match request {
        R::FolderCreate { parent, .. } => gate.folder(parent.as_deref()),
        R::FolderMove { id, parent } => gate.folder(Some(id)).and(gate.folder(parent.as_deref())),
        R::FolderUpdate { id, .. } | R::FolderLook { id, .. } | R::FolderDelete { id } => gate.folder(Some(id)),
        R::ItemAddSite { folder, .. }
        | R::ItemAddSites { folder, .. }
        | R::ItemAddWindow { folder, .. }
        | R::ItemAddSearch { folder, .. }
        | R::ItemPickApp { folder }
        | R::ItemPickFile { folder }
        | R::ItemAddBook { folder, .. }
        | R::ItemAddMedia { folder, .. }
        | R::ItemRename { folder, .. }
        | R::ItemReorder { folder, .. }
        | R::ItemRemove { folder, .. }
        | R::ItemsRemove { folder, .. }
        | R::ItemsRestore { folder, .. }
        | R::ItemOpen { folder, .. }
        | R::ShelfAdd { folder, .. }
        | R::ShelfOrder { folder, .. }
        | R::ShelfGroupAdd { folder, .. }
        | R::ShelfGroupOrder { folder, .. }
        | R::ObsidianAdd { folder, .. } => gate.folder(Some(folder)),
        R::ItemsMove { from, to, .. } => gate.folder(Some(from)).and(gate.folder(Some(to))),
        R::ShelfList { folder, .. } => gate.folder(folder.as_deref()),
        R::RouteSet { site, folder } => gate.folder(folder.as_deref()).and_then(|()| gate.folder(routes::holder(store, site)?.as_deref())),

        R::BoardCreate { folder, .. } => gate.folder(folder.as_deref()),
        R::BoardUpdate { id, .. } | R::BoardDelete { id } => gate.board(Some(id)),
        R::BoardMove { id, folder } => gate.board(Some(id)).and(gate.folder(folder.as_deref())),
        R::CardList { folder, trashed, .. } => if *trashed { Ok(()) } else { gate.board(folder.as_deref()) },
        R::CardCreate { folder, parent, .. } => gate.board(folder.as_deref()).and_then(|()| gate.card(parent.as_deref())),
        R::CardSave { id, .. } | R::CardTrash { id } | R::CardRestore { id } => gate.card(Some(id)),
        R::CardArrange { cards } => cards.iter().try_for_each(|place| {
            gate.board(place.folder.as_deref())?;
            gate.card(Some(&place.id))
        }),
        R::CardErase { ids } => ids.iter().try_for_each(|id| gate.card(Some(id))),

        R::ShelfEdit { id, .. } | R::ShelfTurn { id } | R::ShelfOpen { id } | R::ShelfGroupEdit { id, .. } | R::ShelfGroupRemove { id } => gate.entry(id),
        R::ShelfRemove { ids } | R::ShelfRestore { ids } => ids.iter().try_for_each(|id| gate.entry(id)),
        R::ShelfMove { ids, to } => gate.folder(Some(to)).and_then(|()| ids.iter().try_for_each(|id| gate.entry(id))),

        R::FlashAdd { board, cards, set, .. } => {
            gate.board(board.as_deref())?;
            set.as_ref().map_or(Ok(()), |set| gate.set(set))?;
            cards.iter().try_for_each(|c| gate.card(c.card.as_deref()))
        }
        R::FlashDraft { board } | R::FlashDraftDrop { board } => gate.board(board.as_deref()),
        R::FlashGrade { id, .. } | R::FlashEdit { id, .. } | R::FlashRemove { id } | R::FlashLearn { id, .. } | R::FlashStar { id, .. } => gate.flashes(std::slice::from_ref(id)),
        R::FlashUnlearn { ids } => gate.flashes(ids),
        R::FlashMove { ids, set } => gate.set(set).and_then(|()| gate.flashes(ids)),
        R::FlashPut { flash } => {
            gate.flashes(std::slice::from_ref(&flash.id))?;
            gate.card(flash.card.as_deref())?;
            flash.set.as_ref().map_or(Ok(()), |set| gate.set(&Home::Id(set.clone())))
        }
        R::FlashSetRemove { id } => gate.whole_set(id),
        R::FlashSetName { id, .. } | R::FlashSetRestore { id } | R::FlashSetExam { id, .. } => gate.set(&Home::Id(id.clone())),

        // Lists that leave the shut things out by themselves.
        R::FolderList { .. }
        | R::FolderReorder { .. }
        | R::BoardList {}
        | R::Search { .. }
        | R::ShelfFind { .. }
        | R::RouteList {}
        | R::RouteFor { .. }
        | R::FlashList { .. }
        | R::FlashDue { .. }
        | R::FlashSets { .. }
        | R::Export {}
        // The lock has rules of its own.
        | R::LockSet { .. }
        | R::LockOpen { .. }
        | R::LockShut {}
        | R::LockState {}
        | R::LockKeep { .. }
        | R::LockTabs { .. }
        // Nothing of these belongs to a folder.
        | R::Ping {}
        | R::Home { .. }
        | R::FileBegin {}
        | R::FilePut { .. }
        | R::FileGet { .. }
        | R::ArchiveAdd { .. }
        | R::ArchiveList { .. }
        | R::ArchiveRemove { .. }
        | R::BookList { .. }
        | R::BookGet { .. }
        | R::BookCover { .. }
        | R::BookPart { .. }
        | R::BookPicture { .. }
        | R::BookPlace { .. }
        | R::BookEdit { .. }
        | R::BookMark { .. }
        | R::BookUnmark { .. }
        | R::BookFind { .. }
        | R::BookRemove { .. }
        | R::MediaList { .. }
        | R::MediaGet { .. }
        | R::MediaCover { .. }
        | R::MediaSave { .. }
        | R::MediaRename { .. }
        | R::MediaMark { .. }
        | R::MediaUnmark { .. }
        | R::MediaForget { .. }
        | R::MediaPlaylists { .. }
        | R::MediaPlaylistSave { .. }
        | R::MediaPlaylistRemove { .. }
        | R::FlashSeen {}
        | R::FlashSetAdd { .. }
        | R::ObsidianList {}
        | R::EventList { .. }
        | R::EventChange { .. }
        | R::StatList { .. }
        | R::StatBooks {}
        | R::StatKeep { .. }
        | R::StatLearn { .. }
        | R::StatClear { .. }
        | R::ReplayList { .. }
        | R::ReplaySave { .. }
        | R::ReplayRemove { .. }
        | R::ReplayTurned { .. }
        | R::ReplayRun { .. }
        | R::ReplayShot { .. }
        | R::ReplayBroken { .. }
        | R::TableList { .. }
        | R::TableSites {}
        | R::TableSave { .. }
        | R::TableRemove { .. }
        | R::ReshapeList { .. }
        | R::ReshapeAdd { .. }
        | R::ReshapeChange { .. }
        | R::ReshapeTurn { .. }
        | R::ReshapeSeen { .. }
        | R::ReshapeRemove { .. }
        | R::ServerList {}
        | R::ServerAdd { .. }
        | R::ServerRename { .. }
        | R::ServerRemove { .. } => Ok(()),
    }
}
