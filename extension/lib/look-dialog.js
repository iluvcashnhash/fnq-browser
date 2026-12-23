/** The dialog that changes how a folder looks. */
import { attempt, el, host, icon, t } from "./ui.js";
import { COLORS } from "./menu.js";
import { SIGNS, avatarOf, coverImage, coverOf, sign } from "./look.js";
import { choosePicture, shrink } from "./shrink.js";
import { upload } from "./canvas/media.js";

const SIZES = { avatar: [192, 192], cover: [800, 400] };
const firstSign = (text) => [...new Intl.Segmenter().segment(text.trim())][0]?.segment ?? "";

/** Sends a picture that was just chosen. One that is there already stays. */
async function stored(part) {
  if (!part?.fresh) return part;
  const { art } = await upload(part.fresh, () => {});
  return { kind: "picture", file: art.file, mime: art.mime, bytes: 0 };
}

export function editLook(folder) {
  const draft = { name: folder.name, color: folder.color, look: { avatar: folder.look?.avatar ?? null, cover: folder.look?.cover ?? { kind: "plain" } } };
  const own = []; // addresses of pictures that were only tried out
  let busy = false;

  const preview = el("div", { class: "tile" });
  const signs = el("div", { class: "signs", role: "group", "aria-label": t("avatar") });
  const covers = el("div", { class: "covers", role: "group", "aria-label": t("cover") });
  const emoji = el("input", { class: "emoji", autocomplete: "off", placeholder: "🌿", "aria-label": t("emoji"), title: t("emojiHow"), oninput: () => {
    const text = firstSign(emoji.value);
    draft.look.avatar = text ? { kind: "emoji", text } : null;
    draw();
  } });
  if (draft.look.avatar?.kind === "emoji") emoji.value = draft.look.avatar.text;

  const setAvatar = (avatar) => { draft.look.avatar = avatar; emoji.value = ""; draw(); };
  const pickFor = (part) => attempt(async () => {
    const file = await choosePicture();
    if (!file) return;
    const fresh = await shrink(file, ...SIZES[part]);
    const url = URL.createObjectURL(fresh);
    own.push(url);
    const picture = { kind: "picture", url, fresh };
    if (part === "avatar") setAvatar(picture);
    else { draft.look.cover = picture; draw(); }
  });
  const choice = (name, on, run, ...inside) => el("button", { type: "button", class: "choice", "aria-pressed": on, "aria-label": name, title: name, onclick: run }, ...inside);

  function draw() {
    const { avatar, cover } = draft.look;
    dialog.dataset.color = draft.color;
    preview.replaceChildren(el("div", { class: "space-card", data: { cover: coverOf(draft) } }, coverImage(draft),
      el("span", { class: "pics" }, avatarOf(draft), el("span", { class: "pic" }, icon("page")), el("span", { class: "pic" }, icon("search"))), el("b", { class: "ellipsis" }, draft.name)));
    const focused = document.activeElement?.title;
    signs.replaceChildren(
      choice(t("noAvatar"), !avatar, () => setAvatar(null), el("span", { class: "dot" })),
      ...SIGNS.map((name) => choice(t(`sign_${name}`), avatar?.kind === "sign" && avatar.name === name, () => setAvatar({ kind: "sign", name }), sign(name))),
    );
    covers.replaceChildren(...["plain", "tint", "solid"].map((kind) => choice(t(`cover_${kind}`), cover.kind === kind, () => { draft.look.cover = { kind }; draw(); }, el("span", { class: `sample ${kind}` }))),
      choice(t("ownPicture"), cover.kind === "picture", pickFor("cover"), icon("picture")));
    // The button under the keyboard was just replaced by its copy.
    if (focused && !dialog.contains(document.activeElement)) [...dialog.querySelectorAll(".choice")].find((b) => b.title === focused)?.focus();
  }

  const dialog = el("dialog", { id: "look" }, el("h2", {}, t("folderLook")), el("form", { onsubmit: attempt(async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    try {
      const look = { avatar: await stored(draft.look.avatar), cover: await stored(draft.look.cover) };
      await host("folder_look", { id: folder.id, look });
      if (draft.color !== folder.color) await host("folder_update", { id: folder.id, name: folder.name, color: draft.color });
      dialog.close();
    } finally { busy = false; }
  }) }, preview,
  el("div", { class: "colors", role: "group", "aria-label": t("color") }, ...COLORS.map((c) =>
    el("input", { type: "radio", name: "color", value: c, checked: c === draft.color, class: "swatch", title: t(`color_${c}`), "aria-label": t(`color_${c}`), data: { color: c }, onchange: () => { draft.color = c; draw(); } }))),
  el("h3", {}, t("avatar")), signs,
  el("div", { class: "row" }, emoji, el("button", { type: "button", class: "button", onclick: pickFor("avatar") }, icon("picture"), t("ownPicture"))),
  el("h3", {}, t("cover")), covers,
  el("div", { class: "row end" }, el("button", { type: "button", class: "button", onclick: () => dialog.close() }, t("cancel")), el("button", { class: "button main", id: "save-look" }, t("save")))));
  dialog.addEventListener("close", () => { dialog.remove(); own.forEach((url) => URL.revokeObjectURL(url)); });
  document.body.append(dialog);
  draw();
  dialog.showModal();
}
