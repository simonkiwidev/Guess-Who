// Plays the game in a phone-sized browser. Start "npm run dev" first, then "npm test".
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");

const BASE = process.env.BASE ?? "http://localhost:8787";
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
