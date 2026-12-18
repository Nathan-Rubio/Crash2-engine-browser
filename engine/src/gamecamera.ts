// Crash 2's game camera, ported from SCUS_941.54. See CRASH2_RE_NOTES.md, "Zones and the game camera".
//
// A camera path is three property lists in a zone (camera items 3i, 3i+1, 3i+2): item 0 has the mode (0x29), the
// points (0x4B, zone-relative world units), the SLST entry (0x103), the links to other paths (0x109) and more; item 1
// has two angle triples per point (0x4B: the camera's angles and one more triple) and the per-progress settings
// (distance window 0x142, look weights 0x183, limits 0x119, background 0x1FA...); item 2 a few more settings.
// The camera keeps the player inside a distance window along its view by pulling forward or pushing back along its
// path and across linked paths, eases there, then turns toward the player.
//
// Ported: camera_update (80026CA0) with modes 0 (8002271C), 2 (80022878) and 3 (80022314), camera_set_path
// (800200A8) with its walk over the path's spawn and kill lists (to `spawns`, gool/spawnqueue.ts) but without its
// SLST and chunk work, and everything they call for the position and rotation. Not
// yet: modes 4 (80021A08), 8 (800225C0) and 10 (80021F4C) (53 paths on the disc: they keep their progress for now),
// the special follow modes 6/7/9 (8005B994, set by gates of types 1, 3, 5), the pad's look up/down states
// (800237F8: without a player the states stay at rest, as in the game when Crash's flag 0x80 is clear), and the
// event triggers of mode 2 (80023084).
import { entryName, type Nsf } from "./nsf.ts";
import { propertyCount, propertyFind, propertyGet, propertyList, type PropertyList } from "./entity.ts";
import type { Trig } from "./trig.ts";

export interface Item {
  bytes: Uint8Array;
  list: PropertyList;
}

export interface CamZone {
  eid: number;
  name: string;
  header: Uint8Array;
  /** item 1 +0: world units */
  origin: [number, number, number];
  /** header +0 count, then 0x30-byte records from +4: WGEO EIDs, in draw-list world order */
  worlds: number[];
  /** header +0x190 count, +0x194 zone EIDs (links name them by index) */
  neighbours: number[];
  /** header +0x29C */
  flags: number;
  /** header +0x2B4..+0x2B6: the GTE far colour (camera_setup_matrices) */
  fog: [number, number, number];
  paths: CamPath[];
}

export interface CamPath {
  zone: CamZone;
  index: number;
  items: [Item, Item, Item];
  /** point count (0x4B) */
  points: number;
}

/** A place on a path: zone, path, progress (x.8 points) and direction (2 = toward the end, 1 = toward the start). */
interface Spot {
  zone: CamZone;
  path: CamPath;
  progress: number;
  dir: number;
}

export function readZones(nsf: Nsf): Map<number, CamZone> {
  const zones = new Map<number, CamZone>();
  for (const e of nsf.entries.values()) {
    if (e.type !== 7) continue;
    const h = e.items[0];
    const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
    const i1 = new DataView(e.items[1].buffer, e.items[1].byteOffset, e.items[1].byteLength);
    const worldCount = dv.getUint32(0, true);
    const neighbourCount = dv.getUint32(0x190, true);
    const zone: CamZone = {
      eid: e.eid,
      name: entryName(e.eid),
      header: h,
      origin: [i1.getInt32(0, true), i1.getInt32(4, true), i1.getInt32(8, true)],
      worlds: Array.from({ length: worldCount }, (_, i) => dv.getUint32(4 + 0x30 * i, true)),
      neighbours: Array.from({ length: neighbourCount }, (_, i) => dv.getUint32(0x194 + 4 * i, true)),
      flags: dv.getUint32(0x29c, true),
      fog: [dv.getUint8(0x2b4), dv.getUint8(0x2b5), dv.getUint8(0x2b6)],
      paths: [],
    };
    const first = dv.getUint32(0x184, true);
    const cameraItems = dv.getUint32(0x188, true);
    for (let i = 0; i + 2 < cameraItems; i += 3) {
      const items = [0, 1, 2].map((k) => {
        const bytes = e.items[first + i + k];
        return { bytes, list: propertyList(bytes) };
      }) as [Item, Item, Item];
      zone.paths.push({ zone, index: i / 3, items, points: propertyCount(items[0].bytes, items[0].list, 0x4b, 0, 2) });
    }
    zones.set(e.eid, zone);
  }
  return zones;
}

const find = (it: Item, id: number, at: number, elem: number, mode: number, n = 0) => propertyFind(it.bytes, it.list, id, at, elem, mode, n);
const get = (it: Item, id: number, at: number, elem: number, mode: number, fallback: number) => propertyGet(it.bytes, it.list, id, at, elem, mode, fallback);
const pointCount = (p: CamPath) => p.points;
const modeOf = (p: CamPath) => get(p.items[0], 0x29, 0, 0, 2, 0);

/** FUN_800242F8: how a mode measures the player: 1 (mode 3), 4 (mode 0), 2 (mode 8, by height), else 0. */
function measureKind(mode: number): number {
  return mode === 3 ? 1 : mode === 0 ? 4 : mode === 8 ? 2 : 0;
}

/** FUN_800312CC: angle a turned toward b by t/256 of the shorter way. */
const lerpAngle = (a: number, b: number, t: number) => (a + ((t * ((((b - a) << 20) >> 20))) >> 8)) & 0xfff;
/** FUN_8003145C: halfway. */
const halfAngle = (a: number, b: number) => (a + (((b - a) << 20) >> 21)) & 0xfff;
/** FUN_800312F0: a toward b at rate/256 of the difference, at most `max` × rate/256. */
function approachAngle(a: number, b: number, rate: number, max: number): number {
  const d = ((b - a) << 20) >> 20;
  let step = rate * d;
  if ((d > 0 && max < d) || (d < 0 && d < -max)) step = rate * (d > 0 ? max : -max);
  return (a + (step >> 8)) & 0xfff;
}
/** Signed angle difference folded into -0x800..0x800 (as 800231B0 does it). */
function fold(d: number): number {
  if (d > 0x800) return d - 0x1000;
  if (d < -0x800) return d + 0x1000;
  return d;
}

