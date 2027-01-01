/**
 * Inlined into <head> and run before first paint, so that the page never jumps.
 * Decides whether this visitor sees the links to our game (Magi Survivors):
 * SHARE of all browsers do, and each keeps its answer. The class `demo` on <html>
 * shows them (site/templates/components.html). Whoever closes them never sees
 * them again.
 *
 * They come with one of two posters (TEST), and a browser keeps its poster. Umami
 * counts `demo-view` and `demo-click` with the poster, and `?from=` tells the game
 * which poster brought a player, so that `./dev players` there shows how long each
 * one's players stay.
 *
 * To look at them, without being counted: `?demo=1`, `?art=slashes|upright|eclipse|raven`
 * for one poster, and `&bar=tall` for the taller bar on phones.
 */

/** Raise it when the game has shown that it keeps the players who come. */
const SHARE = 0.25;
const TEST = ["slashes", "upright"];
const KEY = "demo-link";

const root = document.documentElement;
const asked = new URLSearchParams(location.search);
const looking = asked.has("art") || asked.has("demo");
let number = Math.random();
let shown = false;
try {
  // A number that stays, so that a larger SHARE adds visitors and takes none away.
  const saved = localStorage.getItem(KEY) ?? String(number);
  localStorage.setItem(KEY, saved);
  shown = saved !== "closed" && Number(saved) < SHARE;
  if (saved !== "closed") number = Number(saved);
} catch {
  // No storage access: closing could not be remembered, so nothing is shown.
}

// From digits far behind the point, so that SHARE and the poster have nothing to do with each other.
const art = asked.get("art") ?? TEST[Math.floor(number * 1e6) % TEST.length];
root.dataset.art = art;
if (asked.get("bar") === "tall") root.dataset.bar = "tall";
if (shown || looking) root.classList.add("demo");

document.addEventListener("DOMContentLoaded", () => {
  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-demo-link]")) {
    link.href = `${link.href.split("?")[0]}?from=vsevochart-${encodeURIComponent(art)}`;
    link.dataset.umamiEventArt = art;
    if (looking) delete link.dataset.umamiEvent;
  }
  const { umami } = window as { umami?: { track(event: string, data: object): void } };
  if (shown && !looking) umami?.track("demo-view", { art });
});

document.addEventListener("click", ({ target }) => {
  if (!(target instanceof Element) || !target.closest("[data-demo-close]")) return;
  root.classList.remove("demo");
  try {
    localStorage.setItem(KEY, "closed");
  } catch {
    // Closed for this page only.
  }
});
