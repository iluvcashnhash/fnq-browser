//! The exchange itself. The two sides speak in turns, and the computer does the joining:
//!
//! ```text
//! phone                                computer
//! Name (only with a code)          ->
//!                                  <-  Name
//! Hello: what it knows and agreed  ->
//!                                  <-  Hello
//! State: all its rows              ->
//!                                      joins, and asks the person before large removals
//!                                  <-  Plan: what the phone has to change, or Stop
//! Accept, or Strange rows          ->      (after Strange comes another Plan)
//! the files that the computer lacks ->
//!                                  <-  the files that the phone lacks
//! Ready                            ->
//!                                      writes
//!                                  <-  Done
//! writes
//! Bye                              ->
//! ```
//!
//! Until `Ready` nothing has changed anywhere. If the connection breaks after the computer has written and before
//! the phone has, the computer still has the state that the phone had sent. Both go on from that one next time.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::io::{Read, Write};

use fnq_core::rows::{self, ITEM, Place, Row, Table, sound};
use fnq_core::store::Store;
use fnq_core::{files, new_id};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::channel::{Channel, Door, Secret};
use crate::code::Code;
use crate::error::{Error, Result};
use crate::join::{How, Joined, Loss, Spare, complete, join, loss};
use crate::ledger::{AGREED, KEPT, Kept, Ledger, Mark, ORIGIN, Origin, PEER, Past, Peer, SENT, add_copy, change, copies, id_of, write};
use crate::state::{Key, State};

/// Both sides must speak the same one.
const VERSION: u32 = 1;
/// How long a code is good for.
pub const CODE_MS: i64 = 5 * 60 * 1000;
/// Read into memory, small numbers take many times their room.
const MAX_STATE: usize = 64 * 1024 * 1024;
const MAX_WORD: usize = 4 * 1024 * 1024;
/// How many states a phone remembers to have sent. Only the last one that has arrived counts.
const MAX_OFFERS: usize = 1000;

#[derive(Serialize, Deserialize)]
enum Say {
    Name(String),
    Hello(Hello),
    State { offer: String, rows: Vec<Row>, strange: Vec<(Place, String)>, origin: Option<Origin> },
    Plan(Plan),
    /// Rows that the phone cannot read.
    Strange(Vec<Key>),
    /// The files that the phone needs, and how many parts of each it has.
    Accept(Vec<(String, u64)>),
    /// How many parts the next file has, or that it is not there.
    File(Option<u64>),
    Ready,
    Done,
    Bye,
    /// The person at the computer does not want it.
    Stop,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Hello {
    version: u32,
    /// The fields that this fnq keeps when it writes a row again.
    fields: Vec<(Table, Vec<String>)>,
    item: Vec<String>,
    /// From here on only the phone says something.
    agreed: Option<String>,
    offers: Vec<String>,
    forget: Vec<Key>,
}

#[derive(Serialize, Deserialize)]
struct Plan {
    /// The name of this exchange.
    id: String,
    put: Vec<Row>,
    gone: Vec<Key>,
    /// Rows that stay as they are on each side.
    held: BTreeSet<Key>,
    /// The sum of what both sides will have.
    sum: String,
    kept_both: usize,
    /// The files that the computer needs, as in [`Say::Accept`].
    want: Vec<(String, u64)>,
}

/// What the person at the computer is asked before an exchange removes much.
#[derive(Debug, Clone, PartialEq)]
pub struct Question {
    /// The name of the phone.
    pub name: String,
    pub here: Loss,
    pub there: Loss,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answer {
    Remove,
    /// Nothing gets removed, and what is missing on one side comes back to it. Everything else is exchanged.
    Keep,
    /// No exchange at all.
    Stop,
}

/// What an exchange has done to this device.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Report {
    pub peer: String,
    pub name: String,
    /// Things: rows, and what lies in folders.
    pub added: usize,
    pub changed: usize,
    pub removed: usize,
    /// Cards of which there are two now, because both sides had changed the same lines.
    pub kept_both: usize,
    /// Things that one side does not know, so they stayed as they were on each.
    pub left_alone: usize,
    /// Files that the other side should have had and did not.
    pub missing_files: usize,
    /// False if the phone has not said that it has written the result as well. The next exchange makes up for it.
    pub finished: bool,
}

/// One side of a pair of devices.
pub struct Link {
    name: String,
    role: Role,
}

enum Role {
    /// Its secret is good until some time, and for one phone.
    Computer(Option<(Secret, i64)>),
    Phone(Peer, Option<Try>),
}

/// The phone has read a code, and has not heard yet that the computer knows it.
struct Try {
    secret: Secret,
    /// The computer may have heard the name of the phone and let the code go. Then it knows the phone already,
    /// and from now on every other try goes without the code.
    told: bool,
    known: bool,
}

fn clean(name: &str) -> String {
    name.chars().filter(|c| !c.is_control()).take(60).collect::<String>().trim().to_owned()
}

impl Link {
    /// The computer lets a new phone in. Answers the text for the picture on the screen. A new invitation ends the last one.
    pub fn invite(store: &Store, name: &str, addresses: Vec<String>, now: i64) -> Result<(Self, String)> {
        let (_, key) = Ledger::open(store)?.own()?;
        // A secret is made like a private key: 32 random bytes.
        let (secret, _) = crate::channel::keys()?;
        let code = Code { key, secret, name: clean(name), addresses };
        let text = code.text()?;
        Ok((Link { name: code.name, role: Role::Computer(Some((code.secret, now + CODE_MS))) }, text))
    }