/** Where camera_set_path sends the entities it passes (gool/spawnqueue.ts). */
export interface SpawnSink {
  /** FUN_8001A054: queue entity keys with a request (0x13C spawn, 0x13B kill). */
  add(request: number, keys: number[]): void;
  /** FUN_8001A014: mark everything queued for killing. */
  killAll(): void;
  /** entity_spawn_queue_run (8001A23C) with the zone's entry; `only` -1 or one request. */
  run(zoneEid: number, only: number): void;
}

export class GameCamera {
  /** Where the path's spawn and kill lists go; without one, nothing spawns. */
  spawns: SpawnSink | null = null;
  // the game's globals
  zone: CamZone | null = null; // g_currentZone 800608CC
  path: CamPath | null = null; // g_cameraPath 800608D4
  progress = 0; // g_cameraProgress 800608E0
  mode = 5; // g_cameraMode 800608F0
  private last = 0; // 800608E4: (points - 1) << 8
  private pointIndex = 0; // 800608E8
  private points = 0; // 800608EC
  private autoDir = 0; // 800608F8 (mode 2)
  private settingsItem = 1; // 800608FC: which item of the path supplies the settings
  private rot: Item | null = null; // 800608D8: item 1 of the current path
  private settings: Item | null = null; // 800608DC
  private linkStart = 0xffff; // 80060900: links open at the path's start (bits)
  private linkEnd = 0xffff; // 80060904
  /** g_cameraPos (800607F4): x.8 */
  readonly position = [0, 0, 0];
  /** g_cameraRot (80060800): x (pitch), y (yaw), z (roll), 12-bit */
  readonly rotation = [0, 0, 0];
  /** 80060818: the path's own position and angles at the progress (80026A08) */
  private readonly pathPos = [0, 0, 0];
  private readonly pathRot = [0, 0, 0];
  private readonly prevRot = [0x1001, 0, 0]; // 80060918
  private lookOffset = 0; // 80060888: property 0x1AA, added to the pitch toward the player
  /**
   * 80060914, set by camera_setup_matrices (80017BC4, after camera_update): the path's yaw (80060828 & 0xFFF), kept
   * on mode-4 paths (property 0x29 = 4: set by the mode-4 camera FUN_80021A08, not ported), 0 in level 3. The pad
   * steers relative to it (gool_object_physics, player_steer_velocity, opcode 0x2E).
   */
  steerYaw = 0;
  /** projection distance H (80060884, property 0x130, default 0x120) */
  projection = 0x120;
  private blend = { on: false, start: 0, from: [0, 0, 0] }; // 8005B9C4 / 8005B9C8 / 8005B9D0
  private vsync = 0; // g_vsyncTicks
  private readonly requests: number[][] = []; // 8005BA58, at most 8
  private gateMask = 0; // 8005B9E4
  // the words 8005B9E8..8005BA10 messages 0x500-0x800 write (0x500 / 0x600 three words per index; their ranges
  // overlap 0x700's 8005BA00 / 8005BA04 as in the game)
  private readonly extra = new Array<number>(16).fill(0);
  private flag99b = 0; // 8005B99B
  private readonly window = [0, 0]; // 8005BA34 / 8005BA4C: the two look states' blend (0..0x400), at rest

  private readonly zones: Map<number, CamZone>;
  private readonly trig: Trig;
  /** level ID: levels 2, 3 and 5 have special cases */
  private readonly level: number;

  constructor(zones: Map<number, CamZone>, trig: Trig, level: number) {
    this.zones = zones;
    this.trig = trig;
    this.level = level;
  }

  private startAt: [number, number] = [0, 0];

  /** Starts again where start() last started. */
  restart(): void {
    this.start(...this.startAt);
  }

  /** FUN_800241A8 (camera reset) then zdat_level_start (8001F9C4): start on a spawn record's zone and path. */
  start(zoneEid: number, pathIndex: number): boolean {
    this.startAt = [zoneEid, pathIndex];
    return this.place(zoneEid, pathIndex, 0, 0);
  }

  /**
   * FUN_800241A8, the camera reset (mode 5, 80060918 = 0x1001, the message queue, gates, blend and message words
   * cleared, camera_select_settings(1)), with g_currentZone and g_cameraPath 0; then camera_set_path(zone, its path
   * `pathIndex`, progress, flags). zdat_level_start uses it with progress and flags 0, level_restore_checkpoint
   * (8002F6C8) with the saved progress and flags 0x1B.
   */
  place(zoneEid: number, pathIndex: number, progress: number, flags: number): boolean {
    this.mode = 5;
    this.prevRot[0] = 0x1001;
    this.autoDir = 0;
    this.requests.length = 0;
    this.gateMask = 0;
    this.blend.on = false;
    this.extra.fill(0);
    this.zone = null;
    this.path = null;
    this.progress = 0;
    this.selectSettings(1);
    const zone = this.zones.get(zoneEid);
    const path = zone?.paths[pathIndex];
    if (!zone || !path) return false;
    this.setPath(zone, path, progress, flags);
    return true;
  }

  /** g_currentZone's EID, g_cameraPath's index in it and g_cameraProgress, for checkpoint_save (8002F34C). */
  located(): { zone: number; path: number; progress: number } | null {
    return this.zone && this.path ? { zone: this.zone.eid, path: this.path.index, progress: this.progress } : null;
  }

