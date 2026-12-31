// The Packs page: choose a pack to play, or make one from your own photos.
import * as api from "./api.js";
import { loadPack, layoutFor, PACK_SIZES, BUILT_IN } from "./pack.js";
import { createCard, el } from "./cards.js";
import { createCropper, shrink, autoCrop } from "./crop.js";
import { createDoor } from "./passcode.js";
import { loadSolo } from "./storage.js";
import { setUpDialogs, open, close, isOpen, notice } from "./dialogs.js";

const $ = (id) => document.getElementById(id);
const MOST = Math.max(...PACK_SIZES);
const originals = new Map();     // card id -> { full, at }: the whole photo and its crop, so it can be moved again on this visit
const cropper = createCropper($("crop"), $("zoom"));
let pack = null;                 // the photo pack being edited
let picked = null;               // the pack tapped on the shelf
let card = null;                 // the card being edited
let swapped = null;              // a new photo chosen for it, not saved yet
let naming = null;               // what to do with the name once it is typed
let busy = false;
let locked = true;

const PROBLEMS = {
  offline: ["No connection", "Check this phone is online, then try again."],
  "not-set-up": ["Not ready yet", "The passcode has not been set in Cloudflare yet."],
  "no-pack": ["Not found", "That pack or card has gone, or the pack is full."],
  "shelf-full": ["Shelf full", "There are 40 packs already. Delete one first."],
  photo: ["Photo not added", "This phone could not open that photo. Try another one."],
};
const explain = (reason) => notice(...(PROBLEMS[reason] ?? ["Something went wrong", "Please try again."]));
const pastDoor = createDoor(explain);

/* ---------- shelf ---------- */

function wrapper(title, detail, art, tap) {
  const node = el("button", { type: "button", className: "wrapper" },
    el("span", { className: "label" }, art, el("b", { textContent: title }), el("span", { textContent: detail })));
  node.addEventListener("click", tap);
  return node;
}
const cover = (src) => (src ? el("img", { src, alt: "" }) : el("span", { className: "plus", textContent: "?" }));
const cardCount = (n) => `${n} ${n === 1 ? "card" : "cards"}`;

function choose(entry) {
  picked = entry;
  $("pack-title").textContent = entry.name;
  $("pack-count").textContent = cardCount(entry.count) + (entry.ready ? "" : ", not finished");
  $("pack-own").hidden = !entry.own;
  $("pack").querySelector(".plate").hidden = !entry.ready;
  open("pack");
}

async function showShelf() {
  let mine = [];
  try { mine = await api.listPacks(); locked = false; } catch (e) {
    locked = true;
    if (e.message !== "locked" && e.message !== "not-set-up") explain(e.message);
  }
  const items = [];
  for (const builtIn of await Promise.all(BUILT_IN.map((id) => loadPack(id).catch(() => null)))) {
    if (!builtIn) continue;
    const entry = { id: builtIn.id, name: builtIn.name, count: builtIn.characters.length, ready: true };
    items.push(wrapper(entry.name, cardCount(entry.count), cover(builtIn.characters[0].thumb), () => choose(entry)));
  }
  for (const entry of mine) {
    items.push(wrapper(entry.name, cardCount(entry.count) + (entry.ready ? "" : ", not finished"), cover(entry.cover), () => choose({ ...entry, own: true })));
  }
  items.push(wrapper(locked ? "Your packs" : "New pack", "Use your photos", el("span", { className: "plus", textContent: "+" }), newPack));
  $("shelf").replaceChildren(...items);
  $("edit-view").hidden = true;
  $("shelf-view").hidden = false;
}

function newPack() {
  pastDoor(async () => {
    const packs = await api.listPacks();
    const wasLocked = locked;
    await showShelf();
    if (wasLocked && packs.length) return; // now they can see their packs
    askName("New pack", "", async (name) => { showEditor(await api.makePack(name)); });
  });
}

function askName(title, value, then) {
  naming = then;
  $("naming-title").textContent = title;
  $("pack-name").value = value;
  $("naming-problem").textContent = "";
  open("naming");
}
$("naming-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("pack-name").value.trim();
  if (!name) { $("naming-problem").textContent = "Type a name first."; return; }
  if (busy) return;
  pastDoor(() => once(async () => { await naming(name); close("naming"); }));
});

/** Stops a double tap from doing something twice. */
async function once(step) {
  busy = true;
  try { await step(); } finally { busy = false; }
}

/* ---------- editor ---------- */

const unnamed = () => pack.characters.filter((c) => !c.name);

function progress() {
  const n = pack.characters.length;
  if (unnamed().length && n) return `${unnamed().length} of ${n} still ${unnamed().length === 1 ? "needs" : "need"} a name`;
  const next = PACK_SIZES.find((size) => size > n);
  if (PACK_SIZES.includes(n)) return next ? `Ready to play. Add ${next - n} more for ${next}.` : "Ready to play";
  const last = PACK_SIZES.findLast((size) => size < n);
  return last ? `${cardCount(n)}. Add ${next - n} or remove ${n - last} to play.` : `${cardCount(n)}. Add ${next - n} more to play.`;
}

