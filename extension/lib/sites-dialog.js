/** The sites whose links from other programs open in one folder. */
import { attempt, el, host, icon, t } from "./ui.js";
import { showDialog } from "./dialog.js";

export const editSites = attempt(async (folder) => {
  const list = el("ul", { class: "items" });
  const draw = async () => {
    const mine = (await host("route_list")).routes.filter((r) => r.folder === folder.id);
    list.replaceChildren(...mine.map(({ site }) => el("li", { class: "site" }, el("span", { class: "ellipsis" }, site),
      el("button", { class: "square", type: "button", "aria-label": t("incomingRemove", site), title: t("incomingRemove", site), onclick: attempt(async () => {
        await host("route_set", { site, folder: null });
        await draw();
      }) }, icon("close")))));
  };
  await draw();
  const field = el("input", { name: "site", maxLength: 2000, autocomplete: "off", placeholder: t("incomingSite"), "aria-label": t("incomingSite") });
  const dialog = el("dialog", { id: "sites" }, el("h2", {}, t("incomingSitesTitle", folder.name)),
    el("div", { class: "stack" }, el("p", { class: "muted" }, t("incomingSitesHow")), list,
      el("form", { class: "row", onsubmit: attempt(async (e) => {
        e.preventDefault();
        if (!field.value.trim()) return;
        await host("route_set", { site: field.value, folder: folder.id });
        field.value = "";
        await draw();
      }) }, field, el("button", { class: "button main" }, t("incomingAdd"))),
      el("div", { class: "row end" }, el("button", { class: "button", type: "button", onclick: () => dialog.close() }, t("close")))));
  showDialog(dialog);
  field.focus();
});
