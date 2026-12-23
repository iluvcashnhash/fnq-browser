//! Compiles the small Swift programs that ship inside this one.

use std::path::Path;
use std::process::Command;

fn main() {
    let out = std::env::var("OUT_DIR").expect("cargo sets OUT_DIR");
    let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        _ => "x86_64",
    };
    for (source, program) in [("mac/helper.swift", "fnq-mac"), ("mac/heic.swift", "fnq-heic")] {
        println!("cargo::rerun-if-changed={source}");
        let status = Command::new("swiftc")
            .args(["-O", "-target", &format!("{arch}-apple-macos13.0"), source, "-o"])
            .arg(Path::new(&out).join(program))
            .status()
            .expect("swiftc is missing; install it with: xcode-select --install");
        assert!(status.success(), "{source} did not compile");
    }
}