  /** One frame of camera_update (80026CA0) for the player at `target` (x.8; obj+0x60). */
  update(target: number[]): void {
    this.vsync += 0x22; // frame_end's step when the counter is not read (not verified for real frames)
    this.flag99b = 0;
    this.checkBounds(target);
    this.processRequests();
    switch (this.mode) {
      case 0:
        this.follow(target, false);
        break;
      case 3:
        this.follow(this.level === 3 ? [(target[0] * 5) >> 3, target[1], target[2]] : target, true);
        break;
      case 2:
        this.auto(target);
        break;
      default:
        // modes 4, 8, 10 are not ported yet: like the default case, stay where the path has the camera
        if (this.zone && this.path) this.setPath(this.zone, this.path, this.progress, 0);
    }
    if (this.path && modeOf(this.path) !== 4) this.steerYaw = this.pathRot[1] & 0xfff;
    if (this.level === 3) this.steerYaw = 0;
  }

  // ---- camera_set_path (800200A8) ----

  private setPath(zone: CamZone, path: CamPath, progress: number, flags: number): void {
    let changed = flags & 8 ? 7 : 0;
    if (zone !== this.zone) changed |= 1;
    let last: number, mode: number, points: number;
    if (path === this.path && !(flags & 8)) {
      last = this.last;
      mode = this.mode;
      points = this.points;
    } else {
      changed |= 2;
      points = pointCount(path);
      last = (points - 1) * 256;
      mode = modeOf(path);
    }
    const oldMode = this.mode;
    const prog = progress < 0 ? 0 : Math.min(progress, last);
    if (prog !== this.progress) changed |= 4;
    for (let a = 0; a < 3; a++) this.prevRot[a] = this.rotation[a];
    // zones with worlds (header +0 ≠ 0): walk the points between the old and the new progress, queueing their lists
    if (zone.worlds.length !== 0 && changed && this.spawns) this.walkSpawns(path, prog >> 8, points, changed);
    if (changed) {
      this.zone = zone;
      this.path = path;
      this.pointIndex = prog >> 8;
      this.points = points;
      this.progress = prog;
      this.last = last;
      this.mode = mode;
      // (changed & 1: FUN_80020998 zone visuals; the far colour is read in camera_setup_matrices)
      if (mode !== oldMode) {
        // FUN_800221DC: a mode change blends the rotation over 0x155 ticks (FUN_80023154)
        this.autoDir = 0;
        if (!this.flag99b) this.blend = { on: true, start: this.vsync, from: [...this.prevRot] };
        else this.blend.on = false;
      }
      this.selectSettings(this.settingsItem);
      this.pathPlace(path, prog);
      this.lookOffset = get(path.items[0], 0x1aa, prog, 0, 3, 0);
      if (changed & 3) {
        this.linkStart = find(path.items[0], 0x176, 0, 0, 1)?.values[0] ?? 0xffff;
        this.linkEnd = find(path.items[0], 0x176, this.last, 0, 1)?.values[0] ?? 0xffff;
      }
      this.spawns?.run(zone.eid, -1);
    }
    for (let a = 0; a < 3; a++) {
      this.position[a] = this.pathPos[a];
      this.rotation[a] = this.pathRot[a];
    }
    this.projection = get(path.items[0], 0x130, this.progress, 0, 3, 0x120); // FUN_80023D7C
  }

  /**
   * camera_set_path's walk (800203B0-80020570): from the old point (800608E8) to the new one, a point at a time,
   * queueing each point's lists; a new path, or a jump longer than the way from either end, first marks everything
   * for killing and starts again from the nearer end. Then the kills run (entity_spawn_queue_run(…, 0x13B)).
   */
  private walkSpawns(path: CamPath, to: number, points: number, changed: number): void {
    const sink = this.spawns!;
    let at: number, steps: number;
    const d = Math.abs(to - this.pointIndex);
    if (!(changed & 2) && d <= to && d <= points - (to + 1)) {
      at = this.pointIndex;
      steps = to - at;
    } else {
      sink.killAll();
      if (to < points >> 1) {
        at = 0;
        this.queuePoint(path, 0, 2);
      } else {
        at = points - 1;
        this.queuePoint(path, at * 256, 1);
      }
      steps = to - at;
    }
    while (steps !== 0) {
      if (steps < 1) {
        at--;
        steps++;
        this.queuePoint(path, at * 256, 1);
      } else {
        at++;
        steps--;
        this.queuePoint(path, at * 256, 2);
      }
    }
    sink.run(path.zone.eid, 0x13b);
  }

  /**
   * FUN_8001A13C(path, progress, dir): arriving going toward the end (dir 2), the previous point's 0x13B list is
   * killed and this point's 0x13C list spawned; going back (dir 1), the next point's 0x13C list is killed and this
   * point's 0x13B list spawned again.
   */
  private queuePoint(path: CamPath, at: number, dir: number): void {
    const sink = this.spawns!;
    const kill = dir === 2 ? find(path.items[0], 0x13b, at - 256, 0, 1) : find(path.items[0], 0x13c, at + 256, 0, 1);
    if (kill && kill.count) sink.add(0x13b, kill.values.map((v) => v | 0));
    const spawn = find(path.items[0], dir === 2 ? 0x13c : 0x13b, at, 0, 1);
    if (spawn && spawn.count) sink.add(0x13c, spawn.values.map((v) => v | 0));
  }

  /** FUN_80022224: 800608D8 = item 1 of the current path, 800608DC = its item `n` (1 or 2; 0 is the path itself). */
  private selectSettings(n: number): void {
    this.settingsItem = n;
    if (!this.path || !this.zone) return;
    const p = this.zone.paths[get(this.path.items[0], 0x173, 0, 0, 2, 0)] ?? this.path;
    this.rot = p.items[1];
    this.settings = p.items[n] ?? p.items[0];
  }

  /** FUN_80026A08: the path's position (zone origin + point, x.8) and angles (item 1's even points) at a progress. */
  private pathPlace(path: CamPath, progress: number): void {
    const i = progress >> 8;
    const o = path.zone.origin;
    const p = find(path.items[0], 0x4b, 0, i, 2)!.values;
    const r = this.rot ? find(this.rot, 0x4b, 0, i * 2, 2)?.values : undefined;
    for (let a = 0; a < 3; a++) {
      this.pathPos[a] = (o[a] + p[a]) * 256;
      this.pathRot[a] = r ? r[a] : 0;
    }
    const f = progress & 0xff;
    if (f && i + 1 < path.points) {
      for (let a = 0; a < 3; a++) {
        this.pathPos[a] += ((o[a] + p[3 + a]) * 256 - this.pathPos[a]) * f >> 8;
        if (r) this.pathRot[a] = lerpAngle(this.pathRot[a], r[6 + a], f);
      }
    }
  }

