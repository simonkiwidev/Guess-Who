// Plays the game in a phone-sized browser. Start "npm run dev" first, then "npm test".
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const jsQR = require("jsqr"), { PNG } = require("pngjs");

import { BUILT_IN, PACK_SIZES } from "../public/js/pack.js";

const BASE = process.env.BASE ?? "http://localhost:8787";
// The practice passcode from "npm run dev". Photo pack and passcode tests are skipped on a live site unless PASSCODE is given.
const PASSCODE = process.env.PASSCODE ?? (process.env.BASE ? null : "letmein");
mkdirSync("screenshots", { recursive: true });
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });

async function phone(width, height, options = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, ...options });
  const page = await context.newPage();
  page.problems = [];
  page.on("pageerror", (e) => page.problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && page.problems.push(`${m.text()} ${m.location().url}`));
  if (options.setup) await page.addInitScript(options.setup);
  await page.goto(BASE);
  await page.waitForSelector(".grid .card .name");
  await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].filter((i) => i.src).map((i) => i.decode().catch(() => {}))]));
  return page;
}
const card = (page, n) => page.locator(".grid .card").nth(n);
const count = (page) => page.locator("#counter").textContent();
const downs = (page) => page.locator(".grid .card.down").count();
const settle = (page) => page.waitForTimeout(420);
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("guess-who:game:v1")));

async function hold(page, locator) {
  const box = await locator.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const point = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point });
  await page.waitForTimeout(650);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await settle(page);
}

