// The server side: the passcode, making rooms, and connecting phones to them.
// Everything that is not under /api/ is a plain file from public/.
import { randomBelow } from "../public/js/game.js";
import { PACK_SIZES } from "../public/js/pack.js";
import { photoPacks, showPhoto, isPhotoPack } from "./packs.js";
import { reply } from "./reply.js";
export { Room } from "./room.js";
export { Door } from "./door.js";
export { PackBox, Shelf } from "./packs.js";

const COOKIE = "__Host-guess-who";
const YEAR = 60 * 60 * 24 * 365;
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ"; // no vowels, so no accidental words
const CODE_LENGTH = 4;
// Wrong tries allowed from one address in 15 minutes.
const PASSCODE_TRIES = 8;
const ROOM_TRIES = 20;
const ROOM_STARTS = 60;            // rooms one address may start in 15 minutes

const tidy = (passcode) => String(passcode ?? "").trim().toLowerCase();

/** What an unlocked phone keeps. Changing the passcode makes old ones useless. */
async function pass(passcode) {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", text.encode(`guess-who:${tidy(passcode)}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, text.encode("door"))).toHex();
}

function same(a, b) {
  const [x, y] = [a, b].map((s) => new TextEncoder().encode(s));
  return x.length === y.length && crypto.subtle.timingSafeEqual(x, y);
}

async function isUnlocked(request, env) {
  if (!tidy(env.PASSCODE)) return false;
  const cookie = (request.headers.get("Cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  return Boolean(cookie) && same(cookie.slice(COOKIE.length + 1), await pass(env.PASSCODE));
}

/** One counter per address. IPv6 homes own a whole /64, so count that as one. */
function doorName(request) {
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
}

async function unlock(request, env) {
  const { passcode } = await request.json().catch(() => ({})) ?? {};
  if (typeof passcode !== "string" || passcode.length > 100) return reply(400, { error: "bad-request" });
  const right = same(await pass(passcode), await pass(env.PASSCODE));
  const verdict = await env.DOORS.getByName(doorName(request)).knock(right, PASSCODE_TRIES);
  if (verdict === "locked") return reply(429, { error: "too-many" });
  if (verdict === "wrong") return reply(403, { error: "wrong-passcode" });
  return reply(200, { ok: true }, { "Set-Cookie": `${COOKIE}=${await pass(env.PASSCODE)}; Path=/; Max-Age=${YEAR}; Secure; HttpOnly; SameSite=Strict` });
}

async function makeRoom(request, env, url) {
  const { packId, apart } = await request.json().catch(() => ({})) ?? {};
  if (typeof packId !== "string" || !/^[a-z0-9-]{1,60}$/.test(packId)) return reply(400, { error: "bad-request" });
  let pack, copy = null;
  const photos = isPhotoPack(packId);
  if (photos && !(await isUnlocked(request, env))) return reply(401, { error: "locked" });
  // Anyone may start a room, so stop one address starting them endlessly.
  if ((await env.DOORS.getByName(`start ${doorName(request)}`).knock(false, ROOM_STARTS)) === "locked") return reply(429, { error: "too-many" });
  if (photos) {
    pack = copy = await env.PACKS.getByName(packId).read();
    if (!pack) return reply(404, { error: "no-pack" });
    if (!pack.ready) return reply(409, { error: "not-ready" });
  } else {
    const file = await env.ASSETS.fetch(new URL(`/packs/${packId}/pack.json`, url));
    if (!file.ok) return reply(404, { error: "no-pack" });
    pack = await file.json();
    if (!PACK_SIZES.includes(pack.characters.length)) return reply(409, { error: "not-ready" });
  }
  const ids = pack.characters.map((c) => c.id);
  for (let tries = 0; tries < 10; tries++) {
    const code = Array.from({ length: CODE_LENGTH }, () => LETTERS[randomBelow(LETTERS.length)]).join("");
    if (await env.ROOMS.getByName(code).create(code, packId, ids, copy, apart === true)) return reply(200, { code });
  }
  return reply(503, { error: "busy" });
}

/** Sending a recording needs the player's own seat token; hearing one needs its long random address. */
async function voiceNote(request, env, code, id) {
  const room = env.ROOMS.getByName(code);
  if (request.method === "POST" && !id) {
    if (!(Number(request.headers.get("Content-Length")) <= 700_000)) return reply(413, { error: "too-big" });
    const saved = await room.addVoice(request.headers.get("X-Seat"), await request.arrayBuffer());
    return saved ? reply(200, { id: saved }) : reply(403, { error: "bad-request" });
  }
  const data = request.method === "GET" && id ? await room.voice(id) : null;
  if (!data) return reply(404, { error: "not-found" });
  return new Response(data, { headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow, noarchive" } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request); // a missing file: plain 404
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return reply(403, { error: "other-site" });

    const voice = url.pathname.match(/^\/api\/rooms\/([A-Z]{4})\/voice(?:\/([0-9a-f]{32}))?$/);
    if (voice) return voiceNote(request, env, voice[1], voice[2]);

    // Photo addresses are long random ones that only a pack or its room gives out.
    if (request.method === "GET" && url.pathname.startsWith("/api/photos/")) return showPhoto(url, env);

    // Anyone can play. Only photo packs need the passcode.
    if (request.method === "POST" && url.pathname === "/api/rooms") return makeRoom(request, env, url);
    const isPacks = /^\/api\/packs(\/|$)/.test(url.pathname);
    if (request.method !== "GET" || isPacks) {
      if (!tidy(env.PASSCODE)) return reply(503, { error: "not-set-up" });
      if (request.method === "POST" && url.pathname === "/api/unlock") return unlock(request, env);
      if (!(await isUnlocked(request, env))) return reply(401, { error: "locked" });
      if (isPacks) return photoPacks(request, env, url);
      return reply(404, { error: "not-found" });
    }

    // Joining one only needs its 4 letters, so wrong guesses at those are counted.
    const [, code, part] = url.pathname.match(/^\/api\/rooms\/([A-Z]{4})(\/socket|\/pack)?$/) ?? [];
    if (!code) return reply(404, { error: "not-found" });
    const room = env.ROOMS.getByName(code);
    const verdict = await env.DOORS.getByName(`room ${doorName(request)}`).knock(await room.exists(), ROOM_TRIES);
    if (verdict === "locked") return reply(429, { error: "too-many" });
    if (verdict === "wrong") return reply(404, { error: "no-room" });
    if (part === "/pack") {
      const pack = await room.pack();
      return pack ? reply(200, pack) : reply(404, { error: "no-pack" });
    }
    if (part === "/socket") {
      if (request.headers.get("Upgrade") !== "websocket") return reply(426, { error: "bad-request" });
      return room.fetch(request);
    }
    return reply(200, { code });
  },
};
