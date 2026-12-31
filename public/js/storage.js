// Saves on this phone. If saving is blocked, the game simply carries on without it.
const SOLO = "guess-who:game:v1";
const ROOM = "guess-who:room:v1";

function read(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
function write(key, value) {
  try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

export const loadSolo = () => read(SOLO);
export const saveSolo = (game) => write(SOLO, game);
export const loadRoom = () => read(ROOM);   // { code, token, round, game }
export const saveRoom = (room) => write(ROOM, room);
