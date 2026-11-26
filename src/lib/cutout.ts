import "server-only";
import sharp from "sharp";
import type { Adjust } from "@/lib/adjust";
import { removeBackground } from "@/lib/segment";

/**
 * Catalogue photos stand on the app's glass shelf, so they need a transparent background and
 * the product's base at the bottom edge. In order of preference:
 *  1. a photo that is already transparent (a prepared packshot) is kept as it is;
 *  2. otherwise a segmentation model finds the product (lib/segment.ts), on a plain background
 *     or someone's bathroom counter alike, and leaves shadows behind;
 *  3. if the model can't run, a packshot on one plain colour is flooded in from the edges.
 * Then it's trimmed to the product, with a little air at the sides and top and none below, so
 * it stands on the glass, and saved as a transparent WebP at most 900 px tall (D16).
 */

/** How far (0–441, RGB distance) a pixel may be from the background colour and still be background. */
const TOLERANCE = 40;
/** Share of edge pixels that must be close to one colour for the background to count as plain. */
const PLAIN_EDGES = 0.9;
/** Tallest stored image, as for the catalogue packshots (D16). */
const MAX_HEIGHT = 900;

export type Prepared = {
  body: Buffer;
  type: "image/webp";
  cutOut: boolean;
  method: "clear" | "plain" | "model" | "none";
  /** Degrees the product was turned to stand upright (0 when it already did). */
  straightened: number;
  /** How tall the product itself is in the photo, in pixels: small means blurry on the shelf. */
  productHeight: number;
};

/** The photo as sent, turned upright from its camera data, then by the admin, then cropped. */
async function adjusted(input: ArrayBuffer | Buffer, adjust?: Adjust) {
  let buffer = await sharp(Buffer.from(input as ArrayBuffer)).rotate().toBuffer();
  if (adjust?.turn) buffer = await sharp(buffer).rotate(adjust.turn).toBuffer();
  if (adjust?.crop) {
    const { width = 0, height = 0 } = await sharp(buffer).metadata();
    const left = Math.round(adjust.crop.x * width);
    const top = Math.round(adjust.crop.y * height);
    const box = {
      left,
      top,
      width: Math.max(1, Math.min(width - left, Math.round(adjust.crop.w * width))),
      height: Math.max(1, Math.min(height - top, Math.round(adjust.crop.h * height))),
    };
    buffer = await sharp(buffer).extract(box).toBuffer();
  }
  return buffer;
}

/** The turned photo, before any crop or cut-out, small enough to crop on and compare with. */
export async function originalPreview(input: ArrayBuffer | Buffer, turn: Adjust["turn"]) {
  const { data, info } = await sharp(await adjusted(input, { turn, crop: null }))
    .resize({ width: 1000, height: 1000, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  return { body: data, width: info.width, height: info.height };
}

export async function prepareCatalogImage(input: ArrayBuffer | Buffer, adjust?: Adjust): Promise<Prepared> {
  const { data, info } = await sharp(await adjusted(input, adjust))
    .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const px = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);

  const edges = edgeIndexes(width, height);
  let method: Prepared["method"] = "none";
  if (edges.filter((i) => px[i * 4 + 3] < 16).length / edges.length > 0.5) method = "clear";
  // The model first, even on a plain background: flooding the background colour also takes a
  // white lid on white and keeps grey shadows. Flooding is the fallback when it can't run.
  else if (await removeBackground(px, width, height)) method = "model";
  else if (removePlainBackground(px, width, height, edges)) method = "plain";
  const cutOut = method !== "none";

  let image = sharp(Buffer.from(px.buffer, px.byteOffset, px.byteLength), { raw: { width, height, channels: 4 } });
  let straightened = 0;
  let productHeight = height;
  if (cutOut) {
    // A photo taken at a slight angle: stand the product upright. Prepared packshots are left alone.
    let rgba = { px, width, height };
    const tilt = method === "clear" ? 0 : tiltOf(px, width, height);
    if (Math.abs(tilt) >= 0.5 && Math.abs(tilt) <= 12) {
      const { data: r, info: ri } = await image
        .rotate(-tilt, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .raw()
        .toBuffer({ resolveWithObject: true });
      rgba = { px: new Uint8ClampedArray(r.buffer, r.byteOffset, r.byteLength), width: ri.width, height: ri.height };
      straightened = Math.round(Math.abs(tilt) * 10) / 10;
    }
    // Trim to the product, from the alpha channel (sharp's trim also looks at colour). Air at
    // the sides and top; none below, so its base meets the glass.
    const box = visibleBox(rgba.px, rgba.width, rgba.height);
    if (!box) throw new Error("nothing left after cutting out");
    productHeight = box.height;
    const pad = Math.round(Math.max(box.width, box.height) * 0.02);
    const trimmed = await sharp(Buffer.from(rgba.px.buffer, rgba.px.byteOffset, rgba.px.byteLength), {
      raw: { width: rgba.width, height: rgba.height, channels: 4 },
    })
      .extract(box)
      .png()
      .toBuffer();
    image = sharp(trimmed).extend({ top: pad, bottom: 0, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } });
  }
  const body = await sharp(await image.png().toBuffer())
    .resize({ height: MAX_HEIGHT, width: MAX_HEIGHT, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 88, alphaQuality: 100 })
    .toBuffer();
  return { body, type: "image/webp", cutOut, method, straightened, productHeight };
}

/**
 * How far a tall product leans from upright, in degrees, from the shape of what's visible:
 * the angle of its long axis. 0 for round or squat things, whose axis means nothing.
 */
function tiltOf(px: Uint8ClampedArray, width: number, height: number) {
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (px[(y * width + x) * 4 + 3] > 128) {
        n++;
        sx += x;
        sy += y;
      }
    }
  }
  if (n < 100) return 0;
  const cx = sx / n;
  const cy = sy / n;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (px[(y * width + x) * 4 + 3] > 128) {
        const dx = x - cx;
        const dy = y - cy;
        xx += dx * dx;
        xy += dx * dy;
        yy += dy * dy;
      }
    }
  }
  if (yy < xx * 1.3) return 0;
  const theta = (0.5 * Math.atan2(2 * xy, xx - yy) * 180) / Math.PI;
  return theta > 0 ? theta - 90 : theta + 90;
}