  // ---- the modes ----

  /** Modes 0 (FUN_8002271C) and 3 (FUN_80022314, with FUN_800224A0). */
  private follow(target: number[], mode3: boolean): void {
    if (!this.zone || !this.path) return;
    const spots: Spot[] = [{ zone: this.zone, path: this.path, progress: this.progress, dir: 0 }];
    const w = this.where(spots[0], target);
    let to: Spot = { ...spots[0] };
    if (w.side > 0) to = this.ease(spots, this.chase(spots, target, w.hi, false, w.angle));
    else if (w.side < 0) to = this.ease(spots, this.chase(spots, target, w.lo, true, w.angle));
    this.setPath(to.zone, to.path, to.progress, 0);
    if (mode3) this.sink(target);
    this.turn(target);
  }

  /** Mode 2 (FUN_80022878): moves along the path by itself, 0x160 per frame (negative: backward). */
  private auto(target: number[]): void {
    if (!this.zone || !this.path || !this.settings) return;
    if (this.autoDir === 0) this.autoDir = this.points < this.pointIndex * 2 ? 1 : 2;
    let speed = get(this.settings, 0x160, this.progress, 0, 3, 0x100);
    if (speed < 0) {
      speed = -speed;
      this.autoDir = this.autoDir === 1 ? 2 : 1;
    }
    const here: Spot = { zone: this.zone, path: this.path, progress: this.progress, dir: this.autoDir };
    let { over, progress } = this.advance(here, speed);
    let zone = this.zone, path = this.path;
    const next = over ? this.links(here)[0] : undefined;
    if (next) {
      zone = next.zone;
      path = next.path;
      progress = next.progress;
      this.autoDir = next.dir;
      if (modeOf(next.path) === 2) progress = this.advance(next, over).progress;
      // else FUN_80023084 sends the path's 0x198 events to the player (not ported)
    }
    this.setPath(zone, path, progress, 0);
    this.sink(target);
    this.turn(target);
  }

  /** FUN_80024268: move a spot `by` along its direction; the part past the end is returned as `over`. */
  private advance(s: Spot, by: number): { over: number; progress: number } {
    if (s.dir === 2) {
      const end = (pointCount(s.path) - 1) * 256;
      const p = s.progress + by;
      return p - end > 0 ? { over: p - end, progress: end } : { over: 0, progress: p };
    }
    const p = s.progress - by;
    return p < 0 ? { over: -p, progress: 0 } : { over: 0, progress: p };
  }

  /** FUN_800224A0: properties 0x252/0x254 lower the camera toward the player's depth (mode 2 and 3 paths). */
  private sink(target: number[]): void {
    if (!this.rot || !find(this.rot, 0x252, this.progress, 0, 0)) return;
    const v = find(this.rot, 0x254, this.progress, 0, 3)?.values;
    if (!v) return;
    const rate = v[2]; // * 8006CD98 >> 8, which is 0x100 after the camera reset
    const dz = this.position[2] - target[2];
    let d = dz - v[0] * 256;
    if (v[1] * 256 < dz) d = v[1] * 256 - v[0] * 256;
    const by = d < 0 ? 0 : Math.imul(d, rate);
    this.position[2] -= by >> 8;
  }

  // ---- where the player is (FUN_8002433C, FUN_80023B04) ----

  /** FUN_80023B04: the distance window (property 0x142) at a spot: near and far edge, x.8. */
  private windowAt(s: Spot): [number, number] {
    let mode: number, settings: Item | null, rot: Item | null;
    if (s.path === this.path) {
      mode = this.mode;
      settings = this.settings;
      rot = this.rot;
    } else {
      mode = modeOf(s.path);
      const p = s.zone.paths[get(s.path.items[0], 0x173, 0, 0, 2, 0)] ?? s.path;
      settings = p.items[this.settingsItem] ?? p.items[0];
      rot = p.items[1];
    }
    const look = this.window[mode === 0 ? 1 : 0];
    let v = settings ? find(settings, 0x142, s.progress, 0, 3)?.values : undefined;
    if (!v && rot) v = find(rot, 0x142, s.progress, 0, 3)?.values;
    if (!v) return [0, 0];
    if (mode === 0 || mode === 3 || mode === 4 || mode === 10) {
      let lo = v[0] * 256, hi = v[1] * 256;
      if (look !== 0) {
        const lo2 = v[2] * 256, hi2 = v[3] * 256;
        if (look === 0x400) [lo, hi] = [lo2, hi2];
        else [lo, hi] = [lo + ((lo2 - lo) * look >> 10), hi + ((hi2 - hi) * look >> 10)];
      }
      return [lo, hi];
    }
    return [v[0] << 8, v[1] << 8];
  }

  /** FUN_8002433C: -1 if the player is nearer than the window, 1 if farther, else 0; with the window and the view angle. */
  private where(s: Spot, target: number[]): { side: number; lo: number; hi: number; angle: number } {
    const [lo, hi] = this.windowAt(s);
    const kind = measureKind(modeOf(s.path));
    let d: number[];
    let yaw = 0;
    if (s.path === this.path) {
      d = [0, 1, 2].map((a) => target[a] - this.position[a]);
      yaw = this.pathRot[1];
    } else {
      const p = find(s.path.items[0], 0x4b, 0, s.progress >> 8, 2)!.values;
      d = [0, 1, 2].map((a) => target[a] - (s.path.zone.origin[a] + p[a]) * 256);
      if (kind !== 2) {
        const owner = s.zone.paths[get(s.path.items[0], 0x173, 0, 0, 2, 0)] ?? s.path;
        yaw = find(owner.items[1], 0x4b, 0, (s.progress >> 8) * 2, 2)?.values[1] ?? 0;
      }
    }
    if (this.level === 3) yaw = 0;
    let m: number;
    let angle = 0;
    if (kind === 2) m = -d[1];
    else {
      angle = -yaw;
      const c = this.trig.cos(angle), sn = this.trig.sin(angle);
      if (kind === 1) m = (((d[2] >> 8) * sn) >> 4) + (((d[0] >> 8) * c) >> 4);
      else m = (((d[0] >> 8) * sn) >> 4) - (((d[2] >> 8) * c) >> 4);
    }
    return { side: hi < m ? 1 : m < lo ? -1 : 0, lo, hi, angle };
  }