    /// The computer waits for phones that were paired before.
    pub fn listen(name: &str) -> Self {
        Link { name: clean(name), role: Role::Computer(None) }
    }

    /// The phone has read a code. `name` is what the computer will call the phone.
    pub fn accept(store: &Store, code: &str, name: &str, now: i64) -> Result<Self> {
        let code = Code::read(code)?;
        let ledger = Ledger::open(store)?;
        if ledger.own()?.1 == code.key {
            return Err(Error::OtherComputer);
        }
        let id = id_of(&code.key);
        let seen = ledger.get::<Peer>(PEER, &id)?.map_or(0, |p| p.seen);
        let peer = Peer { id, name: clean(&code.name), key: code.key, paired: now, seen, addresses: code.addresses };
        Ok(Link { name: clean(name), role: Role::Phone(peer, Some(Try { secret: code.secret, told: false, known: false })) })
    }

    /// The phone knows this computer already. `peer` is an id from [`peers`].
    pub fn known(store: &Store, peer: &str) -> Result<Self> {
        let peer = Ledger::open(store)?.get::<Peer>(PEER, peer)?.ok_or(fnq_core::Error::NotFound)?;
        Ok(Link { name: String::new(), role: Role::Phone(peer, None) })
    }

    /// Where the phone finds its computer, the best place first.
    pub fn addresses(&self) -> &[String] {
        match &self.role {
            Role::Phone(peer, _) => &peer.addresses,
            Role::Computer(_) => &[],
        }
    }

    /// The computer answers one connection. Whoever is neither known nor has a valid code hears nothing.
    pub fn serve(&mut self, stream: impl Read + Write, store: &Store, now: i64, ask: impl FnMut(&Question) -> Answer) -> Result<Report> {
        let Role::Computer(invitation) = &mut self.role else { return Err(Error::Rules("a phone does not listen")) };
        invitation.take_if(|(_, until)| !(*until - CODE_MS..*until).contains(&now));
        let ledger = Ledger::open(store)?;
        let (own, _) = ledger.own()?;
        let known = ledger.peers()?.iter().map(|p| p.key).collect();
        let (channel, by_code) = Channel::open(stream, &Door { own: &own, secret: invitation.as_ref().map(|i| i.0.clone()), known })?;
        let mut talk = Talk { channel };
        let id = id_of(&talk.channel.them);
        let peer = if by_code {
            let Say::Name(name) = talk.hear(MAX_WORD)? else { return Err(WRONG_TURN) };
            let seen = ledger.get::<Peer>(PEER, &id)?.map_or(0, |p| p.seen);
            let peer = Peer { id, name: clean(&name), key: talk.channel.them, paired: now, seen, addresses: Vec::new() };
            ledger.put(PEER, &peer.id, &peer)?;
            *invitation = None;
            talk.say(&Say::Name(self.name.clone()))?;
            peer
        } else {
            ledger.get::<Peer>(PEER, &id)?.ok_or(Error::Stranger)?
        };
        Turn { store, ledger, peer, now }.serve(&mut talk, ask)
    }

    /// The phone exchanges with its computer over a connection that it has made. After an error it can be called
    /// again with a new connection. While a code is being used, that is worth doing twice.
    pub fn exchange(&mut self, stream: impl Read + Write, store: &Store, now: i64) -> Result<Report> {
        let Role::Phone(peer, pairing) = &mut self.role else { return Err(Error::Rules("a computer does not call")) };
        let ledger = Ledger::open(store)?;
        let (own, _) = ledger.own()?;
        if let Some(open) = pairing {
            open.known = open.told && !open.known;
        }
        let mut talk = match pairing {
            Some(open) if !open.known => Talk { channel: Channel::pair(stream, &own, &open.secret, &peer.key)? },
            _ => {
                let channel = Channel::meet(stream, &own, &peer.key)?;
                *pairing = None;
                Talk { channel }
            }
        };
        if let Some(open) = pairing {
            // Before the computer lets the code go, so that no broken connection leaves a phone outside.
            ledger.put(PEER, &peer.id, peer)?;
            open.told = true;
            talk.say(&Say::Name(self.name.clone()))?;
            let Say::Name(name) = talk.hear(MAX_WORD)? else { return Err(WRONG_TURN) };
            *pairing = None;
            peer.name = clean(&name);
        }
        let mut turn = Turn { store, ledger, peer: peer.clone(), now };
        let report = turn.exchange(&mut talk)?;
        *peer = turn.peer;
        Ok(report)
    }
}

const WRONG_TURN: Error = Error::Rules("this is not what comes now");

/* ---------- talking ---------- */

struct Talk<S> {
    channel: Channel<S>,
}

impl<S: Read + Write> Talk<S> {
    fn say(&mut self, what: &Say) -> Result<()> {
        self.channel.send(&zeroize::Zeroizing::new(serde_json::to_vec(what)?))
    }

