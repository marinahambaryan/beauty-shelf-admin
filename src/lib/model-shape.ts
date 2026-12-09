/**
 * The shape of a product's 3D model (D99), worked out from the outline of its front photo.
 * Shared by the admin page (a quick draft to look at while choosing) and the server, which
 * hands the same parts to Sculta to build the real model. Lengths are millimetres; z is up.
 */

export type ModelShape = "tube" | "round" | "flat";

export const SHAPES: { value: ModelShape; label: string; line: string }[] = [
  { value: "tube", label: "Tube", line: "Round at the cap, flattening to a crimped seal at the top." },
  { value: "round", label: "Round", line: "Round all the way up: bottles, jars, pumps and droppers." },
  { value: "flat", label: "Flat-sided", line: "Square or oblong when seen from above: compacts, flat bottles, boxes." },
];

/** The photo's outline: half its width on each row, top row first, in pixels. */
export type Outline = { width: number; height: number; half: number[] };

export type ModelSettings = {
  shape: ModelShape;
  /** The widest point, in mm: the seal of a tube. */
  widthMm: number;
  /** How full the product is from front to back, around 1. */
  thickness: number;
};

/** One slice across the product: half its width (a) and half its depth (b) at height z. */
export type Slice = { z: number; a: number; b: number };

export type Part =
  | { name: string; kind: "oval" | "rounded-box"; slices: Slice[] }
  | { name: string; kind: "cylinder"; r: number; z0: number; h: number }
  | { name: string; kind: "box"; w: number; d: number; z0: number; h: number };

export type ModelPlan = {
  parts: Part[];
  heightMm: number;
  widthMm: number;
  /** Millimetres per pixel of the photo. */
  scale: number;
  /** The photo stands upside down: a tube photographed seal down. */
  flipped: boolean;
  /** What the product holds (a tube's body), when that means something. */
  holdsMl: number | null;
  /** The whole shape's volume. */
  wholeMl: number;
};

export const DEFAULT_THICKNESS = 1;
const MIN = 0.4;

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((p, q) => p - q);
  return s[Math.floor(s.length / 2)];
};

function smooth(xs: number[], radius: number) {
  return xs.map((_, i) => {
    let s = 0, n = 0;
    for (let k = -radius; k <= radius; k++) {
      const x = xs[i + k];
      if (x !== undefined) { s += x; n++; }
    }
    return s / n;
  });
}

/** Rows from the bottom up, and whether the photo had to be turned upside down. */
function standing(outline: Outline, shape: ModelShape) {
  const rows = outline.half;
  const band = Math.max(2, Math.round(rows.length * 0.08));
  // A tube stands on its cap: the crimped seal, its widest end, goes on top.
  const flipped = shape === "tube" && Math.max(...rows.slice(-band)) > Math.max(...rows.slice(0, band));
  return { up: flipped ? [...rows] : [...rows].reverse(), flipped };
}

/** Rows at the bottom that belong to a tube's cap: about as wide as the bottom row. */
function capRows(up: number[]) {
  const n = up.length;
  const capW = median(up.slice(0, Math.max(3, Math.round(n * 0.05))));
  let i = 0;
  while (i < n && Math.abs(up[i] - capW) <= capW * 0.06) i++;
  return Math.min(Math.round(n * 0.25), Math.max(Math.round(n * 0.06), i));
}

function sample(up: number[], from: number, to: number, count: number) {
  const out: number[] = [];
  const step = Math.max(1, (to - from) / count);
  for (let r = from; r < to; r += step) out.push(Math.round(r));
  if (out[out.length - 1] !== to) out.push(to);
  return out;
}

function sliceArea(kind: "oval" | "rounded-box", a: number, b: number) {
  if (kind === "oval") return Math.PI * a * b;
  const r = Math.min(a, b) * 0.35;
  return 4 * a * b - (4 - Math.PI) * r * r;
}

function partVolume(p: Part) {
  if (p.kind === "cylinder") return Math.PI * p.r * p.r * p.h;
  if (p.kind === "box") return p.w * p.d * p.h;
  let v = 0;
  for (let i = 1; i < p.slices.length; i++) {
    const s = p.slices[i - 1], t = p.slices[i];
    v += ((sliceArea(p.kind, s.a, s.b) + sliceArea(p.kind, t.a, t.b)) / 2) * (t.z - s.z);
  }
  return v;
}

