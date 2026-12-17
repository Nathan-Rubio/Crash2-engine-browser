// Crash 2 objects for the 3D view: what each object the GOOL runtime queued for drawing (runtime.drawn, the objects
// gool_object_update hands to gool_object_render 8001ABF8) shows, read from its data block as the game's model draw
// record does (data +0..+0x10 the matrix gool_object_transform 8001AA80 built, +0x20 / +0x24 the frame and the next
// one, +0x28 the model), and its frame as a mesh in the world's vertex format (worldmesh.ts), so the world shader
// picks textures, animated textures and blend modes the same way.
//
// Drawn as the default render mode (1: 8003E360 / 8003F410) with the plain emitter (kind 0: 8003EBC4): vertex colours,
// the object's flash colour mixed in (DPCT by obj+0x26 toward obj+0x3A/3C/3E, not on polygons with command bit 24),
// one-sided polygons (bit 28) culled by their winding (bit 29 flips it, and so does a mirrored object, scale x < 0).
// Not ported yet: the other render modes and emitters (obj+0x121, +0x122; counted by test/objects.ts), the
// bounding-box screen test (80041D14), sprites and text (animation kinds 2, 4, 5).
import { entryName, type Nsf } from "./nsf.ts";
import type { Ram } from "./ram.ts";
import { commandTexture, decodeModelFrame, modelHeader, type DecodedFrame } from "./objmodel.ts";
import { reachableRecords, type Scenery } from "./scenery.ts";
import { TABLE_HEAD, WORLD_STRIDE, type WorldMesh } from "./worldmesh.ts";

/** aTexture bits the world shader reads only for models (uModel): bit 30 no flash colour, bit 31 one-sided. */
export const NO_FLASH = 0x40000000;
export const ONE_SIDED = 0x80000000;

/** One object to draw this frame. */
export interface ObjectDraw {
  obj: number;
  /** Cache key of the mesh: SVTX EID, frame item, next frame item, model EID. */
  key: string;
  model: Uint8Array[];
  frame: Uint8Array;
  next: Uint8Array | null;
  /** Column-major 4x4: world units (positions x.8 >> 8) from model units. */
  matrix: Float32Array;
  /** The flash colour (0-255 each) and how far vertex colours go toward it (obj+0x26 / 4096). */
  flash: [number, number, number, number];
  /** scale x < 0: the game swaps which winding is the front (gool_object_render sets bit 31 of the record word). */
  mirrored: boolean;
  /** Render mode (obj+0x121, else the zone default) and emitter kind (obj+0x122). */
  mode: number;
  kind: number;
}

/**
 * The model objects in `drawn` (runtime.drawn) as the draw records have them. Objects without a model frame this
 * frame (sprites, text, an entry not in the level) are left out.
 */
export function objectDraws(ram: Ram, nsf: Nsf, drawn: number[]): ObjectDraw[] {
  const out: ObjectDraw[] = [];
  for (const obj of drawn) {
    const anim = ram.r32(obj + 0xe8);
    if (!anim || ram.u8at(anim) !== 1) continue;
    const data = ram.r32(obj + 8);
    const frameAt = ram.r32(data + 0x20), nextAt = ram.r32(data + 0x24), modelAt = ram.r32(data + 0x28);
    // the animation's entry word holds the entry's NSD record once resolved (entry_ref_resolve 80014260)
    const ref = ram.r32(anim + 4);
    const svtxAt = ref && !(ref & 1) ? ram.r32(ref) : 0;
    if (!frameAt || modelAt >= -0xff || !svtxAt || svtxAt & 1) continue;
    const svtx = nsf.entries.get(ram.r32(svtxAt + 4) >>> 0);
    const model = nsf.entries.get(ram.r32(modelAt + 4) >>> 0);
    if (!svtx || !model || model.type !== 2) continue;
    const index = (at: number) => {
      for (let i = 0; i < svtx.items.length; i++) if (ram.r32(svtxAt + 0x10 + 4 * i) === at) return i;
      return -1;
    };
    const fi = index(frameAt), ni = nextAt === frameAt ? fi : index(nextAt);
    if (fi < 0 || ni < 0) continue;
    // the matrix (GTE layout) and the translation (80043110: position >> 8)
    const w = (o: number) => ram.r32(data + o);
    const lo = (v: number) => (v << 16) >> 16, hi = (v: number) => v >> 16;
    const m = [
      [lo(w(0)), hi(w(0)), lo(w(4))],
      [hi(w(4)), lo(w(8)), hi(w(8))],
      [lo(w(12)), hi(w(12)), lo(w(16))],
    ];
    const matrix = new Float32Array(16);
    for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) matrix[col * 4 + row] = m[row][col] / 4096;
    matrix.set([ram.r32(obj + 0x60) >> 8, ram.r32(obj + 0x64) >> 8, ram.r32(obj + 0x68) >> 8, 1], 12);
    const amount = ram.s16(obj + 0x26);
    const flash: [number, number, number, number] = [ram.u8at(obj + 0x3a), ram.u8at(obj + 0x3c), ram.u8at(obj + 0x3e), amount / 4096];
    const mode = ram.u8at(obj + 0x121) || ram.r32(0x80062acc | 0);
    out.push({
      obj,
      key: `${entryName(svtx.eid)}:${fi}:${ni}:${entryName(model.eid)}`,
      model: model.items,
      frame: svtx.items[fi],
      next: ni === fi ? null : svtx.items[ni],
      matrix,
      flash,
      mirrored: ram.r32(obj + 0x78) < 0,
      mode,
      kind: ram.u8at(obj + 0x122),
    });
  }
  return out;
}

