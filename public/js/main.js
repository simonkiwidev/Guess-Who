// Puts the game on screen. It is either solo (this phone only) or in a room with another phone.
import { newGame, restoreGame, toggleCard, isDown, cardsLeft, underWay } from "./game.js";
import { loadSolo, saveSolo, loadRoom, saveRoom } from "./storage.js";
import { loadPack, layoutFor, isPhotoPack, DEFAULT_PACK } from "./pack.js";
import { onPress } from "./press.js";
import { createCard, largeCard, el } from "./cards.js";
import { setUpDialogs, open, close, closeAll, isOpen, notice, guard } from "./dialogs.js";
import { createRooms } from "./rooms.js";
import { createAsking } from "./ask.js";

const $ = (id) => document.getElementById(id);
const cards = new Map();
const secretCard = createCard();
let pack, game, find;
let room = null;        // null when solo; otherwise { code, token, round, them, result, online, apart, myTurn, ask }
let choosing = false;   // true while picking a card to guess
let guessed = null;     // the character in "Is it ...?"

/* ---------- drawing ---------- */

function roomLine() {
  if (!room.online) return `Room ${room.code}: reconnecting…`;
  if (!room.them.joined) return `Room ${room.code}: waiting for the other phone`;
  if (room.apart) return `They have ${room.them.left} left${room.them.here ? "" : " (away)"}. ${asking.line()}`;
  return `Room ${room.code}: they have ${room.them.left} left${room.them.here ? "" : " (phone away)"}`;
}

function render() {
  for (const [id, card] of cards) {
    const down = isDown(game, id);
    card.turn(down, `${find(id).name}, face ${down ? "down" : "up"}`);
  }
  const secret = find(game.secret);
  secretCard.show(secret);
  secretCard.turn(game.secretDown, game.secretDown ? "My secret card, face down" : `My secret card, ${secret.name}`);
  $("secret-hint").textContent = game.secretDown ? "Tap to show" : "Tap to hide";
  $("counter").textContent = `${cardsLeft(game, pack)} left`;
  $("counter").hidden = choosing;
  $("title").textContent = choosing ? "Tap your guess" : "Guess Who";
  $("guess-button").textContent = choosing ? "Cancel" : "Guess";
  document.body.classList.toggle("linked", Boolean(room));
  $("room-line").hidden = !room;
  const canAsk = Boolean(room?.apart && room.them.joined);
  $("ask-button").hidden = !canAsk;
  document.querySelector(".case-label").hidden = canAsk; // the Ask button needs its space
  if (canAsk) $("ask-button").textContent = asking.label();
  $("apart-button").textContent = room?.apart ? "Now in the same room" : "Not in the same room";
  const line = room ? roomLine() : "";
  if ($("room-line").textContent !== line) $("room-line").textContent = line;
}

function update() {
  if (room) saveRoom({ code: room.code, token: room.token, round: room.round, game });
  else saveSolo(game);
  render();
}

function look(character) {
  $("look").replaceChildren(largeCard(character), el("p", { textContent: "Tap anywhere to close" }));
  open("look");
}

/* ---------- playing ---------- */

const isOver = () => Boolean(room ? room.result : game?.won);
const tellRoom = (message) => rooms.send({ ...message, round: room.round });

function tapCard(id) {
  if (!choosing) {
    toggleCard(game, id);
    if (room) tellRoom({ type: "down", down: game.down });
    return update();
  }
  if (isDown(game, id)) return;
  guessed = find(id);
  choosing = false;
  render();
  $("confirm-image").src = guessed.image;
  $("confirm-title").textContent = `Is it ${guessed.name}?`;
  open("confirm");
}

function pressGuess() {
  if (!choosing) {
    if (room && !room.online) return notice("No connection", "This phone is trying to reconnect. Try again in a moment.");
    if (room && !room.them.joined) return showInvite();
    if (cardsLeft(game, pack) === 0) return open("none-left");
  }
  choosing = !choosing;
  render();
}