  // ---- moving along paths (FUN_80024658 and the four searches) ----

  /** How far a point is along the measuring direction, as the searches compute it (x.8). */
  private measure(kind: number, t: number[], p: number[], c: number, sn: number): number {
    if ((kind & 5) === 0) return (p[1] - t[1]) * 256;
    const dx = t[0] - p[0], dz = t[2] - p[2];
    if (kind === 1) return ((dz * sn) >> 4) + ((dx * c) >> 4);
    return ((dx * sn) >> 4) - ((dz * c) >> 4);
  }

  /**
   * FUN_80024B6C (pull forward: the measure must come down to `edge`) and FUN_800254D4 (push back: up to it): walk the
   * spot's path in its direction until the player's measure reaches the edge. Returns 0 when it does (progress set
   * there), the distance still missing when the path ends, or -1 when it gets no closer for three points.
   */
  private search(s: Spot, target: number[], edge: number, c: number, sn: number, kind: number, push: boolean): { r: number; progress: number } {
    const path = s.path;
    const o = path.zone.origin;
    const t = target.map((v) => v >> 8);
    const n = pointCount(path);
    const pt = (i: number) => {
      const v = find(path.items[0], 0x4b, 0, i, 2)!.values;
      return [v[0] + o[0], v[1] + o[1], v[2] + o[2]];
    };
    // how far the measure still is from the edge (> 0: not there yet)
    const excess = (d: number) => (push ? edge - d : d - edge);
    const step = (e0: number, e1: number) => Math.trunc((e0 * 256) / (e0 - e1));
    let progress = s.progress;
    const i0 = progress >> 8;
    const a = pt(i0);
    const next = i0 < n - 1 ? i0 + 1 : i0;
    const b = next !== i0 ? pt(next) : a;
    const f = progress & 0xff;
    const here = [0, 1, 2].map((k) => a[k] + (((b[k] - a[k]) * f) >> 8));
    let ex = excess(this.measure(kind, t, here, c, sn));
    if (ex <= 0) return { r: -ex, progress };
    const forward = s.dir === 2;
    const firstIndex = forward ? next : i0;
    const firstEx = excess(this.measure(kind, t, forward ? b : a, c, sn));
    if (firstEx <= 0) {
      // the edge lies between here and that point
      const k = step(ex, firstEx);
      return { r: 0, progress: forward ? progress + (((next * 256 - progress) * k) >> 8) : progress - (((progress - i0 * 256) * k) >> 8) };
    }
    // walk point by point; give up after three points that get no closer
    let tries = 0;
    let lastEx = firstEx;
    let idx = firstIndex;
    if (!(ex <= firstEx)) {
      progress = firstIndex << 8;
      ex = firstEx;
    }
    for (;;) {
      if (forward ? idx === n - 1 : idx === 0) return { r: ex, progress };
      const j = forward ? idx + 1 : idx - 1;
      const exJ = excess(this.measure(kind, t, pt(j), c, sn));
      if (exJ <= 0) {
        const k = step(lastEx, exJ);
        return { r: 0, progress: forward ? idx * 256 + k : idx * 256 - k };
      }
      tries++;
      // (pushing toward the end the game also takes an equal distance as closer)
      if (forward && push ? exJ <= ex : exJ < ex) {
        progress = j << 8;
        tries = 0;
        ex = exJ;
      } else if (tries > 2) return { r: -1, progress };
      lastEx = exJ;
      idx = j;
    }
  }

  /** FUN_80024A48 / FUN_800253B0: search toward the end first, then toward the start; keep the better (sets s.dir). */
  private searchBoth(s: Spot, target: number[], edge: number, c: number, sn: number, kind: number, push: boolean): { r: number; progress: number } {
    s.dir = 2;
    let best = this.search(s, target, edge, c, sn, kind, push);
    let dir = 2;
    if (best.r !== 0) {
      s.dir = 1;
      const back = this.search(s, target, edge, c, sn, kind, push);
      if (back.r >= 0 && (best.r < 0 || back.r < best.r)) {
        best = back;
        dir = 1;
      }
    }
    s.dir = dir;
    return best;
  }

  /**
   * FUN_80024658 (with count 1): find where the camera has to be on its path, or on a path linked to the end it
   * runs into, so the player's measure meets `edge`. spots[0] is the camera; spots[1] becomes the goal. Returns 2.
   */
  private chase(spots: Spot[], target: number[], edge: number, push: boolean, angle: number): number {
    const kind = measureKind(modeOf(spots[0].path));
    let c = 0, sn = 0;
    if (kind !== 2) {
      c = this.trig.cos(angle);
      sn = this.trig.sin(angle);
    }
    const first = this.searchBoth(spots[0], target, edge, c, sn, kind, push);
    let best = first.r;
    spots[1] = { ...spots[0], progress: first.progress };
    if (best === 0) return 2;
    let pushing = push;
    for (const link of this.links(spots[0])) {
      const k2 = measureKind(modeOf(link.path));
      if (k2 === kind) {
        const r = this.search(link, target, edge, c, sn, k2, pushing);
        if (best < 0 || (r.r >= 0 && r.r < best)) {
          spots[1] = { ...link, progress: r.progress };
          best = r.r;
        }
      } else if (k2 !== 0) {
        const w = this.where(link, target);
        if (w.side === 0) {
          spots[1] = { ...link };
          return 2;
        }
        // the game reuses its push-back flag for the rest of the links here, and passes the window's near edge
        // when the player is past the far one (and the far edge otherwise): kept as it is
        pushing = w.side !== 0;
        if (k2 !== 2) {
          c = this.trig.cos(w.angle);
          sn = this.trig.sin(w.angle);
        }
        const r = w.side >= 0 ? this.search(link, target, w.lo, c, sn, k2, false) : this.search(link, target, w.hi, c, sn, k2, true);
        if (best < 0 || (r.r >= 0 && r.r < best)) {
          spots[1] = { ...link, progress: r.progress };
          best = r.r;
        }
      }
    }
    return 2;
  }

