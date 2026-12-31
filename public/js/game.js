// The rules of the game. No screen code here, so online play can reuse it later.

export function randomBelow(n) {
  return Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * n);
}

export function newGame(pack) {
  return {
    packId: pack.id,
    secret: pack.characters[randomBelow(pack.characters.length)].id,
    secretDown: false,
    down: [],     // ids of cards turned face down
    won: null,    // id of the character guessed correctly
  };
}

/** Returns a safe copy of a saved game, or null if it does not fit this pack. */
export function restoreGame(saved, pack) {
  const ids = new Set(pack.characters.map((c) => c.id));
  if (!saved || saved.packId !== pack.id || !ids.has(saved.secret) || !Array.isArray(saved.down)) return null;
  return {
    packId: pack.id,
    secret: saved.secret,
    secretDown: saved.secretDown === true,
    down: [...new Set(saved.down)].filter((id) => ids.has(id)),
    won: ids.has(saved.won) ? saved.won : null,
  };
}

export const isDown = (game, id) => game.down.includes(id);
export const cardsLeft = (game, pack) => pack.characters.length - game.down.length;
export const underWay = (game) => game.down.length > 0 && !game.won;

export function toggleCard(game, id) {
  game.down = isDown(game, id) ? game.down.filter((d) => d !== id) : [...game.down, id];
}
