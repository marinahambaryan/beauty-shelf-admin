import "server-only";
import sharp from "sharp";
import { Document, NodeIO, type Primitive } from "@gltf-transform/core";
import { loadSculta } from "sculta-3d";
import { type ModelPlan, type ModelSettings, type Outline, type Part, planModel, slicePoints } from "@/lib/model-shape";

/**
 * Builds a product's 3D model from its cut-out front photo (D99):
 *   1. the photo's outline, straightened, gives its width on every row (readPhoto);
 *   2. lib/model-shape.ts turns that into parts at real size;
 *   3. Sculta (sculta-3d, GPL-3.0, run here as a tool) builds them as closed solids and gives
 *      their volume;
 *   4. the photo is laid on the front, and each height's own edge colour on the back.
 * Out comes a .glb (metres, Y up) that the app and the admin show as it is.
 */

const ALPHA = 128;

export type PhotoOutline = {
  outline: Outline;
  /** The photo straightened and cropped to the product, RGBA. */
  rgba: Buffer;
  width: number;
  height: number;
};

/** Reads the outline of a cut-out photo (transparent around the product). */
export async function readPhoto(bytes: ArrayBuffer | Buffer): Promise<PhotoOutline> {
  const { data, info } = await sharp(Buffer.from(bytes as ArrayBuffer)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const left: number[] = [], right: number[] = [];
  for (let y = 0; y < H; y++) {
    let l = -1, r = -1;
    for (let x = 0; x < W; x++) if (data[(y * W + x) * 4 + 3] >= ALPHA) { if (l < 0) l = x; r = x; }
    left.push(l); right.push(r);
  }
  const rows = left.map((l, y) => (l >= 0 && right[y] - l >= 2 ? y : -1)).filter((y) => y >= 0);
  if (rows.length < 20) throw new Error("no_outline");
  const y0 = rows[0], y1 = rows[rows.length - 1];
  // Straighten a slightly tilted photo: move each row so its middle (smoothed) sits in the centre.
  const centres: number[] = [];
  for (let y = y0; y <= y1; y++) centres.push(left[y] >= 0 ? (left[y] + right[y]) / 2 : NaN);
  const med = centres.map((_, i) => {
    const w = centres.slice(Math.max(0, i - 6), i + 7).filter((c) => !Number.isNaN(c)).sort((p, q) => p - q);
    return w.length ? w[Math.floor(w.length / 2)] : W / 2;
  });
  let maxHalf = 0;
  for (let y = y0; y <= y1; y++) if (left[y] >= 0) maxHalf = Math.max(maxHalf, (right[y] - left[y] + 1) / 2);
  const outW = Math.ceil(maxHalf * 2) + 8, outH = y1 - y0 + 1;
  const out = Buffer.alloc(outW * outH * 4);
  const half: number[] = [];
  for (let i = 0; i < outH; i++) {
    const y = y0 + i;
    const shift = Math.round(outW / 2 - med[i]);
    for (let x = 0; x < W; x++) {
      const tx = x + shift;
      if (tx < 0 || tx >= outW) continue;
      data.copy(out, (i * outW + tx) * 4, (y * W + x) * 4, (y * W + x) * 4 + 4);
    }
    half.push(left[y] >= 0 ? (right[y] - left[y] + 1) / 2 : 0);
  }
  // Rows inside the product with nothing opaque (a gap in the cut-out) take their neighbours' width.
  for (let i = 0; i < half.length; i++) if (!half[i]) half[i] = half[i - 1] ?? half.find((h) => h) ?? 1;
  return { outline: { width: outW, height: outH, half }, rgba: out, width: outW, height: outH };
}

/** Sculta-Pipe for the parts: closed solids in mm, z up. */
function script(plan: ModelPlan) {
  const n = (x: number) => (Math.round(x * 100) / 100).toString();
  const lines = ['units("mm")'];
  for (const p of plan.parts) {
    const mat = `mat("${p.name}", color=(0.97, 0.97, 0.96), roughness=0.45)`;
    if (p.kind === "cylinder") {
      lines.push(`${p.name} = cyl(${n(p.r)}, ${n(p.h)}, segs=64, z0=${n(p.z0)}) | bevel(bottom_rim, ${n(Math.min(2, p.r * 0.15, p.h * 0.2))}, segs=3) | ${mat}`);
    } else if (p.kind === "box") {
      lines.push(`${p.name} = box(${n(p.w)}, ${n(p.d)}, ${n(p.h)}, z0=${n(p.z0)}) | bevel(vertical, ${n(Math.min(0.8, p.d * 0.3))}, segs=2) | ${mat}`);
    } else {
      const secs = p.slices.map((s) => `(${n(s.z)}, [${slicePoints(p.kind, s.a, s.b).map(([x, y]) => `(${n(x)}, ${n(y)})`).join(", ")}])`);
      lines.push(`${p.name} = loft([${secs.join(", ")}], segs=48) | ${mat}`);
    }
  }
  return lines.join("\n");
}

/** Each height's colour at the product's edges: the back's colour, where there's no back photo. */
function edgeColours(photo: PhotoOutline) {
  const { rgba, width: W, height: H } = photo;
  const cols: [number, number, number][] = [];
  for (let y = 0; y < H; y++) {
    // The row's main colour: a light-ish pixel (70th percentile), so dark writing and edge shade don't count.
    const px: [number, number, number, number][] = [];
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      if (rgba[o + 3] >= 250) px.push([rgba[o], rgba[o + 1], rgba[o + 2], rgba[o] * 0.3 + rgba[o + 1] * 0.59 + rgba[o + 2] * 0.11]);
    }
    px.sort((p, q) => p[3] - q[3]);
    const c = px[Math.floor(px.length * 0.7)];
    cols.push(c ? [c[0], c[1], c[2]] : [NaN, NaN, NaN]);
  }
  // Fill rows with nothing to read, then soften.
  let last: [number, number, number] = cols.find((c) => !Number.isNaN(c[0])) ?? [246, 246, 244];
  for (const c of cols) { if (Number.isNaN(c[0])) c.splice(0, 3, ...last); else last = c; }
  // A wide median: a thin coloured band on the label doesn't run round the back, a cap or pump does.
  const r = Math.max(4, Math.round(H * 0.08));
  return cols.map((_, i) => {
    const near = cols.slice(Math.max(0, i - r), i + r + 1);
    return [0, 1, 2].map((c) => median(near.map((v) => v[c]))) as [number, number, number];
  });
}

