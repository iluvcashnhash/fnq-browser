//! Compiles the small Swift programs that ship inside this one.

use std::path::Path;
use std::process::Command;

fn main() {
    println!("cargo::rerun-if-changed=build.rs");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let out = std::env::var("OUT_DIR").expect("cargo sets OUT_DIR");
    let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        _ => "x86_64",
    };
    let programs: [(&[&str], &str); 5] = [
        (&["mac/helper.swift"], "fnq-mac"),
        (&["mac/heic.swift"], "fnq-heic"),
        (&["mac/media.swift"], "fnq-apple"),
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
    translator(Path::new(&out), arch);
}

/// Apple's interface for translation came with macOS 15. Command line tools from before do not know it, although the
/// system has it. For them its description lies in `mac/translate`, and the names are found when the program starts.
fn translator(out: &Path, arch: &str) {
    println!("cargo::rerun-if-changed=mac/translate");
    println!("cargo::rerun-if-env-changed=SDKROOT");
    let sdk = Command::new("xcrun").args(["--sdk", "macosx", "--show-sdk-path"]).output().expect("xcrun is missing; install it with: xcode-select --install");
    let sdk = String::from_utf8_lossy(&sdk.stdout).trim().to_owned();
    let mut swift = Command::new("swiftc");
    swift.args(["-O", "-target", &format!("{arch}-apple-macos13.0"), "mac/translate/main.swift", "-o"]).arg(out.join("fnq-translate"));
    if !Path::new(&sdk).join("System/Library/Frameworks/Translation.framework/Modules/Translation.swiftmodule").exists() {
        let modules = out.join("translate-interface");
        for name in ["Translation", "_Translation_SwiftUI"] {
            let text = std::fs::read_to_string(format!("mac/translate/{name}.swiftinterface")).expect("the interface is in the repository");
            let module = modules.join(format!("{name}.swiftmodule"));
            std::fs::create_dir_all(&module).expect("OUT_DIR can be written");
            std::fs::write(module.join(format!("{arch}-apple-macos.swiftinterface")), text.replace("ARCH", arch)).expect("OUT_DIR can be written");
        }
        swift.args(["-D", "FNQ_INTERFACE", "-I"]).arg(modules);
        for flag in ["-weak_framework", "Translation", "-weak_framework", "_Translation_SwiftUI", "-undefined", "dynamic_lookup"] {
            swift.args(["-Xlinker", flag]);
        }
    }
    assert!(swift.status().expect("swiftc is missing; install it with: xcode-select --install").success(), "fnq-translate did not compile");
}
