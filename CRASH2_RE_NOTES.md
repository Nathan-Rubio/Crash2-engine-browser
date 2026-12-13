# Crash Bandicoot 2 and 3 (PS1, NTSC-U): reverse-engineering notes

Read this first in every session, together with `CLAUDE.md`. Add findings as you go, with the game's addresses and the
date checked. Mark anything not yet checked against the executable or the real game as **unverified**.

The Crash 1 notes (`C:\Users\INTEL\Downloads\Crash\CRASH_RE_NOTES.md`) describe the same family of engine in detail.
Use them as a map of what to look for, but don't trust a Crash 1 address, offset or constant here until it is checked.

## Status (2026-12-13)

Milestone 1 done: disc extracted, executable facts recorded, Ghidra project made and analysed, GhidraMCP connected to
`SCUS_941.54` (checked with `get_program_info`: MD5 `843f68e631f5350df87b513eac19baee`, 872 functions).

Milestone 2 done: the NSD/NSF layout is confirmed in the executable (sections below), and the engine reads every
level: `engine/src/nsf.ts` (Crash 2 type names, chunk type 5), `engine/src/nsd.ts` (Crash 2 level header, spawn
records, hash lookup), `engine/src/disc.ts` (accepts SCUS_941.54). `node test/levels.ts ../extracted` lists all 38
levels and checks the layout: 0 problems. The developer page's Entries tab shows the level header, spawns and GOOL map;
the 3D view, GOOL scripts, game page and the other Node tests are still Crash 1 code and are not run on Crash 2 yet.

### Named so far (Crash 2, in the Ghidra project)

