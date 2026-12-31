// Loads a pack of characters: packs/<id>/pack.json, with its pictures beside it.
export const DEFAULT_PACK = "the-originals";

export async function loadPack(id) {
  const base = `/packs/${encodeURIComponent(id)}/`;
  const response = await fetch(`${base}pack.json`);
  if (!response.ok) throw new Error(`Pack ${id}: ${response.status}`);
  const pack = await response.json();
  for (const c of pack.characters) {
    c.image = base + c.image;
    c.thumb = c.thumb ? base + c.thumb : c.image;
  }
  return pack;
}

/** Columns and rows, upright and sideways: 24 is 4x6, 16 is 4x4, 12 is 3x4. */
export function layoutFor(count) {
  const cols = count <= 12 ? 3 : 4;
  const wide = count <= 12 ? 6 : 8;
  return { cols, rows: Math.ceil(count / cols), wide, wideRows: Math.ceil(count / wide) };
}