const tests = {
  async "turning, counting and quick taps"() {
    const page = await phone(390, 844);
    assert.equal(await count(page), "24 left");
    await card(page, 0).tap();
    assert.equal(await count(page), "23 left");
    await card(page, 0).tap();
    assert.equal(await count(page), "24 left");
    await page.evaluate(() => {
      for (const c of [...document.querySelectorAll(".grid .card")].slice(0, 8)) {
        const o = { bubbles: true, pointerId: 50, button: 0, pointerType: "touch" };
        c.dispatchEvent(new PointerEvent("pointerdown", o)); c.dispatchEvent(new PointerEvent("pointerup", o));
      }
    });
    assert.equal(await count(page), "16 left");
    return page;
  },
  async "holding shows large and does not turn"() {
    const page = await phone(390, 844);
    await hold(page, card(page, 5));
    assert.ok(await page.locator("#look").isVisible());
    assert.match(await page.locator("#look").innerText(), /Rosie[\s\S]*Freckles/);
    assert.equal(await downs(page), 0);
    assert.equal(await page.evaluate(() => getSelection().toString()), "");
    await page.screenshot({ path: "screenshots/hold.png" });
    await page.touchscreen.tap(20, 800);
    assert.ok(!(await page.locator("#look").isVisible()));
    assert.equal(await downs(page), 0);
    return page;
  },
  async "secret card hides, shows and enlarges"() {
    const page = await phone(390, 844);
    const secret = page.locator("#case .card");
    const name = await secret.locator(".name").textContent();
    await secret.tap();
    assert.ok(await secret.evaluate((n) => n.classList.contains("down")));
    await settle(page);
    await page.screenshot({ path: "screenshots/secret-hidden.png" });
    await page.reload();
    await page.waitForSelector("#case .card.down");
    await secret.tap();
    assert.ok(!(await secret.evaluate((n) => n.classList.contains("down"))));
    await hold(page, secret);
    assert.equal(await page.locator("#look h2").textContent(), name);
    return page;
  },
  async "guess: cancel, wrong, right, win survives refresh, new game"() {
    const page = await phone(390, 664);
    await card(page, 3).tap();
    await page.locator("#guess-button").tap();
    assert.equal(await page.locator("#title").textContent(), "Tap your guess");
    await settle(page);
    await page.screenshot({ path: "screenshots/choosing.png" });
    await card(page, 3).tap();
    assert.ok(!(await page.locator("#confirm").isVisible()), "a face-down card cannot be guessed");
    await card(page, 0).tap();
    assert.equal(await page.locator("#confirm-title").textContent(), "Is it Walter?");
    await settle(page);
    await page.screenshot({ path: "screenshots/confirm.png" });
    await page.getByRole("button", { name: "Cancel" }).tap();
    assert.equal(await count(page), "23 left");
    await page.locator("#guess-button").tap();
    await card(page, 0).tap(); await settle(page);
    await page.getByRole("button", { name: "No, wrong" }).tap();
    assert.equal(await count(page), "22 left");
    await page.locator("#guess-button").tap();
    await card(page, 1).tap(); await settle(page);
    await page.getByRole("button", { name: "Yes, I won" }).tap();
    await settle(page);
    assert.match(await page.locator("#win").innerText(), /Marisol/);
    await page.screenshot({ path: "screenshots/win.png" });
    await page.reload();
    await page.waitForSelector("#win[open]"); await settle(page);
    await page.locator("#win .plate").tap();
    assert.equal(await count(page), "24 left");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    return page;
  },
  async "refresh keeps the game; New Game asks first"() {
    const page = await phone(360, 640);
    for (const n of [2, 7, 23]) await card(page, n).tap();
    const before = await saved(page);
    await page.reload();
    await page.waitForSelector(".grid .card.down");
    assert.equal(await count(page), "21 left");
    assert.deepEqual(await saved(page), before);
    await page.locator("#menu-button").tap(); await settle(page);
    await page.screenshot({ path: "screenshots/menu.png" });
    await page.getByRole("button", { name: "How to Play" }).tap(); await settle(page);
    await page.screenshot({ path: "screenshots/how.png" });
    await page.getByRole("button", { name: "Got it" }).tap();
    await page.locator("#menu-button").tap(); await settle(page);
    await page.getByRole("button", { name: "New Game" }).tap(); await settle(page);
    await page.screenshot({ path: "screenshots/ask.png" });
    await page.getByRole("button", { name: "Keep playing" }).tap();
    assert.equal(await count(page), "21 left");
    await page.locator("#menu-button").tap(); await settle(page);
    await page.getByRole("button", { name: "New Game" }).tap(); await settle(page);
    await page.getByRole("button", { name: "Yes, new game" }).tap();
    assert.equal(await count(page), "24 left");
    return page;
  },
  async "works with storage blocked"() {
    const page = await phone(390, 844, { setup: () => Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } }) });
    await card(page, 0).tap();
    assert.equal(await count(page), "23 left");
    return page;
  },
  async "reduced motion swaps instantly"() {
    const page = await phone(390, 844, { reducedMotion: "reduce" });
    assert.match(await card(page, 0).locator(".turner").evaluate((n) => getComputedStyle(n).transitionDuration), /^0s/);
    return page;
  },
  async "the turn is smooth and never shows both sides"() {
    const page = await phone(390, 844);
    const turner = card(page, 0).locator(".turner");
    await page.evaluate(() => { document.documentElement.style.setProperty("--turn", "100s"); });
    await card(page, 0).tap();
    for (const percent of [25, 48, 52, 75]) {
      await turner.evaluate((n, p) => { const [a] = n.getAnimations(); a.pause(); a.effect.updateTiming({ easing: "linear" }); a.currentTime = p * 1000; }, percent);
      const { x, y, width, height } = await card(page, 0).boundingBox();
      await page.screenshot({ path: `screenshots/turn-${percent}.png`, clip: { x: x - 8, y: y - 8, width: width + 16, height: height + 16 } });
    }
    return page;
  },
  async "packs of 12 and 16 fit, straight from the data"() {
    let page;
    const pack = JSON.parse(readFileSync(new URL("../public/packs/the-originals/pack.json", import.meta.url)));
    for (const size of [12, 16]) {
      const context = await browser.newContext({ viewport: { width: 390, height: 664 } });
      page = await context.newPage(); page.problems = [];
      await page.route("**/pack.json", async (route) => {
        await route.fulfill({ json: { ...pack, characters: pack.characters.slice(-size) } });
      });
      await page.goto(BASE); await page.waitForSelector(".grid .card .name");
      assert.equal(await count(page), `${size} left`);
      await fits(page, `${size} pack`);
    }
    return page;
  },
  async "built-in packs: every picture is there, and names fit"() {
    for (const id of BUILT_IN) {
      const pack = await (await fetch(`${BASE}/packs/${id}/pack.json`)).json();
      assert.ok(PACK_SIZES.includes(pack.characters.length), id);
      assert.equal(new Set(pack.characters.map((c) => c.id)).size, pack.characters.length);
      await Promise.all(pack.characters.flatMap((c) => [c.image, c.thumb]).map(async (f) => assert.equal((await fetch(`${BASE}/packs/${id}/${f}`)).status, 200, `${id}/${f}`)));
    }
  },
  async "Ted Lasso: open from the shelf, hold for the description, play linked, no passcode"() {
    const a = await phone(360, 640);
    await a.goto(`${BASE}/maker`);
    await a.locator(".wrapper").filter({ hasText: "Ted Lasso" }).tap(); await settle(a);
    await a.screenshot({ path: "screenshots/ted-shelf.png" });
    await a.locator("#pack .plate").tap();
    await a.locator(".grid .name").filter({ hasText: "Ted Lasso" }).waitFor();
    await a.evaluate(() => document.fonts.ready);
    await a.waitForFunction(() => [...document.querySelectorAll(".grid img")].every((i) => i.complete && i.naturalWidth === 288));
    await fits(a, "Ted Lasso solo");
    await hold(a, card(a, 8));
    assert.match(await a.locator("#look").innerText(), /Sam Obisanya[\s\S]*Player[\s\S]*Nigerian[\s\S]*Opens a restaurant/);
    await a.screenshot({ path: "screenshots/ted-hold.png" });
    await a.touchscreen.tap(20, 620);
    const code = await startRoom(a);
    const b = await phone(360, 640); await b.goto(`${BASE}/?room=${code}`);
    await heard(b, "they have 24 left"); await heard(a, "they have 24 left");
    assert.deepEqual(await b.locator(".grid .name").allTextContents(), await a.locator(".grid .name").allTextContents());
    await fits(b, "Ted Lasso linked");
    await b.setViewportSize({ width: 390, height: 844 }); await settle(b);
    await b.waitForFunction(() => [...document.querySelectorAll(".grid img")].every((i) => i.complete && i.naturalWidth === 288));
    await b.screenshot({ path: "screenshots/ted-390x844.png" });
    a.problems = a.problems.filter((p) => !network.test(p)); // the shelf asking "any photo packs?" with no passcode
    await finish(a, b);
  },
  async "a missing file during a publish mends itself"() {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } }), page = await context.newPage();
    let misses = 0;
    await page.route("**/js/ask.js", (route) => (misses++ < 2 ? route.fulfill({ status: 404, body: "" }) : route.continue()));
    await page.goto(`${BASE}/?pack=ted-lasso`);
    await page.locator(".grid .name").filter({ hasText: "Ted Lasso" }).waitFor({ timeout: 15000 }); // and keeps the link
    assert.equal(misses, 3);
    // Mixed old and new files, for good: a message, not endless reloading.
    const stuck = await context.newPage(); let loads = 0;
    await stuck.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (f, ms) => real(f, ms / 20); });
    await stuck.route("**/js/limits.js", (route) => { loads++; return route.fulfill({ contentType: "text/javascript", body: "export const OLD = 1;" }); });
    await stuck.goto(BASE);
    await stuck.getByRole("button", { name: "Try again" }).waitFor();
    const spot = await stuck.getByRole("button", { name: "Try again" }).boundingBox(); assert.ok(spot.y + spot.height < 600 && spot.y > 50, "message is in clear view");
    assert.equal(loads, 5); await stuck.screenshot({ path: "screenshots/not-loaded.png" });
    await context.close();
  },
  async "headers keep it unlisted; source art is not published"() {
    const home = await fetch(BASE);
    assert.match(home.headers.get("x-robots-tag"), /noindex/);
    for (const path of ["/art-source/app-icon.png", "/CLAUDE.md", "/wrangler.jsonc", "/package.json"]) assert.equal((await fetch(BASE + path)).status, 404, path);
    const manifest = await (await fetch(`${BASE}/manifest.webmanifest`)).json();
    for (const icon of manifest.icons) assert.equal((await fetch(BASE + icon.src)).status, 200);
  },
};

