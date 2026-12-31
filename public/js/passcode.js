// Runs a step, asking for the passcode first if this phone has not given it yet.
import { unlock } from "./api.js";
import { open, close } from "./dialogs.js";

const $ = (id) => document.getElementById(id);

/** `explain(reason)` is told about any other problem. Needs the "door" pop-up in the page. */
export function createDoor(explain) {
  let waiting = null;   // what to carry on with once the passcode is right

  async function pastDoor(step) {
    try { await step(); } catch (e) {
      if (e.message !== "locked") return explain(e.message);
      waiting = step;
      $("door-code").value = "";
      $("door-problem").textContent = "";
      open("door");
    }
  }

  $("door-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const problem = $("door-problem");
    problem.textContent = "";
    try {
      await unlock($("door-code").value);
    } catch (error) {
      problem.textContent = {
        "wrong-passcode": "That is not the passcode. Try again.",
        "too-many": "Too many tries. Wait 15 minutes.",
        "not-set-up": "The passcode has not been set in Cloudflare yet.",
        offline: "No connection. Try again.",
      }[error.message] ?? "Something went wrong. Try again.";
      return;
    }
    close("door");
    const step = waiting;
    waiting = null;
    if (step) pastDoor(step);
  });

  return pastDoor;
}