const median = (xs: number[]) => { const s = [...xs].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };

const BACK = 8;

/** The label picture: the photo on its edge colours, with a strip of those colours for the back. */
async function labelImage(photo: PhotoOutline, flipped: boolean) {
  const { rgba, width: W, height: H } = photo;
  const cols = edgeColours(photo);
  const AW = W + BACK;
  const out = Buffer.alloc(AW * H * 3);
  for (let y = 0; y < H; y++) {
    const ty = flipped ? H - 1 - y : y;
    const [cr, cg, cb] = cols[y];
    // Inside the outline the photo's own colour counts even where the cut-out left it see-through.
    let l = -1, rr = -1;
    for (let x = 0; x < W; x++) if (rgba[(y * W + x) * 4 + 3] >= ALPHA) { if (l < 0) l = x; rr = x; }
    // Holes the cut-out left inside the product take the colour of the nearest solid pixels beside them.
    const solid = (x: number) => rgba[(y * W + x) * 4 + 3] > 12;
    let lastSolid = -1;
    const nextSolid: number[] = new Array(W).fill(-1);
    for (let x = W - 1, n = -1; x >= 0; x--) { if (solid(x)) n = x; nextSolid[x] = n; }
    for (let x = 0; x < AW; x++) {
      let r = cr, g = cg, b = cb;
      if (x < W) {
        const o = (y * W + x) * 4;
        if (x > l && x < rr) {
          if (solid(x)) { lastSolid = x; r = rgba[o]; g = rgba[o + 1]; b = rgba[o + 2]; }
          else {
            const near = [lastSolid, nextSolid[x]].filter((n) => n >= 0).map((n) => (y * W + n) * 4);
            if (near.length) {
              r = near.reduce((s, n) => s + rgba[n], 0) / near.length;
              g = near.reduce((s, n) => s + rgba[n + 1], 0) / near.length;
              b = near.reduce((s, n) => s + rgba[n + 2], 0) / near.length;
            }
          }
        } else {
          const a = rgba[o + 3] / 255;
          r = rgba[o] * a + cr * (1 - a); g = rgba[o + 1] * a + cg * (1 - a); b = rgba[o + 2] * a + cb * (1 - a);
        }
      }
      const t = (ty * AW + x) * 3;
      out[t] = r; out[t + 1] = g; out[t + 2] = b;
    }
  }
  // Small photos are doubled so the label isn't blocky up close.
  const k = H < 700 ? 2 : 1;
  const jpeg = await sharp(out, { raw: { width: AW, height: H, channels: 3 } })
    .resize(AW * k, H * k, { kernel: "lanczos3" })
    .jpeg({ quality: 88 })
    .toBuffer();
  return { jpeg, atlasWidth: AW };
}