export function planModel(outline: Outline, settings: ModelSettings): ModelPlan {
  const { up: raw, flipped } = standing(outline, settings.shape);
  const up = smooth(raw, 2);
  const n = up.length;
  const widest = Math.max(...up, 1);
  const scale = settings.widthMm / (2 * widest);
  const heightMm = n * scale;
  const z = (row: number) => row * scale;
  const thick = Math.max(0.3, Math.min(2, settings.thickness || DEFAULT_THICKNESS));
  const parts: Part[] = [];
  let holds: number | null = null;

  if (settings.shape === "tube") {
    const cap = capRows(up);
    const seal = Math.max(2, Math.round(n * 0.035));
    const top = n - 1 - seal;
    const capR = median(up.slice(0, cap)) * scale;
    parts.push({ name: "cap", kind: "cylinder", r: Math.max(MIN, capR), z0: 0, h: z(cap) });
    const rows = sample(up, cap, top, 60);
    const z0 = z(rows[0]), z1 = z(rows[rows.length - 1]);
    const slices = rows.map((r, i) => {
      const a = Math.max(MIN, up[r] * scale);
      const t = (z(r) - z0) / (z1 - z0 || 1);
      const b = Math.max(1.4, a * 0.92 * Math.pow(1 - t, 0.85) * thick + 1.4 * t);
      return { z: i === 0 ? z0 - 1 : z(r), a, b };
    });
    const body = { name: "body", kind: "oval" as const, slices };
    parts.push(body);
    const sealW = 2 * (Math.max(up[top], ...up.slice(top)) * scale + 0.2);
    parts.push({ name: "seal", kind: "box", w: sealW, d: 2.4, z0: z1 - 0.5, h: heightMm - z1 + 0.5 });
    holds = partVolume(body) / 1000;
  } else {
    const kind = settings.shape === "round" ? "oval" : "rounded-box";
    const depth = settings.shape === "round" ? 1 : 0.6 * thick;
    const slices = sample(up, 0, n - 1, 80).map((r) => {
      const a = Math.max(MIN, up[r] * scale);
      return { z: z(r), a, b: Math.max(MIN, a * depth) };
    });
    // Close the ends flat at the very bottom and top.
    slices[0] = { ...slices[0], z: 0 };
    slices[slices.length - 1] = { ...slices[slices.length - 1], z: heightMm };
    parts.push({ name: "body", kind, slices } as Part);
  }

  const whole = parts.reduce((s, p) => s + partVolume(p), 0) / 1000;
  return { parts, heightMm, widthMm: settings.widthMm, scale, flipped, holdsMl: holds, wholeMl: whole };
}

/** The thickness at which a tube holds `ml`. */
export function thicknessFor(outline: Outline, settings: ModelSettings, ml: number) {
  let lo = 0.3, hi = 2;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const held = planModel(outline, { ...settings, thickness: mid }).holdsMl ?? 0;
    if (held > ml) hi = mid; else lo = mid;
  }
  return Math.round(((lo + hi) / 2) * 100) / 100;
}

/** The size on its label in ml ("50 ml", "1.7 fl oz"), if it has one. */
export function labelMl(text: string | null | undefined) {
  if (!text) return null;
  const ml = text.match(/(\d+(?:[.,]\d+)?)\s*ml\b/i);
  if (ml) return Number(ml[1].replace(",", "."));
  const oz = text.match(/(\d+(?:[.,]\d+)?)\s*(?:fl\.?\s*)?oz\b/i);
  if (oz) return Math.round(Number(oz[1].replace(",", ".")) * 29.57);
  return null;
}

/** A first guess at the shape: a tube widens to one end and has a narrower cap at the other. */
export function guessShape(outline: Outline, category: string | null): ModelShape {
  const rows = outline.half;
  if (/compact|palette|cushion/i.test(category ?? "")) return "flat";
  const band = Math.max(2, Math.round(rows.length * 0.1));
  const top = rows.slice(0, band), bottom = rows.slice(-band);
  const [wide, narrow] = Math.max(...top) >= Math.max(...bottom) ? [top, bottom] : [bottom, top];
  const widest = Math.max(...rows);
  const tall = outline.height > outline.width * 1.8;
  return tall && Math.max(...wide) >= widest * 0.95 && median(narrow) < Math.max(...wide) * 0.85 ? "tube" : "round";
}

/** Points around one slice, for a draft (the client) and for Sculta (the server). */
export function slicePoints(kind: "oval" | "rounded-box", a: number, b: number, count = 48): [number, number][] {
  const pts: [number, number][] = [];
  if (kind === "oval") {
    for (let i = 0; i < count; i++) {
      const t = (2 * Math.PI * i) / count;
      pts.push([a * Math.cos(t), b * Math.sin(t)]);
    }
    return pts;
  }
  // A rounded rectangle as a superellipse: flat sides, soft corners, same count of points.
  for (let i = 0; i < count; i++) {
    const t = (2 * Math.PI * i) / count;
    const c = Math.cos(t), s = Math.sin(t);
    pts.push([a * Math.sign(c) * Math.pow(Math.abs(c), 0.35), b * Math.sign(s) * Math.pow(Math.abs(s), 0.35)]);
  }
  return pts;
}
