// Tells a tap from a press-and-hold. Works with several fingers at once.
const HOLD_MS = 420;
const MOVE_LIMIT = 12;

export function onPress(element, { tap, hold, released }) {
  const presses = new Map();

  const end = (id) => {
    const press = presses.get(id);
    if (press) clearTimeout(press.timer);
    presses.delete(id);
    return press;
  };

  element.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const press = { x: e.clientX, y: e.clientY, held: false };
    press.timer = setTimeout(() => { press.held = true; hold(); }, HOLD_MS);
    presses.set(e.pointerId, press);
    // Hear the finger lift even if a large card has opened on top.
    try { element.setPointerCapture(e.pointerId); } catch { /* finger already gone */ }
  });

  element.addEventListener("pointermove", (e) => {
    const press = presses.get(e.pointerId);
    if (press && !press.held && Math.hypot(e.clientX - press.x, e.clientY - press.y) > MOVE_LIMIT) end(e.pointerId);
  });

  element.addEventListener("pointerup", (e) => {
    const press = end(e.pointerId);
    if (!press) return;
    if (press.held) released(); else tap();
  });

  element.addEventListener("pointercancel", (e) => {
    if (end(e.pointerId)?.held) released();
  });

  // Keyboard and screen readers send a click with no finger behind it.
  element.addEventListener("click", (e) => { if (e.detail === 0) tap(); });

  // Never show the phone's image menu. A right-click or menu key opens the large view.
  element.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (presses.size === 0 && e.pointerType !== "touch") hold();
  });
}
