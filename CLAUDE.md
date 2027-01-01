# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Common Development Commands

```bash
pnpm dev        # Build (--dev), serve dist/ on :4173, rebuild on change; open pages reload by themselves
pnpm build      # Production build into dist/
pnpm preview    # Serve dist/ like production does (clean URLs, compression)
./deploy        # Production build + wrangler deploy to Cloudflare + smoke test (needs CLOUDFLARE_API_TOKEN/ACCOUNT_ID)
pnpm check      # Typecheck
pnpm test       # Vitest (filter logic)

# Asset Generation
./scripts/engineering/rename_sprite_files.sh <dir>          # Remove 'Sprite' from filenames
./scripts/engineering/convert-to-webp.sh <dir>              # PNG -> lossless WebP at native pixel size (webp, imagemagick, python3+Pillow)
./scripts/engineering/gen-icons-webp.sh <src_dir> <out.css> # Generate CSS icon classes from WebP files
./scripts/engineering/native-pixel-size.py --css <file.css> # Shrink upscaled sprites already in a CSS file
./scripts/engineering/get-classes.sh <file.css>             # Extract CSS classes

# Game update or DLC: follow context/engineering/guides/vampire-survivors-update.md or warhammer-survivors-update.md

# Vampire Survivors game data from a Steam install: item order (data/vs-game-order.json), damage tags (data/vs-tags.json),
# items on each stage's map (data/vs-stages.json), arcana item lists (data/vs-arcanas.json) and their cards
# (styles/arcanas.css, needs cwebp). Also prints the game's evolutions missing from the chart. Re-run after adding items or a game update
uv run --no-project --with UnityPy==1.25.4 scripts/engineering/extract-vs-data.py "<game dir>"

# Save game sprites as PNG for new icons (sprite name = the entry's frameName), then convert-to-webp.sh + gen-icons-webp.sh
uv run --no-project --with UnityPy==1.25.4 --with Pillow scripts/engineering/export-sprites.py "<game dir>" <out dir> <sprite>=<FileName> ...

# Warhammer Survivors: data/warhammer.json (recipes, damage types, status effects, Tarot/Celestial Arcana cards, stage map items),
# styles/warhammer/items.css + arcanas.css, site/static/logos/ from a Steam install (needs cwebp)
uv run --no-project --with UnityPy==1.25.4 --with Pillow scripts/engineering/extract-warhammer.py "<game dir>"
# Full walkthrough for a new game build (full release, DLC): context/engineering/guides/warhammer-survivors-update.md

# Warhammer social preview images (site/static/og/*.png) from the built charts (needs google-chrome)
python3 scripts/engineering/og-warhammer.py
```

`pnpm <script>` can fail locally on pnpm's build-approval pre-check; run the binary directly instead, e.g. `./node_modules/.bin/tsx scripts/build.ts`.

## Architecture Overview

A static site of weapon evolution charts: Vampire Survivors at `/`, and Warhammer Survivors at `/warhammersurvivors` (redirects to 40K), with charts at `/warhammersurvivors/40k` and `/warhammersurvivors/ageofsigmar`. Only the Warhammer Survivors pages show the secondary navigation. The previous chart addresses redirect to the nested routes through permanent redirects (`site/static/_redirects`). Zola renders every page to HTML at build time, and two small TypeScript modules add the interactivity. No framework runs in the browser and there is no server.

Build pipeline (`scripts/build.ts`):

1. Tracker Worker `/stats` → `site/data/stats.json` via `lib/stats.ts` + `lib/stats-view.ts`; also published as `/stats-snapshot.json`, the fallback when the tracker fails. `--dev` builds (`pnpm dev`) use made-up stats (`dummyRawStats`) and never call the tracker: each `/stats` call scans the whole `clicks` table against the D1 daily read allowance
2. For each chart in `lib/charts.ts`: `data/*.ts` → `site/data/chart-<key>.json` (template view model) and `chart-client-<key>.json` (compact filter index), via `lib/chart-view.ts`. The tracked chart also gets its evolution clicks from step 1 for Sort by Popularity (the button is left out when stats are unavailable), so the daily deploy refreshes that order
3. `client/*.ts` → hashed ES modules (esbuild); fuse.js is a lazy chunk loaded on first search
4. `styles/site.css` → Tailwind CSS inlined into every page; `styles/sprites.css` (VS) and `styles/sprites-warhammer.css` → icon stylesheets loaded without blocking first paint, one per page (`extra.sprites`)
5. `zola build` (pinned binary via `scripts/ensure-zola.sh`) → `dist/`
6. `client/sw.ts` → `dist/sw.js`: offline service worker. Precaches every chart page plus all of `/assets/` and the files those pages load, read from `dist/` after Zola (one missing file would fail the install). Pages are network-first with a 3 s fallback to the cache; `/stats` is left out (rebuilt daily). Registered only in production builds; `--dev` writes a worker that unregisters itself, since dev and preview share :4173