/* ---------- two phones ---------- */

const line = (page) => page.locator("#room-line");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const heard = (page, text) => line(page).filter({ hasText: text }).waitFor();
const secretOf = (page) => page.locator("#case .name").textContent();
const tapNamed = (page, name) => page.locator(".grid .card").filter({ hasText: name }).tap();
// Losing the line logs a browser error, which is expected when a test cuts it on purpose.
const network = /WebSocket|ERR_INTERNET|Failed to load resource/;

async function passDoor(page) {
  await page.locator("#door-code").fill(PASSCODE);
  await button(page, "Continue").tap();
}
async function startRoom(page, where = "We are in the same room") {
  await page.locator("#menu-button").tap(); await settle(page);
  await button(page, "Link two phones").tap(); await settle(page);
  await button(page, where).tap();
  await page.waitForSelector("#invite[open]"); await settle(page);
  return page.locator("#invite-code").textContent();
}
async function pair(w = 390, h = 844, options, where) {
  const a = await phone(w, h, options), code = await startRoom(a, where);
  const b = await phone(w, h, options);
  await b.goto(`${BASE}/?room=${code}`);
  await heard(b, "they have 24 left"); await heard(a, "they have 24 left");
  for (const page of [a, b]) page.problems = page.problems.filter((p) => !p.includes("401")); // "passcode, please"
  return { a, b, code };
}
async function finish(...pages) {
  for (const page of pages) { assert.deepEqual(page.problems, []); await page.context().close(); }
}
async function guessCard(page, name) {
  await page.locator("#guess-button").tap(); await tapNamed(page, name); await settle(page);
  await button(page, "Check it").tap();
}

