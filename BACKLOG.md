# Backlog

Pending work for vsevochart, in the format of `doctrine/backlog.md`. Order is priority.

## Now

## Next

### popular-sort-vs-stats: The chart's Popular sort and the stats page agree, or say why they differ
Why: the owner saw that sorting the chart by Popular gives a different order from the stats page (19 Dec 2026).
Needs owner: which one? (a) Popular uses all-time clicks, like the stats page; (b) the stats page gets a "14 days"
column and opens sorted by it, like Popular; (c) both orders stay, and each page says which period it ranks by.
Done when: the owner's choice is live in the build, the two orders match for the same period (checked against one set
of stats, for recipes, weapons and passives), and the Popular button's tooltip matches what it does.
Context: `lib/stats.ts` (`clicksByEvent`, `rank`), `lib/filter.ts` (`sortByPopularity`, `rankItems`),
`lib/stats-view.ts` and `client/stats.ts` (the tables), `site/templates/chart.html` (the button and its tooltip).

- Cause, from the code: Popular ranks by clicks in the last 14 days, with all-time clicks only breaking ties. It was
  made so on purpose, so new DLC items climb within days. The stats page ranks by all-time clicks, and its columns
  (today, 7 days, total) have no 14-day one, so no sort there reproduces the chart's order.

## Later

### perf-01-static-icon-files: Item icons load as image files, not base64 in CSS
Why: the sprite sheets are still base64 WebP inside CSS. `dist/assets/sprites-*.css` is about 225 KB raw
for Vampire Survivors and 95 KB for Warhammer. They load async since the Zola migration, so they no
longer block the first paint, but every visitor still downloads every icon. Base64 adds about 33% and
compresses poorly.
Done when: icons are served as individual `.webp` files (for example under `site/static/icons/`),
referenced by `url()` or `<img>`, the sprite CSS is under 10 KB per sheet, and the charts look the same.
Context: `styles/sprites.css`, `styles/sprites-warhammer.css` and the per-DLC folders they import;
`scripts/build.ts` (`buildCss`, `extra.sprites`); `scripts/engineering/gen-icons-webp.sh` would write
image files instead of CSS. Already done on 2026-06-11: about 190 dead icon classes removed and the PNGs
turned into lossless WebP (CSS went from 861 KB to 266 KB raw).
Size: large.
