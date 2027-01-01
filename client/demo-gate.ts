/**
 * Inlined into <head> and run before first paint, so that the page never jumps.
 * Decides whether this visitor sees the links to our game (Magi Survivors):
 * SHARE of all browsers do, and each keeps its answer. The class `demo` on <html>
 * shows them (site/templates/components.html). Whoever closes them never sees
 * them again. `?demo=1` in the address shows them anyway, to look at them, and
 * `?art=eclipse|slashes|raven|upright` shows them with that poster.
 */

/** Raise it when the game has shown that it keeps the players who come. */
const SHARE = 0.25;
const KEY = "demo-link";

const root = document.documentElement;
try {
  // A number that stays, so that a larger SHARE adds visitors and takes none away.
  const saved = localStorage.getItem(KEY) ?? String(Math.random());
  localStorage.setItem(KEY, saved);
  if (saved !== "closed" && Number(saved) < SHARE) root.classList.add("demo");
} catch {
  // No storage access: closing could not be remembered, so nothing is shown.
}
const asked = new URLSearchParams(location.search);
const art = asked.get("art");
if (art) root.dataset.art = art;
if (art || asked.get("demo") === "1") root.classList.add("demo");

document.addEventListener("click", ({ target }) => {
  if (!(target instanceof Element) || !target.closest("[data-demo-close]")) return;
  root.classList.remove("demo");
  try {
    localStorage.setItem(KEY, "closed");
  } catch {
    // Closed for this page only.
  }
});
