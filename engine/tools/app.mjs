/**
 * What a finished browser looks like on the disk: FnQ.app on a Mac, a folder with the program fnq-browser on Linux, and a
 * folder with FnQ.exe on Windows, where everything else lies in a folder with the number of the version.
 */
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const mac = process.platform === "darwin", windows = process.platform === "win32";
/** The browser itself. */
export const browserOf = (app) => join(resolve(app), mac ? "Contents/MacOS/FnQ" : windows ? "FnQ.exe" : "fnq-browser");
/** Where the browser looks for the file that names fnq's program. */
export const manifestsOf = (app) => join(resolve(app), mac ? "Contents/Resources/fnq" : windows ? join(readdirSync(app).find((name) => /^\d+(\.\d+){3}$/.test(name)), "fnq") : "fnq");
/** fnq's programs in it. The first previews for Linux and Windows have only two. */
export const PROGRAMS = mac
  ? ["fnq-host", "fnq-scan", "fnq-clean", "fnq-book", "fnq-media", "fnq-russian", "fnq-voice", "fnq-mac", "fnq-heic", "fnq-translate", "fnq-apple"]
  : windows ? ["fnq-host.exe", "fnq-book.exe"] : ["fnq-host", "fnq-book"];
