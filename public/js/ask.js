// Playing when not in the same room: asking, answering and calling a breach of the rules.
import { sendVoice, getVoice } from "./api.js";
import { open, close, isOpen, notice } from "./dialogs.js";
import { NOTE_LENGTH, VOICE_SECONDS } from "./limits.js";
import { canRecord, record, playButton, stopSound } from "./voice.js";

const $ = (id) => document.getElementById(id);
const SEND_WAIT_MS = 10_000;

/** room() gives the room as last heard; send(message) returns false with no line; secret() is my card. */
export function createAsking({ room, send, secret }) {
  let mode = "ask";           // or "breach": what the writing pop-up is for
  let recorder = null;        // while recording
  let starting = false;       // while the phone asks to use the microphone
  let clip = null;            // { blob, secs } waiting to be sent
  let sending = null;         // timer while waiting for the room to confirm
  let seen = "";              // the last news shown, so it only pops up once
  const buttons = new Map();  // play buttons in use

  function sound(id, secs, load) {
    buttons.get(id)?.remove();
    buttons.delete(id);
    $(id).hidden = !load;
    if (load) buttons.set(id, playButton($(id), secs, load));
  }
  const heard = (id, words) => sound(id, words?.secs, words?.voice ? () => getVoice(room().code, words.voice) : null);

  /* ---------- writing or recording ---------- */

  function showRecorder() {
    $("write-record").textContent = recorder ? "Stop recording" : clip ? "Record again" : "Record a voice note";
    $("write-send").textContent = sending ? "Sending…" : mode === "breach" ? "Send breach" : "Send question";
  }

  function clear() {
    $("write-text").value = "";
    clip = null;
    sound("write-play");
  }

  function write(next) {
    if (next !== mode) clear();
    mode = next;
    const { ask } = room();
    const again = mode === "ask" && ask?.mine && ask.state === "breach";
    $("write-title").textContent = mode === "breach" ? "Breach of rules" : again ? "Ask that again" : "Ask a question";
    $("write-help").textContent = mode === "breach" ? "Say what was wrong. They have to ask again."
      : again ? `They called a breach of the rules${ask.note.text ? `: “${ask.note.text}”` : "."}` : "It needs a yes or no answer.";
    heard("write-hear", again ? ask.note : null);
    if (again && !$("write-text").value && !clip) $("write-text").value = ask.text;
    $("write-record").hidden = !canRecord();
    $("write-problem").textContent = "";
    showRecorder();
    open("write");
  }

  $("write-text").maxLength = NOTE_LENGTH;
  $("write-record").addEventListener("click", async () => {
    if (recorder) return recorder.stop();
    if (starting || sending) return;
    starting = true;
    stopSound();
    $("write-problem").textContent = "";
    try {
      const mine = await record({
        onTick: (secs) => { if (recorder) $("write-record").textContent = `Stop recording (${secs} of ${VOICE_SECONDS}s)`; },
        onEnd: (result) => {
          recorder = null;
          if (result instanceof Error) {
            $("write-problem").textContent = result.message === "too-short" ? "That was too short. Try again." : "That did not record. Type it instead.";
          } else if (result) {
            clip = result;
            sound("write-play", clip.secs, async () => clip.blob);
          }
          showRecorder();
        },
      });
      if (isOpen("write")) recorder = mine; else mine.cancel(); // closed while the phone was asking
    } catch {
      $("write-problem").textContent = "The microphone is blocked. Allow it in your browser settings, or type instead.";
    }
    starting = false;
    showRecorder();
  });

  function notSent(message) {
    clearTimeout(sending);
    sending = null;
    $("write-problem").textContent = message;
    showRecorder();
  }

  $("write-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending || starting) return;
    if (recorder) { $("write-problem").textContent = "Stop the recording first, then send."; return; }
    const text = $("write-text").value.trim();
    if (mode === "ask" && !text && !clip) { $("write-problem").textContent = canRecord() ? "Type or record a question first." : "Type a question first."; return; }
    const { code, token, ask, online } = room();
    $("write-problem").textContent = "";
    if (!online) return notSent("No connection. Try again in a moment.");
    // It counts as sent only when the room says so; until then nothing typed or recorded is lost.
    sending = setTimeout(() => notSent("That was not sent. Try again."), SEND_WAIT_MS);
    const ticket = sending;
    showRecorder();
    try {
      const voice = clip ? { voice: await sendVoice(code, token, clip.blob), secs: clip.secs } : {};
      if (sending !== ticket) return;
      if (!send({ type: mode, id: ask?.id, text, ...voice })) notSent("No connection. Try again in a moment.");
    } catch { if (sending === ticket) notSent("The voice note was not sent. Try again."); }
  });

  $("write").addEventListener("close", () => {
    recorder?.cancel();
    clearTimeout(sending);
    sending = null;
    stopSound();
  });
  $("question").addEventListener("close", stopSound);

  /* ---------- reading ---------- */

  function showQuestion() {
    const { ask } = room();
    $("question-text").textContent = ask.text ? `“${ask.text}”` : "They sent a voice note.";
    heard("question-hear", ask);
    const mine = secret();
    $("question-card").hidden = !mine;
    if (mine) {
      $("question-image").src = mine.thumb;
      $("question-name").textContent = mine.name;
    }
    open("question");
  }

  function answer(yes) {
    if (!send({ type: "answer", id: room().ask.id, yes })) notice("No connection", "Your answer was not sent. Press Answer to try again.");
  }

  const quote = (ask) => (ask.text ? `You asked: “${ask.text}”` : "That was the answer to your voice note.");

  return {
    yes: () => answer(true),
    no: () => answer(false),
    breach: () => write("breach"),

    /** The button beside my secret card. */
    label() {
      const { ask, myTurn } = room();
      if (ask?.state === "asked") return ask.mine ? "Wait" : "Answer";
      return myTurn ? "Ask" : "Wait";
    },
    line() {
      const { ask, myTurn } = room();
      if (ask?.state === "asked") return ask.mine ? "Waiting for their answer" : "They asked you a question";
      if (ask?.state === "breach") return ask.mine ? "Breach: ask that again" : "They have to ask again";
      return myTurn ? "Your turn to ask" : "Their turn to ask";
    },
    press() {
      const { ask, myTurn, them } = room();
      if (ask?.state === "asked" && !ask.mine) return showQuestion();
      if (ask?.state === "asked") return notice("Waiting", `They have not answered yet. ${ask.text ? `You asked: “${ask.text}”` : "You sent a voice note."}`);
      if (myTurn) return write("ask");
      const last = ask?.mine && ask.state === "answered" ? ` They said ${ask.yes ? "YES" : "NO"} to your last question${ask.text ? `: “${ask.text}”` : "."}` : "";
      notice("Their turn", `Wait for ${them.here ? "them" : "the other player to come back and"} ${them.here ? "to " : ""}ask you something.${last}`);
    },

    /** Called with every piece of news. Pops up a question, an answer or a breach once each. */
    news() {
      const { ask, apart, result, round } = room();
      const now = apart && ask && !result ? `${round}:${ask.id}:${ask.state}` : "";
      const isNew = now && now !== seen;
      if (!now && seen) { for (const id of ["write", "question"]) if (isOpen(id)) close(id); clear(); }
      seen = now;
      if (!isNew) return;
      if (isOpen("write")) close("write");
      if (isOpen("question") && ask.state !== "asked") close("question");
      if (ask.mine ? ask.state === "asked" : ask.state === "breach") return clear(); // mine arrived safely
      if (ask.state === "asked") showQuestion();
      else if (ask.state === "breach") write("ask");
      else if (ask.mine) notice(ask.yes ? "They said YES" : "They said NO", quote(ask));
    },
    forget() { seen = ""; clear(); },
  };
}
