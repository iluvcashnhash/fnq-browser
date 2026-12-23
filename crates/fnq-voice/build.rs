//! Compiles the speech engine, but only for the feature `qwen`.

fn main() {
    println!("cargo::rerun-if-changed=build.rs");
    #[cfg(feature = "qwen")]
    engine();
}

#[cfg(feature = "qwen")]
fn engine() {
    let source = std::path::Path::new("vendor/qwentts.cpp");
    assert!(source.join("ggml/CMakeLists.txt").exists(), "the engine is missing; run: git submodule update --init --recursive");
    println!("cargo::rerun-if-changed=src/shim.cpp");
    println!("cargo::rerun-if-changed=vendor/qwentts.cpp/src");
    // The Metal programs are embedded and compiled by macOS when they are first used, so Xcode is not needed.
    let out = cmake::Config::new(source)
        .profile("Release")
        .define("BUILD_SHARED_LIBS", "OFF")
        .define("GGML_METAL", "ON")
        .define("GGML_METAL_EMBED_LIBRARY", "ON")
        .define("GGML_OPENMP", "OFF")
        .define("GGML_BUILD_TESTS", "OFF")
        .define("GGML_BUILD_EXAMPLES", "OFF")
        .define("CMAKE_OSX_DEPLOYMENT_TARGET", "13.0")
        .build_target("qwen-core")
        .build();
    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .flag("-mmacosx-version-min=13.0")
        .include(source.join("src"))
        .file("src/shim.cpp")
        .compile("fnq-shim");
    let build = out.join("build");
    for dir in ["", "ggml/src", "ggml/src/ggml-metal", "ggml/src/ggml-blas"] {
        println!("cargo::rustc-link-search=native={}", build.join(dir).display());
    }
    for lib in ["qwen-core", "ggml", "ggml-metal", "ggml-blas", "ggml-cpu", "ggml-base"] {
        println!("cargo::rustc-link-lib=static={lib}");
    }
    for framework in ["Foundation", "Metal", "MetalKit", "Accelerate"] {
        println!("cargo::rustc-link-lib=framework={framework}");
    }
    println!("cargo::rustc-link-lib=c++");
    // The engine asks which macOS it runs on. The answer is in clang's own library, which Rust leaves out.
    let clang = std::process::Command::new("cc").arg("--print-runtime-dir").output().expect("cc is missing; install it with: xcode-select --install");
    println!("cargo::rustc-link-search=native={}", String::from_utf8_lossy(&clang.stdout).trim());
    println!("cargo::rustc-link-lib=static=clang_rt.osx");
}
