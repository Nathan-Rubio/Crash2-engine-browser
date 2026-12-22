// The title's demos (demo_start 8002FDCC, the pad routine 800158E0): every level with a recording (a PBAK entry).
//   node test/demo.ts <extracted folder> [level hex ids...]
// Opens each one as the title does (level 3C asks for it with g_gameMode 0x600) and lets it play. Checks:
// - the demo starts (8006CD14 = 2, the caption in g[76]) and Crash moves; no script faults
// - Crash lives to the recording's end, unless the level is in DRIFTS
// - the caption then asks for the title (level 3C) with g_gameMode 0x600
// - the title fades in again after it (8006CD18 above 0)
// - a button on the real pad ends the demo early, the same way
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { entryName, loadNsf } from "../src/nsf.ts";
import { levelId } from "../src/nsd.ts";
import { GameCamera, readZones } from "../src/gamecamera.ts";
import { Trig } from "../src/trig.ts";
import { PAD, Player } from "../src/player.ts";
import type { LevelCarry } from "../src/gool/runtime.ts";
import { knownFault } from "./known.ts";

const [dir, ...wanted] = process.argv.slice(2);
if (!dir) {
  console.log("usage: node test/demo.ts <extracted folder> [level hex ids...]");
  process.exit(2);
}
const exe = new Uint8Array(readFileSync(join(dir, "SCUS_941.54")));
const trig = new Trig(exe);
const files = new Map<string, string>();
const walk = (d: string) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(d, e.name));
    else {
      const m = /^S0*([0-9A-F]+)\.NSF$/i.exec(e.name);
      if (m) files.set(m[1].toUpperCase().padStart(2, "0"), join(d, e.name));
    }
  }
};
walk(dir);
// The recorded buttons fit the game's exact play, so any difference in the engine ends in a death. In these levels an
// object or enemy is not where it was in the recording (21: the moving platform PlatC at frame 150); not solved yet
const DRIFTS = new Set(["0E", "1D", "21", "23"]);
const GAME_MODE = 0x8006cbb4 | 0, DEMO = 0x8006cd14 | 0, CAPTION = 0x8006cca0 | 0;

let problems = 0;
const bad = (what: string) => {
  problems++;
  console.log(`PROBLEM ${what}`);
};
const open = (hex: string, carry: LevelCarry | null) => {
  const f = files.get(hex)!;
  const nsf = loadNsf(new Uint8Array(readFileSync(f)));
  const nsd = new Uint8Array(readFileSync(f.replace(/NSF$/i, "NSD")));
  const cam = new GameCamera(readZones(nsf), trig, levelId(nsd));
  return { cam, player: new Player(nsf, nsd, exe, cam, carry) };
};

function play(hex: string, pressAt: number): void {
  const title = open("3C", null).player.runtime;
  title.ram.w32(GAME_MODE, 0x600);
  const { cam, player } = open(hex, title.leaveLevel(parseInt(hex, 16), false));
  const ram = player.runtime.ram;
  const name = `${hex}${pressAt ? " (button)" : ""}`;
  let started = -1, ended = -1, deaths = 0, firstDeath = 0, far = 0, asked: { level: number; carry: LevelCarry } | null = null;
  const from = player.position();
  const restores = () => ram.r32(0x8006cb84 | 0) >> 8;
  let n = 0, dead = false;
  for (; n < 2000 && !asked; n++) {
    player.pauseCheck();
    asked = player.levelChange();
    if (asked) break;
    const held = n === pressAt && pressAt ? PAD.cross : 0;
    const runs = player.cameraFollows;
    if (runs) cam.update(player.cameraTarget(), held);
    player.frame(held, cam.zone?.eid ?? null, cam.steerYaw, cam, runs ? cam.gameMode : null);
    const mode = ram.r32(DEMO);
    if (mode === 2 && started < 0) {
      started = n;
      if (!ram.r32(CAPTION)) bad(`${name}: no caption object`);
    }
    if (mode !== 2 && started >= 0 && ended < 0) ended = n;
    if (mode === 2) {
      const p = player.position();
      far = Math.max(far, Math.hypot(p[0] - from[0], p[2] - from[2]) / 256);
      // Crash's deaths clear g_updateMask's camera bit (so does the restore, for the demo's second frame)
      const now = n > started + 1 && !(ram.r32(0x8006cb94 | 0) & 2) && restores() === deaths;
      if (now && !dead) firstDeath ||= n;
      deaths = Math.max(deaths, restores());
      dead = now;
    }
  }
  if (started < 0) bad(`${name}: the demo did not start`);
  if (!pressAt && far < 1000) bad(`${name}: Crash went only ${far | 0} units`);
  if (firstDeath && !pressAt) {
    if (DRIFTS.has(hex)) console.log(`  known: Crash died at frame ${firstDeath}`);
    else bad(`${name}: Crash died at frame ${firstDeath}`);
  } else if (DRIFTS.has(hex) && !pressAt) bad(`${name}: Crash lived; take it out of DRIFTS`);
  if (!asked) bad(`${name}: the title was not asked for in ${n} frames`);
  else if (open("3C", asked.carry).player.runtime.ram.r32(0x8006cd18 | 0) <= 0) bad(`${name}: the title does not fade in after it`);
  else if (asked.level !== 0x3c || ram.r32(GAME_MODE) !== 0x600) bad(`${name}: asked for level ${asked.level.toString(16)}, g_gameMode ${ram.r32(GAME_MODE).toString(16)}`);
  if (pressAt && (ended < pressAt || ended > pressAt + 2)) bad(`${name}: pressed at ${pressAt}, ended at ${ended}`);
  for (const f of player.runtime.faults) if (!knownFault(hex, f)) bad(`${name}: ${f}`);
  console.log(`level ${name}: started at frame ${started}, ended at ${ended}, title asked for at ${n}; Crash went ${far | 0} units, ${player.info()}`);
}

let demos = 0;
for (const hex of [...files.keys()].sort()) {
  if (wanted.length && !wanted.map((w) => w.toUpperCase()).includes(hex)) continue;
  const nsf = loadNsf(new Uint8Array(readFileSync(files.get(hex)!)));
  const recordings = [...nsf.entries.values()].filter((e) => e.type === 0x13);
  if (!recordings.length) continue;
  demos++;
  console.log(`level ${hex}: ${recordings.map((e) => entryName(e.eid)).join(" ")}`);
  play(hex, 0);
  play(hex, 60);
}
console.log(problems ? `${problems} problems` : `${demos} demos, no problems`);