    fn hear(&mut self, most: usize) -> Result<Say> {
        serde_json::from_slice(&self.channel.receive(most)?).map_err(|_| Error::Rules("a message that nobody can read"))
    }

    /// Sends the files that the other side has asked for. It gets only those that belong to what is exchanged.
    fn send_files(&mut self, store: &Store, want: &[(String, u64)], allowed: &HashSet<String>) -> Result<()> {
        if !want.iter().all(|(id, _)| allowed.contains(id)) {
            return Err(Error::Rules("a file that does not belong to this"));
        }
        for (id, have) in want {
            let parts = files::size(store, id).ok().map(|size| size.div_ceil(files::PART as u64));
            self.say(&Say::File(parts))?;
            for part in *have..parts.unwrap_or_default() {
                self.channel.send(&files::get(store, id, part)?)?;
            }
        }
        Ok(())
    }

    /// Receives them, and answers how many were not there.
    fn receive_files(&mut self, store: &Store, want: &[(String, u64)]) -> Result<usize> {
        let mut missing = 0;
        for (id, have) in want {
            let Say::File(parts) = self.hear(MAX_WORD)? else { return Err(WRONG_TURN) };
            let Some(parts) = parts else {
                missing += 1;
                continue;
            };
            if parts > files::MAX_PARTS {
                return Err(Error::Rules("a file is too large"));
            }
            for part in *have..parts {
                files::put(store, id, part, &self.channel.receive(files::PART)?)?;
            }
            files::keep(store, id)?;
        }
        Ok(missing)
    }
}

/* ---------- one exchange ---------- */

fn named(state: &State) -> HashSet<String> {
    state.rows().iter().flat_map(rows::files_of).collect()
}

/// The files of a state that are not here, with the number of parts that an earlier try has left.
fn wanted(store: &Store, state: &State) -> Result<Vec<(String, u64)>> {
    let mut ids: Vec<String> = named(state).into_iter().filter(|id| !rows::has_file(store, id)).collect();
    ids.sort();
    let mut out = Vec::new();
    for id in ids {
        match rows::begin_file(store, &id) {
            Ok(parts) => out.push((id, parts)),
            // A text can name a file that cannot exist.
            Err(fnq_core::Error::NotFound) => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(out)
}

/// Ids that are taken by something which is not exchanged.
fn taken<'s>(strange: impl IntoIterator<Item = &'s (Place, String)>) -> impl Iterator<Item = Key> {
    let tables = |place: Place| [Table::Folders, Table::Boards, Table::Cards, Table::Shelves].into_iter().filter(move |t| t.place() == place);
    strange.into_iter().flat_map(move |(place, id)| tables(*place).map(move |table| (table, id.clone())))
}

/// Ids that one side uses for one kind of thing and the other side for another.
fn crossed(ours: &State, theirs: &State) -> Vec<Key> {
    let kinds: HashMap<(Place, &str), Table> = ours.0.keys().map(|(table, id)| ((table.place(), id.as_str()), *table)).collect();
    let both = theirs.0.keys().filter_map(|(table, id)| Some((*table, *kinds.get(&(table.place(), id.as_str()))?, id)));
    both.filter(|(a, b, _)| a != b).flat_map(|(a, b, id)| [(a, id.clone()), (b, id.clone())]).collect()
}

fn items(state: &State) -> impl Iterator<Item = (&Key, usize, &Value)> {
    state.0.iter().filter_map(|(key, row)| Some((key, row.get("items")?.as_array()?))).flat_map(|(key, list)| list.iter().enumerate().map(move |(n, item)| (key, n, item)))
}

fn item_id(item: &Value) -> &str {
    item.get("id").and_then(Value::as_str).unwrap_or_default()
}

/// Programs and files open with a click, and those of the phone's data are not from this computer: the phone may
/// have them from another one, or somebody means harm. They stay on the phone and do not come here.
///
/// So that joining does not take that for a removal, `ours` gets those that were there last time, and the result
/// loses all of them. One that is from here leads where it has led, whatever the phone says.
fn set_apart(base: &Past, ours: &mut State, theirs: &mut State) -> BTreeSet<String> {
    let before = State::new(base.rows.clone());
    let mut own: HashMap<String, Value> = items(&before).filter(|(.., i)| !base.apart.contains(item_id(i))).map(|(.., i)| (item_id(i).to_owned(), i["target"].clone())).collect();
    own.extend(items(ours).map(|(.., i)| (item_id(i).to_owned(), i["target"].clone())));
    let mut apart = base.apart.clone();
    for item in theirs.0.values_mut().filter_map(|row| row.get_mut("items")?.as_array_mut()).flatten() {
        if !matches!(item.pointer("/target/kind").and_then(Value::as_str), Some("app" | "file")) {
            continue;
        }
        match own.get(item_id(item)) {
            Some(target) => item["target"] = target.clone(),
            None => drop(apart.insert(item_id(item).to_owned())),
        }
    }
    let here: HashSet<String> = items(ours).map(|(.., i)| item_id(i).to_owned()).collect();
    // What lies here is from here, however it has come.
    apart.retain(|id| !here.contains(id));
    for (key, n, item) in items(&before).filter(|(.., i)| apart.contains(item_id(i))) {
        let Some(list) = ours.0.get_mut(key).and_then(|row| row.get_mut("items")?.as_array_mut()) else { continue };
        let ahead: HashSet<&str> = before.0[key]["items"].as_array().into_iter().flatten().take(n).map(item_id).collect();
        let place = list.iter().rposition(|i| ahead.contains(item_id(i))).map_or(0, |at| at + 1);
        list.insert(place, item.clone());
    }
    apart
}

fn strip(mut state: State, apart: &BTreeSet<String>) -> State {
    if !apart.is_empty() {
        for list in state.0.values_mut().filter_map(|row| row.get_mut("items")?.as_array_mut()) {
            list.retain(|item| !apart.contains(item_id(item)));
        }
    }
    state
}

/// Joins until every row of the result is one that fnq may write.
fn settle(base: &State, ours: &State, theirs: &State, how: &mut How) -> Result<Joined> {
    loop {
        let joined = join(base, ours, theirs, how);
        let is_new = |key: &Key, plain| ours.0.get(key) != Some(plain) && theirs.0.get(key) != Some(plain);
        let bad: Vec<Key> = joined.state.0.iter().filter(|(k, p)| is_new(k, *p) && !sound(&crate::state::row(k, p))).map(|(k, _)| k.clone()).collect();
        if bad.is_empty() {
            return Ok(joined);
        }
        if !bad.iter().all(|k| ours.0.contains_key(k) || theirs.0.contains_key(k)) {
            return Err(Error::Rules("the rows of both sides do not fit together"));
        }
        how.held.extend(bad);
    }
}

/// The same where nothing more can be held back: a row that does not fit then would count as removed.
fn settle_all(base: &State, ours: &State, theirs: &State, held: &BTreeSet<Key>) -> Result<Joined> {
    let mut how = How { held: held.clone(), ..How::default() };
    let joined = settle(base, ours, theirs, &mut how)?;
    if how.held == *held { Ok(joined) } else { Err(fnq_core::Error::Invalid("a row would become too large").into()) }
}

/// Rows and the items of folders, each as a thing of its own. A card in the trash is gone for the person.
fn things(state: &State) -> BTreeMap<(Option<Table>, String), Value> {
    let mut out = BTreeMap::new();
    for ((table, id), plain) in state.0.iter().filter(|(_, plain)| plain.get("trashed") != Some(&Value::Bool(true))) {
        let mut plain = plain.clone();
        for item in plain.remove("items").and_then(|i| if let Value::Array(i) = i { Some(i) } else { None }).into_iter().flatten() {
            out.insert((None, item.get("id").and_then(Value::as_str).unwrap_or_default().to_owned()), item);
        }
        out.insert((Some(*table), id.clone()), Value::Object(plain));
    }
    out
}

fn count(report: &mut Report, before: &State, after: &State) {
    let (old, new) = (things(before), things(after));
    report.added = new.keys().filter(|k| !old.contains_key(*k)).count();
    report.removed = old.keys().filter(|k| !new.contains_key(*k)).count();
    report.changed = new.iter().filter(|(k, v)| old.get(*k).is_some_and(|o| o != *v)).count();
}

struct Turn<'a> {
    store: &'a Store,
    ledger: Ledger<'a>,
    peer: Peer,
    now: i64,
}

impl Turn<'_> {
    fn report(&self) -> Report {
        Report { peer: self.peer.id.clone(), name: self.peer.name.clone(), ..Report::default() }
    }

