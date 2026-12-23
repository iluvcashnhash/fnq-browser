/** Draws how a folder looks: its avatar and its cover. */
import { el } from "./ui.js";
import { urlOf } from "./canvas/media.js";

export const SIGNS = ["book", "cap", "work", "code", "game", "music", "film", "camera", "plane", "pin", "car", "cart", "money",
  "cup", "house", "heart", "star", "bolt", "leaf", "paw", "ball", "flask", "chat", "gift", "brush", "globe"];

export function sign(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `icons/signs.svg#${name}`);
  svg.append(use);
  return svg;
}

/** A picture that is still being chosen has a `url`. The others come from the host. */
function image(picture, props) {
  const img = el("img", { alt: "", draggable: false, ...props });
  if (picture.url) img.src = picture.url;
  else urlOf(picture).then((url) => { img.src = url; }, () => img.remove());
  return img;
}

/** Null when the folder has none. */
export function avatarOf({ look }) {
  const avatar = look?.avatar;
  if (!avatar) return null;
  return el("span", { class: `avatar ${avatar.kind}`, "aria-hidden": "true" },
    avatar.kind === "picture" ? image(avatar) : avatar.kind === "emoji" ? avatar.text : sign(avatar.name));
}

export const coverOf = ({ look }) => look?.cover?.kind ?? "plain";
export const coverImage = ({ look }) => (coverOf({ look }) === "picture" ? image(look.cover, { class: "cover-image" }) : null);
