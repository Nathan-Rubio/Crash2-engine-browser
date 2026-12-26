# The engine

TypeScript, Vite and WebGL2; no other libraries. The [main README](../README.md) is for players. How each part works in the
original, with its addresses, is in [CRASH2_RE_NOTES.md](../CRASH2_RE_NOTES.md).

    npm install
    npm run dev      the two pages, on localhost
    npm run check    type check
    npm run build    the site, in dist/

`play.html` is the game page. `index.html` is the developer page: choose a folder with the files of your own disc
(`S0/`-`S3/` with the `.NSF` / `.NSD` levels, and `SCUS_941.54`) and pick a level. C cycles the cameras: the game's own,
an orbit camera and a free one. The Entries tab lists the level file, the Scripts tab its object scripts (GOOL)
disassembled. Level 3C is the title, 02 the warp room.

**Publishing:** `.github/workflows/pages.yml` builds the site on every push to `main` and publishes it on GitHub Pages, with
the game page as the front page and the developer page at `dev.html`. Only the engine's code is published.

## Where things are

| Files in `src/` | What |
|---|---|
| `play.ts`, `main.ts`, `session.ts` | the game page, the developer page, what they share |
| `disc.ts`, `gamefiles.ts` | reading a disc image, keeping its files in the browser (IndexedDB) |
| `nsf.ts`, `nsd.ts`, `entity.ts`, `scenery.ts`, `slst.ts`, `objmodel.ts`, `goolformat.ts` | the file formats |
| `player.ts` | one game frame: pad, scripts, spawning, level changes |
| `gool/runtime.ts` | the script interpreter and the object routines, on a PlayStation-style memory (`ram.ts`) |
| `gool/physics.ts`, `collision.ts`, `solids.ts`, `channel.ts`, `water.ts` | movement and collision |
| `gool/spawnqueue.ts`, `streams.ts`, `cardmanager.ts`, `memcard.ts` | spawning, picture streams, the memory card |
| `gool/r3000.ts`, `gte.ts` | the native code inside scripts, and the geometry coprocessor |
| `gool/disasm.ts` | the script disassembler |
| `gamecamera.ts` | the game's camera |
| `worldview.ts`, `worldmesh.ts`, `objmesh.ts`, `sprites.ts`, `effects.ts`, `ground.ts` | drawing |
| `audio/` | the sound chip in software, the music sequencer, the game's sound code |

Still here from the Crash 1 engine and not used by the pages: `atmosphere.ts`, `camera.ts`, `collision.ts`, `exe.ts`,
`mesh.ts`, `model.ts`, `objects.ts`, `screens.ts`, `viewer.ts`, `vm.ts`, `wgeo.ts`, `zones.ts`, `gool/decompile.ts` and
`tools/decompile.ts`.

## Tests

They run in Node, without a browser, on files extracted from your own disc:

    node test/<name>.ts <extracted folder>

Each one says at its top what it checks. `memcard.ts`, `player.ts` and `vm.ts` are Crash 1's. `test/gooldis.ts` with
`OUT=<folder>` writes every script's listing; listings come from the game's data, so keep them out of the repository.
