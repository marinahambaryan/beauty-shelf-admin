/**
 * How wide each kind of product stands on the app's glass, in points: the same numbers as the
 * app's src/domain/shelf.ts (bottleWidth). The review preview sizes its boxes from them, so a
 * serum stands next to a cream the way it will in someone's library.
 */
export const bottleWidth: Record<string, number> = {
  makeup: 20,
  skincare: 40,
  fragrance: 52,
  haircare: 34,
  body: 62,
  tools: 14,
  other: 38,
};

/** Box for one product in the preview: photos sit at the bottom, scaled to fit. */
export const standBox = (category: string) => ({ width: Math.round((bottleWidth[category] ?? 38) * 2.2), height: 170 });
