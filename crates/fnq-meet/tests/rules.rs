//! One test for every rule of joining. The changes are made with the same requests that the browser sends.

mod common;

use common::Device;
use fnq_core::rows::{self, Table};
use fnq_meet::{How, Joined, State, join, loss};
use serde_json::{Value, json};

/// Two sides that begin with the same data, each with something done to it, and what comes out.
struct Met {
    out: Device,
    joined: Joined,
    ours: State,
    theirs: State,
}

fn meet(start: &Device, here: impl FnOnce(&Device), there: impl FnOnce(&Device)) -> Met {
    meet_how(start, here, there, &How::default())
}

fn meet_how(start: &Device, here: impl FnOnce(&Device), there: impl FnOnce(&Device), how: &How) -> Met {
    let (o, t) = (start.twin(2), start.twin(3));
    here(&o);
    t.clock.0.set(5000);
    there(&t);
    of(&start.state(), &o, &t, how)
}

fn of(base: &State, o: &Device, t: &Device, how: &How) -> Met {
    let (ours, theirs) = (o.state(), t.state());
    let joined = join(base, &ours, &theirs, how);
    // Joined again, nothing changes, and every row can be written.
    let again = join(&joined.state, &joined.state, &joined.state, how);
    assert_eq!((&again.state, again.kept_both), (&joined.state, 0));
    let out = Device::new(4);
    out.store.write(|s| joined.state.rows().iter().try_for_each(|r| rows::put(s, r))).unwrap();
    assert_eq!(out.state(), joined.state);
    Met { out, joined, ours, theirs }
}

fn nothing(_: &Device) {}

#[test]
fn what_one_side_has_changed_is_taken_over_whichever_side_it_is() {
    let s = Device::new(1);
    let (f, b) = (s.folder("F", None), s.board("B", None));
    let c = s.card(Some(&b), "text");
    let change = |d: &Device| {
        d.call(json!({"op": "folder_update", "id": f, "name": "F2", "color": "red"}));
        d.call(json!({"op": "board_update", "id": b, "name": "B2", "color": "red"}));
        d.write(&c, "text 2");
        d.site(&f, "new");
        d.bookmark(&f, None, "mark");
        d.folder("G", Some(&f));
    };
    for met in [meet(&s, change, nothing), meet(&s, nothing, change)] {
        assert_eq!(met.joined.state, if met.ours == s.state() { met.theirs } else { met.ours });
        assert_eq!(met.joined.kept_both, 0);
    }
}

#[test]
fn what_one_side_has_removed_goes_if_the_other_left_it_alone() {
    let s = Device::new(1);
    let (f, b) = (s.folder("F", None), s.board("B", None));
    let (i, m, c) = (s.site(&f, "a"), s.bookmark(&f, None, "m"), s.card(None, "text"));
    let g = s.folder("G", None);
    let drop = |d: &Device| {
        d.call(json!({"op": "item_remove", "folder": f, "item": i}));
        d.call(json!({"op": "shelf_remove", "ids": [m]}));
        d.call(json!({"op": "board_delete", "id": b}));
        d.call(json!({"op": "card_trash", "id": c}));
        d.call(json!({"op": "card_erase", "ids": [c]}));
        d.call(json!({"op": "folder_delete", "id": g}));
    };
    for met in [meet(&s, drop, nothing), meet(&s, nothing, drop)] {
        for id in [&i, &m, &b, &c, &g] {
            assert!(!met.out.has(id));
        }
        assert!(met.out.has(&f));
    }
}

#[test]
fn what_was_removed_here_and_changed_there_stays() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    let (i, m, c) = (s.site(&f, "a"), s.bookmark(&f, None, "m"), s.card(None, "text"));
    let drop = |d: &Device| {
        d.call(json!({"op": "item_remove", "folder": f, "item": i}));
        d.call(json!({"op": "shelf_remove", "ids": [m]}));
        d.call(json!({"op": "card_trash", "id": c}));
        d.call(json!({"op": "card_erase", "ids": [c]}));
    };
    let change = |d: &Device| {
        d.call(json!({"op": "item_rename", "folder": f, "item": i, "title": "renamed"}));
        d.call(json!({"op": "shelf_edit", "id": m, "title": "renamed", "url": null}));
        d.write(&c, "text and more");
    };
    for met in [meet(&s, drop, change), meet(&s, change, drop)] {
        assert_eq!(met.out.titles(&f), ["renamed"]);
        assert!(met.out.has(&m));
        assert_eq!(met.out.get(&c).body, "text and more");
    }
}

