// Plays the game in a phone-sized browser. Start "npm run dev" first, then "npm test".
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const jsQR = require("jsqr"), { PNG } = require("pngjs");

const BASE = process.env.BASE ?? "http://localhost:8787";
// The practice passcode from "npm run dev". Two-phone tests are skipped on a live site unless PASSCODE is given.
const PASSCODE = process.env.PASSCODE ?? (process.env.BASE ? null : "letmein");
mkdirSync("screenshots", { recursive: true });
const browser = await chromium.launch();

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
async function startRoom(page) {
  await page.locator("#menu-button").tap(); await settle(page);
  await button(page, "Link two phones").tap(); await settle(page);
  await button(page, "Start a room").tap();
  await page.waitForSelector("#door[open]"); await settle(page);
  await page.screenshot({ path: "screenshots/door.png" });
  await passDoor(page);
  await page.waitForSelector("#invite[open]"); await settle(page);
  return page.locator("#invite-code").textContent();
}
async function pair(w = 390, h = 844, options) {
  const a = await phone(w, h, options), code = await startRoom(a);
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
  async "linked: works with storage blocked"() {
    const { a, b } = await pair(390, 844, { setup: () => Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } }) });
    await card(a, 0).tap(); await heard(b, "they have 23 left");
    await finish(a, b);
  },
  async "door: wrong passcodes are refused, then locked out"() {
    const headers = { "Content-Type": "application/json", "CF-Connecting-IP": `10.9.${Math.random() * 255 | 0}.${Math.random() * 255 | 0}` };
    const knock = (passcode) => fetch(`${BASE}/api/unlock`, { method: "POST", headers, body: JSON.stringify({ passcode }) }).then((r) => r.status);
    assert.equal(await knock(PASSCODE.toUpperCase() + " "), 200);
    const codes = await Promise.all(Array.from({ length: 12 }, (_, i) => knock(`no${i}`)));
    assert.equal(codes.filter((c) => c === 403).length, 8); assert.equal(codes.filter((c) => c === 429).length, 4);
    assert.equal(await knock(PASSCODE), 429);
    assert.equal((await fetch(`${BASE}/api/rooms`, { method: "POST", headers, body: "{}" })).status, 401);
    const look = () => fetch(`${BASE}/api/rooms/BBBB`, { headers }).then((r) => r.status);
    const looks = await Promise.all(Array.from({ length: 25 }, look));
    assert.equal(looks.filter((c) => c === 404).length, 20); assert.equal(looks.filter((c) => c === 429).length, 5);
    assert.equal((await fetch(`${BASE}/api/unlock`, { method: "POST", headers: { ...headers, Origin: "https://evil.example" }, body: "{}" })).status, 403);
  },
};
if (PASSCODE) Object.assign(tests, linked);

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
    const parts = [".case", ".case-label", "#guess-button"].map((s) => box(document.querySelector(s)));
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
