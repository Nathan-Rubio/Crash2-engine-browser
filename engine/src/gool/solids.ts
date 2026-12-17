// Crash 2's solid objects, ported from SCUS_941.54 (see CRASH2_RE_NOTES.md, "Solid objects and touches").
//
// Each frame, objects with +0xAC & 0x10 near the player put the collision boxes of their animation frame into a list
// (FUN_8002C324, from gool_object_physics; the list is reset by gool_frame_reset? 8002CA98 at the start of
// gool_update_all). Moving objects then stand on them (collide_object_floors 8002A554), are stopped by them
// (collide_object_walls 8002D6E4) and bump them from below (collide_ceiling_scan 8002B57C): those live in collision.ts
// and use the tests here. Event selectors 1-5 (FUN_8001CEDC) and misc sub-op 14 register an object for a moment to
// test its box and take it off the list again (FUN_8002CA1C), as the game does.
//
// The list is kept where the game keeps it, so its quirks carry over: 0x60 entries at most (a 97th replaces the last
// one), and a selector test that finds no box for the sender still takes two entries off the list.
//
// Box entries (8 words for kind 0, 0x11 for kind 1): +0 kind, +4 object, +8..+0x1C the box x0, y0, z0, x1, y1, z1. Kind 1
// (a box turned with the object's matrix; only 11 boxes on the disc, in 5 platform animations) keeps its local box
// there, the position at +0x20 and the world-aligned box around it at +0x2C.
import type { GoolRuntime } from "./runtime.ts";
import type { ObjectPhysics } from "./physics.ts";

export const NONE = -999999999; // the game's "nothing found" (0xC4653601)

const S = {
  next: 0x8006cb68 | 0, // where the next entry goes
  count: 0x8006cb6c | 0,
  list: 0x8006cdfc | 0, // pointers to the entries, in the order they were added
  buffer: 0x8006cf7c | 0, // the entries themselves (0x1000 bytes)
  player: 0x8005f38c | 0,
  pathFlags: 0x80062ad8 | 0,
};
const MAX = 0x60;

/** A box as six numbers: x0, y0, z0, x1, y1, z1. */
export type Box = number[];

/** FUN_80030EC0: boxes `a` and `b` overlap (the edges as the game compares them). */
export function boxesOverlap(a: Box, b: Box): boolean {
  return a[1] <= b[4] && b[1] < a[4] && b[0] < a[3] && b[2] < a[5] && a[0] <= b[3] && a[2] <= b[5];
}

/** FUN_80030D98: point `p` is inside box `b` (min edges in, max edges out). */
export function pointInBox(p: number[], b: Box): boolean {
  return b[0] <= p[0] && b[1] <= p[1] && b[2] <= p[2] && p[0] < b[3] && p[1] < b[4] && p[2] < b[5];
}

export class SolidObjects {
  private readonly rt: GoolRuntime;
  private readonly physics: ObjectPhysics;

  constructor(rt: GoolRuntime, physics: ObjectPhysics) {
    this.rt = rt;
    this.physics = physics;
    this.reset();
  }

  /** gool_frame_reset? (8002CA98): an empty list. */
  reset(): void {
    this.rt.ram.w32(S.next, S.buffer);
    this.rt.ram.w32(S.count, 0);
  }

  get count(): number {
    return this.rt.ram.r32(S.count);
  }

  /** The i-th entry's address. */
  entry(i: number): number {
    return this.rt.ram.r32(S.list + 4 * i);
  }

  /** The box at +8 of an entry (kind 0's world box; kind 1's local box). */
  box8(e: number): Box {
    const ram = this.rt.ram;
    return [0, 1, 2, 3, 4, 5].map((i) => ram.r32(e + 8 + 4 * i));
  }

  /** An entry's world-aligned box: +8 for kind 0, +0x2C for kind 1. */
  worldBox(e: number): Box {
    const ram = this.rt.ram;
    const at = (ram.r32(e) & 7) === 0 ? e + 8 : e + 0x2c;
    return [0, 1, 2, 3, 4, 5].map((i) => ram.r32(at + 4 * i));
  }

  /** FUN_8002CA1C: takes the last entry off the list. */
  pop(): void {
    const ram = this.rt.ram;
    const n = ram.r32(S.count);
    if (n === 0) return;
    const kind = ram.r32(ram.r32(S.list + 4 * (n - 1))) & 7;
    if (kind === 0) ram.w32(S.next, ram.r32(S.next) - 0x20);
    else if (kind === 1) ram.w32(S.next, ram.r32(S.next) - 0x44);
    ram.w32(S.count, n - 1);
  }