/** The smallest box holding every pixel that is more than faintly visible. */
function visibleBox(px: Uint8ClampedArray, width: number, height: number) {
  let top = height;
  let bottom = -1;
  let left = width;
  let right = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (px[(y * width + x) * 4 + 3] > 8) {
        if (y < top) top = y;
        if (y > bottom) bottom = y;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
  }
  if (bottom < 0) return null;
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

function edgeIndexes(width: number, height: number) {
  const out: number[] = [];
  for (let x = 0; x < width; x++) out.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) out.push(y * width, y * width + width - 1);
  return out;
}

const distance = (px: Uint8ClampedArray, i: number, c: readonly [number, number, number]) => {
  const r = px[i * 4] - c[0];
  const g = px[i * 4 + 1] - c[1];
  const b = px[i * 4 + 2] - c[2];
  return Math.sqrt(r * r + g * g + b * b);
};

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};

/** Makes the plain background transparent, in place. False when the background isn't plain. */
export function removePlainBackground(px: Uint8ClampedArray, width: number, height: number, edges = edgeIndexes(width, height)) {
  const bg = [0, 1, 2].map((c) => median(edges.map((i) => px[i * 4 + c]))) as [number, number, number];
  const plain = edges.filter((i) => distance(px, i, bg) <= TOLERANCE).length / edges.length;
  if (plain < PLAIN_EDGES) return false;

  // Flood from every edge pixel that looks like the background, through pixels that do too.
  const isBg = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  for (const i of edges) {
    if (!isBg[i] && distance(px, i, bg) <= TOLERANCE) {
      isBg[i] = 1;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % width;
    const neighbours = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width];
    for (const n of neighbours) {
      if (n < 0 || n >= width * height || isBg[n]) continue;
      if (distance(px, n, bg) <= TOLERANCE) {
        isBg[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  for (let i = 0; i < width * height; i++) {
    if (isBg[i]) {
      px[i * 4 + 3] = 0;
      continue;
    }
    // Soften the outline: a product pixel next to the background that is still close to it
    // (anti-aliasing, a soft shadow) becomes partly see-through instead of a pale fringe.
    const x = i % width;
    const touches =
      (x > 0 && isBg[i - 1]) || (x < width - 1 && isBg[i + 1]) || (i >= width && isBg[i - width]) || (i + width < width * height && isBg[i + width]);
    if (touches) {
      const d = distance(px, i, bg);
      if (d < TOLERANCE * 2) px[i * 4 + 3] = Math.round(Math.min(px[i * 4 + 3], ((d - TOLERANCE) / TOLERANCE) * 255 + 64));
    }
  }
  return true;
}
