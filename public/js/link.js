// Keeps this phone connected to its room, and reconnects after a locked screen or lost signal.
import { findRoom } from "./api.js";

const PING_MS = 20_000;
const WAITS = [300, 1000, 2000, 4000, 8000];

/**
 * hello()          what to tell the room about this phone
 * onMessage(data)  the room's latest news
 * onOffline()      the line has dropped; it is already trying again
 * onEnd(reason)    given up: "locked", "no-room", "full" or "not-set-up"
 */
export function connect(code, { hello, onMessage, onOffline, onEnd }) {
  let ws = null, timer = null, lateTimer = null, tries = 0, stopped = false, busy = false;

  function stop() {
    stopped = true;
    clearTimeout(timer); clearTimeout(lateTimer); clearInterval(beat);
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("online", wake);
    const old = ws; ws = null;
    old?.close();
  }
  function end(reason) { if (!stopped) { stop(); onEnd(reason); } }

  function dropped(socket) {
    if (stopped || socket !== ws) return;
    ws = null;
    clearTimeout(lateTimer);
    socket?.close();
    onOffline();
    clearTimeout(timer);
    timer = setTimeout(attempt, WAITS[Math.min(tries++, WAITS.length - 1)]);
  }

  async function attempt() {
    clearTimeout(timer);
    if (stopped || ws || busy) return;
    busy = true;
    try {
      await findRoom(code); // a socket cannot say why it was refused, so ask first
    } catch (e) {
      if (["locked", "no-room", "not-set-up"].includes(e.message)) return end(e.message);
      return dropped(null);
    } finally { busy = false; }
    if (stopped) return;
    const socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/rooms/${code}/socket`);
    ws = socket;
    late(10_000);
    socket.onopen = () => socket.send(JSON.stringify({ type: "hello", ...hello() }));
    socket.onmessage = (e) => {
      if (socket !== ws) return;
      clearTimeout(lateTimer);
      if (e.data === "pong") return;
      tries = 0;
      onMessage(JSON.parse(e.data));
    };
    socket.onclose = (e) => {
      if (socket !== ws) return;
      if (e.code === 4003) return end("full");
      if (e.code === 4004) return end("no-room");
      dropped(socket);
    };
  }

  /** If nothing is heard in time, the line is dead even if the phone has not noticed. */
  function late(ms) {
    const socket = ws;
    clearTimeout(lateTimer);
    lateTimer = setTimeout(() => dropped(socket), ms);
  }
  function check(ms) {
    if (ws?.readyState !== WebSocket.OPEN) return;
    ws.send("ping");
    late(ms);
  }
  function wake() {
    if (document.visibilityState !== "visible") return;
    if (ws) check(3000); else { tries = 0; attempt(); }
  }

  const beat = setInterval(() => check(6000), PING_MS);
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  attempt();

  return {
    stop,
    /** Returns false if there is no line at the moment. */
    send(message) {
      if (ws?.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify(message));
      return true;
    },
  };
}