  /**
   * FUN_800267C4: the paths linked to the end of a spot's path it is heading for (dir 1: the start, else the end),
   * from property 0x109 (4 bytes each: 1 = enter at the start (else the end), path index, neighbour index), open
   * ones only (80060900 / 80060904 bits).
   */
  private links(s: Spot): Spot[] {
    const it = s.path.items[0];
    const atStart = s.dir === 1;
    const r = find(it, 0x109, atStart ? 0 : (pointCount(s.path) - 1) * 256, 0, 1);
    if (!r) return [];
    const mask = atStart ? this.linkStart : this.linkEnd;
    const out: Spot[] = [];
    for (let i = 0; i < r.count; i++) {
      if (!(mask & (1 << i))) continue;
      const b = r.offset + 4 * i;
      const kind = it.bytes[b], index = it.bytes[b + 1], neighbour = it.bytes[b + 2];
      const zone = this.zones.get(s.zone.neighbours[neighbour]);
      const path = zone?.paths[index];
      if (!zone || !path) continue;
      out.push(kind === 1 ? { zone, path, progress: 0, dir: 2 } : { zone, path, progress: (pointCount(path) - 1) * 256, dir: 1 });
    }
    return out;
  }

  /**
   * FUN_80023E60: ease from spots[0] toward spots[n-1]: the step grows with the distance (property 0xC9 sets the
   * speed); under 9 units it arrives.
   */
  private ease(spots: Spot[], n: number): Spot {
    const from = spots[0], goal = spots[n - 1];
    let dist: number;
    if (from.path === goal.path) dist = Math.abs(goal.progress - from.progress);
    else {
      dist = from.dir === 2 ? (pointCount(from.path) - 1) * 256 - from.progress : from.progress;
      dist += goal.dir === 1 ? (pointCount(goal.path) - 1) * 256 - goal.progress : goal.progress;
    }
    const speed = get(from.path.items[0], 0xc9, 0, 0, 2, 0);
    const scaled = Math.imul(dist, speed) >> 8;
    if (scaled < 9) return { ...goal };
    const capped = Math.min(scaled, 0x7d000);
    const step = speed ? Math.trunc(((Math.trunc((capped * 300) / 0x7d000) + 100) * 0x10000) / speed) : dist;
    if (step < dist) dist = step;
    // walk that far from spots[0], onto spots[1] past its end
    let cur = from;
    let end = from.dir === 2 ? (pointCount(from.path) - 1) * 256 : 0;
    let p = from.progress;
    for (let k = 1; ; k++) {
      if (cur.dir === 2) {
        const room = end - p;
        if (dist <= room) return { zone: cur.zone, path: cur.path, progress: p + dist, dir: cur.dir };
        dist -= room;
      } else {
        if (dist <= p) return { zone: cur.zone, path: cur.path, progress: p - dist, dir: cur.dir };
        dist -= p;
      }
      const next = spots[k];
      if (!next) return { ...goal };
      const last = (pointCount(next.path) - 1) * 256;
      if (next.dir === 2) {
        p = 1;
        end = last;
      } else {
        end = 0;
        p = last - 1;
      }
      cur = next;
    }
  }

  // ---- turning toward the player (FUN_800231B0) ----

  private turn(target: number[]): void {
    if (!this.rot) return;
    const v = [0, 1, 2].map((a) => target[a] - this.position[a]);
    // FUN_80031340: yaw toward the player, and the pitch if the player is within 90 degrees of the path's yaw
    const yaw = this.trig.atan2(-v[0], -v[2]) & 0xfff;
    let pitch: number;
    if (((fold(yaw - (this.pathRot[1] & 0xfff)) + 0x400) >>> 0) < 0x801) {
      const a = -yaw;
      const c = this.trig.cos(a), sn = this.trig.sin(a);
      pitch = this.trig.atan2(v[1], (((-v[2] >> 8) * c) >> 4) - (((-v[0] >> 8) * sn) >> 4)) & 0xfff;
    } else pitch = 0xfffffc00 | 0;
    const toward = [(pitch + this.lookOffset) & 0xfff, yaw, 0];
    const w = (this.settings && find(this.settings, 0x183, this.progress, 0, 3)?.values) || find(this.rot, 0x183, this.progress, 0, 3)?.values;
    let r = w
      ? [0, 1, 2].map((a) => lerpAngle(toward[a], this.pathRot[a], w[a]))
      : [0, 1, 2].map((a) => halfAngle(toward[a], this.pathRot[a]));
    // (8005B9F4 / 8005BA08 offsets come from camera messages 0x500-0x700, not sent here)
    r[0] = (r[0] + this.pitchOffset()) & 0xfff;
    if (this.blend.on) {
      const into = this.vsync - this.blend.start;
      if (into < 0x155) {
        const t = Math.trunc((into * 256) / 0x155);
        r = r.map((v2, a) => lerpAngle(this.blend.from[a], v2, t));
      } else this.blend.on = false;
    }
    if (!this.flag99b && this.prevRot[0] !== 0x1001 && this.mode !== 2) r = r.map((v2, a) => approachAngle(this.prevRot[a], v2, 0x80, 0x2d));
    const lim = find(this.rot, 0x119, this.progress, 0, 3)?.values;
    if (lim) {
      let d = fold((r[0] & 0xfff) - (this.pathRot[0] & 0xfff));
      d = Math.max(-lim[3], Math.min(lim[2], d));
      r[0] = ((this.pathRot[0] & 0xfff) + d) & 0xfff;
      let e = fold((r[1] & 0xfff) - (this.pathRot[1] & 0xfff));
      const [hi, lo] = this.level === 2 || this.level === 5 ? [0, 0] : [lim[0], -lim[1]];
      e = Math.max(lo, Math.min(hi, e));
      r[1] = ((this.pathRot[1] & 0xfff) + e) & 0xfff;
      r[2] &= 0xfff;
    }
    for (let a = 0; a < 3; a++) this.rotation[a] = r[a];
  }