const linked = {
  async "linked: QR scans, invite closes when the other phone joins"() {
    const a = await phone(360, 640), code = await startRoom(a);
    assert.match(code, /^[A-Z]{4}$/);
    const png = PNG.sync.read(await a.screenshot({ path: "screenshots/invite.png" }));
    assert.equal(jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data, `${BASE}/?room=${code}`);
    const b = await phone(360, 640);
    await b.locator("#menu-button").tap(); await settle(b);
    await b.screenshot({ path: "screenshots/menu.png" });
    await button(b, "Link two phones").tap(); await settle(b);
    await b.screenshot({ path: "screenshots/two.png" });
    await button(b, "Type a room code").tap(); await settle(b);
    await b.locator("#join-code").fill(code.toLowerCase());
    await b.screenshot({ path: "screenshots/join.png" });
    await button(b, "Join").tap();
    await heard(a, "they have 24 left");
    assert.ok(!(await a.locator("#invite").isVisible()));
    await fits(a, "linked 360x640");
    await a.screenshot({ path: "screenshots/linked-360x640.png" });
    await b.locator("#menu-button").tap(); await settle(b);
    await b.screenshot({ path: "screenshots/menu-linked.png" });
  },
  async "linked: different secrets, live counts, right and wrong guesses, new game"() {
    const { a, b } = await pair();
    const [sa, sb] = [await secretOf(a), await secretOf(b)];
    assert.notEqual(sa, sb);
    const names = (await a.locator(".grid .name").allTextContents()).filter((n) => n !== sa && n !== sb);
    await tapNamed(a, names[0]); await tapNamed(a, names[1]);
    await heard(b, "they have 22 left");
    await guessCard(a, names[2]);
    await a.locator("#notice-title").filter({ hasText: `Not ${names[2]}` }).waitFor(); await settle(a);
    await a.screenshot({ path: "screenshots/linked-wrong.png" });
    assert.equal(await count(a), "21 left");
    await b.locator("#notice-text").filter({ hasText: names[2] }).waitFor();
    await heard(b, "they have 21 left");
    await settle(b); await button(b, "OK").tap(); await button(a, "OK").tap();
    await fits(a, "linked 390x844");
    await a.screenshot({ path: "screenshots/linked-390x844.png" });
    await guessCard(b, sa);
    await b.locator("#win-title").filter({ hasText: "You win!" }).waitFor();
    await a.locator("#win-title").filter({ hasText: "They got it!" }).waitFor();
    assert.ok((await a.locator("#win-text").textContent()).includes(sb));
    await settle(a); await a.screenshot({ path: "screenshots/linked-lost.png" });
    await a.reload(); await a.waitForSelector("#win[open]"); await settle(a);
    // Both press New Game at once: only one new round is dealt.
    await Promise.all([a, b].map((p) => p.locator("#win .plate").tap()));
    await a.waitForSelector("#win:not([open])", { state: "attached" }); await b.waitForSelector("#win:not([open])", { state: "attached" });
    await settle(a); await settle(b);
    const rounds = await Promise.all([a, b].map((p) => p.evaluate(() => JSON.parse(localStorage.getItem("guess-who:room:v1")).round)));
    assert.deepEqual(rounds, [2, 2]);
    assert.equal(await count(a), "24 left");
    assert.notEqual(await secretOf(a), await secretOf(b));
    await finish(a, b);
  },
  async "linked: refresh, lost signal, and leaving"() {
    const { a, b, code } = await pair(390, 664);
    await card(a, 0).tap(); await heard(b, "they have 23 left");
    const secret = await secretOf(a);
    await a.reload(); await heard(a, "they have 24 left");
    assert.equal(await count(a), "23 left"); assert.equal(await secretOf(a), secret);
    // Offline: cards still turn, guessing waits, and it catches up afterwards.
    await a.context().setOffline(true);
    await a.evaluate(() => window.dispatchEvent(new Event("online")));
    await heard(a, "reconnecting");
    await card(a, 1).tap(); await card(a, 2).tap();
    await a.locator("#guess-button").tap(); await a.waitForSelector("#notice[open]"); await settle(a);
    await button(a, "OK").tap();
    await a.context().setOffline(false);
    await a.evaluate(() => window.dispatchEvent(new Event("online")));
    await heard(b, "they have 21 left"); await heard(a, "they have 24 left");
    assert.equal(await count(a), "21 left");
    // A third phone is turned away.
    const c = await phone(390, 664);
    await c.goto(`${BASE}/?room=${code}`);
    await c.locator("#notice-title").filter({ hasText: "Room full" }).waitFor();
    assert.ok(!(await line(c).isVisible()));
    // Leaving returns to the solo game and frees the seat.
    await a.locator("#menu-button").tap(); await settle(a);
    await button(a, "Leave room").tap(); await settle(a); await button(a, "Yes, leave").tap();
    assert.ok(!(await line(a).isVisible())); assert.equal(await count(a), "24 left");
    await b.locator("#notice-title").filter({ hasText: "They left" }).waitFor();
    await heard(b, "waiting for the other phone");
    await c.goto(`${BASE}/?room=${code}`); await heard(c, "they have 24 left"); await heard(b, "they have 24 left");
    for (const p of [a, b, c]) p.problems = p.problems.filter((m) => !network.test(m));
    await finish(a, b, c);
  },
  async "linked: a phone never receives the other secret before the end"() {
    const a = await phone(390, 844); const frames = [];
    a.on("websocket", (ws) => ws.on("framereceived", (f) => frames.push(String(f.payload))));
    const code = await startRoom(a);
    const b = await phone(390, 844); await b.goto(`${BASE}/?room=${code}`);
    await heard(a, "they have 24 left"); await card(b, 0).tap(); await heard(a, "they have 23 left");
    const theirs = (await secretOf(b)).toLowerCase();
    assert.ok(frames.length > 1);
    for (const f of frames) assert.ok(!f.includes(theirs), "secret leaked");
    await a.context().close(); await b.context().close();
  },
  async "linked: a new phone can take the seat of one that has gone"() {
    const { a, b, code } = await pair();
    const secret = await secretOf(b);
    await card(b, 4).tap(); await heard(a, "they have 23 left");
    await b.context().close(); await heard(a, "(phone away)");
    const c = await phone(390, 844);
    await c.goto(`${BASE}/?room=${code}`);
    await heard(c, "they have 24 left");
    assert.equal(await secretOf(c), secret); assert.equal(await count(c), "23 left");
    await a.context().close(); await c.context().close();
  },
  async "linked: sending the link, and a wrong room code"() {
    const a = await phone(390, 844, { setup: () => { navigator.share = async (data) => { window.shared = data; }; } });
    const code = await startRoom(a);
    await button(a, "Send to a friend").tap();
    assert.deepEqual(await a.evaluate(() => window.shared), { title: "Guess Who", text: `Join my Guess Who game. Room ${code}.`, url: `${BASE}/?room=${code}` });
    assert.ok(await a.locator("#invite").isVisible(), "invite stays open");
    const b = await phone(390, 844, { setup: () => { Object.defineProperty(navigator, "share", { value: undefined }); Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => { window.copied = t; } } }); } });
    await b.locator("#menu-button").tap(); await settle(b); await button(b, "Link two phones").tap(); await settle(b);
    await button(b, "Type a room code").tap(); await settle(b);
    await b.locator("#join-code").fill("AEIO"); await button(b, "Join").tap(); // vowels are never used
    await b.locator("#join-problem").filter({ hasText: "There is no room AEIO" }).waitFor();
    await b.locator("#join-code").fill(code); await button(b, "Join").tap();
    await heard(b, "they have 24 left");
    await b.locator("#menu-button").tap(); await settle(b); await button(b, "Show room code").tap(); await settle(b);
    await b.locator("#invite-share").tap(); await button(b, "Link copied").waitFor();
    assert.equal(await b.evaluate(() => window.copied), `${BASE}/?room=${code}`);
    await a.context().close(); await b.context().close();
  },
  async "linked, apart: written question, breach, ask again, yes, and turns"() {
    const { a, b } = await pair(360, 640, {}, "Not in the same room");
    const ask = (p) => p.locator("#ask-button"), opened = (p, id) => p.waitForSelector(`#${id}[open]`).then(() => settle(p));
    assert.equal(await ask(a).textContent(), "Ask"); assert.equal(await ask(b).textContent(), "Wait");
    await heard(a, "Your turn to ask"); await heard(b, "Their turn to ask");
    await fits(a, "apart 360x640"); await a.screenshot({ path: "screenshots/apart.png" });
    await a.locator("#guess-button").tap(); await a.screenshot({ path: "screenshots/apart-choosing.png" });
    const spare = await a.locator("#guess-button").evaluate((n) => { const r = document.createRange(); r.selectNodeContents(n); return n.clientWidth - r.getBoundingClientRect().width; });
    assert.ok(spare > 20, `Cancel fits its button (${spare})`); await a.locator("#guess-button").tap();
    await ask(b).tap(); await opened(b, "notice"); await button(b, "OK").tap();
    await ask(a).tap(); await opened(a, "write"); await a.screenshot({ path: "screenshots/write.png" });
    await button(a, "Send question").tap(); await a.locator("#write-problem").filter({ hasText: "first" }).waitFor();
    await a.locator("#write-text").fill("What colour is their hair?"); await button(a, "Send question").tap();
    await opened(b, "question"); await b.waitForFunction(() => document.querySelector("#question-image").complete);
    await b.screenshot({ path: "screenshots/question.png" });
    assert.match(await b.locator("#question").innerText(), /What colour is their hair\?[\s\S]*Your card is/);
    assert.ok(!(await a.locator("#write").isVisible())); assert.equal(await ask(a).textContent(), "Wait");
    // Later, then a breach with a note.
    await button(b, "Answer later").tap(); await heard(b, "They asked you a question"); await ask(b).tap(); await opened(b, "question");
    await button(b, "Breach of rules").tap(); await opened(b, "write"); await b.screenshot({ path: "screenshots/breach.png" });
    await b.locator("#write-text").fill("Yes or no questions only!"); await button(b, "Send breach").tap();
    await opened(a, "write"); await a.screenshot({ path: "screenshots/again.png" });
    assert.match(await a.locator("#write-help").textContent(), /breach of the rules: “Yes or no questions only!”/);
    assert.equal(await a.locator("#write-text").inputValue(), "What colour is their hair?");
    await a.locator("#write-text").fill("Is their hair dark?"); await button(a, "Send question").tap();
    await opened(b, "question"); await button(b, "✓ Yes").tap();
    await a.locator("#notice-title").filter({ hasText: "They said YES" }).waitFor(); await settle(a);
    await a.screenshot({ path: "screenshots/answer.png" });
    assert.match(await a.locator("#notice-text").textContent(), /Is their hair dark\?/); await button(a, "OK").tap();
    // Now it is the other player's turn, and a refresh does not lose a waiting question.
    assert.equal(await ask(b).textContent(), "Ask"); assert.equal(await ask(a).textContent(), "Wait");
    await ask(b).tap(); await opened(b, "write"); await b.locator("#write-text").fill("<b>Glasses?</b>"); await button(b, "Send question").tap();
    await opened(a, "question"); await a.reload(); await opened(a, "question");
    assert.equal(await a.locator("#question-text").textContent(), "“<b>Glasses?</b>”");
    await button(a, "✕ No").tap(); await b.locator("#notice-title").filter({ hasText: "They said NO" }).waitFor(); await settle(b); await button(b, "OK").tap();
    // Switching back to the same room takes the Ask button away on both.
    await a.locator("#menu-button").tap(); await settle(a); await a.screenshot({ path: "screenshots/menu-apart.png" });
    await button(a, "Now in the same room").tap();
    await b.locator("#notice-title").filter({ hasText: "Same room" }).waitFor();
    assert.ok(!(await ask(a).isVisible())); assert.ok(!(await ask(b).isVisible()));
    await finish(a, b);
  },
  async "linked, apart: voice question and voice breach, then deleted"() {
    const { a, b, code } = await pair(390, 664, {}, "Not in the same room");
    const voices = []; b.on("request", (q) => { if (/\/voice\/[0-9a-f]{32}$/.test(q.url())) voices.push(q.url()); });
    const talk = async (p, send) => {
      await p.locator("#write-record").tap(); await p.locator("#write-record").filter({ hasText: "(1 of 20s)" }).waitFor();
      await p.screenshot({ path: "screenshots/recording.png" });
      await p.locator("#write-record").tap(); await p.locator("#write-play").filter({ hasText: "Play voice note" }).waitFor();
      await p.screenshot({ path: "screenshots/recorded.png" }); await button(p, send).tap();
    };
    await a.locator("#ask-button").tap(); await a.waitForSelector("#write[open]"); await settle(a); await talk(a, "Send question");
    await b.waitForSelector("#question[open]"); await settle(b);
    const hear = b.locator("#question-hear"); await hear.filter({ hasText: /Play voice note \(\ds\)/ }).waitFor();
    await b.screenshot({ path: "screenshots/question-voice.png" });
    await hear.tap(); await hear.filter({ hasText: "Stop" }).waitFor(); await hear.filter({ hasText: "Play voice note" }).waitFor();
    // It is a real sound, not silence, in the format every phone plays.
    const loud = await b.evaluate(async (url) => {
      const data = await (await fetch(url)).arrayBuffer(), s = new Int16Array(data, 44);
      return { rate: new DataView(data).getUint32(24, true), peak: s.reduce((m, v) => Math.max(m, Math.abs(v)), 0), secs: s.length / 16000 };
    }, voices[0]);
    assert.equal(loud.rate, 16000); assert.ok(loud.peak > 1000, `peak ${loud.peak}`); assert.ok(loud.secs > .8 && loud.secs < 4);
    await button(b, "Breach of rules").tap(); await b.waitForSelector("#write[open]"); await settle(b); await talk(b, "Send breach");
    await a.waitForSelector("#write[open]"); await settle(a); await a.locator("#write-hear").filter({ hasText: "Play voice note" }).waitFor();
    await a.locator("#write-text").fill("Beard?"); await button(a, "Send question").tap();
    await b.locator("#question-text").filter({ hasText: "Beard?" }).waitFor(); await settle(b);
    assert.equal((await fetch(voices[0])).status, 404, "an old voice note is deleted");
    await button(b, "✓ Yes").tap(); await a.locator("#notice-title").filter({ hasText: "They said YES" }).waitFor();
    // Strangers cannot add recordings.
    assert.equal((await fetch(`${BASE}/api/rooms/${code}/voice`, { method: "POST", headers: { "X-Seat": "nope" }, body: "RIFF0000WAVE" })).status, 403);
    // A blocked microphone still leaves typing.
    await button(b, "Ask").tap(); await b.waitForSelector("#write[open]"); await settle(b);
    await b.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new Error("no"); }; });
    await b.locator("#write-record").tap(); await b.locator("#write-problem").filter({ hasText: "microphone is blocked" }).waitFor();
    await finish(a, b);
  },
  async "linked: works with storage blocked"() {
    const { a, b } = await pair(390, 844, { setup: () => Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } }) });
    await card(a, 0).tap(); await heard(b, "they have 23 left");
    await finish(a, b);
  },
  async "packs: make one from photos, name, edit, play linked, delete"() {
    const portrait = (n) => fileURLToPath(new URL(`../public/packs/the-originals/${n}.webp`, import.meta.url));
    const tall = fileURLToPath(new URL("../public/art/background.webp", import.meta.url));
    const files = ["walter", "marisol", "dante", "judith", "marcus", "rosie", "omar", "simone", "alfie", "freya", "mateo"].map(portrait);
    const a = await phone(360, 640);
    a.problems.length = 0;
    await a.locator("#menu-button").tap(); await settle(a); await button(a, "Packs").tap();
    await a.waitForSelector(".wrapper img"); await settle(a);
    await a.screenshot({ path: "screenshots/shelf-locked.png" });
    await a.locator(".wrapper").last().tap();
    await a.waitForSelector("#door[open]"); await settle(a);
    await a.screenshot({ path: "screenshots/door.png" }); await passDoor(a);
    // The practice server may already hold packs from an earlier run.
    await a.waitForFunction(() => document.querySelector("#naming[open]") || [...document.querySelectorAll(".wrapper b")].some((b) => b.textContent === "New pack"));
    await settle(a);
    if (!(await a.locator("#naming").isVisible())) { await a.locator(".wrapper").last().tap(); await a.waitForSelector("#naming[open]"); await settle(a); }
    const title = `Test ${Math.random().toString(36).slice(2, 8)}`;
    await a.locator("#pack-name").fill(title); await a.screenshot({ path: "screenshots/naming.png" });
    await button(a, "Save").tap(); await a.waitForSelector(".slot"); await settle(a);
    assert.equal(await a.locator(".slot").count(), 12);
    await a.screenshot({ path: "screenshots/editor-empty.png" });
    await a.locator("#many-photos").setInputFiles([...files, tall]);
    await a.waitForSelector("#card[open]"); await settle(a);
    assert.equal(await a.locator("#edit-grid .card").count(), 12);
    const ink = () => a.locator("#crop").evaluate((c) => c.toDataURL().length + c.toDataURL().slice(3000, 3400));
    const before = await ink();
    const box = await a.locator("#crop").boundingBox();
    await a.locator("#zoom").fill("2"); await a.mouse.move(box.x + 80, box.y + 80); await a.mouse.down(); await a.mouse.move(box.x + 40, box.y + 30); await a.mouse.up();
    assert.notEqual(await ink(), before);
    await a.locator("#card-facts").fill("Bald on top\nLoves fishing");
    await a.locator("#card-save").tap();
    await a.locator("#card-problem").filter({ hasText: "Type a name" }).waitFor();
    const names = ["Christopher", "Bo", "Ann", "Dev", "Eve", "Fay", "Gus", "Hal", "Ivy", "Jo", "Kit", "Lou"];
    await a.locator("#card-name").fill(names[0]); await a.screenshot({ path: "screenshots/card.png" });
    for (const [i, name] of names.entries()) {
      if (i === 1) { await a.locator("#card-name").fill("christopher"); await a.locator("#card-save").tap(); await a.locator("#card-problem").filter({ hasText: "Another card" }).waitFor(); }
      await a.locator("#card-name").fill(name); await a.locator("#card-save").tap();
      await a.waitForFunction((n) => document.querySelectorAll("#edit-grid .name")[n[0]].textContent === n[1], [i, name]);
      await settle(a);
    }
    assert.match(await a.locator("#edit-line").textContent(), /^Ready to play\. Add 4 more/);
    await a.screenshot({ path: "screenshots/editor.png" });
    // One card more is not a playable number; removing it is.
    await a.locator("#many-photos").setInputFiles([portrait("zara")]);
    await a.waitForSelector("#card[open]"); await settle(a);
    await a.locator("#card-name").fill("Max"); await a.locator("#card-save").tap();
    await a.locator("#edit-line").filter({ hasText: "13 cards. Add 3 or remove 1 to play." }).waitFor(); await settle(a);
    await a.locator("#play").tap(); await a.waitForSelector("#notice[open]"); await settle(a); await button(a, "OK").tap();
    await a.locator("#edit-grid .card").last().tap(); await settle(a); await button(a, "Remove").tap();
    await a.locator("#edit-line").filter({ hasText: "Ready to play" }).waitFor();
    const zoomed = await a.locator("#edit-grid img").first().evaluate((i) => i.src);
    await a.locator("#to-shelf").tap(); await a.locator(".wrapper").filter({ hasText: title }).waitFor(); await settle(a);
    await a.screenshot({ path: "screenshots/shelf.png" });
    await a.locator(".wrapper").filter({ hasText: title }).tap(); await settle(a); await a.screenshot({ path: "screenshots/pack.png" });
    await a.locator("#pack .plate").tap();
    await a.waitForSelector("#guess-button"); await a.waitForSelector(".grid .card .name");
    assert.equal(await count(a), "12 left"); await fits(a, "photo pack");
    await a.reload(); await a.waitForSelector(".grid .card .name"); assert.equal(await count(a), "12 left");
    await hold(a, card(a, 0)); assert.match(await a.locator("#look").innerText(), /Christopher[\s\S]*Bald on top[\s\S]*Loves fishing/);
    await a.touchscreen.tap(20, 620);
    // A friend with no passcode sees the same pack through the room.
    await a.locator("#menu-button").tap(); await settle(a); await button(a, "Link two phones").tap(); await settle(a);
    assert.equal(await a.locator("#two-pack").textContent(), title);
    await button(a, "We are in the same room").tap(); await a.waitForSelector("#invite[open]");
    const code = await a.locator("#invite-code").textContent();
    const b = await phone(360, 640); await b.goto(`${BASE}/?room=${code}`);
    await heard(b, "they have 12 left"); await heard(a, "they have 12 left");
    assert.deepEqual(await b.locator(".grid .name").allTextContents(), names);
    await b.waitForFunction(() => [...document.querySelectorAll(".grid img")].every((i) => i.complete && i.naturalWidth === 288));
    await fits(b, "photo pack, linked"); await b.screenshot({ path: "screenshots/pack-linked.png" });
    assert.equal(await b.evaluate(() => fetch("/api/packs").then((r) => r.status)), 401);
    await guessCard(a, await secretOf(b)); await b.locator("#win-title").filter({ hasText: "They got it!" }).waitFor(); await settle(b);
    await button(b, "Leave room").tap(); await b.locator(".grid .name").filter({ hasText: "Walter" }).waitFor();
    assert.equal(await count(b), "24 left");
    // Deleting removes the photos and the game falls back to the built-in pack.
    await a.locator("#notice[open], #win[open]").first().waitFor(); await a.goto(`${BASE}/maker`);
    await a.locator(".wrapper").filter({ hasText: title }).tap(); await settle(a); await button(a, "Delete pack").tap(); await settle(a);
    await a.screenshot({ path: "screenshots/delete.png" });
    await button(a, "Yes, delete").tap(); await a.locator(".wrapper").filter({ hasText: title }).waitFor({ state: "detached" });
    assert.equal((await fetch(zoomed)).status, 404);
    a.problems = a.problems.filter((p) => !network.test(p)); b.problems = b.problems.filter((p) => !network.test(p));
    await finish(a, b);
  },
  async "packs: the server refuses strangers and bad files"() {
    const page = await phone(390, 844);
    const tries = await page.evaluate(async (passcode) => {
      const post = (path, body) => fetch(`/api/${path}`, { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) });
      const out = [(await post("packs", { name: "x" })).status, (await fetch(`/api/packs/p-${"0".repeat(32)}`, { method: "DELETE" })).status];
      await post("unlock", { passcode });
      const pack = await (await post("packs", { name: "x" })).json();
      const form = new FormData(); for (const k of ["big", "small"]) form.set(k, new File(["<svg onload=alert(1)>"], "a.jpg", { type: "image/jpeg" }));
      out.push((await post(`packs/${pack.id}/cards`, form)).status, (await post("rooms", { packId: pack.id })).status, (await fetch(`/api/packs/p-${"0".repeat(32)}`)).status);
      out.push((await post(`packs/${pack.id}`, { name: " " })).status, (await fetch(`/api/packs/${pack.id}`, { method: "DELETE" })).status, (await fetch(`/api/packs/${pack.id}`)).status);
      return out;
    }, PASSCODE);
    assert.deepEqual(tries, [401, 401, 400, 409, 404, 400, 200, 404]);
    await page.context().close();
  },
  async "door: wrong passcodes are refused, then locked out"() {
    const headers = { "Content-Type": "application/json", "CF-Connecting-IP": `10.9.${Math.random() * 255 | 0}.${Math.random() * 255 | 0}` };
    const knock = (passcode) => fetch(`${BASE}/api/unlock`, { method: "POST", headers, body: JSON.stringify({ passcode }) }).then((r) => r.status);
    assert.equal(await knock(PASSCODE.toUpperCase() + " "), 200);
    const codes = await Promise.all(Array.from({ length: 12 }, (_, i) => knock(`no${i}`)));
    assert.equal(codes.filter((c) => c === 403).length, 8); assert.equal(codes.filter((c) => c === 429).length, 4);
    assert.equal(await knock(PASSCODE), 429);
    const begin = (packId) => fetch(`${BASE}/api/rooms`, { method: "POST", headers, body: JSON.stringify({ packId }) }).then((r) => r.status);
    assert.equal(await begin("the-originals"), 200, "anyone can start a room");
    assert.equal(await begin(`p-${"0".repeat(32)}`), 401, "but not with a photo pack");
    const starts = await Promise.all(Array.from({ length: 62 }, () => begin("no-such-pack")));
    assert.equal(starts.filter((c) => c === 429).length, 3);
    const look = () => fetch(`${BASE}/api/rooms/BBBB`, { headers }).then((r) => r.status);
    const looks = await Promise.all(Array.from({ length: 25 }, look));
    assert.equal(looks.filter((c) => c === 404).length, 20); assert.equal(looks.filter((c) => c === 429).length, 5);
    assert.equal((await fetch(`${BASE}/api/unlock`, { method: "POST", headers: { ...headers, Origin: "https://evil.example" }, body: "{}" })).status, 403);
  },
};
for (const [name, test] of Object.entries(linked)) if (PASSCODE || name.startsWith("linked")) tests[name] = test;

