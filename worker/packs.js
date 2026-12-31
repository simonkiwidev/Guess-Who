// Packs made from people's own photos. Each pack keeps its cards and pictures in its own box.
import { DurableObject } from "cloudflare:workers";
import { PACK_SIZES, isPhotoPack } from "../public/js/pack.js";
import { reply } from "./reply.js";
export { isPhotoPack };

const MOST_CARDS = Math.max(...PACK_SIZES);
const MOST_PACKS = 40;
const MOST_BYTES = 400_000;        // one picture; phones shrink them to well under this
const NAME = 12, PACK_NAME = 24, FACT = 40, FACTS = 4;

const newId = () => crypto.randomUUID().replaceAll("-", "");
const line = (text, most) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, most);

export class PackBox extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
  }

  /** Tables are only made for a real pack, so a made-up address leaves nothing behind. */
  async create(id, name) {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS cards (id TEXT PRIMARY KEY, place INTEGER, name TEXT, facts TEXT, photo TEXT);
      CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, big BLOB, small BLOB);`);
    await this.ctx.storage.put("about", { id, name });
    return this.read();
  }

  async read() {
    const about = await this.ctx.storage.get("about");
    if (!about) return null;
    const characters = this.sql.exec("SELECT * FROM cards ORDER BY place").toArray().map((c) => ({
      id: c.id, name: c.name, facts: JSON.parse(c.facts),
      image: `/api/photos/${about.id}/${c.photo}/big`, thumb: `/api/photos/${about.id}/${c.photo}/small`,
    }));
    const ready = PACK_SIZES.includes(characters.length) && characters.every((c) => c.name);
    return { ...about, ready, characters };
  }

  async rename(name) {
    const about = await this.ctx.storage.get("about");
    if (!about) return null;
    await this.ctx.storage.put("about", { ...about, name });
    return this.read();
  }

  /** Adds a card, or changes one if `id` is given. Returns null if it cannot. */
  async saveCard({ id, name, facts, big, small }) {
    if (!(await this.ctx.storage.get("about"))) return null;
    const old = id && this.sql.exec("SELECT * FROM cards WHERE id = ?", id).toArray()[0];
    if (id && !old) return null;
    if (!id && this.sql.exec("SELECT COUNT(*) AS n FROM cards").one().n >= MOST_CARDS) return null;
    this.ctx.storage.transactionSync(() => {
      let photo = old?.photo;
      if (big) {
        if (photo) this.sql.exec("DELETE FROM photos WHERE id = ?", photo);
        photo = newId();
        this.sql.exec("INSERT INTO photos VALUES (?, ?, ?)", photo, big, small);
      }
      if (old) this.sql.exec("UPDATE cards SET name = ?, facts = ?, photo = ? WHERE id = ?", name, JSON.stringify(facts), photo, id);
      else this.sql.exec("INSERT INTO cards SELECT ?, COALESCE(MAX(place), 0) + 1, ?, ?, ? FROM cards", `c-${newId()}`, name, JSON.stringify(facts), photo);
    });
    return this.read();
  }

  async removeCard(id) {
    if (!(await this.ctx.storage.get("about"))) return null;
    this.sql.exec("DELETE FROM photos WHERE id IN (SELECT photo FROM cards WHERE id = ?)", id);
    this.sql.exec("DELETE FROM cards WHERE id = ?", id);
    return this.read();
  }

  async photo(id, size) {
    if (!(await this.ctx.storage.get("about"))) return null;
    return this.sql.exec(`SELECT ${size === "big" ? "big" : "small"} AS data FROM photos WHERE id = ?`, id).toArray()[0]?.data ?? null;
  }

  async destroy() { await this.ctx.storage.deleteAll(); }
}

export class Shelf extends DurableObject {
  async list() {
    return [...(await this.ctx.storage.list({ prefix: "pack:" })).values()].sort((a, b) => a.made - b.made);
  }
  async put({ id, name, ready, characters }) {
    const old = await this.ctx.storage.get(`pack:${id}`);
    await this.ctx.storage.put(`pack:${id}`, { id, name, ready, count: characters.length, cover: characters[0]?.thumb ?? null, made: old?.made ?? Date.now() });
  }
  async remove(id) { await this.ctx.storage.delete(`pack:${id}`); }
}

/** Only real JPEG pictures are kept, whatever the sender calls them. */
async function jpeg(file) {
  if (!(file instanceof File) || file.size > MOST_BYTES) return null;
  const data = await file.arrayBuffer();
  const [a, b, c] = new Uint8Array(data);
  return a === 0xff && b === 0xd8 && c === 0xff ? data : null;
}

/** Everything under /api/packs. The passcode has already been checked. */
export async function photoPacks(request, env, url) {
  const shelf = env.SHELF.getByName("shelf");
  const { method } = request;
  const [, , , id, cards, cardId, extra] = url.pathname.split("/");
  const bad = () => reply(400, { error: "bad-request" });

  if (!id) {
    if (method === "GET") return reply(200, { packs: await shelf.list() });
    if (method !== "POST") return bad();
    const name = line((await request.json().catch(() => null))?.name, PACK_NAME);
    if (!name) return bad();
    if ((await shelf.list()).length >= MOST_PACKS) return reply(409, { error: "shelf-full" });
    const packId = `p-${newId()}`;
    const pack = await env.PACKS.getByName(packId).create(packId, name);
    await shelf.put(pack);
    return reply(200, pack);
  }

  if (!isPhotoPack(id) || extra !== undefined || (cards !== undefined && cards !== "cards")) return reply(404, { error: "no-pack" });
  const box = env.PACKS.getByName(id);

  if (method === "GET" && !cards) {
    const pack = await box.read();
    return pack ? reply(200, pack) : reply(404, { error: "no-pack" });
  }
  if (method === "DELETE" && !cards) {
    await shelf.remove(id);
    await box.destroy();
    return reply(200);
  }

  let pack;
  if (method === "POST" && !cards) {
    const name = line((await request.json().catch(() => null))?.name, PACK_NAME);
    if (!name) return bad();
    pack = await box.rename(name);
  } else if (method === "DELETE" && cardId) {
    pack = await box.removeCard(cardId);
  } else if (method === "POST") {
    if (Number(request.headers.get("Content-Length")) > MOST_BYTES * 2.5) return reply(413, { error: "too-big" });
    const form = await request.formData().catch(() => null);
    if (!form) return bad();
    const facts = String(form.get("facts") ?? "").split("\n").map((f) => line(f, FACT)).filter(Boolean).slice(0, FACTS);
    const [big, small] = [await jpeg(form.get("big")), await jpeg(form.get("small"))];
    if (Boolean(big) !== Boolean(small) || (!cardId && !big) || (form.has("big") && !big)) return bad();
    pack = await box.saveCard({ id: cardId, name: line(form.get("name"), NAME), facts, big, small });
  } else return bad();
  if (!pack) return reply(404, { error: "no-pack" });
  await shelf.put(pack);
  return reply(200, pack);
}

export async function showPhoto(url, env) {
  const [, , , packId, photoId, size, extra] = url.pathname.split("/");
  if (!isPhotoPack(packId ?? "") || !/^[0-9a-f]{32}$/.test(photoId ?? "") || !["big", "small"].includes(size) || extra !== undefined) return reply(404, { error: "not-found" });
  const data = await env.PACKS.getByName(packId).photo(photoId, size);
  if (!data) return reply(404, { error: "not-found" });
  return new Response(data, { headers: {
    "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow, noarchive",
    // A changed photo gets a new address, so a phone may keep each one.
    "Cache-Control": "private, max-age=2592000, immutable",
  } });
}