  /**
   * FUN_8002C324: adds the object's box `part` of its current animation frame (data +0x20; the frame's box count at
   * +0xC, 0x28-byte box records from +0x18: +0 kind, +4..+0xC offset, +0x10..+0x24 min and max, x.8). Part −1 is a
   * box of ±200 scale units around the position; −2 means part 0 when the animation is a model one (+0xE8 kind 1),
   * else the same as −1. Returns the entry, or 0 when the frame has no such box.
   */
  register(obj: number, part: number): number {
    const rt = this.rt;
    const ram = rt.ram;
    const r = (o: number) => ram.r32(obj + o);
    if (part === -2 && r(0xe8) && ram.u8at(r(0xe8)) === 1) part = 0;
    let frame = 0;
    let kind = 0;
    let rec = 0;
    if (part >= 0) {
      frame = ram.r32(r(8) + 0x20);
      if (ram.r32(frame + 0xc) >>> 0 <= part) return 0;
      rec = frame + 0x18 + part * 0x28;
      kind = ram.r32(rec) & 7;
    }
    if (ram.r32(S.count) > MAX - 1) this.pop();
    if (kind !== 1) kind = 0;
    const e = ram.r32(S.next);
    const n = ram.r32(S.count);
    ram.w32(S.list + 4 * n, e);
    ram.w32(S.next, e + (kind === 1 ? 0x44 : 0x20));
    ram.w32(S.count, n + 1);
    ram.w32(e + 4, obj);
    ram.w32(e, kind);
    const put = (at: number, v: number[]) => v.forEach((x, i) => ram.w32(e + at + 4 * i, x));
    const pos = [r(0x60), r(0x64), r(0x68)];
    const sx = Math.abs(r(0x78)), sy = r(0x7c), sz = r(0x80);
    if (!frame) {
      const ext = (s: number) => Math.imul(s, 200) >> 4;
      put(8, [pos[0] - ext(sx), pos[1] - ext(sy), pos[2] - ext(sz), pos[0] + ext(sx), pos[1] + ext(sy), pos[2] + ext(sz)]);
      return e;
    }
    if (kind === 1) {
      // FUN_800309A8: the box's centre through the object's matrix (data +0, 3x3 shorts), its half-extents through
      // the matrix's absolute values
      const local = [0, 1, 2, 3, 4, 5].map((i) => ram.r32(rec + 0x10 + 4 * i));
      put(8, local);
      put(0x20, pos);
      const m = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => ram.s16(r(8) + 2 * i));
      const c = [0, 1, 2].map((a) => {
        const v = (local[a] + local[a + 3]) >> 1;
        return (v < 0 ? v + 0xf : v) >> 4;
      });
      const mid = [0, 1, 2].map((i) => ((Math.imul(m[3 * i], c[0]) + Math.imul(m[3 * i + 1], c[1]) + Math.imul(m[3 * i + 2], c[2])) | 0) >> 12);
      const half = [0, 1, 2].map((a) => (local[a + 3] - local[a]) >> 2);
      // column j of the matrix scaled by the box's half-size on axis j, summed per row as absolute values
      const ext = [0, 1, 2].map((i) =>
        [0, 1, 2].reduce((s, j) => s + Math.abs(Math.imul(half[j], m[3 * i + j]) >> 12), 0),
      );
      const ctr = [0, 1, 2].map((a) => Math.imul(mid[a], 16) + pos[a]);
      put(0x2c, [ctr[0] - ext[0] * 2, ctr[1] - ext[1] * 2, ctr[2] - ext[2] * 2, ctr[0] + ext[0] * 2, ctr[1] + ext[1] * 2, ctr[2] + ext[2] * 2]);
      return e;
    }
    // kind 0: the offset turned with the object (transform_local_point 8001E8E4) unless it is unturned and unscaled
    const off = [ram.r32(rec + 4), ram.r32(rec + 8), ram.r32(rec + 0xc)];
    const p =
      r(0x70) === 0 && r(0x6c) === 0 && r(0x78) === 0x1000
        ? [pos[0] + off[0], pos[1] + off[1], pos[2] + off[2]]
        : this.physics.localPoint(off, pos, [r(0x6c), r(0x70), r(0x74)], [r(0x78), r(0x7c), r(0x80)]);
    const b = (o: number, s: number) => Math.imul(ram.r32(rec + o) >> 8, s) >> 4;
    const x0 = b(0x10, sx), y0 = b(0x14, sy), z0 = b(0x18, sz);
    const x1 = b(0x1c, sx), y1 = b(0x20, sy), z1 = b(0x24, sz);
    // the box turned to the nearest quarter of the yaw (as the game has it: at a half turn only z is mirrored)
    const yaw = r(0x70) & 0xfff;
    let box: number[];
    if ((yaw - 0x200) >>> 0 < 0xc01) {
      if (yaw < 0x600) box = [p[0] + z0, p[1] + y0, p[2] - x1, p[0] + z1, p[1] + y1, p[2] - x0];
      else if (yaw < 0xa00) box = [p[0] + x0, p[1] + y0, p[2] - z1, p[0] + x1, p[1] + y1, p[2] - z0];
      else box = [p[0] - z1, p[1] + y0, p[2] + x0, p[0] - z0, p[1] + y1, p[2] + x1];
    } else box = [p[0] + x0, p[1] + y0, p[2] + z0, p[0] + x1, p[1] + y1, p[2] + z1];
    // camera paths with 0x200 widen the boxes while the player has +0x100 & 0x20000000
    if (ram.r32(S.pathFlags) & 0x200 && ram.r32(ram.r32(S.player) + 0x100) & 0x20000000) {
      box[0] -= 41000;
      box[2] -= 41000;
      box[3] += 41000;
      box[5] += 41000;
    }
    put(8, box);
    return e;
  }

  /**
   * FUN_8001A710: objects a and b touch; each becomes the other's +0x58, unless a already touches a nearer object
   * (or b is one that only takes a: +0x100 & 0x800). With both boxes given, an object with an inset (+0x128) whose
   * shrunk box still overlaps the other gets +0xA8 |= 0x1000.
   */
  contact(a: number, aBox: Box | null, b: number, bBox: Box | null): void {
    const ram = this.rt.ram;
    const c = ram.r32(a + 0x58);
    if (c !== 0 && c !== b) {
      if (ram.r32(b + 0x100) & 0x800) {
        ram.w32(b + 0x58, a);
        return;
      }
      const d1 = this.distance(a + 0x60, c + 0x60);
      const d2 = this.distance(a + 0x60, b + 0x60);
      if (d1 <= d2 && !(ram.r32(c + 0x100) & 0x800)) return;
    }
    ram.w32(a + 0x58, b);
    ram.w32(b + 0x58, a);
    if (!aBox || !bBox) return;
    const shrink = (box: Box, d: number) => [box[0] + d, box[1], box[2] + d, box[3] - d, box[4], box[5] - d];
    const ia = ram.r32(a + 0x128);
    if (ia !== 0 && boxesOverlap(shrink(aBox, ia), bBox)) ram.w32(a + 0xa8, ram.r32(a + 0xa8) | 0x1000);
    const ib = ram.r32(b + 0x128);
    if (ib !== 0 && boxesOverlap(shrink(bBox, ib), aBox)) ram.w32(b + 0xa8, ram.r32(b + 0xa8) | 0x1000);
  }

  /** vec_distance_approx (80030FEC). */
  private distance(p: number, q: number): number {
    const ram = this.rt.ram;
    const d = (o: number) => Math.abs(ram.r32(p + o) - ram.r32(q + o)) | 0;
    const x = d(0), y = d(4), z = d(8);
    const q4 = (v: number) => (v < 0 ? v + 3 : v) >> 2;
    if (x >= y && x >= z) return x + q4(y + z);
    if (y >= x && y >= z) return y + q4(x + z);
    return z + q4(y + x);
  }

  /**
   * FUN_8002A8D0 for kind 0 boxes: the top (`top`) or bottom of entry `e` when it is under (over) query box `q` in x
   * and z, overlaps it in y (`vertical`), and lies between `lo` and `hi` (NONE = no limit). The x/z test is narrowed
   * by the box object's inset (+0x128) while the player stood on something last frame (player data +0x4C & 1).
   * Kind 1 boxes (their faces against the query's centre, FUN_80030680 / 80030498) are not ported: counted, NONE.
   */
  boxHeight(e: number, q: Box, top: boolean, vertical: boolean, lo: number, hi: number): number {
    const rt = this.rt;
    const ram = rt.ram;
    const kind = ram.r32(e) & 7;
    if (kind === 1) {
      rt.count("solid objects: turned box heights (FUN_8002A8D0 kind 1)");
      return NONE;
    }
    if (kind !== 0) return NONE;
    const b = this.box8(e);
    const player = ram.r32(S.player);
    const inset = ram.r32(ram.r32(player + 8) + 0x4c) & 1 ? ram.r32(ram.r32(e + 4) + 0x128) : 0;
    if (vertical && (b[4] < q[1] || q[4] < b[1])) return NONE;
    if (!top) {
      if (lo !== NONE && lo < b[1]) return NONE;
      if (hi !== NONE && b[1] < hi) return NONE;
    } else {
      if (lo !== NONE && b[4] < lo) return NONE;
      if (hi !== NONE && hi < b[4]) return NONE;
    }
    if (q[3] - inset < b[0] || b[3] < q[0] + inset || q[5] - inset < b[2] || b[5] < q[2] + inset) return NONE;
    return top ? b[4] : b[1];
  }

  /** The object's GOOL category (header item word 1: 0x300 enemies, 0x400 ...). */
  category(obj: number): number {
    const ram = this.rt.ram;
    return ram.r32(ram.r32(ram.r32(obj + 0xc) + 0x10) + 4);
  }

  /** The object's GOOL header word 0 (its kind). */
  headerKind(obj: number): number {
    const ram = this.rt.ram;
    return ram.r32(ram.r32(ram.r32(obj + 0xc) + 0x10));
  }
}