#[test]
fn putting_things_in_order_does_not_bring_back_what_was_removed() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    let (a, b) = (s.bookmark(&f, None, "a"), s.bookmark(&f, None, "b"));
    let (c, g) = (s.card(None, "text"), s.folder("G", None));
    let met = meet(
        &s,
        |d| {
            d.call(json!({"op": "shelf_remove", "ids": [a]}));
            d.call(json!({"op": "card_trash", "id": c}));
            d.call(json!({"op": "card_erase", "ids": [c]}));
            d.call(json!({"op": "folder_delete", "id": g}));
        },
        |d| {
            d.call(json!({"op": "shelf_order", "folder": f, "places": [{"id": b, "group": null}, {"id": a, "group": null}]}));
            d.arrange(&c, json!({"x": 500, "layer": 9}));
            d.call(json!({"op": "folder_reorder", "ids": [g, f]}));
        },
    );
    assert!(!met.out.has(&a) && !met.out.has(&c) && !met.out.has(&g) && met.out.has(&b));
}

#[test]
fn a_folder_is_joined_piece_by_piece() {
    let s = Device::new(1);
    let (f, up) = (s.folder("F", None), s.folder("Up", None));
    let (a, b) = (s.site(&f, "a"), s.site(&f, "b"));
    let met = meet(
        &s,
        |d| {
            d.call(json!({"op": "folder_update", "id": f, "name": "Renamed", "color": "pink"}));
            d.call(json!({"op": "item_rename", "folder": f, "item": a, "title": "A"}));
            d.site(&f, "here");
        },
        |d| {
            d.call(json!({"op": "folder_move", "id": f, "parent": up}));
            d.call(json!({"op": "folder_look", "id": f, "look": {"avatar": {"kind": "emoji", "text": "🌿"}, "cover": {"kind": "tint"}}}));
            d.call(json!({"op": "item_remove", "folder": f, "item": b}));
            d.site(&f, "there");
        },
    );
    let folder = met.out.folders().into_iter().find(|x| x.id == f).unwrap();
    assert_eq!((folder.name.as_str(), folder.parent.as_deref()), ("Renamed", Some(up.as_str())));
    assert_eq!(json!(folder.look), json!({"avatar": {"kind": "emoji", "text": "🌿"}, "cover": {"kind": "tint"}}));
    assert_eq!(met.out.titles(&f), ["A", "here", "there"]);
}

#[test]
fn if_both_have_named_a_folder_the_computers_name_stays() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    let name = |name: &'static str| {
        let f = f.clone();
        move |d: &Device| drop(d.call(json!({"op": "folder_update", "id": f, "name": name, "color": "red"})))
    };
    assert_eq!(meet(&s, name("computer"), name("phone")).out.folders()[0].name, "computer");
}

#[test]
fn the_order_of_items_comes_from_the_side_that_changed_it() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    let ids: Vec<String> = ["a", "b", "c"].iter().map(|n| s.site(&f, n)).collect();
    let turn = |d: &Device| drop(d.call(json!({"op": "item_reorder", "folder": f, "ids": [ids[2], ids[0], ids[1]]})));
    let add = |d: &Device| drop(d.site(&f, "new"));
    assert_eq!(meet(&s, turn, add).out.titles(&f), ["c", "a", "b", "new"]);
    assert_eq!(meet(&s, add, turn).out.titles(&f), ["c", "a", "b", "new"]);
    let first = |d: &Device| {
        let new = d.site(&f, "new");
        d.call(json!({"op": "item_reorder", "folder": f, "ids": [new, ids[0], ids[1], ids[2]]}));
    };
    assert_eq!(meet(&s, first, |d| drop(d.site(&f, "last"))).out.titles(&f), ["new", "a", "b", "c", "last"]);
}

#[test]
fn a_moved_item_is_still_the_same_one() {
    let s = Device::new(1);
    let (f, g) = (s.folder("F", None), s.folder("G", None));
    let i = s.site(&f, "a");
    let shift = |d: &Device| drop(d.call(json!({"op": "items_move", "from": f, "to": g, "items": [i]})));
    let rename = |d: &Device| drop(d.call(json!({"op": "item_rename", "folder": f, "item": i, "title": "renamed"})));
    let gone = |d: &Device| drop(d.call(json!({"op": "item_remove", "folder": f, "item": i})));
    for met in [meet(&s, shift, rename), meet(&s, rename, shift)] {
        assert_eq!((met.out.titles(&f).len(), met.out.titles(&g)), (0, vec!["renamed".to_owned()]));
    }
    assert_eq!(meet(&s, gone, shift).out.titles(&g), ["a"]);
}