    fn hello(mark: Option<&Mark>) -> Hello {
        let mark = mark.cloned().unwrap_or_default();
        Hello {
            version: VERSION,
            fields: [Table::Folders, Table::Boards, Table::Cards, Table::Shelves].map(|t| (t, t.fields().iter().map(|f| (*f).to_owned()).collect())).into(),
            item: ITEM.map(str::to_owned).into(),
            agreed: mark.agreed,
            offers: mark.offers,
            forget: mark.forget,
        }
    }

    /// Writes the result in one step. What has changed here since `seen` is joined with it once more.
    fn write(&mut self, exchange: &str, seen: &State, result: &State, held: &BTreeSet<Key>, report: &mut Report, advance: impl FnOnce(&mut Mark) -> bool) -> Result<()> {
        let peer = self.peer.id.clone();
        let kept = Kept { id: format!("{exchange}-{peer}"), peer: peer.clone(), name: self.peer.name.clone(), when: self.now, before: Vec::new(), after: Vec::new() };
        let own = kept.id.clone();
        let done = write(self.store, |s| {
            // Somebody may have ended the pair meanwhile.
            self.ledger.get::<Peer>(PEER, &peer)?.ok_or(Error::Stranger)?;
            let mut mark = Mark::load(s, &peer)?;
            if !advance(&mut mark) {
                return Err(Error::Broken("another exchange was faster".into()));
            }
            let now = State::new(rows::all(s)?.rows).without(held);
            let joined = if now == *seen { None } else { Some(settle_all(seen, &now, result, held)?) };
            let goal = joined.as_ref().map_or(result, |j| &j.state);
            count(report, &now, goal);
            if let Some(changed) = change(s, &self.ledger, &now, goal, kept)? {
                mark.last = Some(changed);
            }
            mark.save(s, &peer)?;
            self.peer.seen = self.now;
            self.ledger.put(PEER, &peer, &self.peer)
        });
        if done.is_err() {
            self.ledger.drop(KEPT, &own)?;
        }
        done
    }

