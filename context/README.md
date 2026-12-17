# Folder Structure

This repository is organized around two concepts: **the product** (code that ships)
and **the business** (everything needed to build, operate, and grow the product).

## Root

```
project-root/
├── app/                  Next.js pages and layouts
├── components/           React components
├── context/              Business context (this section)
├── data/                 Runtime data (evolutions, weapons, passives)
├── features/             Feature-specific code
├── hooks/                React hooks
├── lib/                  Shared utilities
├── public/               Static assets
├── scripts/              Automation scripts
├── styles/               CSS and icon sprites
├── BACKLOG.md            Pending work, ranked (doctrine/backlog.md)
├── CLAUDE.md             AI agent instructions
└── README.md             Quick-start guide
```

## context/ — Business Context

Project-specific knowledge that is not portable across projects.

```
context/
├── product/              Specs and feature tickets (pending work is in BACKLOG.md at the root)
│   └── tickets/          Individual feature/bug specs
├── engineering/          Guides and how-tos for this codebase
│   ├── guides/           Step-by-step procedures: game updates (vampire-survivors-update.md,
│   │                     warhammer-survivors-update.md), icons
│   └── warhammer-survivors-game-data.md  What the Warhammer filter data means in the game files
└── research/             Game domain reference data (DLC weapon lists, evolutions)
```

## scripts/ — Automation

```
scripts/
├── engineering/          Asset generation and code utilities
│   ├── gen-icons-webp.sh Generate CSS sprites from WebP files
│   ├── convert-to-webp.sh Convert PNGs to lossless WebP
│   ├── get-classes.sh    Extract CSS classes
│   └── rename_sprite_files.sh Remove 'Sprite' from filenames
└── ops/
    └── generate-vapid-keys.js Generate VAPID keys for push notifications
```

## Design Principles

1. **Playbooks are portable, context is not.** Everything under `context/` is specific to this product.
2. **Grouped by business function, not file type.** Tickets live with product, guides live with engineering.
3. **Runtime data stays separate.** `data/` is consumed by the app at runtime and is not meta/business content.