function showEditor(next) {
  pack = next;
  const count = pack.characters.length;
  const size = PACK_SIZES.find((s) => s >= count);
  const { cols, rows, wide, wideRows } = layoutFor(size);
  const grid = $("edit-grid");
  for (const [key, value] of Object.entries({ "--cols": cols, "--rows": rows, "--cols-wide": wide, "--rows-wide": wideRows })) grid.style.setProperty(key, value);
  const nodes = pack.characters.map((c) => {
    const { node, show, turn } = createCard();
    show({ ...c, name: c.name || "Name?" });
    turn(false, `Edit ${c.name || "card with no name"}`);
    node.addEventListener("click", () => { if (!busy) editCard(c); });
    return node;
  });
  for (let i = count; i < size; i++) {
    const slot = el("button", { type: "button", className: "slot", textContent: "+" });
    slot.setAttribute("aria-label", "Add photos");
    slot.addEventListener("click", addPhotos);
    nodes.push(slot);
  }
  grid.replaceChildren(...nodes);
  $("edit-name").textContent = pack.name;
  $("edit-line").textContent = progress();
  $("add-photos").hidden = count >= MOST;
  $("shelf-view").hidden = true;
  $("edit-view").hidden = false;
}

function addPhotos() {
  if (busy) return;
  $("many-photos").value = "";
  $("many-photos").click();
}

$("many-photos").addEventListener("change", () => {
  const files = [...$("many-photos").files];
  const room = MOST - pack.characters.length;
  const taking = files.slice(0, room);
  if (!taking.length) return;
  let next = 0, failed = 0;
  // Each card is saved as it goes, so losing signal half way only loses the rest.
  pastDoor(() => once(async () => {
    try {
      while (next < taking.length) {
        $("edit-line").textContent = `Adding photo ${next + 1} of ${taking.length}…`;
        try {
          const full = await shrink(taking[next]);
          const after = await api.saveCard(pack.id, null, { photo: await autoCrop(full) });
          originals.set(after.characters.at(-1).id, { full });
          showEditor(after);
        } catch (e) {
          if (e.message !== "photo") throw e;
          failed++;
        }
        next++;
      }
    } finally { showEditor(pack); }
    if (failed) return notice("Some photos missed", `${failed} of ${taking.length} could not be opened. Try different ones.`);
    if (files.length > room) return notice("Pack is full", `A pack holds ${MOST} cards, so ${files.length - room} photos were left out.`);
    if (unnamed().length) editCard(unnamed()[0]);
  }));
});

async function editCard(c) {
  card = c;
  swapped = null;
  $("card-name").value = c.name;
  $("card-facts").value = c.facts.join("\n");
  $("card-problem").textContent = "";
  $("card-save").textContent = unnamed().some((o) => o.id !== c.id) ? "Save and next" : "Save";
  cropper.clear();
  open("card");
  try {
    const { full, at } = originals.get(c.id) ?? { full: await (await fetch(c.image)).blob() };
    if (card === c) await cropper.load(full, { at });
  } catch { $("card-problem").textContent = "The photo did not load. You can still change the words."; }
}

$("card-photo").addEventListener("click", () => { $("one-photo").value = ""; $("one-photo").click(); });
$("one-photo").addEventListener("change", async () => {
  const file = $("one-photo").files[0];
  if (!file || !isOpen("card")) return;
  try {
    const full = await shrink(file);
    await cropper.load(full, { fresh: true });
    swapped = full;
    $("card-problem").textContent = "";
  } catch { $("card-problem").textContent = "This phone could not open that photo. Try another."; }
});

$("card-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (busy) return;
  const name = $("card-name").value.replace(/\s+/g, " ").trim();
  const problem = $("card-problem");
  if (!name) { problem.textContent = "Type a name first."; return; }
  if (pack.characters.some((c) => c.id !== card.id && c.name.toLowerCase() === name.toLowerCase())) {
    problem.textContent = `Another card is called ${name}. Make them different.`;
    return;
  }
  problem.textContent = "";
  pastDoor(() => once(async () => {
    const after = await api.saveCard(pack.id, card.id, { name, facts: $("card-facts").value, photo: await cropper.finish() });
    const full = swapped ?? originals.get(card.id)?.full;
    if (full) originals.set(card.id, { full, at: cropper.where() });
    close("card");
    showEditor(after);
    if (unnamed().length) editCard(unnamed()[0]);
  }));
});

/* ---------- playing ---------- */

function play(id) {
  const solo = loadSolo();
  picked = { ...picked, id };
  if (solo && !solo.won && solo.down?.length) return open("ask-play");
  goPlay();
}
const goPlay = () => { location.href = `/?pack=${encodeURIComponent(picked.id)}`; };

setUpDialogs({
  play: () => play(picked.id),
  "play-now": goPlay,
  edit: () => pastDoor(async () => showEditor(await api.getPack(picked.id))),
  rename: () => askName("Rename pack", picked.name, async (name) => { await api.renamePack(picked.id, name); await showShelf(); }),
  "ask-delete": () => { $("delete-title").textContent = `Delete ${picked.name}?`; open("ask-delete"); },
  delete: () => pastDoor(async () => { await api.deletePack(picked.id); await showShelf(); }),
  "remove-card": () => { if (!busy) pastDoor(() => once(async () => { showEditor(await api.removeCard(pack.id, card.id)); })); },
});
$("to-game").addEventListener("click", () => { location.href = "/"; });
$("to-shelf").addEventListener("click", () => { if (!busy) showShelf(); });
$("add-photos").addEventListener("click", addPhotos);
$("play").addEventListener("click", () => {
  if (busy) return;
  if (pack.ready) return play(pack.id);
  notice("Not ready yet", unnamed().length ? "Every card needs a name. Tap a card to add one." : `A pack needs exactly ${PACK_SIZES.slice(0, -1).join(", ")} or ${MOST} cards.`);
});

document.documentElement.dataset.ready = "yes"; // tells boot.js that every file arrived
showShelf();
