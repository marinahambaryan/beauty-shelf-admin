/**
 * How an admin adjusted a photo before it's cut out: turned in quarter turns, then cropped to a
 * box given as fractions of the turned photo. Shared by the preview and the approval, so what is
 * stored is exactly what was previewed. Client-safe.
 */
export type Turn = 0 | 90 | 180 | 270;
export type Crop = { x: number; y: number; w: number; h: number };
export type Adjust = { turn: Turn; crop: Crop | null };

export const NO_ADJUST: Adjust = { turn: 0, crop: null };

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** Checks an adjustment from a form or a client call; anything odd becomes no adjustment. */
export function cleanAdjust(value: unknown): Adjust {
  const v = (value ?? {}) as Partial<Adjust>;
  const turn = ([0, 90, 180, 270] as const).find((t) => t === Number(v.turn)) ?? 0;
  const c = v.crop;
  if (!c || typeof c !== "object") return { turn, crop: null };
  const x = clamp(Number(c.x));
  const y = clamp(Number(c.y));
  const w = Math.min(clamp(Number(c.w)), 1 - x);
  const h = Math.min(clamp(Number(c.h)), 1 - y);
  // A crop smaller than 5% either way is a slip, not a crop.
  if (![x, y, w, h].every(Number.isFinite) || w < 0.05 || h < 0.05) return { turn, crop: null };
  return { turn, crop: { x, y, w, h } };
}

export function adjustFromForm(form: FormData): Adjust {
  try {
    return cleanAdjust(JSON.parse(String(form.get("photo_adjust") ?? "{}")));
  } catch {
    return NO_ADJUST;
  }
}

export const adjustKey = (a: Adjust) =>
  `${a.turn}:${a.crop ? [a.crop.x, a.crop.y, a.crop.w, a.crop.h].map((n) => n.toFixed(3)).join(",") : "-"}`;
