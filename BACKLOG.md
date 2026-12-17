# Backlog

Pending work for vsevochart, in the format of `doctrine/backlog.md`. Order is priority.

## Now

## Next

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

### ante-passive-styling: Ante Chamber passives use the DLC's colours
Why: left open in the Balatro DLC task list: "add passive button style for ante" and "Outer Saboteur
passive should have ante colors". Not checked against the current Zola site; it may already hold.
Done when: the Ante Chamber passive buttons, Outer Saboteur included, use the same colours as the other
Ante Chamber items.
Context: `styles/ante/`, `context/product/tickets/balatro-dlc/tasks.md`.
