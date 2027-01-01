# Build it yourself

This builds fnq as an extension with its programs, to load into Helium. How the whole browser is built is in [`engine/`](../engine/README.md).

You need macOS 13 or later, [Rust](https://rustup.rs), Apple's command line tools (`xcode-select --install`) and [Helium](https://github.com/imputnet/helium-macos/releases).

```sh
cargo build --release
./target/release/fnq-host install
```

The build takes several minutes the first time. Then open `chrome://extensions` in Helium, turn on developer mode, choose **Load unpacked** and pick the `extension` folder. Load the `theme` folder the same way to give the tabs and the address bar the same dark navy colors. `fnq-host uninstall` removes the local part and keeps your data.

To update, build and run `fnq-host install` first and only then replace the `extension` folder. fnq notices new files when Helium starts and loads them by itself. If Helium is running, a new tab offers to restart fnq. Its tabs stay open, but the vault locks and reading aloud stops.

## Reading aloud

This needs an Apple silicon Mac, about 5 GB of free memory while reading and 3.6 GB on disk. English and languages in other scripts are read by [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS), Russian by [Silero](https://github.com/snakers4/silero-models) v5.6, which has five Russian voices. The engine for Qwen, [qwentts.cpp](https://github.com/ServeurpersoCom/qwentts.cpp), is built separately and needs [CMake](https://cmake.org/download/):

```sh
git submodule update --init --recursive
cargo build --release -p fnq-voice --features qwen
./target/release/fnq-host install
```

This builds two programs, `fnq-voice` for Qwen and `fnq-russian` for Silero. The first use offers to download the voices from Hugging Face and from the releases of this repository. fnq checks them against known checksums. The better of the two Qwen models reads while your Mac keeps up with the speed that you chose, and the faster one takes over when it does not. The programs that speak have no access to the network or to your own files. A shortcut can be set at `chrome://extensions/shortcuts`. Numbers and English words inside a Russian sentence are said in Russian. Some stresses may be wrong.

The files of the Russian voice are made by [`tools/silero/convert.py`](../tools/silero/convert.py) from the weights of Silero and, for words whose stress depends on the meaning, of [RUAccent](https://github.com/Den4ikAI/ruaccent). **Silero's Russian weights are licensed under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): they must not be used commercially.** RUAccent is under the MIT license. Files that you made yourself go into `~/Library/Application Support/fnq/voices`; fnq uses them when their names and sizes are those in `crates/fnq-host/src/models.rs`, and checks checksums only of what it downloads. Without the Russian files everything else can be read, and a Russian text offers to download them.

## Tests

```sh
cargo test --workspace
cargo build -p fnq-host -p fnq-scan -p fnq-clean -p fnq-voice -p fnq-book -p fnq-media --features fnq-host/insecure-test-key,fnq-voice/fake --target-dir target/e2e
cargo build -p fnq-phone --example pocket --target-dir target/e2e
cd tests/e2e && npm install && FNQ_CHROMIUM="/path/to/chromium" npm test
```

`FNQ_CHROMIUM` must point to Chromium, Chrome for Testing or Helium. The tests with pasted pictures also need `FNQ_SHELL`, a Chromium headless shell, and are skipped without it.
