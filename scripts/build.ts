/**
 * Builds the static site into dist/.
 *
 *   1. data/*.ts           -> site/data/chart-<key>.json per chart in lib/charts.ts
 *                             (view models the templates read)
 *   2. tracker /stats      -> site/data/stats.json (+ site/static/stats-snapshot.json)
 *   3. client/*.ts         -> site/static/assets/*-<hash>.js   (esbuild)
 *   4. styles/site.css     -> site/static/assets/site-<hash>.css    (Tailwind, render-blocking)
 *      styles/sprites.css  -> site/static/assets/sprites-<hash>.css (item icons, loaded async)
 *      styles/sprites-warhammer.css -> the Warhammer charts' icons, same treatment
 *   5. zola build          -> dist/
 *   6. client/sw.ts        -> dist/sw.js (offline cache of every chart page and what it loads)
 *
 * Also site/static/llms.txt (every recipe as plain text, lib/llms.ts) and, in
 * build.json, each chart's last data change for the sitemap and JSON-LD.
 *
 * Usage: tsx scripts/build.ts [--dev]
 *   --dev  unminified JS with sourcemaps, for local iteration. Uses dummy stats
 *          and never calls the tracker (its /stats spends the D1 free-tier reads).
 *
 * Umami is only emitted for production deploys (VERCEL_ENV=production,
 * or ANALYTICS=1 on another host), so local and preview builds don't pollute it.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";
import { missingGameOrder } from "@/data/game-order";
import { passives } from "@/data/passives";
import { weapons } from "@/data/weapons";
import { buildChartView } from "@/lib/chart-view";
import { CHARTS } from "@/lib/charts";
import { buildLlmsTxt } from "@/lib/llms";
import {
  clicksByEvent,
  dummyRawStats,
  fetchRawStats,
  parseRawStats,
  shapeStats,
  type TStatsResponse,
} from "@/lib/stats";
import { buildStatsView } from "@/lib/stats-view";

const ROOT = path.resolve(import.meta.dirname, "..");
const SITE = path.join(ROOT, "site");
const DATA_DIR = path.join(SITE, "data");
const ASSETS_DIR = path.join(SITE, "static", "assets");
const OUT_DIR = path.join(ROOT, "dist");

const dev = process.argv.includes("--dev");

function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    const p = path.join(ROOT, file);
    // Never overrides variables already set (e.g. by Vercel).
    if (existsSync(p)) process.loadEnvFile(p);
  }
}

const writeJson = (file: string, value: unknown) =>
  writeFileSync(path.join(DATA_DIR, file), JSON.stringify(value));

const hashOf = (content: string | Buffer) =>
  createHash("sha256").update(content).digest("hex").slice(0, 10);

function log(step: string, detail = "") {
  console.log(`build: ${step}${detail ? ` ${detail}` : ""}`);
}

/** Where the live site (and its stats snapshot) is served; overridable for testing. */
const SITE_URL = process.env.SITE_URL ?? "https://www.vsevochart.com";
/** Raw stats published with every deploy, the fallback when the tracker fails. */
const STATS_SNAPSHOT = "stats-snapshot.json";
const LLMS_TXT = "llms.txt";

/**
 * Date (YYYY-MM-DD) of the last commit touching any of `files`, or null when
 * git history isn't available (the sitemap then omits lastmod rather than guess).
 */
