// The server side: the passcode, making rooms, and connecting phones to them.
// Everything that is not under /api/ is a plain file from public/.
import { randomBelow } from "../public/js/game.js";
export { Room } from "./room.js";
export { Door } from "./door.js";

const COOKIE = "__Host-guess-who";
const YEAR = 60 * 60 * 24 * 365;
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ"; // no vowels, so no accidental words
const CODE_LENGTH = 4;
// Wrong tries allowed from one address in 15 minutes.
const PASSCODE_TRIES = 8;
const ROOM_TRIES = 20;

const reply = (status, body = {}, headers = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive", ...headers } });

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
  const { packId } = await request.json().catch(() => ({})) ?? {};
  if (!/^[a-z0-9-]{1,60}$/.test(packId ?? "")) return reply(400, { error: "bad-request" });
  const file = await env.ASSETS.fetch(new URL(`/packs/${packId}/pack.json`, url));
  if (!file.ok) return reply(404, { error: "no-pack" });
  const ids = (await file.json()).characters.map((c) => c.id);
  for (let tries = 0; tries < 10; tries++) {
    const code = Array.from({ length: CODE_LENGTH }, () => LETTERS[randomBelow(LETTERS.length)]).join("");
    if (await env.ROOMS.getByName(code).create(code, packId, ids)) return reply(200, { code });
  }
  return reply(503, { error: "busy" });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request); // a missing file: plain 404
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return reply(403, { error: "other-site" });

    // Starting a room needs the passcode.
    if (request.method === "POST") {
      if (!tidy(env.PASSCODE)) return reply(503, { error: "not-set-up" });
      if (url.pathname === "/api/unlock") return unlock(request, env);
      if (!(await isUnlocked(request, env))) return reply(401, { error: "locked" });
      if (url.pathname === "/api/rooms") return makeRoom(request, env, url);
      return reply(404, { error: "not-found" });
    }

    // Joining one only needs its 4 letters, so wrong guesses at those are counted.
    const [, code, socket] = url.pathname.match(/^\/api\/rooms\/([A-Z]{4})(\/socket)?$/) ?? [];
    if (!code) return reply(404, { error: "not-found" });
    const room = env.ROOMS.getByName(code);
    const verdict = await env.DOORS.getByName(`room ${doorName(request)}`).knock(await room.exists(), ROOM_TRIES);
    if (verdict === "locked") return reply(429, { error: "too-many" });
    if (verdict === "wrong") return reply(404, { error: "no-room" });
    if (socket) {
      if (request.headers.get("Upgrade") !== "websocket") return reply(426, { error: "bad-request" });
      return room.fetch(request);
    }
    return reply(200, { code });
  },
};
