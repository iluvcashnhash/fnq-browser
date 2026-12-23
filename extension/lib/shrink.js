/** Makes a picture small enough to be kept many times over. The original stays where it is. */
const MOST = 380 * 1024; // the host takes a little more

/** Fills `w` × `h` and cuts off the rest. Without `h` the picture keeps its shape and is at most `w` wide and high. */
export async function shrink(file, w, h) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw Object.assign(new Error("not a picture"), { code: "not_a_picture" }); });
    const [iw, ih] = [image.naturalWidth || w, image.naturalHeight || h || w]; // drawings can be without a size
    const scale = h ? Math.max(w / iw, h / ih) : Math.min(1, w / iw, w / ih);
    const size = h ? [w, h] : [Math.max(1, Math.round(iw * scale)), Math.max(1, Math.round(ih * scale))];
    const canvas = new OffscreenCanvas(...size);
    const pen = canvas.getContext("2d");
    pen.imageSmoothingQuality = "high";
    pen.drawImage(image, (size[0] - iw * scale) / 2, (size[1] - ih * scale) / 2, iw * scale, ih * scale);
    for (let quality = 0.9; ; quality -= 0.15) {
      const blob = await canvas.convertToBlob({ type: "image/webp", quality });
      if (blob.size <= MOST || quality < 0.3) return new File([blob], file.name || "picture", { type: blob.type });
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Lets the owner choose a picture. Null when they change their mind. */
export const choosePicture = () => new Promise((done) => {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", oncancel: () => done(null) });
  input.onchange = () => done(input.files[0] ?? null);
  input.click();
});