function lastCommitDate(files: string[]): string | null {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%cs", "--", ...files], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

async function withRetries<T>(attempts: number, fn: () => Promise<T | null>): Promise<T | null> {
  for (let i = 0; i < attempts; i++) {
    const result = await fn();
    if (result) return result;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  return null;
}

/**
 * Stats come from the tracker Worker. Retry, then fall back to the snapshot the
 * live site published, so a flaky tracker (or a day over the D1 free-tier read
 * limit) never replaces real numbers with the "not available" page.
 */
async function loadStats(trackUrl: string): Promise<TStatsResponse | null> {
  if (dev) {
    log("stats", "dummy data (dev builds never read the tracker)");
    return dummyRawStats();
  }
  const token = process.env.STATS_TOKEN;
  if (trackUrl && token) {
    const raw = await withRetries(3, () =>
      fetchRawStats(process.env.STATS_URL ?? trackUrl, token)
    );
    if (raw) {
      log("stats", "fetched from tracker");
      return raw;
    }
  }
  try {
    const res = await fetch(`${SITE_URL}/${STATS_SNAPSHOT}`);
    const raw = res.ok ? parseRawStats(await res.json()) : null;
    if (raw) {
      log("stats", `tracker unavailable, reusing the live site's snapshot`);
      return raw;
    }
  } catch {
    // fall through
  }
  log("stats", "unavailable (set NEXT_PUBLIC_TRACK_URL and STATS_TOKEN)");
  return null;
}

async function buildData(trackUrl: string) {
  // Every VS item needs its place in the game's order (data/game-order.ts).
  const unplaced = [...missingGameOrder(weapons), ...missingGameOrder(passives)];
  if (unplaced.length) {
    throw new Error(
      `not in data/vs-game-order.json: ${unplaced.join(", ")}. Run scripts/engineering/extract-vs-data.py`
    );
  }
  // Stats first: the tracked chart sorts by its click counts (Sort by Popularity).
  const raw = await loadStats(trackUrl);
  const clicks = raw ? clicksByEvent(raw.totals) : undefined;
  for (const chart of CHARTS) {
    const view = buildChartView(chart, clicks);
    writeJson(`chart-${chart.key}.json`, view.page);
    writeJson(`chart-client-${chart.key}.json`, view.client);
  }

  writeFileSync(path.join(SITE, "static", LLMS_TXT), buildLlmsTxt(CHARTS, SITE_URL));

  const stats = raw ? shapeStats(raw.totals) : null;
  writeJson("stats.json", buildStatsView(stats, new Date()));
  if (raw && !dev) writeFileSync(path.join(ASSETS_DIR, "..", STATS_SNAPSHOT), JSON.stringify(raw));
}

async function buildScripts(trackUrl: string) {
  // Inlined into <head> by chart.html.
  for (const name of ["restore-gate", "demo-gate"]) {
    const gate = await esbuild.build({
      entryPoints: [path.join(ROOT, `client/${name}.ts`)],
      bundle: true,
      write: false,
      minify: true,
      format: "iife",
      target: "es2020",
    });
    writeFileSync(path.join(DATA_DIR, `${name}.js`), gate.outputFiles[0].text.trim());
  }

  const result = await esbuild.build({
    entryPoints: {
      chart: path.join(ROOT, "client/chart.ts"),
      stats: path.join(ROOT, "client/stats.ts"),
    },
    bundle: true,
    splitting: true,
    format: "esm",
    target: "es2020",
    minify: !dev,
    sourcemap: dev ? "linked" : false,
    outdir: ASSETS_DIR,
    entryNames: "[name]-[hash]",
    chunkNames: "chunk-[hash]",
    metafile: true,
    define: { __TRACK_URL__: JSON.stringify(trackUrl) },
    logLevel: "warning",
  });

  const entries: Record<string, string> = {};
  for (const [file, meta] of Object.entries(result.metafile.outputs)) {
    if (!meta.entryPoint) continue;
    const name = path.basename(meta.entryPoint, ".ts");
    entries[name] = path.basename(file);
    log("js", `${entries[name]} ${(meta.bytes / 1024).toFixed(1)} KB`);
  }
  return entries as { chart: string; stats: string };
}

/** Run one Tailwind entry and emit it as a content-hashed asset. */
function buildCss(entry: string, name: string) {
  const tmp = path.join(ASSETS_DIR, `${name}.tmp.css`);
  execFileSync(
    path.join(ROOT, "node_modules/.bin/tailwindcss"),
    ["-i", path.join(ROOT, "styles", entry), "-o", tmp, "--minify"],
    { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] }
  );
  const css = readFileSync(tmp);
  rmSync(tmp);
  const file = `${name}-${hashOf(css)}.css`;
  writeFileSync(path.join(ASSETS_DIR, file), css);
  log("css", `${file} ${(css.length / 1024).toFixed(1)} KB`);
  return file;
}

/**
 * Parse every JSON-LD block in the built pages. base.html interpolates page
 * copy into JSON by hand (Tera v2 has no encoder). Autoescaping covers quotes,
 * but a newline or backslash in the copy fails the build here instead of
 * shipping structured data Google rejects.
 */
function checkJsonLd(dir = OUT_DIR) {
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".html")) continue;
    const file = path.join(entry.parentPath, entry.name);
    const html = readFileSync(file, "utf8");
    for (const [, json] of html.matchAll(/<script type="?application\/ld\+json"?>(.*?)<\/script>/gs)) {
      try {
        JSON.parse(json);
      } catch (err) {
        throw new Error(`${path.relative(ROOT, file)}: invalid JSON-LD (${err})`);
      }
    }
  }
}

/** Pages left out of the offline cache: rebuilt daily, they would re-download it all every day. */
const OFFLINE_SKIP = new Set(["/stats"]);

