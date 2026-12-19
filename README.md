# Tower stack

A one-tap 3D tower stacking game for phones.

- Press **Start**. A slab slides back and forth over the tower.
- Tap anywhere (or press Space) to drop it. Any overhang is sliced off and falls away, so the next floor is smaller.
- Land within a hair of perfect to keep the full size. A streak of 5+ perfects grows the slab back a little.
- Miss completely and the game ends. Each floor slides in faster than the last.

The tower rises from a little city block: cars and buses drive past, people stroll the sidewalks.
Every floor you land gets windows; from floor 5 balconies appear, then clouds (floor 8),
flocks of birds (floor 14) and airplanes (floor 22) drift by as you climb.
From floor 25 the sky darkens; by floor 60 it is full night with twinkling stars, a moon and lit windows.

Open `index.html` through any static server (it loads `game.js` and `vendor/three.module.min.js` as ES modules), e.g.
`python3 -m http.server` and visit http://localhost:8000. Works as-is on GitHub Pages.

Three.js r170 is vendored under `vendor/` (MIT, see `vendor/three.LICENSE`).