/** A frame's triangles in the world's vertex format, with its own table (animation words and texture records). */
export function buildModelMesh(model: Uint8Array[], decoded: DecodedFrame, layers: Map<number, number>): WorldMesh {
  const header = modelHeader(model[0]);
  const texItem = model[3] ?? new Uint8Array(0);
  const records = Math.min(header.textureCount, Math.floor(texItem.length / 12));
  const textures = new Uint16Array(records * 6);
  for (let i = 0; i < records * 6; i++) textures[i] = texItem[2 * i] | (texItem[2 * i + 1] << 8);
  const animItem = model[4] ?? new Uint8Array(0);
  const animations = Uint32Array.from({ length: animItem.length >> 2 }, (_, i) =>
    (animItem[4 * i] | (animItem[4 * i + 1] << 8) | (animItem[4 * i + 2] << 16) | (animItem[4 * i + 3] << 24)) >>> 0);

  const words: number[] = [animations.length, records];
  let missingPages = 0;
  for (let k = 0; k < 8; k++) {
    const layer = k < header.texturePages.length ? layers.get(header.texturePages[k]) : undefined;
    if (k < header.texturePages.length && layer === undefined) missingPages++;
    words.push(layer === undefined ? 0 : layer + 1);
  }
  for (const w of animations) words.push(w);
  for (let r = 0; r < records; r++) {
    const t = textures.subarray(6 * r, 6 * r + 6);
    words.push(t[0] | (t[1] << 16), t[2] | (t[3] << 16), t[4] | (t[5] << 16));
  }

  // group by the blend modes a texture word can show (as buildWorldMesh): 0-2 semi-transparent, 3 opaque, 4 mixed
  const lookup = { textures, animations } as unknown as Scenery;
  const modes = new Map<number, number>();
  const groupOf = (texture: number): number => {
    let g = modes.get(texture);
    if (g === undefined) {
      const set = new Set(reachableRecords(lookup, texture).filter((r) => r >= 0).map((r) => (textures[6 * r + 3] >> 5) & 3));
      g = set.size === 0 ? 3 : set.size === 1 ? [...set][0] : 4;
      modes.set(texture, g);
    }
    return g;
  };
  let skipped = 0;
  const buckets: number[][] = [[], [], [], [], []];
  decoded.triangles.forEach((t, i) => {
    const texture = commandTexture(t.command);
    if (texture && reachableRecords(lookup, texture).includes(-2)) {
      skipped++;
      return;
    }
    buckets[groupOf(texture)].push(i);
  });

  const count = buckets.reduce((n, b) => n + b.length * 3, 0);
  const data = new ArrayBuffer(count * WORLD_STRIDE);
  const out = new DataView(data);
  const groups: [number, number][] = [];
  let v = 0;
  for (const bucket of buckets) {
    groups.push([v, bucket.length * 3]);
    for (const i of bucket) {
      const t = decoded.triangles[i];
      const texture = commandTexture(t.command);
      const flags = (t.command & 0x01000000 ? NO_FLASH : 0) | (t.command & 0x10000000 ? ONE_SIDED : 0);
      // bit 29 swaps the winding; the side the emitter keeps (NCLIP) then comes out clockwise in GL (worldview.ts)
      const order = t.command & 0x20000000 ? [0, 2, 1] : [0, 1, 2];
      for (const corner of order) {
        const o = v++ * WORLD_STRIDE;
        for (let a = 0; a < 3; a++) {
          out.setFloat32(o + 4 * a, t.positions[3 * corner + a], true);
          out.setFloat32(o + 16 + 4 * a, t.positions[3 * corner + a], true);
        }
        const c = t.colors[corner];
        out.setUint8(o + 12, c & 0xff);
        out.setUint8(o + 13, (c >>> 8) & 0xff);
        out.setUint8(o + 14, (c >>> 16) & 0xff);
        out.setUint8(o + 15, 255);
        out.setUint32(o + 28, ((texture & 0xfff) | (corner << 12) | flags) >>> 0, true);
      }
    }
  }
  const table = new Uint32Array(Math.max(1, Math.ceil(words.length / 1024)) * 1024);
  table.set(words);
  return { data, groups, table, polygons: count / 3, skipped, missingPages };
}

/** A frame decoded and built, for the view's mesh cache. */
export function objectMesh(d: ObjectDraw, layers: Map<number, number>): WorldMesh {
  return buildModelMesh(d.model, decodeModelFrame(d.model, d.frame, d.next), layers);
}