Also generated: `site/static/llms.txt` (every recipe as plain text, `lib/llms.ts`) and, in `build.json`, each chart's last data commit (`sources` in `lib/charts.ts`) for sitemap `lastmod` and JSON-LD `dateModified`. A post-build check parses every JSON-LD block.

SEO without visible extras: item names are visually hidden text inside the icons (`item_icon` in `components.html`), so crawlers and AI answer engines read the recipes; page copy, canonical (`extra.path`), OG image and JSON-LD come from front matter via `base.html`.

Generated files (`site/data/`, `site/static/assets/`, `dist/`, `.tools/`) are gitignored.

### Core Data Structure

- **Evolution System**: Each evolution (`TWeaponEvolution`) contains `elements` array with items and operators (`+`, `=`, `→`, `⇒`)
- **Items**: Three types - `weapon`, `passive`, `misc` with DLC categorization
- **DLCs**: base, lotm, lotbm, todf, em, og, otc, ed, ante; Warhammer universes w40k, aos (labels and per-DLC classes in `lib/dlc.ts`)

### Key Files

- `lib/filter.ts`: filtering. `buildFilterIndex` (build time) resolves derived recipes into flat per-evolution lists; `filterEvolutions` (browser) applies the selection. Tested in `lib/filter.test.ts`
- `data/game-order.ts`: the VS chart lists weapons, passives and evolutions in the game's own order (its weapon tables), kept in `data/vs-game-order.json`; source order in `data/*.ts` does not matter. The build fails on an item with no place
- `data/game-data.ts`: VS game data extracted from the game files: damage tags (`data/vs-tags.json`), arcana and darkana item lists (`data/vs-arcanas.json`), and the chart items on each stage's map (`data/vs-stages.json`, view model in `lib/stage-view.ts`)
- Group filters (`groupFilters` in `lib/charts.ts`): the filter rows. VS: damage tags, arcanas, darkanas. Warhammer: damage types and status effects (icon-plus-name badges) and the universe's deck (Emperor's Tarot, Celestial Arcana), from `data/warhammer.json`; what each means in the game files, what is left out and why: `context/engineering/warhammer-survivors-game-data.md`. A picked group keeps recipes using one of its items (OR within a row family, AND across families); `groupVisibleItems` in `lib/filter.ts` decides which panel buttons stay. Each family names the Settings switch that hides it
- Stage picker: VS stages from `data/vs-stages.json`, Warhammer stages from `data/warhammer.json` (keyed by item name, like the Warhammer charts' items; map `chance` is a spawn probability, and chance-0 items never spawn so they are left out)
- `client/combobox.ts`: the stage picker, an editable combobox with list and inline autocomplete (WAI-ARIA APG pattern)
- `lib/charts.ts`: the charts (VS, w40k, aos): their data, DLC toggles, storage key, and whether clicks are tracked
- `lib/chart-view.ts`: chart view model; resolves all class strings with `cn()` so templates and runtime class swaps stay identical
- `site/templates/`: `base.html`, `chart.html` (every chart page; `site/content/*.md` picks the chart and page copy via front matter `extra`), `stats.html`, `components.html` (Tera v2 components: icons, item sprite, stats widgets)
- `data/warhammer.ts`: shapes the extracted `data/warhammer.json` into one chart per universe. The universes play as separate games: items both have (Nuln Oil, passives) appear on each page as that universe's own
- `site/templates/partials/header.html`: per-page logo and title, site links (list on `lg`, a full-viewport `popover` menu below it, no JS)
- Page themes: front matter `extra.theme` sets `data-theme` on `<html>`, and `styles/site.css` repaints the `primary` palette for it (w40k: navy/gold/silver, aos: oxblood/gold/teal). Card colors come from the `w40k`/`aos` palettes in `lib/dlc.ts`
- `client/chart.ts`: restores saved filters and keeps the DOM in sync (class swaps, `hidden`, card order)
- `client/demo-gate.ts`: inlined in `<head>`; decides which share of visitors sees the links to our game Magi Survivors (`demo_*` in `components.html`, pictures in `site/static/promo/`, words in `site/templates/demo-texts.toml`); `?demo=1` always shows them. Tests posters against each other, on phones and on larger screens apart (`TESTS`): each browser keeps its own, and Umami and the game count by poster and place
- `client/restore-gate.ts`: inlined in `<head>`; hides the chart until saved filters are applied, so returning visitors don't see the default chart flash
- `client/tooltip.ts`: one shared tooltip for every trigger
- `client/stats.ts`: table sorting, scroll analytics
- `lib/stats-view.ts`: stats dashboard layout array (edit it to reorder/resize/hide tiles)

Zola 0.23 uses Tera v2: components instead of macros, no `json_encode` (inline JSON with `load_data(..., format="plain") | safe`).

### CSS Icon System

Icons are CSS background-image classes with base64-encoded lossless WebP data URIs, stored at native pixel size and rendered with `image-rendering: pixelated`:

- Source PNGs (from the wiki) are converted with `convert-to-webp.sh`, then `gen-icons-webp.sh` emits `.icon-{filename}` classes
- Manual grouping into themed CSS files in `styles/`, each imported by `styles/sprites.css`
- Only add classes actually referenced by `image:` fields in `data/*.ts`
- Exception: the arcana cards (`styles/arcanas.css`, `styles/warhammer/arcanas.css`, written by the extractors) are lossy WebP: painted 56×80 art where lossless doubles the bytes

### State Management

`client/store.ts` persists chart filters in localStorage, in the same `{state, version}` shape the previous zustand store used: VS under `app-store`, the other charts under `chart-<key>`. `client/settings.ts` stores the Settings options under `chart-settings` (the filter-row toggles show for the rows a chart has), validates saved values with Zod, and migrates preferences from the first chart visited. Settings apply across charts and synchronize between open tabs through storage events. When a new VS DLC ships, bump `STORE_VERSION` and add a migration that switches it on for returning visitors (migrations only run on `app-store`).

### Analytics and deployment

- Hosted on Cloudflare Workers static assets (`wrangler.jsonc`, no Worker script, so requests are free and unmetered; moved off Vercel on 2026-11-19 after its Hobby edge-request limit paused the site). Redirects and headers are `site/static/_redirects` and `_headers`. The apex `vsevochart.com` 301s to `www` through a zone redirect rule. Env: `NEXT_PUBLIC_TRACK_URL` (tracker Worker origin, baked into the client), `STATS_TOKEN` (build-time stats fetch)
- Umami is only emitted when `ANALYTICS=1` (set by `./deploy`) or `VERCEL_ENV=production`
- `.github/workflows/deploy.yml` runs `./deploy` on push to `main` and daily, which refreshes `/stats` (secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `STATS_TOKEN`, `NEXT_PUBLIC_TRACK_URL`)
- Only the VS chart sends clicks to the tracker (`tracked` in `lib/charts.ts`): wire ids in `data/ids.ts` are VS-only, and Warhammer evolution ids would collide with VS ones
- `tracker/` is a separate Cloudflare Worker + D1 click counter on the free plan: 10 ms CPU per request and 5M D1 rows read per day for the whole account. `/stats` only reads the small `clicks` table; never aggregate the `events` table per request, and don't run heavy queries against production D1 (one exploratory query blew the daily read quota)

## Code Conventions

- **Imports**: Absolute paths with `@/` prefix
- **Types**: PascalCase with `T` prefix (e.g., `TItem`, `TWeaponEvolution`)
- **Styling**: Tailwind classes in templates; class strings that vary by state are resolved at build time in the view models
