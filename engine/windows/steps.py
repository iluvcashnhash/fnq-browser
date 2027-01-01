#!/usr/bin/env python3
"""The steps of a build for Windows. They run in a checkout of helium-windows after prepare.sh, always in the same place:

  steps.py prepare             gets the source, patches and configures it
  steps.py try <seconds>       compiles only the files that fnq changes, so that a mistake shows early
  steps.py setup <seconds>     compiles only the program that installs the browser, and a small one to stand in for it
  steps.py build <seconds>     goes on until it is finished or the time is over, and writes which of both to build/status
  steps.py collect-setup       puts that program into build/fnq
  steps.py collect             puts what people get into build/fnq
  steps.py pack | unpack       carries the checkout from one job at GitHub to the next, in D:\\progress
"""
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
from argparse import Namespace
from pathlib import Path

ROOT = Path.cwd()
sys.path.insert(0, str(ROOT))
PROGRESS = Path("D:/progress")
MOST = ("chrome", "setup", "mini_installer")


def helium():
    import build  # Helium's build.py
    from scripts import gn, toolchain
    return build, gn, toolchain


def environment():
    """What Visual Studio sets before it compiles."""
    _, _, toolchain = helium()
    said = subprocess.run(f'call "{toolchain._get_vcvars_path()}" >nul && set', shell=True, check=True, capture_output=True, text=True)
    env = dict(line.split("=", 1) for line in said.stdout.splitlines() if "=" in line)
    return env | {"DEPOT_TOOLS_WIN_TOOLCHAIN": "0", "SISO_PATH": str(ROOT / "build/src/third_party/siso/cipd/siso.exe")}


def siso_runs():
    return "siso.exe" in subprocess.run(["tasklist", "/FI", "IMAGENAME eq siso.exe"], capture_output=True, text=True).stdout