#[test]
fn a_page_that_both_have_saved_is_there_once() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    let save = |d: &Device| {
        d.site(&f, "same");
        d.bookmark(&f, None, "same");
    };
    let met = meet(&s, save, save);
    assert_eq!(met.out.titles(&f), ["same"]);
    assert_eq!(met.joined.state.0.keys().filter(|(t, _)| *t == Table::Shelves).count(), 1);
    // That is no loss, so nobody is asked about it.
    assert_eq!((loss(&met.ours, &met.joined).count, loss(&met.theirs, &met.joined).count), (0, 0));
}

#[test]
fn a_folder_that_is_removed_here_and_used_there_stays_as_a_whole() {
    let s = Device::new(1);
    let up = s.folder("Up", None);
    let f = s.folder("F", Some(&up));
    let inner = s.folder("Inner", Some(&f));
    let (i, g) = (s.site(&f, "a"), s.make(json!({"op": "shelf_group_add", "folder": f, "name": "G"})));
    let (m, b) = (s.bookmark(&f, Some(&g), "m"), s.board("B", Some(&f)));
    let c = s.card(Some(&f), "text");
    let whole = s.state();
    let gone = |d: &Device| drop(d.call(json!({"op": "folder_delete", "id": f})));
    let uses: [&dyn Fn(&Device); 7] = [
        &|d| drop(d.site(&f, "new")),
        &|d| drop(d.bookmark(&f, None, "new")),
        &|d| drop(d.card(Some(&f), "new")),
        &|d| drop(d.board("New", Some(&f))),
        &|d| drop(d.folder("New", Some(&f))),
        &|d| d.write(&c, "text, changed"),
        &|d| drop(d.call(json!({"op": "folder_update", "id": f, "name": "New", "color": "red"}))),
    ];
    for (n, change) in uses.iter().enumerate() {
        for met in [meet(&s, gone, change), meet(&s, change, gone)] {
            assert!(met.out.folders().iter().any(|x| x.id == f && x.parent.as_ref() == Some(&up)), "{n}");
            assert!(met.out.folders().iter().any(|x| x.id == inner && x.parent.as_ref() == Some(&f)), "{n}");
            for id in [&i, &g, &m, &b, &c] {
                assert!(met.out.has(id), "{n}");
            }
            assert_eq!(met.out.get(&c).folder.as_ref(), Some(&f), "{n}");
            assert_eq!(met.out.state().0[&(Table::Shelves, m.clone())], whole.0[&(Table::Shelves, m.clone())]);
        }
    }
    // Left alone, it goes, and what lay in it goes where fnq puts it.
    let met = meet(&s, gone, |d| drop(d.site(&up, "elsewhere")));
    assert!(!met.out.has(&f) && !met.out.has(&i) && !met.out.has(&m));
    assert!(met.out.folders().iter().any(|x| x.id == inner && x.parent.as_ref() == Some(&up)));
    assert_eq!(met.out.get(&c).folder, None);
}

#[test]
fn a_board_that_is_removed_here_and_written_on_there_stays_as_a_whole() {
    let s = Device::new(1);
    let b = s.board("B", None);
    let (one, two) = (s.card(Some(&b), "one"), s.card(Some(&b), "two"));
    let gone = |d: &Device| drop(d.call(json!({"op": "board_delete", "id": b})));
    let write = |d: &Device| d.write(&one, "one, changed");
    for met in [meet(&s, gone, write), meet(&s, write, gone)] {
        assert!(met.out.has(&b));
        for (id, body) in [(&one, "one, changed"), (&two, "two")] {
            let card = met.out.get(id);
            assert_eq!((card.folder.as_ref(), card.trashed, card.body.as_str()), (Some(&b), false, body));
        }
    }
    let met = meet(&s, gone, nothing);
    assert!(!met.out.has(&b) && met.out.get(&one).trashed);
}