    /* ---------- the computer ---------- */

    /// The state from which both sides went on, as far as both can prove it.
    fn base(&self, mark: &Mark, hello: &Hello, origin: Option<Origin>) -> Result<Past> {
        let forget: BTreeSet<Key> = mark.forget.iter().chain(&hello.forget).cloned().collect();
        let keep = |mut past: Past| {
            past.rows.retain(|r| !forget.contains(&(r.table, r.id.clone())));
            past
        };
        if let Some(own) = &mark.agreed {
            if hello.agreed.as_ref() == Some(own) {
                if let Some(past) = self.ledger.get::<Past>(AGREED, &self.place(own))? {
                    return Ok(keep(past));
                }
            } else if let Some(past) = self.ledger.get::<Past>(SENT, &self.place(own))?.filter(|past| hello.offers.contains(&past.offer)) {
                return Ok(keep(past));
            }
        }
        // The backup must have been made of this data, and this data must have gone on from there.
        if let Some(origin) = origin.filter(|_| hello.agreed.is_none())
            && copies(self.store)?.contains(&origin.copy)
        {
            // The phone says what was in it, so no program in it counts as one from here.
            let state = State::new(origin.rows);
            let apart = items(&state).filter(|(.., i)| matches!(i.pointer("/target/kind").and_then(Value::as_str), Some("app" | "file"))).map(|(.., i)| item_id(i).to_owned()).collect();
            return Ok(keep(Past { offer: String::new(), rows: state.rows(), apart }));
        }
        Ok(Past::default())
    }

    /// Whether the phone goes on from an exchange that this data does not know any more, because it came back from
    /// a backup. Then the phone has the newer version of all that has no history.
    fn is_behind(&self, mark: &Mark, hello: &Hello) -> Result<bool> {
        let Some(theirs) = hello.agreed.as_ref().filter(|a| mark.agreed.as_ref() != Some(*a)) else { return Ok(false) };
        Ok(self.ledger.get::<Past>(AGREED, &self.place(theirs))?.is_some())
    }

    fn place(&self, exchange: &str) -> String {
        format!("{}/{exchange}", self.peer.id)
    }