/** Lays the label on the model: the front from the photo, the sides and back in the edge colours. */
async function paint(glb: Uint8Array, photo: PhotoOutline, plan: ModelPlan) {
  const io = new NodeIO();
  const doc: Document = await io.readBinary(glb);
  const { jpeg, atlasWidth } = await labelImage(photo, plan.flipped);
  const texture = doc.createTexture("label").setImage(new Uint8Array(jpeg)).setMimeType("image/jpeg");
  const material = doc.createMaterial("product").setBaseColorTexture(texture).setRoughnessFactor(0.45).setMetallicFactor(0);
  const buffer = doc.getRoot().listBuffers()[0];
  const mPerPx = plan.scale / 1000;
  const W = photo.width, H = photo.height;
  const uFront = (x: number) => (x / mPerPx + W / 2) / atlasWidth;
  const v = (y: number) => Math.min(1, Math.max(0, 1 - y / mPerPx / H));
  const uBack = (W + BACK / 2) / atlasWidth;

  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives() as Primitive[]) {
      const pos = prim.getAttribute("POSITION")!.getArray()!;
      const nrm = prim.getAttribute("NORMAL")?.getArray();
      const idx = prim.getIndices()?.getArray() ?? Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
      // Each corner is shared by the triangles on its side: one copy on the front (photo), one on the back.
      const P: number[] = [], N: number[] = [], UV: number[] = [], I: number[] = [];
      const seen = new Map<number, number>();
      for (let t = 0; t < idx.length; t += 3) {
        const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
        const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
        const wx = pos[c * 3] - pos[a * 3], wy = pos[c * 3 + 1] - pos[a * 3 + 1], wz = pos[c * 3 + 2] - pos[a * 3 + 2];
        const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
        const len = Math.hypot(nx, ny, nz) || 1;
        const front = nz / len > 0.12;
        for (const i of [a, b, c]) {
          const key = i * 2 + (front ? 1 : 0);
          let at = seen.get(key);
          if (at === undefined) {
            at = P.length / 3;
            seen.set(key, at);
            P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
            if (nrm) N.push(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]);
            else N.push(nx / len, ny / len, nz / len);
            UV.push(front ? uFront(pos[i * 3]) : uBack, v(pos[i * 3 + 1]));
          }
          I.push(at);
        }
      }
      const old = [prim.getAttribute("POSITION"), prim.getAttribute("NORMAL"), prim.getIndices()];
      const oldMat = prim.getMaterial();
      prim.setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(I)).setBuffer(buffer))
        .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(P)).setBuffer(buffer))
        .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array(N)).setBuffer(buffer))
        .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(new Float32Array(UV)).setBuffer(buffer))
        .setMaterial(material);
      for (const o of old) if (o && o.listParents().length <= 1) o.dispose();
      if (oldMat && oldMat.listParents().length <= 1) oldMat.dispose();
    }
  }
  return io.writeBinary(doc);
}

export type BuiltModel = {
  glb: Uint8Array;
  plan: ModelPlan;
  /** Sculta's own measure of what the body holds (a tube) or of the whole shape, in ml. */
  volumeMl: number;
  closed: boolean;
  triangles: number;
};

/** Builds the model. Throws if Sculta refuses the shape or it isn't closed. */
export async function buildModel(photo: PhotoOutline, settings: ModelSettings): Promise<BuiltModel> {
  const plan = planModel(photo.outline, settings);
  const engine = await loadSculta();
  const session = engine.createSession();
  try {
    session.setUnit("mm");
    const seen = session.eval(script(plan), { strict: true });
    if (!/^OK/.test(seen.text ?? "")) throw new Error(`sculta: ${(seen.text ?? "").slice(0, 300)}`);
    const parts = plan.parts.map((p: Part) => session.invariants(p.name));
    const closed = parts.every((iv) => iv.watertight && iv.non_manifold_edges === 0);
    if (!closed) throw new Error("not_closed");
    const body = plan.parts.findIndex((p) => p.name === "body");
    const volumeMl = (plan.holdsMl !== null ? parts[body].volume : parts.reduce((s, iv) => s + iv.volume, 0)) / 1000;
    const triangles = parts.reduce((s, iv) => s + iv.tris, 0);
    const raw = session.exportSceneBytes("glb");
    const glb = await paint(raw, photo, plan);
    return { glb, plan, volumeMl, closed, triangles };
  } finally {
    session.free();
  }
}

/** Reads the outline of a product's catalogue photo (a cut-out in our public bucket). */
export async function photoFrom(url: string) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("photo_unreachable");
  return readPhoto(await res.arrayBuffer());
}
