//! Archives are made with the tools that ship with macOS, as real ones are.

use std::path::Path;
use std::process::Command;

use fnq_wire::{Finding, Reason};

/// Put together from parts, so that this file does not set off other scanners.
fn eicar() -> Vec<u8> {
    [r"X5O!P%@AP[4\PZX54(P^)7CC)7}$", "EICAR-STANDARD-", "ANTIVIRUS-TEST-FILE!$H+H*"].concat().into_bytes()
}

fn scan(files: &[(&str, &[u8])]) -> Vec<Finding> {
    let mut input = Vec::new();
    fnq_wire::write_rules(&mut input, &fnq_wire::Rules::default()).unwrap();
    for (name, data) in files {
        fnq_wire::write_header(&mut input, name, data.len() as u64, false).unwrap();
        input.extend_from_slice(data);
    }
    let mut output = Vec::new();
    fnq_scan::serve(&mut input.as_slice(), &mut output).unwrap();
    output.split(|b| *b == b'\n').filter(|l| !l.is_empty()).map(|l| serde_json::from_slice(l).unwrap()).collect()
}

fn found(findings: &[Finding]) -> Option<&str> {
    findings.iter().find_map(|f| match f {
        Finding::Match { rule, path, .. } if rule == "EICAR.TEST.FILE" => Some(path.as_str()),
        _ => None,
    })
}
fn skipped(findings: &[Finding]) -> Vec<Reason> {
    findings.iter().filter_map(|f| if let Finding::Skipped { reason, .. } = f { Some(*reason) } else { None }).collect()
}
fn suspicious(findings: &[Finding]) -> usize {
    findings.iter().filter(|f| matches!(f, Finding::Suspicious { .. })).count()
}

fn sh(dir: &Path, script: &str) {
    let out = Command::new("/bin/sh").args(["-ec", script]).current_dir(dir).output().unwrap();
    assert!(out.status.success(), "{script}: {}", String::from_utf8_lossy(&out.stderr));
}

fn folder() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("in/deep")).unwrap();
    std::fs::write(dir.path().join("in/hello.txt"), "hello").unwrap();
    std::fs::write(dir.path().join("in/deep/bad.com"), eicar()).unwrap();
    dir
}

#[test]
fn plain_files() {
    assert_eq!(found(&scan(&[("ok.txt", b"hello"), ("bad.com", &eicar())])), Some("bad.com"));
    let clean = scan(&[("ok.txt", b"hello"), ("empty", b"")]);
    assert_eq!(clean, [Finding::Done { files: 2, rules: 0 }]);
}

#[test]
fn archives_that_macs_can_open() {
    let dir = folder();
    let cases = [
        ("a.zip", "zip -qr a.zip in"),
        ("nested.zip", "zip -qr a1.zip in; zip -q nested.zip a1.zip"),
        ("a.tar", "tar -cf a.tar in"),
        ("a.tgz", "tar -czf a.tgz in"),
        ("a.tbz", "tar -cjf a.tbz in"),
        ("a.txz", "tar -cJf a.txz in"),
        ("a.7z", "tar -cf a.7z --format 7zip in"),
        ("odc.cpio", "find in | cpio -o -H odc > odc.cpio 2>/dev/null"),
        ("newc.cpio", "find in | cpio -o -H newc > newc.cpio 2>/dev/null"),
        ("a.pkg", "pkgbuild --quiet --root in --identifier test.fnq --install-location /tmp/x a.pkg"),
        ("new.pkg", "pkgbuild --quiet --root in --identifier test.fnq --compression latest --min-os-version 12.0 new.pkg"),
        ("product.pkg", "pkgbuild --quiet --root in --identifier test.fnq b.pkg; productbuild --quiet --package b.pkg product.pkg"),
        ("wrong-name.pdf", "zip -qr x.zip in; mv x.zip wrong-name.pdf"),
    ];
    for (name, script) in cases {
        sh(dir.path(), script);
        let result = scan(&[(name, &std::fs::read(dir.path().join(name)).unwrap())]);
        assert!(found(&result).is_some_and(|p| p.ends_with("in/deep/bad.com") || p.ends_with("deep/bad.com")), "{name}: {result:?}");
        assert_eq!(skipped(&result), [], "{name}");
    }
}