function showEnd() {
  const won = room ? room.result.won : true;
  const theirs = find(room ? room.result.theirSecret : game.won);
  $("win-title").textContent = won ? "You win!" : "They got it!";
  $("win-image").src = theirs.image;
  $("win-text").textContent = won
    ? `It was ${theirs.name}. Good guess.`
    : `They guessed ${find(game.secret).name}. Their card was ${theirs.name}.`;
  open("win");
}

function startNew() {
  if (room) {
    if (!tellRoom({ type: "new" })) notice("No connection", "Try New Game again when this phone has reconnected.");
    return;
  }
  choosing = false;
  game = newGame(pack);
  update();
}

/* ---------- two phones ---------- */

function showInvite() {
  $("invite-code").textContent = room.code;
  $("invite-qr").replaceChildren(rooms.qr(room.code));
  $("invite-share").textContent = "Send to a friend";
  open("invite");
}

/** The room is the judge: this shows whatever it last said. */
async function roomNews(code, news) {
  if (news.packId !== pack.id || (isPhotoPack(news.packId) && pack.roomCode !== code)) usePack(await loadPack(news.packId, code));
  const fresh = !room || room.code !== code || room.round !== news.round;
  const wasWaiting = Boolean(room) && !room.them?.joined;
  room = { code, token: news.token, round: news.round, them: news.them, result: news.result, online: true, apart: news.apart, myTurn: news.myTurn, ask: news.ask };
  if (fresh) {
    closeAll();
    choosing = false;
    game = { packId: news.packId, secret: news.secret, secretDown: false, down: news.down, won: null };
  }
  const { note } = news;
  if (note?.kind === "wrong" && note.by === "you" && !isDown(game, note.id)) {
    toggleCard(game, note.id);
    tellRoom({ type: "down", down: game.down });
  }
  update();

  if (room.result) {
    asking.news();
    if (!isOpen("win")) { closeAll(); choosing = false; render(); showEnd(); }
    return;
  }
  if (wasWaiting && room.them.joined && isOpen("invite")) close("invite");
  if (note?.kind === "new") notice("New game", "The other player started again. You have a new secret card.");
  if (note?.kind === "left") notice("They left", `The other player left the room. Room ${code} is still open for someone to join.`);
  if (note?.kind === "wrong") {
    const { name } = find(note.id);
    if (note.by === "you") notice(`Not ${name}`, "Wrong guess, so that card is turned over. Play on.");
    else notice("They guessed wrong", `They guessed ${name}. Play on.`);
  }
  if (note?.kind === "apart") {
    if (note.on) notice("Not in the same room", "The other player switched this on. Send questions with the Ask button.");
    else notice("Same room", "The other player switched this on. Ask your questions out loud.");
  }
  asking.news();
}

async function backToSolo() {
  room = null;
  asking.forget();
  saveRoom(null);
  closeAll();
  choosing = false;
  const packId = loadSolo()?.packId ?? DEFAULT_PACK;
  if (packId !== pack.id || pack.roomCode) usePack(await loadPack(packId).catch(() => loadPack(DEFAULT_PACK)).catch(() => pack));
  game = restoreGame(loadSolo(), pack) ?? newGame(pack);
  update();
  if (game.won) showEnd();
}

const rooms = createRooms({
  packId: () => pack.id,
  hello: (code) => (room?.code === code ? { token: room.token, round: room.round, down: game.down } : {}),
  onNews: roomNews,
  onStarted: showInvite,
  onOffline: () => { if (room) { room.online = false; render(); } },
  onClosed: async () => { if (room) await backToSolo(); },
});

const asking = createAsking({
  room: () => room,
  send: tellRoom,
  secret: () => (game.secretDown ? null : find(game.secret)),
});

/* ---------- buttons ---------- */

