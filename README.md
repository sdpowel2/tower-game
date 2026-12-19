# Tower stack

A one-tap 3D tower stacking game for phones.

- Press **Start**. A slab slides back and forth over the tower.
- Tap anywhere (or press Space) to drop it. Any overhang is sliced off and falls away, so the next floor is smaller.
- Land within a hair of perfect to keep the full size. A streak of 5+ perfects grows the slab back a little.
- Miss completely and the game ends. Each floor slides in faster than the last.

Open `index.html` through any static server (it loads `vendor/three.module.min.js` as an ES module), e.g.
`python3 -m http.server` and visit http://localhost:8000. Works as-is on GitHub Pages.

Three.js r170 is vendored under `vendor/` (MIT, see `vendor/three.LICENSE`).
