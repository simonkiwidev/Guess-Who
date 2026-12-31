// Getting in and out of a room: room codes, QR links and the live line.
import { makeRoom, findRoom } from "./api.js";
import { connect } from "./link.js";
import { createDoor } from "./passcode.js";
import { open, close, isOpen, notice } from "./dialogs.js";
import { qrPicture } from "./qr.js";

const $ = (id) => document.getElementById(id);
const CODE = /^[A-Z]{4}$/;

const PROBLEMS = {
  offline: ["No connection", "Check this phone is online, then try again."],
  "not-set-up": ["Not ready yet", "The passcode has not been set in Cloudflare yet."],
  "no-room": ["Room closed", "That room is not open any more. Start a new one."],
  "too-many": ["Too many tries", "Wait 15 minutes, then try the room code again."],
  "no-pack": ["Pack not found", "That pack has been deleted. Choose another in the menu, under Packs."],
  "not-ready": ["Pack not finished", "Every card needs a photo and a name first."],
  full: ["Room full", "Two phones are already in that room."],
};

export function createRooms({ packId, hello, onNews, onStarted, onOffline, onClosed }) {
  let line = null;
  let news = Promise.resolve();    // keeps updates in order

  function explain(reason) {
    notice(...(PROBLEMS[reason] ?? ["Something went wrong", "Please try again."]));
  }

  const pastDoor = createDoor(explain);

  function enter(code, onFirst) {
    line?.stop();
    const mine = connect(code, {
      hello: () => hello(code),
      onMessage: (data) => {
        news = news.then(() => line === mine && onNews(code, data)).then(() => { onFirst?.(); onFirst = null; }).catch((error) => {
          console.error(error); // the room's pack would not load
          if (line === mine) { mine.stop(); line = null; explain("offline"); }
        });
      },
      onOffline,
      onEnd: async (reason) => {
        line = null;
        await onClosed();
        explain(reason);
      },
    });
    line = mine;
  }

  const joinCode = $("join-code");
  joinCode.addEventListener("input", () => { joinCode.value = joinCode.value.toUpperCase().replace(/[^A-Z]/g, ""); });
  $("join-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = joinCode.value;
    const problem = $("join-problem");
    problem.textContent = "";
    if (!CODE.test(code)) { problem.textContent = "Room codes have 4 letters."; return; }
    try {
      await findRoom(code);
    } catch (error) {
      if (error.message === "no-room") { problem.textContent = `There is no room ${code}. Check the letters.`; return; }
      close("join");
      return explain(error.message);
    }
    if (isOpen("join")) { close("join"); enter(code); }
  });

  async function join(code) {
    try { await findRoom(code); } catch (error) { return explain(error.message); }
    enter(code);
  }

  const linkTo = (code) => `${location.origin}/?room=${code}`;

  /** The phone's own share menu, or copying the link where there is none. */
  async function share(code) {
    const button = $("invite-share");
    const url = linkTo(code);
    try {
      if (navigator.share) return await navigator.share({ title: "Guess Who", text: `Join my Guess Who game. Room ${code}.`, url });
    } catch (error) {
      if (error.name === "AbortError") return; // changed their mind
    }
    try {
      await navigator.clipboard.writeText(url);
      button.textContent = "Link copied";
    } catch { button.textContent = "Send them the 4 letters"; }
  }

  return {
    enter,
    join,
    start: () => pastDoor(async () => { const code = await makeRoom(packId()); enter(code, onStarted); }),
    askForCode() { joinCode.value = ""; $("join-problem").textContent = ""; open("join"); },
    send: (message) => line?.send(message) ?? false,
    leave() { line?.send({ type: "leave" }); line?.stop(); line = null; },
    qr: (code) => qrPicture(linkTo(code)),
    share,
    /** Reads ?room=ABCD from a scanned link, then tidies the address. */
    codeFromLink() {
      const code = new URLSearchParams(location.search).get("room")?.toUpperCase();
      if (location.search) history.replaceState(null, "", "/");
      return CODE.test(code ?? "") ? code : null;
    },
  };
}
