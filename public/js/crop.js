// Move and zoom a photo inside a square. What you see is exactly what is saved.
const BIG = 512, SMALL = 288, MOST_ZOOM = 5;

const toJpeg = (canvas, quality) => new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("photo"))), "image/jpeg", quality));

function square(size) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  return canvas;
}

async function picture(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch { throw new Error("photo"); } finally { URL.revokeObjectURL(url); }
}

/** Shrinks a camera photo to a sensible size. This also drops hidden details such as where it was taken. */
export async function shrink(file) {
  const img = await picture(file);
  const scale = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ink = canvas.getContext("2d");
  ink.fillStyle = "#fff";
  ink.fillRect(0, 0, canvas.width, canvas.height);
  ink.imageSmoothingQuality = "high";
  ink.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await toJpeg(canvas, 0.88);
  canvas.width = canvas.height = 0; // iPhones are short of canvas memory
  return blob;
}

/** First guess at a crop: the whole width, a little above the middle, where faces usually are. */
function firstView(img) {
  const w = img.naturalWidth, h = img.naturalHeight, side = Math.min(w, h);
  return { x: w / 2, y: side / 2 + (h - side) * 0.3, zoom: 1 };
}

function draw(canvas, img, { x, y, zoom }) {
  const side = Math.min(img.naturalWidth, img.naturalHeight) / zoom;
  const ink = canvas.getContext("2d");
  ink.imageSmoothingQuality = "high";
  ink.drawImage(img, x - side / 2, y - side / 2, side, side, 0, 0, canvas.width, canvas.height);
}

async function cut(img, view) {
  const [big, small] = [square(BIG), square(SMALL)];
  draw(big, img, view);
  draw(small, img, view);
  return { big: await toJpeg(big, 0.86), small: await toJpeg(small, 0.84) };
}

export async function autoCrop(blob) {
  const img = await picture(blob);
  return cut(img, firstView(img));
}

export function createCropper(canvas, slider) {
  let img = null, view = null, changed = false;
  const fingers = new Map();
  canvas.width = canvas.height = BIG;
  slider.min = 1; slider.max = MOST_ZOOM; slider.step = 0.01;

  function show() {
    const w = img.naturalWidth, h = img.naturalHeight;
    view.zoom = Math.min(MOST_ZOOM, Math.max(1, view.zoom));
    const half = Math.min(w, h) / view.zoom / 2;
    view.x = Math.min(w - half, Math.max(half, view.x));
    view.y = Math.min(h - half, Math.max(half, view.y));
    slider.value = view.zoom;
    draw(canvas, img, view);
  }
  const middle = () => {
    const all = [...fingers.values()];
    const x = all.reduce((n, f) => n + f.x, 0) / all.length, y = all.reduce((n, f) => n + f.y, 0) / all.length;
    return { x, y, spread: all.length > 1 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0 };
  };

  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!fingers.has(e.pointerId) || !img) return;
    const before = middle();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = middle();
    if (before.spread && after.spread) view.zoom *= after.spread / before.spread;
    const perPixel = Math.min(img.naturalWidth, img.naturalHeight) / view.zoom / canvas.clientWidth;
    view.x -= (after.x - before.x) * perPixel;
    view.y -= (after.y - before.y) * perPixel;
    changed = true;
    show();
  });
  for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, (e) => fingers.delete(e.pointerId));
  slider.addEventListener("input", () => { if (img) { view.zoom = Number(slider.value); changed = true; show(); } });

  return {
    clear() { img = null; changed = false; fingers.clear(); canvas.getContext("2d").clearRect(0, 0, BIG, BIG); },
    /** `fresh` means the picture itself is new, so it must be saved even if it is not moved. */
    async load(blob, { fresh = false, at } = {}) {
      img = await picture(blob);
      view = at ? { ...at } : firstView(img);
      changed = fresh;
      show();
    },
    where: () => view && { ...view },
    /** The finished pictures, or null if nothing was changed. */
    finish: async () => (img && changed ? cut(img, view) : null),
  };
}