  /** FUN_80023DC4: property 0x16E of the settings item, a pitch offset (blended by the second look state). */
  private pitchOffset(): number {
    const v = this.settings ? find(this.settings, 0x16e, this.progress, 0, 3)?.values : undefined;
    if (!v) return 0;
    const look = this.window[1];
    if (look === 0) return v[0];
    return look === 0x400 ? v[1] : lerpAngle(v[0], v[1], look >> 2);
  }

  // ---- camera messages (FUN_80025D18, FUN_80025FDC, FUN_800260F4) ----

  /** FUN_80025D18: properties 0x1E2-0x1E4 of item 1 are boxes; the player leaving one sends message 0 (gates). */
  private checkBounds(target: number[]): void {
    if (!this.rot) return;
    const box = find(this.rot, 0x1e3, this.progress, 0, 0)?.values;
    if (box && box[0] <= box[1]) {
      const dy = target[1] - this.position[1];
      if (dy < box[0] << 8 || box[1] << 8 < dy) this.post(0, [box[2] << 8]);
    }
    let x = find(this.rot, 0x1e2, this.progress, 0, 0)?.values;
    if (x && x[1] < x[0]) x = undefined;
    let z = find(this.rot, 0x1e4, this.progress, 0, 0)?.values;
    if (z && z[1] < z[0]) z = undefined;
    if (!x && !z) return;
    const dx = (target[0] - this.position[0]) >> 8, dz = (target[2] - this.position[2]) >> 8;
    const a = -this.pathRot[1];
    const c = this.trig.cos(a), sn = this.trig.sin(a);
    const side = ((dz * sn) >> 4) + ((dx * c) >> 4);
    const ahead = ((dx * sn) >> 4) - ((dz * c) >> 4);
    if (x && (side < x[0] << 8 || x[1] << 8 < side)) this.post(0, [x[2] << 8]);
    if (z && (ahead < z[0] << 8 || z[1] << 8 < ahead)) this.post(0, [z[2] << 8]);
  }

  /** FUN_80025FDC: queue a camera message (at most 8 a frame); GOOL sends them with opcode 0x48. */
  post(kind: number, args: number[]): void {
    if (this.requests.length < 8) this.requests.push([kind, ...args]);
  }

  /**
   * FUN_8002609C / FUN_800260F4: run the queued messages. 0x500-0x800 only set the camera's state words (8005B9E8..
   * 8005BA10) that the special modes read; those modes are not ported, so nothing reads them yet.
   */
  private processRequests(): void {
    for (const [kind, arg, arg2, arg3] of this.requests) {
      if (kind === 0x500) {
        this.extra[arg * 3] = arg2;
        this.extra[arg * 3 + 1] = arg3;
      } else if (kind === 0x600) {
        if (arg2 === 0) {
          this.extra[arg * 3 + 5] = -1;
          this.extra[arg * 3 + 4] = 0;
        } else {
          this.extra[arg * 3 + 5] = 1;
          this.extra[arg * 3 + 2] = arg3;
          this.extra[arg * 3 + 4] = 0;
        }
      } else if (kind === 0x700) {
        this.extra[6] = arg; // 8005BA00
        this.extra[7] = arg2;
        this.extra[9] = 0;
        this.extra[10] = 1; // 8005BA10
      } else if (kind === 0x800) {
        this.extra[9] = 0;
        this.extra[10] = -1;
      }
      if (kind === 0) this.gates(arg >> 8);
      else if (kind === 0x100) {
        if (this.settingsItem !== arg >> 8) {
          this.selectSettings(arg >> 8);
          this.blend = { on: true, start: this.vsync, from: [...this.prevRot] };
        }
      } else if (kind === 0x200) this.gateMask |= arg >> 8;
      else if (kind === 0x300) this.gateMask &= ~(arg >> 8);
      else if (kind === 0x400) this.flag99b = 1;
    }
    this.requests.length = 0;
  }

  /**
   * FUN_80026334: the current path's gates (property 0x1A8 at its end, then at its start) whose bits match fire
   * (FUN_8002648C). Gate records: +1 argument, +2 type, +3 record length, +4 bits. Types: 2 opens links (80060900 or
   * 80060904 = argument), 4 switches the settings item, 6 sets 8005B99B; 1, 3, 5 start the special follow modes
   * (7, 6, 9) — not ported.
   */
  private gates(bits: number): void {
    bits &= ~this.gateMask;
    if (!bits || !this.path) return;
    const it = this.path.items[0];
    for (const [at, end] of [[this.last, 2], [0, 1]] as const) {
      const r = find(it, 0x1a8, at, 0, 1);
      if (!r) continue;
      let o = r.offset;
      const dv = new DataView(it.bytes.buffer, it.bytes.byteOffset, it.bytes.byteLength);
      while (o + 4 <= it.bytes.length && dv.getInt8(o + 3) !== 0) {
        if (dv.getUint32(o + 4, true) === bits) {
          const type = dv.getUint8(o + 2), arg = dv.getUint8(o + 1);
          if (type === 2) {
            if (end === 1) this.linkStart = arg;
            else this.linkEnd = arg;
          } else if (type === 4) {
            if (this.settingsItem !== dv.getInt8(o + 1)) {
              this.selectSettings(dv.getInt8(o + 1));
              this.blend = { on: true, start: this.vsync, from: [...this.prevRot] };
            }
          } else if (type === 6) this.flag99b = 1;
        }
        o += dv.getInt8(o + 3);
      }
    }
  }