#[test]
fn installer_scripts_are_read() {
    let dir = folder();
    sh(dir.path(), "mkdir s; cp in/deep/bad.com s/postinstall; chmod +x s/postinstall; pkgbuild --quiet --nopayload --scripts s --identifier t.f a.pkg");
    assert!(found(&scan(&[("a.pkg", &std::fs::read(dir.path().join("a.pkg")).unwrap())])).is_some());
}

#[test]
fn what_cannot_be_read_is_never_called_clean() {
    let dir = folder();
    sh(dir.path(), "zip -qrP secret locked.zip in; zip -qr a.zip in; tar -czf a.tgz in; cp a.tgz x; head -c 150 x > cut.tgz; head -c 200 a.zip > cut.zip");
    let read = |name: &str| std::fs::read(dir.path().join(name)).unwrap();
    assert!(skipped(&scan(&[("locked.zip", &read("locked.zip"))])).contains(&Reason::Encrypted));
    for name in ["cut.zip", "cut.tgz"] {
        assert!(skipped(&scan(&[(name, &read(name))])).contains(&Reason::Broken), "{name}");
    }
    assert_eq!(skipped(&scan(&[("a.rar", b"Rar!\x1a\x07\x01\x00")])), [Reason::Unsupported]);
    let mut image = vec![0; 2048];
    image[1536..1540].copy_from_slice(b"koly");
    assert_eq!(skipped(&scan(&[("a.dmg", &image)])), [Reason::ImageInside]);
}

#[test]
fn a_harmful_entry_next_to_a_locked_one_is_found() {
    let dir = folder();
    sh(dir.path(), "zip -qP secret mix.zip in/hello.txt; zip -q mix.zip in/deep/bad.com");
    let result = scan(&[("mix.zip", &std::fs::read(dir.path().join("mix.zip")).unwrap())]);
    assert!(found(&result).is_some() && skipped(&result) == [Reason::Encrypted], "{result:?}");
}

#[test]
fn two_entries_with_one_name_are_noticed() {
    let dir = folder();
    sh(dir.path(), "cp in/deep/bad.com aa.com; cp in/hello.txt bb.com; zip -q0 dup.zip aa.com bb.com");
    let mut data = std::fs::read(dir.path().join("dup.zip")).unwrap();
    while let Some(at) = data.windows(6).position(|w| w == b"bb.com") {
        data[at..at + 6].copy_from_slice(b"aa.com");
    }
    let result = scan(&[("dup.zip", &data)]);
    assert!(found(&result).is_some() || skipped(&result) == [Reason::Broken], "{result:?}");
}

#[test]
fn a_bomb_stops_at_the_limits() {
    // Archives inside archives, deeper than anyone needs.
    let dir = folder();
    sh(dir.path(), "cp in/hello.txt f0; for i in 1 2 3 4 5 6 7 8 9 10; do gzip -c f$((i-1)) > f$i; done");
    assert_eq!(skipped(&scan(&[("f10", &std::fs::read(dir.path().join("f10")).unwrap())])), [Reason::TooDeep]);
    // One entry that grows a thousand times.
    sh(dir.path(), "dd if=/dev/zero bs=1m count=600 2>/dev/null | gzip -1 > big.gz");
    assert_eq!(skipped(&scan(&[("big.gz", &std::fs::read(dir.path().join("big.gz")).unwrap())])), [Reason::TooBig]);
}

#[test]
fn programs_dressed_as_documents() {
    let program: &[u8] = b"\xcf\xfa\xed\xfe\x07\0\0\x01";
    for (name, data) in [
        ("Invoice.pdf.app/Contents/Info.plist", b"x".as_slice()),
        ("Photo.jpg       .command", b"echo"),
        ("report.pdf", program),
        ("ann\u{202e}fdp.app/Contents/x", b"x"),
        ("cv.docx", b"#!/bin/sh"),
    ] {
        assert_eq!(suspicious(&scan(&[(name, data)])), 1, "{name}");
    }
    let class = b"\xca\xfe\xba\xbe\0\0\0\x34";
    for (name, data) in [
        ("My.App.app/Contents/MacOS/x", program),
        ("notes.txt", b"#!/bin/sh"),
        ("lib.jpg", class),
        ("v1.2.pkg", b"x"),
        ("pdf.app/a", b"x"),
    ] {
        assert_eq!(suspicious(&scan(&[(name, data)])), 0, "{name}");
    }
    // A bundle with many files gives one warning.
    assert_eq!(suspicious(&scan(&[("A.pdf.app/1", b"x"), ("A.pdf.app/2", b"x")])), 1);
}