    fn serve<S: Read + Write>(mut self, talk: &mut Talk<S>, mut ask: impl FnMut(&Question) -> Answer) -> Result<Report> {
        let Say::Hello(hello) = talk.hear(MAX_WORD)? else { return Err(WRONG_TURN) };
        talk.say(&Say::Hello(Self::hello(None)))?;
        same_version(hello.version)?;
        let Say::State { offer, rows, strange, origin } = talk.hear(MAX_STATE)? else { return Err(WRONG_TURN) };

        let (all, mark) = write(self.store, |s| Ok((rows::all(s)?, Mark::load(s, &self.peer.id)?)))?;
        let past = self.base(&mark, &hello, origin)?;
        let (base, behind) = (State::new(past.rows.clone()), self.is_behind(&mark, &hello)?);
        let unknown: Vec<Key> = rows.iter().filter(|r| !sound(r)).map(|r| (r.table, r.id.clone())).collect();
        let (ours, theirs) = (State::new(all.rows), State::new(rows));
        let mut how = How { held: taken(all.strange.iter().chain(&strange)).chain(unknown).chain(crossed(&ours, &theirs)).collect(), spare: Spare::default() };

        // Joined with every field that is known here.
        let (mut mine, mut its) = (ours.clone(), theirs.clone());
        complete(&base, &mut mine, |t| t.fields().iter().map(|f| (*f).to_owned()).collect(), &ITEM.map(str::to_owned));
        complete(&base, &mut its, |t| hello.fields.iter().find(|(own, _)| *own == t).map(|f| f.1.clone()).unwrap_or_default(), &hello.item);
        let mut apart = set_apart(&past, &mut mine, &mut its);
        let settle = |how: &mut How| if behind { settle(&base, &its, &mine, how) } else { settle(&base, &mine, &its, how) };

        let id = new_id()?;
        let mut allowed = None;
        let mut tries = 0;
        let (joined, want, their_want) = loop {
            let mut joined = settle(&mut how)?;
            let losses = |joined: &Joined, how: &How| {
                let here = Joined { state: strip(joined.state.clone(), &apart), ..joined.clone() };
                (loss(&ours.clone().without(&how.held), &here), loss(&theirs.clone().without(&how.held), joined))
            };
            let (here, there) = losses(&joined, &how);
            if (here.is_large() || there.is_large()) && allowed.as_ref() != Some(&(here.clone(), there.clone())) {
                match ask(&Question { name: self.peer.name.clone(), here: here.clone(), there: there.clone() }) {
                    Answer::Remove => allowed = Some((here, there)),
                    Answer::Keep => {
                        for things in [here.things, there.things] {
                            how.spare.rows.extend(things.rows);
                            how.spare.items.extend(things.items);
                        }
                        joined = settle(&mut how)?;
                        allowed = Some(losses(&joined, &how));
                    }
                    Answer::Stop => {
                        talk.say(&Say::Stop)?;
                        return Err(Error::Stopped);
                    }
                }
            }
            let want = wanted(self.store, &joined.state)?;
            let (put, gone) = theirs.clone().without(&how.held).way_to(&joined.state);
            talk.say(&Say::Plan(Plan { id: id.clone(), put, gone, held: how.held.clone(), sum: joined.state.sum(), kept_both: joined.kept_both, want: want.clone() }))?;
            match talk.hear(MAX_WORD)? {
                Say::Accept(files) => break (joined, want, files),
                Say::Strange(keys) if tries < 5 && keys.iter().any(|k| !how.held.contains(k)) => {
                    tries += 1;
                    how.held.extend(keys);
                }
                _ => return Err(WRONG_TURN),
            }
        };

        // One that the phone has sent, or that lies in a row which stays apart, is still not from here.
        let there: HashSet<&str> = items(&joined.state).chain(items(&its)).chain(items(&base)).map(|(.., i)| item_id(i)).collect();
        apart.retain(|id| there.contains(id.as_str()));
        let mut report = Report { kept_both: joined.kept_both, left_alone: apart.len() + how.held.iter().filter(|k| ours.0.contains_key(*k) || theirs.0.contains_key(*k)).count(), ..self.report() };
        report.missing_files = talk.receive_files(self.store, &want)?;
        talk.send_files(self.store, &their_want, &named(&joined.state))?;
        let Say::Ready = talk.hear(MAX_WORD)? else { return Err(WRONG_TURN) };

        // A row that stays apart for now keeps what was agreed about it.
        let past = |offer: &str, mut state: State| {
            state.0.extend(how.held.iter().filter_map(|k| Some((k.clone(), base.0.get(k)?.clone()))));
            Past { offer: offer.into(), rows: state.rows(), apart: apart.clone() }
        };
        let place = self.place(&id);
        self.ledger.put(AGREED, &place, &past("", joined.state.clone()))?;
        self.ledger.put(SENT, &place, &past(&offer, its.clone().without(&how.held)))?;
        let result = strip(joined.state, &apart);
        let next = id.clone();
        let written = self.write(&id, &ours.without(&how.held), &result, &how.held, &mut report, move |now| {
            let same = now.agreed == mark.agreed;
            now.agreed = Some(next);
            now.forget.retain(|k| !mark.forget.contains(k));
            same
        });
        if written.is_err() {
            self.ledger.drop(AGREED, &place)?;
            self.ledger.drop(SENT, &place)?;
            written?;
        }
        let _ = self.ledger.only(&self.peer.id, &id);
        report.finished = talk.say(&Say::Done).is_ok() && matches!(talk.hear(MAX_WORD), Ok(Say::Bye));
        if report.finished {
            let _ = self.ledger.drop(SENT, &place);
        }
        Ok(report)
    }

    /* ---------- the phone ---------- */

