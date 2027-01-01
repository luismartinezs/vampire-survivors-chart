/**
 * Inlined into <head> and run before first paint, so that the page never jumps.
 * Decides whether this visitor sees the links to our game (Magi Survivors):
 * SHARE of all browsers do, and each keeps its answer. The class `demo` on <html>
 * shows them (site/templates/components.html). Whoever closes them never sees
 * them again.
 *
 * Which poster they come with is tested, on phones and on larger screens apart
 * (TESTS), since the best one for a phone may be another than for a desktop. A
 * browser keeps its poster. Umami counts who saw, clicked and closed it, with the poster
 * and where it stood (phone, bar or rail) in the name of the event, such as
 * `demo-click-fight-phone`: its public page tells names, but no details. `?from=` tells the
 * game the same. `./dev players` there puts both together, under "Banner test"
 * (`src/modules/players/banner.ts` reads these names).
 *
 * To look at them, without being counted: `?demo=1`, or `?art=slashes|upright|fight` for one
 * poster (`fight`, a screenshot, only on phones).
 */

/** Raise it when the game has shown that it keeps the players who come. */
const SHARE = 0.25;
/**
 * The posters that are tested, each as often as the others. To end a test, leave only the
 * winner. `digits` says which digits of the visitor's number draw the poster: far behind the
 * point and different ones, so that SHARE and the two tests have nothing to do with each other.
 */
const TESTS = {
  phone: { posters: ["upright", "slashes", "fight"], digits: 1e6 },
  larger: { posters: ["slashes", "upright"], digits: 1e9 },
};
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
if (shown || looking) root.classList.add("demo");

// The same widths as `sm:` and `3xl:` in components.html.
const larger = matchMedia("(min-width: 40rem)");
const rails = matchMedia("(min-width: 110rem)");

/** The poster for the width that the window has now, and the links that tell of it. */
function choose() {
  const { posters, digits } = larger.matches ? TESTS.larger : TESTS.phone;
  const art =
    posters.find((poster) => poster === asked.get("art")) ??
    posters[Math.floor(number * digits) % posters.length];
  const place = rails.matches ? "rail" : larger.matches ? "bar" : "phone";
  root.dataset.art = art;
  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-demo-link]")) {
    link.href = `${link.href.split("?")[0]}?from=vsevochart-${encodeURIComponent(art)}-${place}`;
    count(link, "demo-click");
  }
  for (const close of document.querySelectorAll<HTMLElement>("[data-demo-close]")) {
    count(close, "demo-close");
  }
  return `${art}-${place}`;

  function count(element: HTMLElement, what: string) {
    if (looking) delete element.dataset.umamiEvent;
    else element.dataset.umamiEvent = `${what}-${art}-${place}`;
  }
}
choose();
larger.addEventListener("change", choose);
rails.addEventListener("change", choose);

document.addEventListener("DOMContentLoaded", () => {
  const chosen = choose();
  const { umami } = window as { umami?: { track(event: string): void } };
  if (shown && !looking) umami?.track(`demo-view-${chosen}`);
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