  // ---- what camera_setup_matrices (80017BC4) and frame_end (8001645C) take from the camera ----

  /**
   * The screen's background (frame_end): property 0x1FA of item 1 = [kind, colour, colour 2]; kind 2 splits the screen
   * at the line from 0x1F9, moved by the camera's pitch and projection; with none the screen is cleared black.
   * Returns the colour above the split, the colour below and the split line (0-216, screen lines from the top).
   */
  /**
   * FUN_80020A24 (called by camera_setup_matrices 80017BC4 every frame): the zone render flags 80062AD8 are property
   * 0x185 of the settings item (800608DC) at the progress (0 when absent), and they pick the world renderer: the
   * last of 0x800004, 0x200, 0x100, 0x8000, 8, 0x20, 0x200000, 0x40 that is set wins (g_updateMask 0x1000000 after
   * them). `water` is property 0x1B8 [timer shift, size shift] (80062A48 / 80062A4C, for flag 8) and `cue` property
   * 0x1DE [far colour, depth shift, start depth] (80062AB4..BC, for 0x20, and for 0x200000 while g[149] is 0); both
   * keep the last values found, as the game's globals do.
   */
  renderSettings(g149 = 0): { flags: number; renderer: number; water: [number, number]; cue: [number, number, number] } {
    const at = this.progress;
    const flags = this.settings ? (find(this.settings, 0x185, at, 0, 0)?.values[0] ?? 0) >>> 0 : 0;
    let renderer = 0;
    for (const bit of [0x800004, 0x200, 0x100, 0x8000, 8, 0x20, 0x200000, 0x40]) if (flags & bit) renderer = bit;
    const read = (id: number, n: number) => {
      const v = this.settings ? find(this.settings, id, at, 0, 0)?.values : undefined;
      return v && v.length >= n ? v : null;
    };
    if (flags & 8) this.waterArgs = (read(0x1b8, 2)?.slice(0, 2) as [number, number]) ?? this.waterArgs;
    if (flags & 0x20 || (flags & 0x200000 && g149 === 0)) this.cueArgs = (read(0x1de, 3)?.slice(0, 3) as [number, number, number]) ?? this.cueArgs;
    return { flags, renderer, water: this.waterArgs, cue: this.cueArgs };
  }
  private waterArgs: [number, number] = [0, 0];
  private cueArgs: [number, number, number] = [0, 0, 0];

  /**
   * The objects' side of FUN_80020A24, written to the runtime's memory before the objects run (camera_setup_matrices
   * comes before gool_update_all in main_loop): the zone flags (80062AD8, also 8006CD4C); the default object render
   * mode 80062ACC = 1, 6 under flag 1 with property 0x186, 10 under 0x800004; property 0x186's values (80062A3C =
   * p0 << 4, A40 = p2, A44 = p1, AD0 = p3, AD4 = p4, 8006CD48 = p0; without it 8006CD48 = 0x80000000 and AD0 = AD4 =
   * 0, the others kept); under flag 0x1000 property 0x297 (AD0 = p1, AD4 = p2, 8006CCE4 = p0, the ice height).
   * Returns [address, value] pairs.
   */
  objectSettings(): [number, number][] {
    const at = this.progress;
    const read = (id: number) => (this.settings ? find(this.settings, id, at, 0, 0)?.values ?? null : null);
    const flags = (read(0x185)?.[0] ?? 0) | 0;
    const out: [number, number][] = [[0x80062ad8 | 0, flags], [0x8006cd4c | 0, flags]];
    let mode = 1;
    const p = flags & 1 ? read(0x186) : null;
    if (p && p.length >= 5) {
      mode = 6;
      out.push([0x80062a3c | 0, p[0] << 4], [0x80062a40 | 0, p[2] | 0], [0x80062a44 | 0, p[1] | 0]);
      out.push([0x80062ad0 | 0, p[3] | 0], [0x80062ad4 | 0, p[4] | 0], [0x8006cd48 | 0, p[0] | 0]);
    } else out.push([0x8006cd48 | 0, 0x80000000 | 0], [0x80062ad0 | 0, 0], [0x80062ad4 | 0, 0]);
    const ice = flags & 0x1000 ? read(0x297) : null;
    if (ice && ice.length >= 3) out.push([0x80062ad0 | 0, ice[1] | 0], [0x80062ad4 | 0, ice[2] | 0], [0x8006cce4 | 0, ice[0] | 0]);
    if (flags & 0x800004) mode = 10;
    out.push([0x80062acc | 0, mode]);
    return out;
  }

  /** The game's sine (table 8005BCB0) at 0, 64, ..., 1024: the 16 steps of a quarter turn the water wave uses. */
  waveSines(): number[] {
    return Array.from({ length: 17 }, (_, i) => this.trig.sin(64 * i));
  }

  background(): { top: [number, number, number]; bottom: [number, number, number]; split: number } {
    const rgb = (c: number): [number, number, number] => [c & 0xff, (c >> 8) & 0xff, (c >> 16) & 0xff];
    const v = this.rot ? find(this.rot, 0x1fa, this.progress, 0, 0)?.values : undefined;
    if (!v || v[0] !== 2) {
      const c = v && v[0] === 1 ? rgb(v[1]) : rgb(0);
      return { top: c, bottom: c, split: 216 };
    }
    const at = this.rot ? find(this.rot, 0x1f9, this.progress, 0, 3)?.values[0] ?? 0 : 0;
    const line = ((Math.imul(Math.imul(this.projection, this.trig.sin(this.rotation[0])), 0xaa) >> 20) - (at - 0x6c));
    // (8006CC94, a screen shake, also moves it)
    if (line < 0) return { top: rgb(v[2]), bottom: rgb(v[2]), split: 0 };
    if (line >= 0xd7) return { top: rgb(v[1]), bottom: rgb(v[1]), split: 216 };
    return { top: rgb(v[1]), bottom: rgb(v[2]), split: line + 1 };
  }
}