/** Everything on screen, nothing overlapping or clipped, names at least 11px. */
async function fits(page, label) {
  const issues = await page.evaluate(() => {
    const out = [], box = (n) => n.getBoundingClientRect();
    if (document.documentElement.scrollHeight > innerHeight) out.push("page scrolls");
    const top = box(document.querySelector(".top")).bottom, bar = box(document.querySelector(".bar")).top;
    for (const c of document.querySelectorAll(".grid .card")) {
      const b = box(c), n = c.querySelector(".name");
      if (b.top < top - .5 || b.bottom > bar + .5 || b.left < 0 || b.right > innerWidth) out.push(`${n.textContent} is outside the board`);
      if (n.scrollWidth > n.clientWidth) out.push(`${n.textContent} name too wide`);
      if (parseFloat(getComputedStyle(n).fontSize) < 11) out.push("name under 11px");
    }
    const extra = document.querySelector("#room-line");
    if (!extra.hidden && (box(extra).bottom > bar + .5 || extra.scrollWidth > extra.clientWidth)) out.push("room line cut off");
    const parts = [".case", document.querySelector("#ask-button").hidden ? ".case-label" : "#ask-button", "#guess-button"].map((s) => box(document.querySelector(s)));
    if (parts[0].right > parts[1].left || parts[1].right > parts[2].left) out.push("bottom bar overlaps");
    if (Math.max(...parts.map((p) => p.bottom)) > innerHeight) out.push("bottom bar cut off");
    const h = document.querySelector("h1"); if (h.scrollWidth > h.clientWidth) out.push("title cut off");
    return out;
  });
  assert.deepEqual(issues, [], label);
}

for (const [w, h] of [[360, 640], [390, 664], [390, 844], [430, 932], [320, 568], [820, 1180], [1280, 720], [844, 390]]) {
  tests[`layout ${w}x${h}`] = async () => {
    const page = await phone(w, h);
    for (const n of [1, 6, 11, 12]) await card(page, n).tap();
    await settle(page);
    await fits(page, `${w}x${h}`);
    await page.screenshot({ path: `screenshots/${w}x${h}.png` });
    return page;
  };
}

// Each test has its own private browser session, so they can safely run side by side.
let failed = 0;
const queue = Object.entries(tests);
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let next; (next = queue.shift());) {
    const [name, run] = next;
    try {
      const page = await run();
      assert.deepEqual(page?.problems ?? [], []);
      await page?.context().close();
      console.log("PASS", name);
    } catch (e) { failed++; console.log("FAIL", name, "\n    ", e.message); }
  }
}));
await browser.close();
process.exit(failed ? 1 : 0);
