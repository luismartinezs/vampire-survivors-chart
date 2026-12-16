How to add new weapons, passives or evolutions

- Add new CSS icons somewhere under styles folder, and import to styles/sprites.css. Note the name of the CSS class to use later
- Add a new item to the appropriate object in @data/weapons.ts (or @data/passives.ts). Placement in the file does not matter: the chart lists items in the game's order (data/game-order.ts)
- Add the evolution to the right DLC's list in @data/evolutions.ts (again, order within the list does not matter)
  - use the correct tags, e.g. `['max']` if maximum passive level is required
  - use the correct operators
  - make sure to increment the id, do not repeat ids
- Give every new weapon and passive the next free id in @data/ids.ts (append-only)
- Re-run the order extractor so the new items get their place (the build fails until they have one):
  `uv run --no-project --with UnityPy==1.25.4 scripts/engineering/extract-vs-order.py "<game dir>"`