| Address | Name | Evidence |
|---|---|---|
| 80049B2C | entry | PS-X EXE `pc0`; PsyQ startup |
| 8001144C | InitHeap | called by `entry` with the heap start `0x8006F1F4`; stores heap start/end/size in `8005F2A4`/`8005F2B4`/`8005F2AC` |
| 800117BC | main | called by `entry` right after `InitHeap`; sets `DAT_8005F1A4 = 1` (CD file names), calls `main_loop(0x3C)` |
| 80011800 | main_loop(level) | `nsf_open(&g_nsfState, level)`, then the per-frame loop; reopens on a level change (`DAT_8005F3F0`; 0x3B after "dead" in game modes 0x200-0x400) |
| 80012170 | build_level_path(type, id) | type 0 NSD, 1 NSF, else -14. CD: `\S%X\S%07X.NSD` with (id>>4, id); dev PC: `%s%ss%07x.nsd` with `c:\src\crash2\target\` / `streams\` |
| 80014C68 | nsf_open(state, level) | reads the NSD, trims it to the header, makes the hash buckets pointers, runs handler slot 0 of every type, allocates up to 21 pages of 64 KB, then handler slot 1 |
| 80014B44 | nsd_find_entry(eid) | bucket `(eid >> 15) & 0xFF`, walk the table until the EID matches (no bound) |
| 80014B90 | nsd_find_entry_checked(eid) | same, returns -10 past the entry count |
| 8001F9C4 | zdat_level_start | ZDAT handler slot 1: picks the spawn record, resolves its zone, starts the camera on its path |
| 8002EE48 | level_preload_common_gool | right after nsf_open: GOOL map slots 0, 5, 0x1D, 0x22, 3, 4, 9 (not in levels 0x28, 0x29, 0x3B, 0x3C) |
| 80049254 | sprintf | |

## Sources

- Disc images (the user's own copies, in ignored folders, never committed): Crash 2 is in
  `game/Crash Bandicoot 2 - Cortex Strikes Back.bin` / `.cue`. Crash 3 is still packed in
  `C:\Users\INTEL\Downloads\Crash Bandicoot - Warped.7z`; extract it into `game/` when its turn comes. Extract the
  game's files into `extracted/`.
- Expected executables: Crash 2 `SCUS_941.54` (checked, see below), Crash 3 `SCUS_942.44` (**unverified**).
- Community reference for the file formats: CrashEdit (github.com/cbhacks/CrashEdit, C#), which reads and writes
  NSF/NSD for all three games. Good for a first guess at a format; the executable is the authority.

## Crash 2 disc (checked 2026-12-13)

- Image: one track, `MODE2/2352`, 81979 sectors (192,814,608 bytes). Volume ID `SCUS-94154`, system ID `PLAYSTATION`.
  All sectors are Mode 2 Form 1 except 4 Form 2 sectors, so no XA audio or video streams: music and sounds live in
  the NSF files, as in Crash 1.
- `SYSTEM.CNF` (LBA 23): `BOOT = cdrom:\SCUS_941.54;1`, `TCB = 4`, `EVENT = 16`, `STACK = 801FFFF0`.
- `SCUS_941.54` (LBA 81669, 327,680 bytes): PS-X EXE, entry `pc0 = 0x80049B2C`, `t_addr = 0x80010000`,
  `t_size = 0x4F800`, `gp0 = 0` in the header (read the real `gp` from the entry code), stack `0x801FFFF0`. Region
  string "for North America". Ghidra base address = `0x8000F800`.
- Levels: 38 NSD/NSF pairs in `S0`-`S3`. IDs: S0 `02 03 06 07 08 09 0A 0C 0D 0E 0F`; S1 `10`-`13 15`-`1F`;
  S2 `20`-`29`; S3 `3B 3C`. `S0000002.NSF` is by far the biggest (14 MB, probably the warp rooms/title, **unverified**).
  No other files on the disc.
- Extracted 2026-12-13 into `extracted/` (`S0`-`S3`, `SCUS_941.54`, `SYSTEM.CNF`, 78 files, 160 MB). The Crash 1
  engine's `src/disc.ts` reads this image unchanged: all 78 files byte-identical to the extracted copies. Only its
  serial check (`checkGame`, `wantedFile`: `SCUS_949.00`) needs to change.

## Crash 2 executable `SCUS_941.54` (checked 2026-12-13)

- Startup (`entry`, 80049B2C) is the same PsyQ code as Crash 1's 8003E018: clears BSS `0x8005F2A4`-`0x8006F1F0`,
  stack top read from `DAT_8005F188` (minus 8, OR 0x80000000), heap vars at `8005CB28` (start = `0x8006F1F0`) and
  `8005CB2C` (size), saves `ra` at `8005F320`, sets **`gp = 0x8005F17C`**, calls `InitHeap` (8001144C) then `main`
  (800117BC). `main` calls 80049BD4, sets `DAT_8005F1A4 = 1`, then 80015614, 80011800(0x3C), 800157A0 (not named
  yet).
- Ghidra project: `C:\Users\INTEL\Documents\Crash2 Decompile` (`Crash2 Decompile.gpr`), program `SCUS_941.54`,
  Raw Binary, `MIPS:LE:32:default`, base `0x8000F800` (block `ram` `8000F800`-`8005F7FF`), plus an uninitialised
  `bss` block `8005F800`-`801FFFFF`; `gp = 0x8005F17C` over the whole range. Made headless with
  `tools/ghidra_scripts/SetupPsxExe.java` as a pre-script (before auto-analysis), so the analysis already used `gp`:
  `analyzeHeadless "<project dir>" "Crash2 Decompile" -import SCUS_941.54 -loader BinaryLoader -loader-baseAddr
  0x8000F800 -processor MIPS:LE:32:default -scriptPath tools/ghidra_scripts -preScript SetupPsxExe.java 8005F17C
  80049B2C`. After auto-analysis: 872 functions covering 0x40E24 bytes. `tools/ghidra_scripts/ProgramStats.java`
  prints those figures; `Decomp.java` works on this project the same way as on Crash 1's.
- GOOL jump tables (`FixGoolJumpTables.java`) are not done yet: that needs the GOOL interpreter found first.
- Globals: `g_nsfState` = 80067588 (passed to nsf_open; [1] level, [2] hash buckets 80067590, [3] entry table
  80067594, [4] NSD+0x408 80067598, [5] level header 8006759C, [6] NSD buffer 800675A0, [10] page count, [11..] pages
  stride 0x2C, [0x28F] per-chunk table init 0xFFFFFFEE). CD level file table at 80069034 + level × 12 (+0 NSD
  position, +8 NSF position & 0xFFFFFF), as in Crash 1. Spawn index (warp room) `DAT_8006CD7C`.

## Level files (NSD/NSF), checked 2026-12-13 on all 38 levels (`engine/test/levels.ts`)

- **NSF:** same 64 KB chunks as Crash 1 (0x1234 plain, 0x1235 compressed; the Crash 1 decompressor reads them all).
  Chunk types: 0 normal, 1 texture page (whole chunk, id word = page EID), 3 sound, 4 instruments, and new **5**:
  one SDIO entry per chunk (93 chunks in level 02; probably speech, **unverified**). Chunk n has id 2n + 1.
- **NSD** (nsf_open): `0x000` 256 hash buckets (index of the bucket's first entry; bucket = `(eid >> 15) & 0xFF`) ·
  `0x400` chunk count · `0x404` entry count · `0x408` an EID named `DAT` + level character + `L` (`DAT2L`, `DAThL`;
  not an entry; zdat_level_start skips the start when it is the null EID) · `0x40C`-`0x51F` zero · `0x520` entry
  table, entries × (location = chunk id, EID) · level header. **No loading banner** (Crash 1 had one after the
  header): nsf_open keeps exactly `0x714 + entries × 8 + (spawns - 1) × 0x18` bytes, and every file is that long.
- **Level header** (Crash 1's moved by 4 bytes): `+0x00` spawn count · `+0x04` 0 · `+0x08` level ID (must match the
  requested level, else zdat_level_start hangs) · `+0x0C` unknown (1 to 0x21B; 0x1EE in level 11) · `+0x10` GOOL
  map, 64 entry refs by object type (Crash 1: +0x14) · `+0x110` 0x5A in every level (Crash 1's projection value at
  +0x114; use in Crash 2 **unverified**) · `+0x114`-`+0x1DB` zero · `+0x1DC` spawn records, 0x18 bytes each:
  zone EID, camera path index in that zone, word 2 (small numbers, **unknown**), x, y, z (**unverified**, not used by
  zdat_level_start). Level 02 has 32 records (the warp room picks one by the level Crash came back from, table
  8005B914), most levels 1-12.
- GOOL map: the common object types keep Crash 1's numbers: 0 WillC (Crash), 3 FruiC, 4 DispC, 5 DoctC (Aku Aku),
  9 PartC, 0x1D ShadC, 0x22 BoxsC; level 3C (boot level) maps 4 DispC, 9 PartC, 0x33 TitOC, 0x3E GamOC.
- **Entry types** (handler table 8005B1E0, 22 records × 0x1C indexed by type - 1: five handlers + name): 1 SVTX,
  2 TGEO, 3 WGEO, 4 SLST, 5 TPAG, 6 LDAT, 7 ZDAT, 8 CPAT, 9 BINF, 10 OPAT, 11 GOOL, 12 ADIO, 13 MIDI, 14 INST,
  15 **VCOL** (Crash 1: IMAG), 16 LINK, 17 MDAT, 18 IPAL, 19 PBAK, 20 **SDIO** (Crash 1: CVTX), 21 **VIDO** (new), 22
  unnamed (has handlers, no entries). Used on the disc: SVTX 4018, TGEO 2156, WGEO 696, SLST 1990, TPAG 389, ZDAT
  1843, GOOL 453, ADIO 1580, MIDI 78, INST 148, VCOL 8, PBAK 7, SDIO 131, VIDO 6. No LDAT, CPAT, BINF, OPAT, LINK,
  MDAT, IPAL. Handlers per type are in the table; not yet named.
- Boot: `main` starts `main_loop(0x3C)`, so level 3C is the first level loaded (TitOC, GamOC: probably the title,
  **unverified**). Level 02 is the warp room level (spawn choice). Level names are not known yet (no banners).

## How the Crash 1 work was set up (redo for each game)

- **Extract the disc:** the files the game reads are the per-level NSD/NSF pairs in `S0`-`S3`-style folders, the
  executable and `SYSTEM.CNF`. Crash 1's engine reads them straight out of a `.bin` (`engine/src/disc.ts`, ISO 9660,
  2352- or 2048-byte sectors) and checks the serial; that check must change per game.
- **Ghidra 12.2** at `C:\Users\INTEL\Downloads\ghidra_12.2_PUBLIC_20261016\ghidra_12.2_PUBLIC`. Crash 1 was imported as
  **Raw Binary**, `MIPS:LE:32:default`, base = load address - 0x800 (the PS-X EXE header is 0x800 bytes), plus an
  uninitialised `bss` block for the rest of the 2 MB RAM, and `gp` set over the whole program (read it from the entry
  code). The load address, entry point and sizes are in the PS-X EXE header. Use a new Ghidra project per game
  (for example `C:\Users\INTEL\Documents\Crash2 Decompile`), outside the repository.
- **The Crash 1 Ghidra project** is `C:\Users\INTEL\Documents\Crash Decompile` (`Crash Decompile.gpr` + `.rep`),
  program `SCUS_949.00`, with hundreds of functions already named (the names are listed in the Crash 1 notes, "Named
  so far"). Open it read-only for comparison: the same routines (NSF paging, GOOL interpreter, object physics,
  collision, camera, model and world renderers, SPU code) should be recognisable in Crash 2 by their structure and
  constants, which speeds up naming. Don't modify it and don't copy it into this repository (it contains the Crash 1
  executable). The MCP works on the program open in Ghidra's CodeBrowser, so check which one it is
  (`get_program_info`) before renaming anything.
- **GhidraMCP** (`C:\Python314\Scripts\ghidra-mcp.exe`, server `http://127.0.0.1:8080/`) lets the session decompile
  and rename functions directly. Headless decompiling: `Crash\tools\ghidra_scripts\Decomp.java`.