    fn exchange<S: Read + Write>(&mut self, talk: &mut Talk<S>) -> Result<Report> {
        // The number of this state lies in the same data as the state, so data from a backup does not know it.
        let offer = new_id()?;
        let (all, mark) = write(self.store, |s| {
            let mut mark = Mark::load(s, &self.peer.id)?;
            mark.offers.push(offer.clone());
            let extra = mark.offers.len().saturating_sub(MAX_OFFERS);
            mark.offers.drain(..extra);
            mark.save(s, &self.peer.id)?;
            Ok((rows::all(s)?, mark))
        })?;
        talk.say(&Say::Hello(Self::hello(Some(&mark))))?;
        let Say::Hello(hello) = talk.hear(MAX_WORD)? else { return Err(WRONG_TURN) };
        same_version(hello.version)?;
        let origin = if mark.agreed.is_none() { self.ledger.get::<Origin>(ORIGIN, "")? } else { None };
        talk.say(&Say::State { offer: offer.clone(), rows: all.rows.clone(), strange: all.strange.into_iter().collect(), origin })?;

        let ours = State::new(all.rows);
        let mut tries = 0;
        let (plan, seen, result) = loop {
            let plan = match talk.hear(MAX_STATE)? {
                Say::Plan(plan) => plan,
                Say::Stop => return Err(Error::Stopped),
                _ => return Err(WRONG_TURN),
            };
            let bad: Vec<Key> = plan.put.iter().filter(|r| !sound(r)).map(|r| (r.table, r.id.clone())).collect();
            if !bad.is_empty() && tries < 5 {
                tries += 1;
                talk.say(&Say::Strange(bad))?;
                continue;
            }
            let seen = ours.clone().without(&plan.held);
            let mut result = seen.clone();
            result.go(plan.put.clone(), &plan.gone);
            if !bad.is_empty() || result.sum() != plan.sum {
                return Err(Error::Rules("both sides would not be equal"));
            }
            break (plan, seen, result);
        };

        let want = wanted(self.store, &result)?;
        talk.say(&Say::Accept(want.clone()))?;
        talk.send_files(self.store, &plan.want, &named(&result))?;
        let mut report = Report { kept_both: plan.kept_both, left_alone: plan.held.iter().filter(|k| ours.0.contains_key(*k)).count(), finished: true, ..self.report() };
        report.missing_files = talk.receive_files(self.store, &want)?;
        talk.say(&Say::Ready)?;
        let Say::Done = talk.hear(MAX_WORD)? else { return Err(WRONG_TURN) };
        self.write(&plan.id, &seen, &result, &plan.held, &mut report, |now| {
            let same = now.agreed == mark.agreed && now.offers.last() == Some(&offer);
            now.agreed = Some(plan.id.clone());
            now.offers.clear();
            now.forget.retain(|k| !mark.forget.contains(k));
            same
        })?;
        let _ = self.ledger.drop(ORIGIN, "");
        // If this does not arrive, the computer only keeps a little more than it needs.
        let _ = talk.say(&Say::Bye);
        Ok(report)
    }
}

fn same_version(theirs: u32) -> Result<()> {
    match theirs.cmp(&VERSION) {
        std::cmp::Ordering::Less => Err(Error::TheyAreOld),
        std::cmp::Ordering::Equal => Ok(()),
        std::cmp::Ordering::Greater => Err(Error::WeAreOld),
    }
}

/* ---------- partners, undoing, bringing back ---------- */

/// The devices that are paired with this one.
pub fn peers(store: &Store) -> Result<Vec<Peer>> {
    Ledger::open(store)?.peers()
}

/// Ends a pair. The other device gets no answer from now on. What was exchanged stays.
pub fn forget(store: &Store, peer: &str) -> Result<()> {
    let ledger = Ledger::open(store)?;
    // In one step with the data, because an exchange may be writing right now.
    write(store, |s| {
        ledger.drop(PEER, peer)?;
        ledger.only(peer, "")?;
        // The last exchange can still be undone.
        Mark { last: Mark::load(s, peer)?.last, ..Mark::default() }.save(s, peer)
    })
}

/// To be called on the computer right before each backup is made. Only then can a phone that begins with this backup prove it.
pub fn before_backup(store: &Store) -> Result<()> {
    add_copy(store)
}

/// To be called on a phone right after its data came out of a backup. If it is one of the computer with which the
/// phone gets paired, and that computer's data has lived on after it, the first exchange also sees what was removed since.
pub fn took_copy(store: &Store) -> Result<()> {
    let (rows, copies) = write(store, |s| Ok((rows::all(s)?.rows, copies(s)?)))?;
    let ledger = Ledger::open(store)?;
    match copies.last() {
        Some(copy) => ledger.put(ORIGIN, "", &Origin { copy: copy.clone(), rows }),
        None => ledger.drop(ORIGIN, ""),
    }
}