#[test]
fn reports_cannot_hide_a_name() {
    let result = scan(&[("a\u{202e}\n.com", &eicar())]);
    assert_eq!(found(&result), Some("a\u{fffd}\u{fffd}.com"));
}

#[test]
fn a_script_that_asks_for_the_password_and_takes_the_keychain() {
    let script = b"display dialog \"Update\" default answer \"\" with hidden answer\ncp ~/Library/Keychains/login.keychain-db /tmp\ncp \"Login Data\" /tmp";
    assert_eq!(suspicious(&scan(&[("x.applescript", script)])), 1);
}

#[test]
fn garbage_never_panics() {
    // Real headers with damaged bodies, changed the same way on every run.
    let dir = folder();
    sh(dir.path(), "zip -qr a.zip in; tar -czf a.tgz in; tar -cJf a.txz in; tar -cf a.7z --format 7zip in; pkgbuild --quiet --root in --identifier t.f a.pkg; find in | cpio -o -H odc > a.cpio 2>/dev/null");
    let mut seed = 7u32;
    for name in ["a.zip", "a.tgz", "a.txz", "a.7z", "a.pkg", "a.cpio"] {
        let good = std::fs::read(dir.path().join(name)).unwrap();
        for _ in 0..60 {
            let mut data = good.clone();
            for _ in 0..4 {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let at = 6 + seed as usize % (data.len() - 6);
                data[at] = (seed >> 24) as u8;
            }
            scan(&[(name, &data)]);
        }
    }
}

/// Neither found nor reported as unread: that would be a false "clean".
fn missed(name: &str, data: &[u8]) -> bool {
    let result = scan(&[(name, data)]);
    found(&result).is_none() && skipped(&result).is_empty()
}

fn replace(data: &mut [u8], from: &[u8], to: &[u8]) {
    while let Some(at) = data.windows(from.len()).position(|w| w == from) {
        data[at..at + from.len()].copy_from_slice(to);
    }
}

#[test]
fn a_zip_that_differs_from_its_index_is_not_clean() {
    let dir = folder();
    sh(
        dir.path(),
        "cp in/deep/bad.com bad.com; cp in/hello.txt ok.txt; zip -q both.zip ok.txt bad.com; zip -q good.zip ok.txt; zip -q bad.zip bad.com; zip -q0 stored.zip ok.txt",
    );
    let read = |name: &str| std::fs::read(dir.path().join(name)).unwrap();
    let (both, good, bad) = (read("both.zip"), read("good.zip"), read("bad.zip"));
    let end = |data: &[u8]| data.windows(4).rposition(|w| w == b"PK\x05\x06").unwrap();
    let index = |data: &[u8]| u32::from_le_bytes(data[end(data) + 16..end(data) + 20].try_into().unwrap()) as usize;

    // The end record promises one entry, the index has two.
    let mut count = both.clone();
    let at = end(&count);
    count[at + 8] = 1;
    count[at + 10] = 1;
    assert!(!missed("count.zip", &count));

    // An entry that the index does not list.
    let mut hidden = bad[..index(&bad)].to_vec();
    let base = hidden.len() as u32;
    let first = good.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
    hidden.extend_from_slice(&good);
    let (entry, at) = (base as usize + first + 42, base as usize + end(&good) + 16);
    hidden[entry..entry + 4].copy_from_slice(&base.to_le_bytes());
    let moved = index(&good) as u32 + base;
    hidden[at..at + 4].copy_from_slice(&moved.to_le_bytes());
    assert!(!missed("hidden.zip", &hidden));

    assert!(!missed("joined.zip", &[bad.clone(), good.clone()].concat()));
    assert!(!missed("prefix.zip", &[b"junk".to_vec(), bad.clone()].concat()));
    assert!(!missed("tail.zip", &[good.clone(), bad.clone(), vec![b'x'; 80_000]].concat()));

    // A name that looks like a folder, but has content.
    let mut folder_name = bad.clone();
    replace(&mut folder_name, b"bad.com", b"bad.co\\");
    assert!(!missed("backslash.zip", &folder_name));

    // Ordinary archives must not suffer: with a comment, a prefix, a zip inside and an empty one.
    sh(dir.path(), "mkdir d; cp good.zip d; ditto -c -k d ditto.zip; ditto -c -k --sequesterRsrc --keepParent in/hello.txt d2.zip; echo note | zip -qz good.zip >/dev/null; zip -q0 outer.zip stored.zip good.zip; zip -qr folders.zip d; printf '#!/bin/sh\\nexit\\n' > self.zip; cat stored.zip >> self.zip; zip -qA self.zip");
    for name in ["ditto.zip", "d2.zip", "good.zip", "outer.zip", "folders.zip", "self.zip"] {
        assert_eq!(skipped(&scan(&[(name, &read(name))])), [], "{name}");
    }
    let empty = [b"PK\x05\x06".as_slice(), &[0; 18]].concat();
    assert_eq!(skipped(&scan(&[("empty.zip", &empty)])), []);
}

