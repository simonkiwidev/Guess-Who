// Loads a pack of characters. Built-in packs are files; photo packs come from the server.
export const DEFAULT_PACK = "the-originals";
// Shown on the Packs shelf. "ted-lasso" joins once art-source has its ted-lasso-07-12 sheet.
export const BUILT_IN = [DEFAULT_PACK];
export const PACK_SIZES = [12, 16, 24];
export const isPhotoPack = (id) => /^p-[0-9a-f]{32}$/.test(id);

async function read(path) {
  const response = await fetch(path);
  if (!response.ok) throw Object.assign(new Error(`${path}: ${response.status}`), { gone: [401, 404].includes(response.status) });
  return response.json();
}

/** In a room, a photo pack is the room's own copy, so both phones always match. */
export async function loadPack(id, roomCode) {
  if (isPhotoPack(id)) {
    const pack = await read(roomCode ? `/api/rooms/${roomCode}/pack` : `/api/packs/${id}`);
    if (!pack.ready) throw Object.assign(new Error("Pack is not finished"), { gone: true });
    return { ...pack, roomCode };
  }
  const base = `/packs/${encodeURIComponent(id)}/`;
  const pack = await read(`${base}pack.json`);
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
