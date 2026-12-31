// Records a voice note and turns it into a plain WAV, which every phone can play.
// (iPhones and Androids record in different formats that do not always play on each other.)
import { VOICE_SECONDS } from "./limits.js";

const RATE = 16_000;

export const canRecord = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder && window.OfflineAudioContext);

/** Starts recording. `onEnd({ blob, secs })`, `onEnd(null)` if cancelled, or `onEnd(error)`. */
export async function record({ onTick, onEnd }) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const recorder = new MediaRecorder(stream);
  const parts = [];
  const began = performance.now();
  let cancelled = false;
  const tick = setInterval(() => {
    const secs = (performance.now() - began) / 1000;
    onTick(Math.min(VOICE_SECONDS, Math.floor(secs)));
    if (secs >= VOICE_SECONDS) stop();
  }, 200);
  function stop() { if (recorder.state !== "inactive") recorder.stop(); }

  recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  recorder.onstop = async () => {
    clearInterval(tick);
    for (const track of stream.getTracks()) track.stop(); // turns the phone's microphone light off
    if (cancelled) return onEnd(null);
    try { onEnd(await toWav(new Blob(parts, { type: recorder.mimeType }))); } catch (e) { onEnd(e); }
  };
  recorder.start();
  return { stop, cancel() { cancelled = true; stop(); } };
}

async function toWav(blob) {
  const reader = new OfflineAudioContext(1, RATE, RATE);
  const sound = await reader.decodeAudioData(await blob.arrayBuffer());
  const length = Math.min(Math.ceil(sound.duration * RATE), VOICE_SECONDS * RATE);
  if (length < RATE / 4) throw new Error("too-short");
  const mixer = new OfflineAudioContext(1, length, RATE);
  const source = mixer.createBufferSource();
  source.buffer = sound;
  source.connect(mixer.destination);
  source.start();
  const samples = (await mixer.startRendering()).getChannelData(0);

  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, "data"); view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
  return { blob: new Blob([view], { type: "audio/wav" }), secs: Math.max(1, Math.round(samples.length / RATE)) };
}

let playing = null;
export function stopSound() { playing?.pause(); }

/** Makes a button play one recording. `load()` fetches it now, so the tap itself can start the sound. */
export function playButton(button, secs, load) {
  const label = `Play voice note (${secs}s)`;
  let sound = null, url = null, gone = false;
  button.textContent = "Loading voice note…";
  const ready = load().then((blob) => {
    if (gone) return;
    url = URL.createObjectURL(blob);
    sound = new Audio(url);
    sound.onplay = () => { button.textContent = "Stop"; };
    sound.onpause = sound.onended = () => { sound.currentTime = 0; button.textContent = label; };
    button.textContent = label;
  }).catch(() => { if (!gone) button.textContent = "Voice note did not load"; });
  button.onclick = () => {
    if (!sound) return;
    if (!sound.paused) return sound.pause();
    stopSound();
    playing = sound;
    sound.play().catch(() => { button.textContent = "Could not play it. Tap to retry"; });
  };
  return { ready, remove() { gone = true; sound?.pause(); if (url) URL.revokeObjectURL(url); button.onclick = null; } };
}
