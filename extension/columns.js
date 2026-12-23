/** The question which tabs should stand side by side, in a small window of its own. The menu of a page opens it. */
import { attempt, t } from "./lib/ui.js";
import { pickColumns } from "./lib/pick-columns.js";

document.title = t("columnsTitle");
await attempt(() => pickColumns(Number(new URLSearchParams(location.search).get("window")), () => window.close()))();