/** Local files a page or stylesheet loads: href/src attributes and CSS url(). */
function referencedFiles(text: string): string[] {
  const refs = [
    ...text.matchAll(/(?:href|src)=["']?(\/[^"'\s>]*)/g),
    ...text.matchAll(/url\(["']?(\/[^)"'\s]*)/g),
  ].map((m) => m[1].split(/[?#]/)[0]);
  return refs.filter((ref) => {
    const file = path.join(OUT_DIR, ref);
    // Most visitors never see the pictures of our game (client/demo-gate.ts), and it needs a network.
    if (ref.startsWith("/promo/")) return false;
    return file.startsWith(OUT_DIR) && existsSync(file) && statSync(file).isFile();
  });
}

/**
 * dist/sw.js. Precaches every page in dist/ (by clean URL, as the host serves
 * it) except redirect stubs and OFFLINE_SKIP, plus all of /assets/ (the lazy
 * Fuse chunk included) and every local file those pages load. Built from what
 * is on disk, because one missing file makes the whole install fail.
 *
 * Dev builds get a worker that removes itself instead, since `pnpm dev` and
 * `pnpm preview` share localhost:4173.
 */
async function buildServiceWorker() {
  const swFile = path.join(OUT_DIR, "sw.js");
  if (dev) {
    writeFileSync(
      swFile,
      `self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith("vsevochart-")).map(n=>caches.delete(n)))).then(()=>self.registration.unregister())));\n`
    );
    return;
  }

  const redirects: Record<string, string> = {};
  for (const line of readFileSync(path.join(OUT_DIR, "_redirects"), "utf8").split("\n")) {
    const [from, to] = line.trim().split(/\s+/);
    if (from?.startsWith("/") && to?.startsWith("/")) redirects[from.replace(/(.)\/+$/, "$1")] = to;
  }

  const pages: string[] = [];
  const files = new Set<string>();
  for (const entry of readdirSync(OUT_DIR, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const rel = path.relative(OUT_DIR, file).split(path.sep).join("/");
    if (rel.startsWith("assets/") && !rel.endsWith(".map")) {
      files.add(`/${rel}`);
      if (rel.endsWith(".css")) referencedFiles(readFileSync(file, "utf8")).forEach((f) => files.add(f));
    } else if (entry.name === "index.html") {
      const url = `/${path.posix.dirname(rel)}`.replace(/^\/\.$/, "/");
      if (OFFLINE_SKIP.has(url) || url in redirects) continue;
      pages.push(url);
      referencedFiles(readFileSync(file, "utf8")).forEach((f) => files.add(f));
    }
  }
  const manifest = JSON.parse(readFileSync(path.join(OUT_DIR, "manifest.webmanifest"), "utf8"));
  for (const icon of manifest.icons) files.add(icon.src);

  pages.sort();
  const fileList = [...files].sort();
  // Changes only when a cached file does, so unchanged deploys keep the cache.
  const version = createHash("sha256");
  for (const url of fileList) version.update(url).update(readFileSync(path.join(OUT_DIR, url)));
  for (const url of pages) {
    version.update(url).update(readFileSync(path.join(OUT_DIR, url, "index.html")));
  }

  await esbuild.build({
    entryPoints: [path.join(ROOT, "client/sw.ts")],
    outfile: swFile,
    bundle: true,
    minify: true,
    format: "iife",
    target: "es2020",
    define: {
      __VERSION__: JSON.stringify(version.digest("hex").slice(0, 10)),
      __PAGES__: JSON.stringify(pages),
      __FILES__: JSON.stringify(fileList),
      __REDIRECTS__: JSON.stringify(redirects),
    },
    logLevel: "warning",
  });
  log("sw", `${pages.length} pages, ${fileList.length} files cached for offline`);
}

function runZola() {
  const zola = execFileSync(path.join(ROOT, "scripts/ensure-zola.sh"), { encoding: "utf8" }).trim();
  execFileSync(zola, ["--root", SITE, "build", "--output-dir", OUT_DIR, "--force"], {
    stdio: "inherit",
  });
}

async function main() {
  loadEnv();
  const trackUrl = (process.env.TRACK_URL ?? process.env.NEXT_PUBLIC_TRACK_URL ?? "").replace(
    /\/+$/,
    ""
  );

  rmSync(DATA_DIR, { recursive: true, force: true });
  rmSync(ASSETS_DIR, { recursive: true, force: true });
  rmSync(path.join(SITE, "static", STATS_SNAPSHOT), { force: true });
  rmSync(path.join(SITE, "static", LLMS_TXT), { force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(ASSETS_DIR, { recursive: true });

  await buildData(trackUrl);
  const js = await buildScripts(trackUrl);
  // CSS last: Tailwind scans the generated view models for class names.
  const css = buildCss("site.css", "site");
  // Per sprite sheet: a page loads the one its content file names in `extra.sprites`.
  const sprites = {
    vs: buildCss("sprites.css", "sprites"),
    warhammer: buildCss("sprites-warhammer.css", "sprites-warhammer"),
  };

  const now = new Date();
  writeJson("build.json", {
    css,
    sprites,
    js,
    year: now.getFullYear(),
    // Keyed by chart key, plus "stats" (rebuilt with fresh numbers every deploy).
    lastmod: {
      ...Object.fromEntries(CHARTS.map((c) => [c.key, lastCommitDate(c.sources)])),
      stats: now.toISOString().slice(0, 10),
    },
    serviceWorker: !dev,
    analytics: !dev && (process.env.VERCEL_ENV === "production" || process.env.ANALYTICS === "1"),
  });

  runZola();
  checkJsonLd();
  await buildServiceWorker();
  log("done", path.relative(ROOT, OUT_DIR));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
