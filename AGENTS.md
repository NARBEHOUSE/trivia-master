# Working on Trivia Master

Trivia Master is one game of Benny's Hub. It is served at https://narbehouse.github.io/trivia-master/ and opened from the hub at https://narbehouse.github.io/bennyshub/.
They are on the same site, so the hub and every game share settings (scan speed, Auto Scan, voice) through the
browser's storage.

Before changing anything, read the hub's accessibility guide, `ACCESSIBILITY.md` in the bennyshub repo:
https://github.com/NARBEHOUSE/bennyshub/blob/main/ACCESSIBILITY.md. Every screen must work with Space and Enter only (one or two switches).

- Load hub files by root path (`/bennyshub/shared/...`, `/bennyshub/images/...`), never `../../../shared/...`: this
  folder is not inside the hub.
- Exit returns to the hub: inside the hub's frame, post `{ action: 'focusBackButton' }` to the parent; on its own,
  go to `/bennyshub/index.html`.
- Test it inside the hub's frame as well as on its own.
- To run it locally, serve it beside the hub, laid out like narbehouse.github.io (`node scripts/serve-local.cjs` in
  the bennyshub repo serves `/bennyshub/` and every game folder in `GAMES/`).
- `sw.js` and `.github/publish.cjs` are the same in every game repo (originals in the bennyshub repo: `shared/game-offline-sw.js`,
  `scripts/game-publish.cjs`). Pages publishes through `.github/workflows/pages.yml`, which also lists the files for
  offline play; a new file the game loads is included automatically once it is committed.
- What `.gitignore` lists stays on this computer (tools, tests, notes): keep it out of the repo.
