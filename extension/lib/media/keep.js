/** The ways from a film, a song or a photo to boards and folders. */
import { attempt, host, send, t, toast } from "../ui.js";
import { openMenu } from "../menu.js";
import { upload } from "../canvas/media.js";
import { above } from "../tree.js";
import { mediaUrl } from "../web.js";
import { clock } from "./files.js";
import { original } from "./photos.js";

const MOST = 1920; // dots of the longer side: sharp on a board, and not a burden for it

const small = (picture) => {
  const scale = Math.min(1, MOST / Math.max(picture.width, picture.height));
  const canvas = new OffscreenCanvas(Math.round(picture.width * scale), Math.round(picture.height * scale));
  const c = canvas.getContext("2d");
  c.imageSmoothingQuality = "high";
  c.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
};
async function put(windowId, card) {
  const { board } = await send({ action: "media_card", windowId, card });
  toast(board ? t("noteSavedOn", board) : t("noteSaved"), { label: t("openBoard"), run: attempt(() => send({ action: "board", windowId })) });
}
async function picture(windowId, canvas, name, source) {
  const { title, w, h, art } = await upload(new File([await small(canvas)], `${name.replace(/[/\\:]/g, "-").slice(0, 150)}.jpg`, { type: "image/jpeg" }), () => {});
  await put(windowId, { title, body: "", source, w, h, art });
}
const moment = (entry, at, text) => ({ url: mediaUrl(entry.id, { at }), title: `${entry.title}, ${clock(at)}`.slice(0, 300), quote: (text ?? "").slice(0, 2000) });

export const frameToBoard = ({ windowId, entry, at, canvas, text }) => (canvas ? picture(windowId, canvas, `${entry.title} ${clock(at).replaceAll(":", ".")}`, moment(entry, at, text)) : momentToBoard({ windowId, entry, at, text }));
/** A second of a song or a talk, with the words that are said there. */
export const momentToBoard = ({ windowId, entry, at, text }) => put(windowId, { title: text ? "" : entry.title, body: "", source: moment(entry, at, text) });
export const photoToBoard = async ({ windowId, entry, name }) => picture(windowId, await original(entry.id, name), name, { url: mediaUrl(entry.id, { name }), title: name.slice(0, 300), quote: "" });

/** The folders that an entry can be put into. */
export async function folderMenuFor(at, entry) {
  const folders = await host("folder_list");
  if (!folders.length) return toast(t("noFolders"));
  openMenu(at, folders.map((f) => ({ label: f.name, hint: above(folders, f.id) || null, color: f.color, checked: f.items.some((i) => i.target.media === entry.id), run: attempt(async () => {
    await host("item_add_media", { folder: f.id, media: entry.id });
    toast(t("bookInFolder", f.name));
  }) })));
}
