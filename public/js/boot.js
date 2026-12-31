// A safety net. If a file is missing for a moment (this can happen while a new version is being
// published), the page would stay blank, so load it again instead. Pages set data-ready once running.
(function () {
  var WAITS = [1000, 2000, 4000, 8000], KEY = "guess-who:retries", handled = false;
  var page = document.documentElement;

  function tries(next) {
    try {
      if (next !== undefined) sessionStorage.setItem(KEY, String(next));
      return Number(sessionStorage.getItem(KEY)) || 0;
    } catch (e) { return WAITS.length; } // cannot count, so never risk reloading for ever
  }
  function ask() {
    var note = document.createElement("div"), button = document.createElement("button");
    note.className = "problem";
    note.textContent = "The game did not load properly.";
    button.className = "print";
    button.type = "button";
    button.textContent = "Try again";
    button.onclick = function () { tries(0); location.reload(); };
    note.appendChild(button);
    var main = document.querySelector("main");
    main.textContent = "";
    main.appendChild(note);
  }
  function recover() {
    if (handled || page.dataset.ready) return;
    handled = true;
    var n = tries();
    if (n >= WAITS.length) return ask();
    tries(n + 1);
    setTimeout(function () { location.reload(); }, WAITS[n]);
  }
  window.addEventListener("error", recover, true); // "true" also hears about files that did not load
  window.addEventListener("load", function () {
    setTimeout(function () { if (page.dataset.ready) tries(0); else recover(); }, 3000);
  });
})();