const actions = {
  new: startNew,
  "ask-new": () => (room || underWay(game) ? open("ask-new") : startNew()),
  how: () => open("how"),
  right: () => { game.won = guessed.id; update(); showEnd(); },
  wrong: () => { if (!isDown(game, guessed.id)) toggleCard(game, guessed.id); update(); },
  check: () => {
    if (!tellRoom({ type: "guess", id: guessed.id })) notice("No connection", "Your guess was not sent. Try again in a moment.");
  },
  two: () => { $("two-pack").textContent = pack.name; open("two"); },
  packs: () => { location.href = "/maker"; },
  "start-room": () => rooms.start(false),
  "start-apart": () => rooms.start(true),
  "switch-apart": () => { if (!tellRoom({ type: "apart", on: !room.apart })) notice("No connection", "Try again when this phone has reconnected."); },
  yes: asking.yes,
  no: asking.no,
  breach: asking.breach,
  join: () => rooms.askForCode(),
  invite: showInvite,
  "ask-leave": () => open("ask-leave"),
  leave: () => { rooms.leave(); backToSolo(); },
};

/* ---------- setting up ---------- */

function usePack(next) {
  pack = next;
  const byId = new Map(pack.characters.map((c) => [c.id, c]));
  find = (id) => byId.get(id);
  const { cols, rows, wide, wideRows } = layoutFor(pack.characters.length);
  const grid = $("grid");
  for (const [name, value] of Object.entries({ "--cols": cols, "--rows": rows, "--cols-wide": wide, "--rows-wide": wideRows })) {
    grid.style.setProperty(name, value);
  }
  cards.clear();
  grid.replaceChildren(...pack.characters.map((character) => {
    const card = createCard();
    card.show(character);
    onPress(card.node, { tap: () => tapCard(character.id), hold: () => look(character), released: guard });
    cards.set(character.id, card);
    return card.node;
  }));
}

function buildSecret() {
  $("case").append(secretCard.node);
  onPress(secretCard.node, {
    tap: () => { game.secretDown = !game.secretDown; update(); },
    hold: () => look(find(game.secret)),
    released: guard,
  });
}

async function begin() {
  document.documentElement.dataset.ready = "yes"; // tells boot.js that every file arrived
  const chosen = new URLSearchParams(location.search).get("pack");   // from the Packs page
  const link = rooms.codeFromLink();
  let savedRoom = loadRoom();
  const wanted = (savedRoom ? savedRoom.game?.packId : chosen ?? loadSolo()?.packId) ?? DEFAULT_PACK;
  try {
    // A pack that has been deleted falls back to the built-in one; a lost signal does not.
    usePack(await loadPack(wanted, savedRoom?.code).catch((e) => { if (e.gone) return loadPack(DEFAULT_PACK); throw e; }));
  } catch {
    const again = el("button", { type: "button", className: "print", textContent: "Try again" });
    again.addEventListener("click", () => location.reload());
    $("grid").replaceChildren(el("div", { className: "problem", textContent: "The cards could not be loaded. Check your connection." }, again));
    return;
  }
  const roomGame = savedRoom && restoreGame(savedRoom.game, pack);
  if (!roomGame || (link && link !== savedRoom.code)) { savedRoom = null; saveRoom(null); }
  if (savedRoom) {
    const { code, token, round } = savedRoom;
    room = { code, token, round, them: { joined: true, here: false, left: 0 }, result: null, online: false, apart: false, myTurn: false, ask: null };
    game = roomGame;
  } else {
    game = (chosen ? null : restoreGame(loadSolo(), pack)) ?? newGame(pack);
  }
  buildSecret();
  setUpDialogs(actions);
  $("menu-button").addEventListener("click", () => open("menu"));
  $("guess-button").addEventListener("click", pressGuess);
  $("ask-button").addEventListener("click", () => {
    if (!room.online) return notice("No connection", "This phone is trying to reconnect. Try again in a moment.");
    choosing = false;
    render();
    asking.press();
  });
  $("invite-share").addEventListener("click", () => { if (room) rooms.share(room.code); });
  // The result stays on screen until a button is pressed, even after Escape or a back gesture.
  $("win").addEventListener("close", () => setTimeout(() => { if (isOver() && !document.querySelector("dialog[open]")) showEnd(); }, 600));
  update();
  if (savedRoom) rooms.enter(savedRoom.code);
  else if (link) rooms.join(link);
  else if (game.won) showEnd();
}

begin();
