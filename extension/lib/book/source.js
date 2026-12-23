/** Gets a book from the host piece by piece, and keeps what was used last. */
import { host } from "../ui.js";
import { textOf, textOfPage } from "./text.js";

const PARTS = 16;
const PICTURES = 80;

/** Remembers answers. A failed one is forgotten, so that it can be asked for again. */
function kept(most, get, drop = () => {}) {
  const all = new Map();
  return (key) => {
    const old = all.get(key);
    const value = old ?? get(key);
    all.delete(key);
    all.set(key, value);
    if (!old) value.catch(() => all.delete(key));
    for (const [first, gone] of all) {
      if (all.size <= most) break;
      all.delete(first);
      gone.then(drop, () => {});
    }
    return value;
  };
}

export class Source {
  constructor(id, paged) {
    this.part = kept(PARTS, async (part) => {
      const { body, pictures } = await host("book_part", { id, part });
      return { body, pictures, text: paged ? textOfPage(body) : textOf(body) };
    });
    this.picture = kept(PICTURES, async (picture) => {
      const pieces = [];
      let mime;
      for (let from = 0; from !== null;) {
        const piece = await host("book_picture", { id, picture, from });
        pieces.push(Uint8Array.fromBase64(piece.data));
        mime = piece.mime;
        from = piece.next;
      }
      return URL.createObjectURL(new Blob(pieces, { type: mime }));
    }, (url) => setTimeout(() => URL.revokeObjectURL(url), 60_000)); // an image may just be reading it
    this.page = async (page, width) => {
      const pieces = [];
      let answer = await host("book_page", { id, page, width });
      const { mime } = answer;
      for (;;) {
        pieces.push(Uint8Array.fromBase64(answer.data));
        if (answer.next === null) break;
        answer = await host("book_rest", { key: answer.next });
      }
      return URL.createObjectURL(new Blob(pieces, { type: mime }));
    };
  }

  /** The text between two places, also across parts. */
  async between(from, to) {
    const texts = [];
    for (let n = from[0]; n <= to[0]; n++) {
      const { text } = await this.part(n);
      texts.push(text.slice(n === from[0] ? from[1] : 0, n === to[0] ? to[1] : undefined));
    }
    return texts.join("\n").trim();
  }
}
