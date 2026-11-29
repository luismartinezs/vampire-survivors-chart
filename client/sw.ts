/**
 * Service worker: keeps the charts usable offline.
 *
 * scripts/build.ts compiles this to dist/sw.js after `zola build`, filling in
 * the globals below from what is actually in dist/. Install caches every chart
 * page with everything it loads (scripts, the lazy Fuse chunk, sprites, fonts,
 * logos). Pages go to the network first, so online visitors always get the
 * current deploy; the cached copy answers when the network fails or stalls.
 * Hashed assets come from the cache. Cross-origin requests (tracker, Umami,
 * ads) are left alone.
 *
 * A new deploy changes VERSION only when a cached file changes; the new worker
 * then caches the new set and drops the old one. /stats is left out on purpose:
 * it is rebuilt daily and would force every visitor to re-download it all.
 */

// Filled in by esbuild `define` in scripts/build.ts.
declare const __VERSION__: string;
/** Clean URLs of the pages answered from the cache when offline. */
declare const __PAGES__: string[];
/** Every other file those pages load. */
declare const __FILES__: string[];
/** site/static/_redirects as { source: target }, replayed when offline. */
declare const __REDIRECTS__: Record<string, string>;

// The DOM lib types `self` as Window; these are the few worker types used here.
type TExtendableEvent = Event & { waitUntil(promise: Promise<unknown>): void };
type TFetchEvent = TExtendableEvent & {
  request: Request;
  respondWith(response: Promise<Response>): void;
};
type TWorkerScope = {
  addEventListener(type: "install" | "activate", listener: (e: TExtendableEvent) => void): void;
  addEventListener(type: "fetch", listener: (e: TFetchEvent) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: Location;
};
const sw = self as unknown as TWorkerScope;

const PREFIX = "vsevochart-";
const CACHE = PREFIX + __VERSION__;
const PAGES = new Set(__PAGES__);
const FILES = new Set(__FILES__);
/** How long a page waits for the network before showing the cached copy. */
const NETWORK_TIMEOUT_MS = 3000;

sw.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll([
          // Pages and unhashed files revalidate, so the cache never starts out stale.
          ...__PAGES__.map((url) => new Request(url, { cache: "no-cache" })),
          ...__FILES__.map(
            (url) => new Request(url, { cache: url.startsWith("/assets/") ? "default" : "no-cache" })
          ),
        ])
      )
      .then(() => sw.skipWaiting())
  );
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))
        )
      )
      .then(() => sw.clients.claim())
  );
});

sw.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(page(request, url));
  } else if (FILES.has(url.pathname)) {
    event.respondWith(cached(url.pathname).then((hit) => hit ?? fetch(request)));
  }
});

const cached = (path: string) => caches.open(CACHE).then((cache) => cache.match(path));

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function page(request: Request, url: URL): Promise<Response> {
  // The host drops trailing slashes; match the clean URL the cache holds.
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "/";
  const network = fetch(request);
  const copy = PAGES.has(path) ? await cached(path) : undefined;

  if (!copy) {
    try {
      return await network;
    } catch (err) {
      const target = __REDIRECTS__[path];
      if (target) return Response.redirect(new URL(target + url.search, url.origin).href, 302);
      throw err;
    }
  }

  return Promise.race([
    network.then(
      (res) => (res.status >= 500 ? copy : res),
      () => copy
    ),
    sleep(NETWORK_TIMEOUT_MS).then(() => copy),
  ]);
}