#[test]
fn a_group_that_is_removed_here_and_used_there_stays() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    let g = s.make(json!({"op": "shelf_group_add", "folder": f, "name": "G"}));
    let m = s.bookmark(&f, Some(&g), "m");
    let gone = |d: &Device| drop(d.call(json!({"op": "shelf_group_remove", "id": g})));
    let add = |d: &Device| drop(d.bookmark(&f, Some(&g), "new"));
    for met in [meet(&s, gone, add), meet(&s, add, gone)] {
        assert_eq!(met.out.state().0[&(Table::Shelves, m.clone())]["what"]["group"], json!(g));
    }
    let met = meet(&s, gone, nothing);
    assert!(!met.out.has(&g));
    assert_eq!(met.out.state().0[&(Table::Shelves, m)]["what"]["group"], Value::Null);
}

#[test]
fn a_cards_text_and_its_place_are_joined_apart() {
    let s = Device::new(1);
    let b = s.board("B", None);
    let c = s.card(None, "text");
    let met = meet(&s, |d| d.write(&c, "new text"), |d| d.arrange(&c, json!({"folder": b, "x": 40, "y": 50, "color": "red", "w": 300, "h": 200})));
    let card = met.out.get(&c);
    assert_eq!((card.body.as_str(), card.folder.as_ref(), card.x, card.y, card.w), ("new text", Some(&b), 40.0, 50.0, Some(300.0)));
    // Moved on both sides: the place that belongs to the new board wins over a place on the old one.
    let met = meet(&s, |d| d.arrange(&c, json!({"x": 1, "y": 1})), |d| d.arrange(&c, json!({"folder": b, "x": 40, "y": 50})));
    let card = met.out.get(&c);
    assert_eq!((card.folder.as_ref(), card.x, card.y), (Some(&b), 40.0, 50.0));
    assert_eq!(met.joined.kept_both, 0);
}

#[test]
fn a_text_is_joined_line_by_line() {
    let s = Device::new(1);
    let c = s.card(None, "- [ ] a\n- [ ] b\n- [ ] c");
    let met = meet(&s, |d| d.write(&c, "- [x] a\n- [ ] b\n- [ ] c\n- [ ] here"), |d| d.write(&c, "- [ ] a\n- [x] b\n- [ ] c\n- [ ] there"));
    assert_eq!(met.out.get(&c).body, "- [x] a\n- [x] b\n- [ ] c\n- [ ] here\n- [ ] there");
    assert_eq!((met.joined.kept_both, met.out.store.cards().unwrap().len()), (0, 1));
}

#[test]
fn if_both_have_changed_the_same_line_there_are_two_cards_and_the_later_text_stays() {
    let s = Device::new(1);
    let c = s.card(None, "first\nsecond");
    s.arrange(&c, json!({"x": 100, "y": 20, "w": 200}));
    // `there` writes later.
    for met in [meet(&s, |d| d.write(&c, "FIRST\nsecond"), |d| d.write(&c, "1st\nsecond"))] {
        let cards = met.out.store.cards().unwrap();
        let (kept, other): (Vec<_>, Vec<_>) = cards.iter().partition(|x| x.id == c);
        assert_eq!((kept[0].body.as_str(), other[0].body.as_str()), ("1st\nsecond", "FIRST\nsecond"));
        assert_eq!((other[0].x, other[0].y, &other[0].folder, other[0].trashed), (324.0, 20.0, &kept[0].folder, false));
        assert_eq!(met.joined.kept_both, 1);
        // Somebody who still has the old text open cannot save it over the new one.
        assert!([&met.ours, &met.theirs].iter().all(|x| x.0[&(Table::Cards, c.clone())]["rev"] != json!(kept[0].rev) || x.0[&(Table::Cards, c.clone())]["body"] == json!(kept[0].body)));
    }
}

#[test]
fn two_titles_or_two_sources_do_not_lose_a_text_either() {
    let s = Device::new(1);
    let c = s.card(None, "a\nb");
    let title = |title: &'static str, body: &'static str| {
        let c = c.clone();
        move |d: &Device| drop(d.call(json!({"op": "card_save", "id": c, "rev": d.get(&c).rev, "title": title, "body": body})))
    };
    let met = meet(&s, title("One", "a\nB"), title("Two", "A\nb"));
    let mut all: Vec<_> = met.out.store.cards().unwrap().into_iter().map(|c| (c.title, c.body)).collect();
    all.sort();
    assert_eq!(all, [("One".into(), "a\nB".into()), ("Two".into(), "A\nb".into())]);
}

