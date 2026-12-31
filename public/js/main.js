import { newGame, restoreGame, toggleCard, isDown, cardsLeft, underWay } from "./game.js";
import { loadSaved, save } from "./storage.js";
import { loadPack, layoutFor, DEFAULT_PACK } from "./pack.js";
import { onPress } from "./press.js";
import { createCard, largeCard, el } from "./cards.js";
import { setUpDialogs, open, guard } from "./dialogs.js";

const $ = (id) => document.getElementById(id);
const cards = new Map();
const secretCard = createCard();
let pack, game, find;
let choosing = false;   // true while picking a card to guess
let guessed = null;     // the character in "Is it ...?"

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
}

function update() {
  save(game);
  render();
}

function look(character) {
  $("look").replaceChildren(largeCard(character), el("p", { textContent: "Tap anywhere to close" }));
  open("look");
}

function tapCard(id) {
  if (!choosing) {
    toggleCard(game, id);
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
  if (!choosing && cardsLeft(game, pack) === 0) return open("none-left");
  choosing = !choosing;
  render();
}

function showWin() {
  const winner = find(game.won);
  $("win-image").src = winner.image;
  $("win-text").textContent = `It was ${winner.name}. Good guess.`;
  open("win");
}

const start = () => { choosing = false; game = newGame(pack); update(); };

const actions = {
  new: start,
  "ask-new": () => (underWay(game) ? open("ask-new") : start()),
  how: () => open("how"),
  right: () => { game.won = guessed.id; update(); showWin(); },
  wrong: () => { if (!isDown(game, guessed.id)) toggleCard(game, guessed.id); update(); },
};

function buildBoard() {
  const { cols, rows, wide, wideRows } = layoutFor(pack.characters.length);
  const grid = $("grid");
  for (const [name, value] of Object.entries({ "--cols": cols, "--rows": rows, "--cols-wide": wide, "--rows-wide": wideRows })) {
    grid.style.setProperty(name, value);
  }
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
  const saved = loadSaved();
  try {
    pack = await loadPack(saved?.packId ?? DEFAULT_PACK).catch(() => loadPack(DEFAULT_PACK));
  } catch {
    const again = el("button", { type: "button", className: "print", textContent: "Try again" });
    again.addEventListener("click", () => location.reload());
    $("grid").replaceChildren(el("div", { className: "problem", textContent: "The cards could not be loaded. Check your connection." }, again));
    return;
  }
  const byId = new Map(pack.characters.map((c) => [c.id, c]));
  find = (id) => byId.get(id);
  game = restoreGame(saved, pack) ?? newGame(pack);
  buildBoard();
  buildSecret();
  setUpDialogs(actions);
  $("menu-button").addEventListener("click", () => open("menu"));
  $("guess-button").addEventListener("click", pressGuess);
  // A win stays on screen until New Game is pressed, even after Escape or a back gesture.
  $("win").addEventListener("close", () => { if (game.won) queueMicrotask(() => { if (game.won) showWin(); }); });
  update();
  if (game.won) showWin();
}

begin();