def ninja(seconds, *targets):
    """True if all of it is built, and False if the time was over before."""
    source = ROOT / "build/src"
    # A group of its own: the signal that stops the build must not stop this script too.
    build = subprocess.Popen([sys.executable, "third_party/depot_tools/autoninja.py", "-C", "out/Default", *targets],
                             cwd=source, env=environment(), creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
    try:
        code = build.wait(int(seconds))
        if code:
            sys.exit(code)
        return True
    except subprocess.TimeoutExpired:
        pass
    print("The time is over. The build stops and writes down what is done.", flush=True)
    os.kill(build.pid, signal.CTRL_BREAK_EVENT)
    for _ in range(300):
        if not siso_runs():
            print("It has stopped.")
            return False
        time.sleep(1)
    print("It does not stop by itself.")
    subprocess.run(["taskkill", "/F", "/T", "/IM", "siso.exe"])
    return False


def version():
    from scripts import HELIUM_REPO
    import helium_version
    parts = helium_version.get_version_parts(HELIUM_REPO, ROOT)
    return ".".join(str(parts[f"HELIUM_{name}"]) for name in ("MAJOR", "MINOR", "PATCH", "PLATFORM"))


def leads_to_file(link):
    try:
        return link.is_file()
    except OSError:  # Windows does not follow a link to a folder that was made as one to a file.
        return False


def prepare():
    build, gn, _ = helium()
    build.prepare_source(Namespace(tarball=True, arm=False, dev=False, sevenz_path=build.USE_REGISTRY, winrar_path=build.USE_REGISTRY))
    shutil.rmtree(ROOT / "build/download_cache")
    gn.write_args(False, False)
    # Nobody gets the files for looking into crashes, and without them the last steps need less memory and room.
    args = gn.OUT_DIR / "args.gn"
    text = args.read_text()
    assert text.count("\nsymbol_level=1\n") == 1
    args.write_text(text.replace("\nsymbol_level=1\n", "\nsymbol_level=0\n"))
    assert "enable_winsparkle" not in text, "nothing updates FnQ here yet"
    print(args.read_text())
    # A few links in there lead to folders or to nothing. 7-Zip cannot pack them, and nothing for Windows is made of them.
    for folder, folders, files in os.walk(ROOT / "build/src"):
        for path in (Path(folder, name) for name in folders + files):
            if path.is_symlink() and not leads_to_file(path):
                print("A link less:", path.relative_to(ROOT))
                path.unlink()
    gn.gen()


def changed():
    """The files of C++ that fnq changes or brings, without those for other systems."""
    found = set()
    for patch in (ROOT / "fnq/patches").glob("*.patch"):
        found.update(re.findall(r"(?m)^\+\+\+ b/(\S+\.cc)$", patch.read_text(encoding="utf-8")))
    own = ROOT / "fnq/chromium"
    found.update(path.relative_to(own).as_posix() for path in own.rglob("*.cc"))
    return sorted(name for name in found if not re.search(r"_(posix|linux|mac|chromeos)\.cc$", name))


def try_ours(seconds):
    files = [f"../../{name}^" for name in changed()]
    print("\n".join(files), flush=True)
    # -k 0: all mistakes at once, and not one at each try.
    if not ninja(seconds, "-k", "0", "third_party/fnq", "components/helium_onboarding:generated_resources", *files):
        print("The time was over before all of them were compiled.")


def setup(seconds):
    if not ninja(seconds, "setup", "chrome_proxy"):
        sys.exit("The program that installs the browser was not finished in time.")


def build(seconds):
    status = ROOT / "build/status"
    status.unlink(missing_ok=True)
    done = ninja(seconds, *MOST)
    if done:
        assert (ROOT / "build/src/out/Default/FnQ.exe").exists()
    status.write_text("finished" if done else "running")


def collect_setup(folder):
    """The program that installs the browser, and the files of ours that nothing has to be compiled for."""
    folder.mkdir(parents=True)
    source = ROOT / "build/src"
    shutil.copy(source / "out/Default/setup.exe", folder)
    shutil.copy(source / "chrome/app/theme/chromium/win/chromium.ico", folder / "fnq.ico")
    shutil.copytree(ROOT / "fnq/chromium/third_party/fnq/extension", folder / "extension")
    (folder / "version.txt").write_text(version() + "\n", newline="\n")
    print(version())


def collect():
    folder = ROOT / "build/fnq"
    collect_setup(folder)
    # Chromium has laid the files out for the installation already, in an archive that is not compressed.
    subprocess.run(["7z", "x", "-bso0", str(ROOT / "build/src/out/Default/helium.7z"), f"-o{folder}"], check=True)
    (folder / "Helium-bin").rename(folder / "browser")
    assert (folder / "browser/FnQ.exe").exists()
    assert (folder / "browser" / version() / "chrome.dll").exists()


def times():
    """Some of the built files with their exact times: a build that loses them begins anew."""
    out = ROOT / "build/src/out/Default"
    files = sorted((p for folder in ("obj/base", "gen/base") for p in (out / folder).rglob("*") if p.is_file()), key=str)
    return {p.relative_to(ROOT).as_posix(): p.stat().st_mtime_ns for p in files[::20]}


def pack():
    shutil.rmtree(PROGRESS, ignore_errors=True)
    PROGRESS.mkdir()
    (PROGRESS / "times.json").write_text(json.dumps(times()))
    # -mtc: the times as exactly as Windows keeps them. The .git folders are not needed any more.
    subprocess.run(["7z", "a", "-tzip", "-mx=1", "-mtc=on", "-bso0", "-bsp0", str(PROGRESS / "helium.zip"), str(ROOT), "-xr!.git"], check=True)
    size = (PROGRESS / "helium.zip").stat().st_size
    with (PROGRESS / "helium.zip").open("rb") as file:
        digest = hashlib.file_digest(file, "sha256").hexdigest()
    (PROGRESS / "sums.txt").write_text(digest)
    print(f"{size / 2**30:.1f} GiB, {digest}")


def unpack():
    with (PROGRESS / "helium.zip").open("rb") as file:
        assert hashlib.file_digest(file, "sha256").hexdigest() == (PROGRESS / "sums.txt").read_text(), "the download is damaged"
    subprocess.run(["7z", "x", "-aoa", "-bso0", "-bsp0", str(PROGRESS / "helium.zip"), f"-o{ROOT.parent}"], check=True)
    was, now = json.loads((PROGRESS / "times.json").read_text()), times()
    wrong = [name for name in was if was[name] != now.get(name)]
    assert not wrong, f"{len(wrong)} of {len(was)} files have lost their exact times, such as {wrong[0]}"
    print(f"The times of {len(was)} files are exact.")
    shutil.rmtree(PROGRESS)


def collect_alone():
    folder = ROOT / "build/fnq"
    collect_setup(folder)
    shutil.copy(ROOT / "build/src/out/Default/chrome_proxy.exe", folder)


STEPS = {"prepare": prepare, "try": try_ours, "setup": setup, "build": build, "collect": collect, "pack": pack, "unpack": unpack,
         "collect-setup": collect_alone}
if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in STEPS:
        sys.exit(__doc__)
    sys.stdout.reconfigure(line_buffering=True)
    STEPS[sys.argv[1]](*sys.argv[2:])
