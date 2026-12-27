# JSON cube editor

A personal editor for [JSON cube](https://cubecobra.com/cube/list/008d4e35-7e20-43c0-94ef-cd481d232d2f) on Cube Cobra. Served with GitHub Pages; there is no build step.

- `index.html`: the interface
- `core.js`: metrics, compare, tags, undo, CSV export and bulk commands
- `snapshot.js`: the cube as first loaded; the page reads newer versions from Cube Cobra
- `draft.js`: the draft simulator
- `tags.js`: Scryfall Tagger tags (Dec 24, 2026) used to detect removal and archetypes
- `cube-inbox.js`: the latest batch of bulk edits, shown on the page for review

Cube data comes from Cube Cobra and card data from Scryfall. Edits are saved in the browser that makes them. Unofficial fan project, not affiliated with Wizards of the Coast, Cube Cobra or Scryfall.
