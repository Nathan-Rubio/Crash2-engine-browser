# Crash Bandicoot 2 and 3 in the browser

Goal: run **Crash Bandicoot 2: Cortex Strikes Back** and then **Crash Bandicoot: Warped** (PS1, North America) in the
browser with our own TypeScript/WebGL2 engine, as faithful to the original games as we can make it. Crash 2 comes
first; Crash 3 is built on Crash 2's engine, so most of that work should carry over.

The starting point is the finished Crash 1 engine (github.com/Nathan-Rubio/Crash-engine-browser, local copy in
`C:\Users\INTEL\Downloads\Crash\engine`). This project began as a copy of it. **Never change the Crash 1 folder or
repository from here**: read it, copy from it, but leave it alone.

## Repository layout (`C:\Users\INTEL\Documents\Crash2-engine-browser`, github.com/Nathan-Rubio/Crash2-engine-browser)

The whole folder is the git repository. The root `.gitignore` keeps the game data folders out of it.

| Path | What |
|---|---|
| `CLAUDE.md` | this file |
| `CRASH2_RE_NOTES.md` | reverse-engineering notes for Crash 2/3. Read it first in every session; add findings as you go |
| `engine/` | the browser engine (TypeScript, Vite, WebGL2). Run npm commands here |
| `tools/` | Python/Ghidra helper scripts copied from Crash 1, to adapt per game |
| `README.md` | the public front page of the repository, for players |
| `.github/workflows/pages.yml` | builds `engine/` and publishes it at https://nathan-rubio.github.io/Crash2-engine-browser/ on every push to `main` (public since 2026-12-26) |
| `game/` | the user's disc images (ignored: never committed) |
| `extracted/` | files read out of the disc images (ignored) |
| `gool_listings/` | GOOL disassembly and decompiled listings (ignored) |

Crash 1 references, read-only: `C:\Users\INTEL\Downloads\Crash\CRASH_RE_NOTES.md` (about 1300 lines: executable
addresses, file formats, GOOL, collision, camera, rendering, audio, memory card), `...\Crash\tools\`,
`...\Crash\gool_listings\`, and the Crash 1 Ghidra project `C:\Users\INTEL\Documents\Crash Decompile` (see the notes).

## Working rules (from the Crash 1 project)

- **The user reports problems one at a time.** Fix each properly, check it, then wait.
- **Commit and push only when the user asks** ("Commit and push"). Never commit on your own.
- **Git identity:** repo-local `user.name Nathan-Rubio`, `user.email Nathan-Rubio@users.noreply.github.com`. The
  user's personal email address is private: never put it in commits, files, URLs or requests to outside services.
- **Never commit or publish game data:** disc images, NSF/NSD files, the executable, extracted folders, WAD files,
  memory cards, GOOL listings, WAV exports, Ghidra projects (they contain the executable). The root `.gitignore`
  excludes `game/ extracted/ gool_listings/`, disc image and level file extensions, `SCUS_*` and Ghidra projects;
  check the staged file list before every commit. The site only publishes the engine's code; players open their own
  disc image.
- **Faithful to the original.** Port what the game's code does (Ghidra decompile, GOOL disassembly), don't invent
  behaviour that "looks right". When unsure, check the executable, or compare with the real game in DuckStation (it has
  a GDB server). Name the function or address a port comes from in the code comment and in the notes.
- **Keep the developer page's three cameras:** game camera (the default), orbit chase camera, free fly camera
  (C cycles).
- **World rendering uses the depth buffer.** Don't switch to the game's own polygon draw order (SLST) unless asked.
- **Stop only the programs you started** (dev servers, emulators, background jobs), by their own ID.
- **Don't overwrite the user's memory card** (in the browser or on disk) without telling them first.
- Write notes and commit messages in plain English: say what changed and why, with the game's addresses.

## Checks before saying something works

- `npm run check` (tsc) and `npm run build` pass.
- The Node tests in `engine/test/` (adapted per game) run over every level without faults.
- Look at it in the browser: dev server `npm run dev` in `engine/` (port 5173), developer page `dev.html` /
  `index.html`, game page `play.html`.
- Say plainly what was not checked.