#[test]
fn a_card_thrown_away_here_and_written_there_is_not_thrown_away() {
    let s = Device::new(1);
    let b = s.board("B", None);
    let c = s.card(Some(&b), "text");
    let gone = |d: &Device| drop(d.call(json!({"op": "card_trash", "id": c})));
    let write = |d: &Device| d.write(&c, "text, changed");
    for met in [meet(&s, gone, write), meet(&s, write, gone)] {
        let card = met.out.get(&c);
        assert_eq!((card.trashed, card.body.as_str(), card.folder.as_ref()), (false, "text, changed", Some(&b)));
    }
    assert!(meet(&s, gone, |d| d.arrange(&c, json!({"x": 7}))).out.get(&c).trashed);
}

#[test]
fn words_on_lines_stay_too() {
    let s = Device::new(1);
    let (a, b, c) = (s.card(None, "a"), s.card(None, "b"), s.card(None, "c"));
    s.arrange(&c, json!({"parent": a}));
    let met = meet(
        &s,
        |d| d.arrange(&c, json!({"label": "because", "links": [{"from": b, "label": "see"}]})),
        |d| d.arrange(&c, json!({"label": "therefore", "x": 9, "links": [{"from": b, "label": "look"}]})),
    );
    let card = met.out.get(&c);
    assert_eq!((card.label.as_str(), card.links[0].label.as_str(), card.x), ("because / therefore", "see / look", 9.0));
    assert_eq!(met.joined.kept_both, 0);
    // Without room for both, there are two cards.
    let (long, wide) = ("x".repeat(100), "y".repeat(100));
    let met = meet(&s, |d| d.arrange(&c, json!({"label": long})), |d| d.arrange(&c, json!({"label": wide})));
    let labels: Vec<String> = met.out.store.cards().unwrap().into_iter().map(|c| c.label).collect();
    assert!(labels.contains(&long) && labels.contains(&wide));
}

#[test]
fn two_moves_that_make_a_ring_together_are_taken_apart() {
    let s = Device::new(1);
    let (f, g) = (s.folder("F", None), s.folder("G", None));
    let (a, b) = (s.card(None, "a"), s.card(None, "b"));
    let met = meet(
        &s,
        |d| {
            d.call(json!({"op": "folder_move", "id": f, "parent": g}));
            d.arrange(&a, json!({"parent": b}));
        },
        |d| {
            d.call(json!({"op": "folder_move", "id": g, "parent": f}));
            d.arrange(&b, json!({"parent": a}));
        },
    );
    let folders = met.out.folders();
    assert_eq!(folders.iter().map(|x| (&x.id, x.parent.as_ref())).collect::<Vec<_>>(), [(&g, None), (&f, Some(&g))]);
    assert_eq!((met.out.get(&a).parent, met.out.get(&b).parent), (Some(b.clone()), None));
}

#[test]
fn the_first_time_everything_of_both_is_there() {
    let (o, t) = (Device::new(2), Device::new(3));
    t.clock.0.set(5000);
    let names = json!({"op": "home", "board": "Home", "tasks": "Tasks"});
    for d in [&o, &t] {
        d.call(names.clone());
    }
    o.write("home-tasks", "- [ ] milk\n- [ ] call");
    t.write("home-tasks", "- [x] milk\n- [ ] book");
    let (f, g) = (o.folder("Same name", None), t.folder("Same name", None));
    let (c, e) = (o.card(None, "computer"), t.card(None, "phone"));
    let met = of(&State::default(), &o, &t, &How::default());
    for id in [&f, &g, &c, &e] {
        assert!(met.out.has(id));
    }
    assert_eq!(met.out.get("home-tasks").body, "- [x] milk\n- [ ] call\n- [ ] book");
    // The same card without a common past: both texts.
    o.write("home-tasks", "some words");
    let met = of(&State::default(), &o, &t, &How::default());
    let bodies: Vec<String> = met.out.store.cards().unwrap().into_iter().map(|c| c.body).collect();
    assert!(bodies.contains(&"some words".into()) && bodies.contains(&"- [x] milk\n- [ ] book".into()));
}

#[test]
fn a_row_that_one_side_does_not_know_is_left_out_of_it() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    let c = s.card(Some(&f), "text");
    let how = How { held: [(Table::Folders, f.clone())].into(), ..How::default() };
    let met = meet_how(&s, |d| drop(d.call(json!({"op": "folder_delete", "id": f}))), |d| d.write(&c, "more"), &how);
    assert!(!met.joined.state.0.contains_key(&(Table::Folders, f.clone())));
    let met = meet_how(&s, nothing, |d| d.write(&c, "more"), &how);
    assert_eq!(met.out.get(&c).folder, Some(f), "what lies in it is not moved elsewhere");
}