/// macOS keeps the extended attributes of `x.zip` in an entry named `._x.zip`.
#[test]
fn notes_that_macos_adds_to_an_archive_are_not_archives() {
    let dir = folder();
    sh(
        dir.path(),
        "mkdir d; zip -q d/good.zip in/hello.txt; xattr -w com.example.note hi d/good.zip; xattr -w com.apple.ResourceFork fork d/good.zip; ditto -c -k d flat.zip; ditto -c -k --sequesterRsrc d aside.zip",
    );
    let read = |name: &str| std::fs::read(dir.path().join(name)).unwrap();
    for name in ["flat.zip", "aside.zip"] {
        let data = read(name);
        assert!(data.windows(10).any(|w| w == b"._good.zip"), "{name} has no note");
        assert_eq!(skipped(&scan(&[(name, &data)])), [], "{name}");
    }

    // The exception is for the whole of such a note and for nothing that looks like one.
    let note = {
        let mut note = vec![0, 5, 0x16, 7, 0, 2, 0, 0];
        note.extend_from_slice(b"Mac OS X        ");
        note.extend_from_slice(&[0, 2]);
        for part in [[9u32, 50, 32], [2, 82, 0]] {
            note.extend(part.iter().flat_map(|n| n.to_be_bytes()));
        }
        note.resize(82, 0);
        note
    };
    assert_eq!(skipped(&scan(&[("._x.rar", &note)])), []);
    let mut other_part = note.clone();
    other_part[29] = 1;
    for (name, data) in [
        ("x.rar", note.clone()),
        ("._x.rar", [note.as_slice(), b"Rar!\x1a\x07\x01\x00"].concat()),
        ("._x.rar", note[..60].to_vec()),
        ("._x.rar", note[..8].to_vec()),
        ("._x.rar", other_part),
        ("._x.zip", b"not a note".to_vec()),
    ] {
        assert_eq!(skipped(&scan(&[(name, &data)])), [Reason::Unsupported], "{name} {}", data.len());
    }
}

fn tar(name: &str, kind: u8, magic: &[u8], content: &[u8]) -> Vec<u8> {
    let mut head = vec![0; 512];
    head[..name.len()].copy_from_slice(name.as_bytes());
    head[100..107].copy_from_slice(b"0000644");
    head[124..135].copy_from_slice(format!("{:011o}", content.len()).as_bytes());
    head[136..147].copy_from_slice(b"00000000000");
    head[156] = kind;
    head[257..257 + magic.len()].copy_from_slice(magic);
    head[148..156].copy_from_slice(b"        ");
    let sum: u32 = head.iter().map(|b| u32::from(*b)).sum();
    head[148..156].copy_from_slice(format!("{sum:06o}\0 ").as_bytes());
    head.extend_from_slice(content);
    head.resize(head.len().next_multiple_of(512) + 1024, 0);
    head
}

