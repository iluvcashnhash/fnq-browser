/** What a finished browser looks like on the disk: FnQ.app on a Mac, a folder with the program fnq-browser on Linux. */
import { join, resolve } from "node:path";

const mac = process.platform === "darwin";
/** The browser itself. */
export const browserOf = (app) => join(resolve(app), mac ? "Contents/MacOS/FnQ" : "fnq-browser");
/** Where the browser looks for the file that names fnq's program. */
export const manifestsOf = (app) => join(resolve(app), mac ? "Contents/Resources/fnq" : "fnq");
/** fnq's programs in it. The first previews for Linux have only two. */
export const PROGRAMS = mac
  ? ["fnq-host", "fnq-scan", "fnq-clean", "fnq-book", "fnq-media", "fnq-russian", "fnq-voice", "fnq-mac", "fnq-heic", "fnq-translate", "fnq-apple"]
  : ["fnq-host", "fnq-book"];
