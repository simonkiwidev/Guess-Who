// Opens and closes pop-ups. The finger that opened one can never also press something inside it.
const GUARD_MS = 350;
let ignoreUntil = 0;

export function guard() { ignoreUntil = performance.now() + GUARD_MS; }

export function setUpDialogs(actions) {
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.tabIndex = -1;
    dialog.addEventListener("click", (e) => {
      if (e.detail !== 0 && performance.now() < ignoreUntil) return e.preventDefault();
      if (dialog.id === "look") return dialog.close();
      const action = e.target.closest("[data-do]")?.dataset.do;
      if (!action) return;
      dialog.close();
      actions[action]?.();
    });
    dialog.addEventListener("contextmenu", (e) => { if (!e.target.matches("input, textarea")) e.preventDefault(); });
    dialog.addEventListener("keydown", (e) => {
      if (dialog.id === "look" && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); dialog.close(); }
    });
  }
}

export function open(id) {
  const dialog = document.getElementById(id);
  if (dialog.open) return;
  guard();
  dialog.showModal();
  (dialog.querySelector("[data-focus]") ?? dialog).focus();
}

export const isOpen = (id) => document.getElementById(id).open;
export const close = (id) => document.getElementById(id).close();
export function closeAll() { for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close(); }

export function notice(title, text) {
  document.getElementById("notice-title").textContent = title;
  document.getElementById("notice-text").textContent = text;
  open("notice");
}