#[test]
fn unusual_archives_are_read_or_reported() {
    let bad = eicar();
    for (name, data) in [
        ("plain", tar("bad.com", b'0', b"ustar\x0000", &bad)),
        ("unknown type", tar("bad.com", b'9', b"ustar\x0000", &bad)),
        ("a folder with content", tar("bad", b'5', b"ustar\x0000", &bad)),
        ("the oldest form", tar("bad.com", 0, b"", &bad)),
        ("a second archive after the first", [tar("ok", b'0', b"ustar\x0000", b"ok"), tar("bad.com", b'0', b"ustar\x0000", &bad)].concat()),
        ("a name that looks like a zip", tar("PK\x03\x04", b'0', b"ustar\x0000", &bad)),
        ("a static library", [b"!<arch>\nbad.com/        0           0     0     644     68        `\n".as_slice(), &bad].concat()),
    ] {
        assert!(!missed("x", &data), "{name}");
    }
    let dir = folder();
    sh(
        dir.path(),
        "echo in/deep/bad.com | cpio -o -H odc > a.cpio 2>/dev/null; echo in/deep/bad.com | cpio -o -H bin > bin.cpio 2>/dev/null; tar -cf - in | xz --format=lzma > a.lzma 2>/dev/null || tar --lzma -cf a.lzma in; aa archive -d in -o a.aar",
    );
    let read = |name: &str| std::fs::read(dir.path().join(name)).unwrap();
    let mut mode = read("a.cpio");
    mode[18..24].copy_from_slice(b"000644");
    assert!(!missed("no-type.cpio", &mode));
    for name in ["bin.cpio", "a.lzma", "a.aar"] {
        assert!(!missed(name, &read(name)), "{name}");
    }
    assert!(!missed("page.dmg", b"<html>this is not an image"));
}

#[test]
fn disk_images_are_known_by_content() {
    let dir = folder();
    sh(
        dir.path(),
        "hdiutil create -quiet -srcfolder in -format UDZO z.dmg; hdiutil create -quiet -srcfolder in -format UDRO ro.dmg; hdiutil create -quiet -srcfolder in -format UDBZ bz.dmg; hdiutil create -quiet -size 2m -fs HFS+ -type SPARSE s; hdiutil makehybrid -quiet -iso -joliet -o i.iso in; hdiutil create -quiet -size 2m -layout NONE -fs HFS+ raw.dmg; hdiutil create -quiet -size 2m -fs 'MS-DOS FAT12' -layout MBRSPUD mbr.dmg",
    );
    for name in ["z.dmg", "ro.dmg", "bz.dmg", "s.sparseimage", "i.iso", "raw.dmg", "mbr.dmg"] {
        let mut data = std::fs::read(dir.path().join(name)).unwrap();
        if matches!(name, "raw.dmg" | "mbr.dmg") {
            data.truncate(data.len() - 512); // without the trailer that Apple's tool adds
        }
        assert!(skipped(&scan(&[("x", &data)])).contains(&Reason::ImageInside), "{name}");
        // The host opens it, so nothing is left to report.
        let mut input = Vec::new();
        fnq_wire::write_rules(&mut input, &fnq_wire::Rules::default()).unwrap();
        fnq_wire::write_header(&mut input, name, data.len() as u64, true).unwrap();
        input.extend_from_slice(&data);
        let mut output = Vec::new();
        fnq_scan::serve(&mut input.as_slice(), &mut output).unwrap();
        assert!(!String::from_utf8(output).unwrap().contains("skipped"), "{name}");
    }
}

#[test]
fn compressed_files_may_be_padded_and_joined() {
    let dir = folder();
    sh(dir.path(), "tar -cf a.tar in; gzip -c a.tar > a.gz; bzip2 -c a.tar > a.bz; gzip -c in/hello.txt > h.gz; bzip2 -c in/hello.txt > h.bz");
    let read = |name: &str| std::fs::read(dir.path().join(name)).unwrap();
    for (small, bad) in [("h.gz", "a.gz"), ("h.bz", "a.bz")] {
        assert_eq!(skipped(&scan(&[("x", &[read(small), vec![0; 900]].concat())])), [], "{small}");
        assert!(found(&scan(&[("x", &[read(bad), vec![0; 900]].concat())])).is_some(), "{bad}");
        assert_eq!(skipped(&scan(&[("x", &[read(small), b"more".to_vec()].concat())])), [Reason::Broken], "{small}");
    }
    let mut text = vec![b'a'; 2000];
    text[257..262].copy_from_slice(b"ustar");
    assert_eq!(skipped(&scan(&[("headers.js", &text)])), []);
    // The second member holds the rest of one file.
    let whole = eicar();
    std::fs::write(dir.path().join("1"), &whole[..20]).unwrap();
    std::fs::write(dir.path().join("2"), &whole[20..]).unwrap();
    sh(dir.path(), "gzip -c 1 > j.gz; gzip -c 2 >> j.gz; bzip2 -c 1 > j.bz; bzip2 -c 2 >> j.bz");
    assert!(!missed("j.gz", &read("j.gz")) && found(&scan(&[("j.gz", &read("j.gz"))])).is_some());
    assert!(found(&scan(&[("j.bz", &read("j.bz"))])).is_some());
}
