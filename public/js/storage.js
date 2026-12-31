// Saves the game on this phone. If saving is blocked, the game simply carries on without it.
const KEY = "guess-who:game:v1";

export function loadSaved() {
  try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
}

export function save(game) {
  try { localStorage.setItem(KEY, JSON.stringify(game)); } catch { /* storage unavailable */ }
}
