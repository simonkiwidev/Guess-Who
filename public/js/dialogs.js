// Opens and closes pop-ups. The finger that opened one can never also press something inside it.
const GUARD_MS = 350;
let ignoreUntil = 0;

export function guard() { ignoreUntil = performance.now() + GUARD_MS; }

export function setUpDialogs(actions) {
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.tabIndex = -1;
    dialog.addEventListener("click", (e) => {
      if (e.detail !== 0 && performance.now() < ignoreUntil) return;
      if (dialog.id === "look") return dialog.close();
      const action = e.target.closest("[data-do]")?.dataset.do;
      if (!action) return;
      dialog.close();
      actions[action]?.();
    });
    dialog.addEventListener("contextmenu", (e) => e.preventDefault());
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
  dialog.focus();
}
