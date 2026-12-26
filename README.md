# Crash Bandicoot 2 in the browser

A fan-made engine (TypeScript, WebGL2) that runs **Crash Bandicoot 2: Cortex Strikes Back** (PlayStation, North America)
in the browser, from the title screen to the credits. The game's own object scripts run in it, on a port of the original
program's code: physics, collision, cameras, drawing, sound and memory card.

**Play: https://nathan-rubio.github.io/Crash2-engine-browser/**

**The game is not included.** You need a disc image of your own copy: North American version, SCUS-94154, as a `.bin` or
`.iso` file. The page reads the files it needs out of it once and keeps them in your browser, so later visits start at
once. Nothing is uploaded.

## Controls

| PlayStation | Keyboard | Gamepad |
|---|---|---|
| D-pad | Arrows or W A S D | D-pad or left stick |
| ✕ jump, confirm | Space or K | A / ✕ (bottom) |
| □ spin | Shift or J | X / □ (left) |
| R1 or ○ crouch, slide | E or L | RB, or B / ○ (right) |
| △ (hold) fruit, crates and lives | I | Y / △ (top) |
| Start pause | Enter | Start / Options |
| Select | Backspace | Back / Share |
| L1 | Q | LB |

Esc or the corner button opens the page's menu: controls, full screen, volume, jetpack controls, memory card and game
files. The jetpack's up and down are not inverted here; the menu has the original's way too.

Saving works through the game's own screens, on a memory card kept in your browser. The menu loads and downloads card
files, so saves can go to and from an emulator such as DuckStation (`.mcd`). Forgetting the site's data in your browser
deletes the card, so download it first.

## Known differences from the original

- Four of the title screen's demos drift away from the recorded play. This does not affect the game itself.
- The world is drawn with a depth buffer, not in the PlayStation's own polygon order, so edges where surfaces meet or
  overlap can look a little different.
- The game has been played through from start to end, but most of it has not been compared side by side with a real
  console or an emulator.

If something is wrong, please open an issue and say which level and where.

## Running it yourself

    cd engine
    npm install
    npm run dev

Then open `/play.html` for the game, or `/` for the developer page (on the site it is `dev.html`): it reads a folder of
files extracted from the disc and shows each level with a game, an orbit and a free camera, its entries, and its object
scripts disassembled. [engine/README.md](engine/README.md) says more, and [CRASH2_RE_NOTES.md](CRASH2_RE_NOTES.md) has the
reverse-engineering notes: file formats, script format, and the addresses in the original program each part comes from.

It is built on the engine of the first game: [Crash-engine-browser](https://github.com/Nathan-Rubio/Crash-engine-browser).

## Legal

A fan project, not affiliated with Sony Interactive Entertainment, Naughty Dog or Activision. Crash Bandicoot belongs to
its owners. This repository and the site hold no game data; please do not post any in issues.
