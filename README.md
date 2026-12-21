# Tower stack

A one-tap 3D tower stacking game for phones.

- Press **Start**. A slab slides back and forth over the tower.
- Tap anywhere (or press Space) to drop it. Any overhang is sliced off and falls away, so the next floor is smaller.
- Land within a hair of perfect to keep the full size, and build a streak for bonuses
  (the ladder repeats every 10 in a row):
  - **1 perfect:** the slab slides a little slower while the streak lasts.
  - **3 in a row:** wider floor, grows the slab on both sides.
  - **6 in a row:** slow-mo, half speed for 6 seconds.
  - **10 in a row:** perfect balance, the next 5 floors land perfectly wherever you tap.
- Special slabs mix in higher up (never two in a row):
  - **Heavy** (from floor 15): a wider steel slab that is never cut. It can widen the tower again,
    but it weighs four times as much: if the weight above any floor hangs past that floor's edge,
    the top of the tower topples onto the street and the game ends (only standing floors count).
  - **Glass** (from floor 20): must land perfectly. Otherwise it shatters: no floor, no points,
    the streak resets, and the next slab still comes in faster.
- At game over the camera circles the tower from the top down to the street (tap to skip),
  then pulls back to show the whole building.
- Perfects leave trophies on the building, so the zoomed-out view at game over shows your run:
  a flag on the corner for every perfect, PERFECT banners under each widened floor (3 in a row),
  sparklers and confetti at 6 in a row, and a glowing floor at 10 in a row.
- Miss completely and the game ends. Each floor slides in faster than the last.

The tower rises from a little city block: cars and buses drive past, people stroll the sidewalks.
Every floor you land gets windows; from floor 5 balconies appear, then clouds (floor 8),
flocks of birds (floor 14) and airplanes (floor 22) drift by as you climb.
From floor 25 the sky darkens; by floor 60 it is full night with twinkling stars, a moon and lit windows.

All sound is synthesised live with Web Audio (`audio.js`), no audio files: a lo-fi track that adds
drums, hats and melody as you climb (and shifts to night chords after dark, muffles during slow-mo),
effects for drops, slices, perfects, each bonus, falling pieces and game over, plus street ambience
and high-altitude wind. The two buttons top-right toggle music and sound effects.

Open `index.html` through any static server (it loads `game.js`, `audio.js` and `vendor/three.module.min.js` as ES modules), e.g.
`python3 -m http.server` and visit http://localhost:8000. Works as-is on GitHub Pages.

Three.js r170 is vendored under `vendor/` (MIT, see `vendor/three.LICENSE`).
