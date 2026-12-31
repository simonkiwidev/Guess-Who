"""Cuts the finished art in public/ out of the untouched sheets in art-source/.
Run from the project root:  pip install pillow numpy scipy && python3 tools/cut-art.py
"""
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage

SRC, OUT = Path("art-source"), Path("public")

# pack folder -> sheet -> names, left to right, top row then bottom row
PACKS = {"the-originals": {
    "portraits-01-06": ["walter", "marisol", "dante", "judith", "marcus", "rosie"],
    "portraits-07-12": ["omar", "simone", "alfie", "freya", "mateo", "beatrice"],
    "portraits-13-18": ["desmond", "colette", "jonas", "amina", "harjit", "billie"],
    "portraits-19-24": ["angus", "paula", "victor", "zara", "rocco", "denise"],
}, "ted-lasso": {
    "ted-lasso-01-06": ["ted", "beard", "rebecca", "keeley", "roy", "jamie"],
    "ted-lasso-07-12": ["nate", "higgins", "sam", "dani", "isaac", "colin"],
    "ted-lasso-13-18": ["jan", "zoreaux", "richard", "bumbercatch", "zava", "trent"],
    "ted-lasso-19-24": ["sharon", "rupert", "mae", "will", "phoebe", "sassy"],
}}


def load(name):
    return np.asarray(Image.open(SRC / f"{name}.png").convert("RGB")).astype(float)


def webp(img, path, quality=86):
    img.save(path, "WEBP", quality=quality, method=6, alpha_quality=100)


def seam(profile, guess, reach=10):
    """Strongest brightness jump near the expected join between two squares."""
    lo = guess - reach
    return lo + int(np.argmax(profile[lo : guess + reach])) + 1


def portraits(pack):
    folder = OUT / "packs" / pack
    folder.mkdir(parents=True, exist_ok=True)
    for sheet, names in PACKS[pack].items():
        if not (SRC / f"{sheet}.png").exists():
            print("MISSING", sheet, "so no cards for", ", ".join(names))
            continue
        a = load(sheet)
        h, w, _ = a.shape
        dx = np.abs(np.diff(a, axis=1)).sum(2).mean(0)
        dy = np.abs(np.diff(a, axis=0)).sum(2).mean(1)
        xs = [0, seam(dx, w // 3), seam(dx, 2 * w // 3), w]
        ys = [0, seam(dy, h // 2), h]
        print(sheet, "joins at", xs[1:3], ys[1])
        img = Image.fromarray(a.astype("uint8"))
        for i, name in enumerate(names):
            c, r = i % 3, i // 3
            # 3px inside the joins clears the blended pixels on either side.
            box = xs[c] + 3, ys[r] + 3, xs[c + 1] - 3, ys[r + 1] - 3
            side = min(box[2] - box[0], box[3] - box[1], 512)
            left = box[0] + (box[2] - box[0] - side) // 2
            tile = img.crop((left, box[1], left + side, box[1] + side))
            webp(tile, folder / f"{name}.webp")
            webp(tile.resize((288, 288), Image.LANCZOS), folder / f"{name}-small.webp", 82)


def unblue(a):
    """Blue backdrop -> transparent, with the blue taken back out of edge pixels."""
    key = np.median(a[:20].reshape(-1, 3), axis=0)
    print("  sampled blue", key)
    excess = a[..., 2] - np.maximum(a[..., 0], a[..., 1])
    full = key[2] - max(key[0], key[1])
    labels, _ = ndimage.label(excess > full * 0.55)
    outside = labels == labels[0, 0]
    near = ndimage.binary_dilation(outside, iterations=4)
    alpha = np.ones(a.shape[:2])
    alpha[near] = np.clip(1 - (excess[near] - 22) / (full * 0.88 - 22), 0, 1)
    alpha[outside & (alpha < 0.5)] *= 0.6
    alpha[alpha < 0.08] = 0
    # Edge pixels borrow their colour from the nearest solid pixel, so no blue survives.
    solid = ~ndimage.binary_dilation(outside, iterations=3)
    idx = ndimage.distance_transform_edt(~solid, return_distances=False, return_indices=True)
    rgb = np.where(solid[..., None], a, a[idx[0], idx[1]])
    return np.dstack([rgb, alpha * 255]).round().astype("uint8")


def trim(rgba):
    ys, xs = np.where(rgba[..., 3] > 0)
    return rgba[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]


def parts():
    rgba = unblue(load("parts-sheet"))
    labels, n = ndimage.label(rgba[..., 3] > 0)
    pieces = [rgba[s].copy() for i, s in enumerate(ndimage.find_objects(labels))
              if (labels[s] == i + 1).sum() > 5000]
    pieces.sort(key=lambda p: -p.shape[0] * p.shape[1])
    back, plate, foil = pieces
    print("  back", back.shape, "plate", plate.shape, "foil", foil.shape)
    webp(Image.fromarray(plate), OUT / "art/button-plate.webp", 90)
    webp(Image.fromarray(foil).resize((round(foil.shape[1] * .75), round(foil.shape[0] * .75)), Image.LANCZOS),
         OUT / "art/foil-corner.webp", 88)
    webp(Image.fromarray(back), OUT / "art/card-back-square.webp", 90)

    # The supplied back is square but the cards are taller (room for the name).
    # Rather than stretch it, repeat whole rows of its own lattice.
    y0, y1 = 220, 460
    grey = back[..., :3].mean(2)
    err = {d: np.abs(grey[y0:y1, 60:-60] - grey[y0 - d : y1 - d, 60:-60]).mean() for d in range(120, 180)}
    d = min(err, key=err.get)
    print("  lattice repeat", d, "px, mismatch", round(err[d], 1))
    # Pick the cut row where the two sides agree best.
    cut = min(range(y0, y1), key=lambda y: np.abs(grey[y - 2 : y + 3] - grey[y - d - 2 : y - d + 3]).mean())
    tall = np.concatenate([back[:cut], back[cut - d :]])
    print("  tall back", tall.shape, "aspect", tall.shape[1] / tall.shape[0])
    im = Image.fromarray(tall)
    webp(im.resize((440, round(440 * tall.shape[0] / tall.shape[1])), Image.LANCZOS), OUT / "art/card-back.webp", 88)


def wrapper():
    full = Image.fromarray(trim(unblue(load("pack-wrapper"))))
    webp(full, OUT / "art/pack-wrapper.webp", 86)
    webp(full.resize((480, round(480 * full.height / full.width)), Image.LANCZOS), OUT / "art/pack-wrapper-small.webp", 84)


def icons():
    src = Image.open(SRC / "app-icon.png").convert("RGB")
    for s in (180, 192, 512):
        src.resize((s, s), Image.LANCZOS).save(OUT / f"icons/icon-{s}.png", optimize=True)
    # Maskable: Android may crop to a circle, so add more of the icon's own navy around it.
    a = np.asarray(src)
    wide = Image.fromarray(np.pad(a, ((115, 115), (115, 115), (0, 0)), mode="reflect"))
    wide.resize((512, 512), Image.LANCZOS).save(OUT / "icons/icon-maskable-512.png", optimize=True)


if __name__ == "__main__":
    for pack in PACKS:
        portraits(pack)
    parts()
    wrapper()
    icons()
    webp(Image.open(SRC / "background.png").convert("RGB"), OUT / "art/background.webp", 80)