#[test]
fn a_large_loss_is_counted_and_can_be_refused() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    let items: Vec<String> = (0..6).map(|n| s.site(&f, &format!("s{n}"))).collect();
    let b = s.board("B", None);
    let cards: Vec<String> = (0..21).map(|n| s.card(Some(&b), &n.to_string())).collect();
    let few = meet(&s, nothing, |d| drop(d.call(json!({"op": "items_remove", "folder": f, "items": items[..5]}))));
    assert!(!loss(&few.ours, &few.joined).is_large(), "five things are few, even if they are nearly all");
    let gone = |d: &Device| {
        d.call(json!({"op": "folder_delete", "id": f}));
        d.call(json!({"op": "board_delete", "id": b}));
    };
    let met = meet(&s, nothing, gone);
    let lost = loss(&met.ours, &met.joined);
    assert!(lost.is_large());
    assert_eq!((lost.count, lost.folders.len()), (6 + 21 + 2, 2));
    assert!(lost.folders.contains(&("F".into(), 6, 6)) && lost.folders.contains(&("B".into(), 21, 21)));
    assert_eq!(loss(&met.theirs, &met.joined).count, 0);
    // The person wants to keep them: all is as it was, and on both sides.
    for met in [meet_how(&s, nothing, gone, &How { spare: lost.things.clone(), ..How::default() }), meet_how(&s, gone, nothing, &How { spare: lost.things.clone(), ..How::default() })] {
        assert_eq!(met.out.titles(&f).len(), 6);
        assert!(cards.iter().all(|c| !met.out.get(c).trashed && met.out.get(c).folder.as_ref() == Some(&b)));
        assert_eq!(met.joined.state, s.state());
    }
}

#[test]
fn a_folder_that_gets_too_large_gives_the_rest_to_a_second_one() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    let fill = |who: &'static str| {
        let f = f.clone();
        move |d: &Device| (0..150).for_each(|n| drop(d.site(&f, &format!("{who}{n}"))))
    };
    let met = meet(&s, fill("o"), fill("t"));
    let folders = met.out.folders();
    assert_eq!(folders.iter().map(|x| x.items.len()).sum::<usize>(), 300);
    assert!(folders.iter().all(|x| x.items.len() <= 200) && folders.iter().any(|x| x.name == "F 2"));
    met.out.site(&folders.iter().find(|x| x.id != f).unwrap().id, "room");
}

#[test]
fn fields_that_an_older_fnq_has_dropped_are_not_taken_for_removed() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    s.site(&f, "a");
    let mut base = s.state();
    let key = (Table::Folders, f.clone());
    base.0.get_mut(&key).unwrap().insert("mood".into(), json!("blue"));
    base.0.get_mut(&key).unwrap()["items"][0]["seen"] = json!(3);
    let ours = base.clone();
    let mut theirs = s.state();
    theirs.0.get_mut(&key).unwrap().insert("name".into(), json!("Renamed"));
    fnq_meet::complete(&base, &mut theirs, |t| t.fields().iter().map(|f| (*f).to_owned()).collect(), &rows::ITEM.map(str::to_owned));
    let out = join(&base, &ours, &theirs, &How::default()).state;
    assert_eq!((&out.0[&key]["name"], &out.0[&key]["mood"], &out.0[&key]["items"][0]["seen"]), (&json!("Renamed"), &json!("blue"), &json!(3)));
}

#[test]
fn a_bookmark_that_becomes_a_repository_leaves_its_group() {
    let s = Device::new(1);
    let f = s.folder("F", None);
    let (g, h) = (s.make(json!({"op": "shelf_group_add", "folder": f, "name": "G"})), s.make(json!({"op": "shelf_group_add", "folder": f, "name": "H"})));
    let add = json!({"op": "shelf_add", "folder": f, "group": g, "links": [{"title": "r", "url": "https://github.com/a/b", "kind": "bookmark"}]});
    let m = s.call(add)["ids"][0].as_str().unwrap().to_owned();
    let met = meet(&s, |d| drop(d.call(json!({"op": "shelf_turn", "id": m}))), |d| drop(d.call(json!({"op": "shelf_order", "folder": f, "places": [{"id": m, "group": h}]}))));
    assert_eq!(met.out.state().0[&(Table::Shelves, m)]["what"], json!({"kind": "repo", "url": "https://github.com/a/b"}));
}