/// What exchanges have replaced and removed here in the last 30 days, the newest first.
pub fn kept(store: &Store, now: i64) -> Result<Vec<Kept>> {
    let ledger = Ledger::open(store)?;
    let mut all: Vec<Kept> = write(store, |_| {
        ledger.tidy(now)?;
        ledger.all(KEPT)
    })?;
    all.sort_by(|a, b| b.when.cmp(&a.when).then_with(|| b.id.cmp(&a.id)));
    Ok(all)
}

/// Rows by their keys in place of those that a state has under them.
fn with(state: &State, keys: &[Key], rows: &[Row]) -> State {
    let mut out = state.clone();
    out.go(rows.to_vec(), keys);
    out
}

/// Takes back the last exchange that has changed something here. What was changed since then stays.
/// The other device stays as it is, and the next exchange brings back what it has: undoing never removes anything there.
pub fn undo(store: &Store, now: i64) -> Result<Report> {
    let ledger = Ledger::open(store)?;
    let all = kept(store, now)?;
    write(store, |s| {
        for kept in all.iter().filter(|k| !k.peer.is_empty()) {
            let mut mark = Mark::load(s, &kept.peer)?;
            if mark.last.as_ref() != Some(&kept.id) {
                continue;
            }
            let keys: BTreeSet<Key> = kept.before.iter().chain(&kept.after).map(|r| (r.table, r.id.clone())).collect();
            let keys: Vec<Key> = keys.into_iter().collect();
            let ours = State::new(rows::all(s)?.rows);
            let joined = settle_all(&with(&ours, &keys, &kept.after), &ours, &with(&ours, &keys, &kept.before), &BTreeSet::new())?;
            ledger.take_back(&kept.before);
            let mut report = Report { peer: kept.peer.clone(), name: kept.name.clone(), kept_both: joined.kept_both, finished: true, ..Report::default() };
            count(&mut report, &ours, &joined.state);
            change(s, &ledger, &ours, &joined.state, Kept { id: new_id()?, peer: String::new(), name: kept.name.clone(), when: now, before: Vec::new(), after: Vec::new() })?;
            mark.last = None;
            // Other devices may have got the same rows from here. They keep them too.
            for peer in ledger.peers()?.iter().filter(|p| p.id != kept.peer) {
                let mut mark = Mark::load(s, &peer.id)?;
                mark.forget.extend(keys.iter().cloned());
                mark.save(s, &peer.id)?;
            }
            mark.forget.extend(keys);
            // If the phone never heard the result, its own state counts as agreed. What the exchange had made
            // of that is taken back here, so the phone's version is news again.
            let place = format!("{}/{}", kept.peer, mark.agreed.as_deref().unwrap_or_default());
            if let (Some(sent), Some(agreed)) = (ledger.get::<Past>(SENT, &place)?, ledger.get::<Past>(AGREED, &place)?) {
                let (put, gone) = State::new(sent.rows).way_to(&State::new(agreed.rows));
                mark.forget.extend(put.into_iter().map(|r| (r.table, r.id)).chain(gone));
            }
            mark.save(s, &kept.peer)?;
            return Ok(report);
        }
        Err(fnq_core::Error::NotFound.into())
    })
}

/// Brings back one row of [`kept`] as it was. If there is another text in its place now, both stay.
pub fn bring_back(store: &Store, kept_id: &str, key: &Key, now: i64) -> Result<()> {
    let ledger = Ledger::open(store)?;
    let kept: Kept = ledger.get(KEPT, kept_id)?.ok_or(fnq_core::Error::NotFound)?;
    let find = |key: &Key| kept.before.iter().find(|r| (r.table, &r.id) == (key.0, &key.1)).cloned();
    write(store, |s| {
        let ours = State::new(rows::all(s)?.rows);
        let mut row = find(key).ok_or(fnq_core::Error::NotFound)?;
        let mut back = Vec::new();
        // It needs the folder or the board in which it lay.
        let home = |row: &Row| row.plain.get("folder").and_then(Value::as_str).map(str::to_owned);
        while let Some(id) = home(&row) {
            let keys = [Table::Folders, Table::Boards].map(|t| (t, id.clone()));
            if keys.iter().any(|k| ours.0.contains_key(k)) {
                break;
            }
            match keys.iter().find_map(find) {
                Some(place) => back.push(std::mem::replace(&mut row, place)),
                None if row.table == Table::Shelves => return Err(fnq_core::Error::NotFound.into()),
                None => drop(row.plain.insert("folder".into(), Value::Null)),
            }
        }
        back.push(row);
        let keys: Vec<Key> = back.iter().map(|r| (r.table, r.id.clone())).collect();
        ledger.take_back(&back);
        let joined = settle_all(&with(&ours, &keys, &[]), &ours, &with(&ours, &keys, &back), &BTreeSet::new())?;
        change(s, &ledger, &ours, &joined.state, Kept { id: new_id()?, peer: String::new(), name: kept.name.clone(), when: now, before: Vec::new(), after: Vec::new() })?;
        Ok(())
    })
}