- **GOOL jump tables:** Crash 1 needed `FixGoolJumpTables.java` so Ghidra followed the interpreter's switch; expect the
  same here.
- **DuckStation** (installer in Downloads, BIOS `SCPH1001.BIN`) with its GDB server (port 2345) was used to compare the
  engine with the real game frame by frame (breakpoint at the pad update, log the player's state).

## What should carry over from the Crash 1 engine

Expect to reuse with changes: the NSF page reader and decompression (`nsf.ts`), the flat PS1-style RAM with entries
copied in at their loaded layout (`ram.ts`), the GOOL object pool, lists and call frames (`vm.ts`), the WebGL2 viewer
with PS1 blend modes, palettes, fog and texture pages (`viewer.ts`, `mesh.ts`), the camera rig and the three camera
modes, the software SPU and the VAB/SEP sequencer (`audio/`), the memory card image code (`memcard.ts`), the disc
reader and IndexedDB game-file storage, the game page and its GitHub Pages workflow.

Expect to rewrite: anything tied to Crash 1's level and entity formats, the executable's tables and addresses
(`exe.ts`), Crash 1's GOOL opcode details, the player and collision ports, the title level / map / card screens, the
level ID table (`levels.ts`).

## Expected differences from Crash 1 (all unverified)

From community knowledge, to check one by one:

- **NSF/NSD:** same 64 KB pages (raw 0x1234, compressed 0x1235) and entry IDs, but the NSD header and level header
  differ (an ID lookup table at the start, different level info).
- **Entities:** Crash 1 zones hold fixed-layout entities; Crash 2/3 entities are property lists (key, type, values),
  read by the GOOL code through property lookups. This is probably the biggest format change.
- **World geometry (scenery):** a different, more packed vertex and polygon format, more scenery entries per zone, and
  a different sort list (SLST) format.
- **Models and animations:** new frame formats; Crash 3 compresses animation frames. Crash 2/3 Crash has many more
  animations and states (slide, crawl, belly flop, double jump in 3).
- **GOOL:** a newer interpreter with changed and added opcodes; each object type is still a GOOL entry with states,
  events and code. The Crash 1 disassembler/decompiler needs a new opcode table.
- **Other entry types** to identify: demos, speech (Crash 3), images for the warp rooms and screens, new sound banks.
- **Game structure:** warp rooms instead of an island map, crystals/gems/relics (Crash 3 time trials), save/load and
  passwords that differ.

## Plan (first milestones)

1. Extract Crash 2, read `SYSTEM.CNF`, set up the Ghidra project and the MCP; record the executable facts here.
2. Make the engine list Crash 2's entries per level (types, counts) and confirm the NSD/level header layout.
3. Draw a level's world geometry with textures in the free camera.
4. Zones, camera paths, entities; then objects with GOOL; then Crash himself, collision, the camera, sound.
5. Warp room, saving, the game page for Crash 2. Then the same steps for Crash 3.
