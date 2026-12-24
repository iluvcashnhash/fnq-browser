//! Compiles the small Swift programs that ship inside this one.

use std::path::Path;
use std::process::Command;

fn main() {
    let out = std::env::var("OUT_DIR").expect("cargo sets OUT_DIR");
    let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        _ => "x86_64",
    };
    let programs: [(&[&str], &str); 4] = [
        (&["mac/helper.swift"], "fnq-mac"),
        (&["mac/heic.swift"], "fnq-heic"),
        (&["mac/icloud.swift"], "fnq-icloud"),
        (&["mac/calendar/events.swift", "mac/calendar/guest.swift", "mac/calendar/main.swift"], "fnq-calendar"),
    ];
    for (sources, program) in programs {
        for source in sources {
            println!("cargo::rerun-if-changed={source}");
        }
        let status = Command::new("swiftc")
            .args(["-O", "-target", &format!("{arch}-apple-macos13.0")])
            .args(sources)
            .arg("-o")
            .arg(Path::new(&out).join(program))
            .status()
            .expect("swiftc is missing; install it with: xcode-select --install");
        assert!(status.success(), "{program} did not compile");
    }
}
