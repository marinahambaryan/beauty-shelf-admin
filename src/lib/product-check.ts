import "server-only";
import sharp from "sharp";
import { fetchPageImage, prepare } from "@/lib/images";
import { CATEGORY_UNKNOWN } from "@/lib/check-words";
import { CATEGORIES } from "@/lib/format";
import type { Found } from "@/lib/import-sources";
import { searchConfigured, searchPhotos } from "@/lib/web-search";

/**
 * The reviewer for products found on the web (D93). For each product it tries its photos until
 * one stands well on the shelf (cut out cleanly, one product, sharp enough, upright), checks the
 * name and category, and, when ANTHROPIC_API_KEY is set, asks a model to look at the cut-out
 * photo too. A product with no doubts is approved; any doubt sends it to an admin, with why.
 */
export type Verdict = "approved" | "review";
export type Checked = {
  key: string;
  verdict: Verdict;
  reasons: string[];
  /** The photo it chose (or the admin picked), and how it stands once cut out. */
  imageUrl: string | null;
  preview: string | null;
  name: string;
  category: Found["category"];
  /** Whether a model looked at it, or only the rules. */
  ai: boolean;
  /** Photos found on the web for it when its own weren't good (to pick from in the panel). */
  webPhotos?: string[];
};

type PhotoLook = { url: string; preview: string; body: Buffer; problems: string[] };

/** Below this many pixels tall, the product looks soft on the shelf. */
const SHARP_ENOUGH = 320;

async function lookAt(url: string): Promise<PhotoLook | { url: string; problems: string[]; preview: null }> {
  let prepared;
  try {
    const { body, type } = await fetchPageImage(url);
    prepared = await prepare(body, type);
  } catch {
    return { url, preview: null, problems: ["The photo couldn’t be downloaded or read."] };
  }
  const problems: string[] = [];
  if (!prepared.cutOut) problems.push("Its background couldn’t be removed.");
  if (prepared.productHeight < SHARP_ENOUGH) problems.push("The photo is small, so it may look blurry.");
  if (prepared.straightened > 6) problems.push(`It was tilted ${prepared.straightened}° and had to be straightened.`);
  if (prepared.cutOut) {
    // How the product fills its own outline: two products side by side, or a box beside a
    // bottle, leave a lot of empty space between them; a person or a hand makes it very wide.
    const { data, info } = await sharp(prepared.body).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let solid = 0;
    let faint = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 128) solid++;
      if (data[i] > 16 && data[i] < 224) faint++;
    }
    // A product the cut-out made partly see-through (a white tube on white): washed out.
    if (faint > (solid + faint) * 0.18) problems.push("The cut-out is see-through in places: the product looks washed out.");
    const fill = solid / (info.width * info.height);
    const ratio = info.width / info.height;
    if (ratio > 1.5) problems.push("It’s wider than tall: maybe several products, a box or a person.");
    else if (fill < 0.4) problems.push("It looks like more than one thing, or a product with props.");
    if (ratio < 0.12) problems.push("It’s very thin: maybe only part of the product.");
  }
  return {
    url,
    body: prepared.body,
    preview: `data:image/webp;base64,${prepared.body.toString("base64")}`,
    problems,
  };
}

const GENERIC = /^(toner|serum|cream|cleanser|moisturi[sz]er|lotion|essence|ampoule|mask|sunscreen|lip ?balm|lipstick|foundation|mascara|shampoo|conditioner|perfume|oil|gel|balm|mist|pad|pads)$/i;

function nameProblems(f: Found) {
  const problems: string[] = [];
  const n = f.name.trim();
  if (n.length < 4 || GENERIC.test(n)) problems.push("The name is only a product type.");
  if (n.length > 90) problems.push("The name is very long: probably shop wording to trim.");
  if (/\b(\d+\s?(pcs|pack|x)\b|pack of)\b/i.test(n)) problems.push("The name mentions a pack of several.");
  if (/[|]|buy|sale|free shipping|% off/i.test(n)) problems.push("The name has shop wording in it.");
  if (f.category === "other") problems.push(CATEGORY_UNKNOWN);
  return problems;
}

type ModelLook = { single_product?: boolean; clean_packshot?: boolean; matches_name?: boolean; category?: string; name?: string; problems?: string[] };

/** A model's look at the cut-out photo and the details. Null when there's no key or it fails. */
async function modelLook(f: Found, photo: Buffer | null): Promise<ModelLook | null> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const content: unknown[] = [];
  if (photo) {
    const jpeg = await sharp(photo).flatten({ background: "#ffffff" }).resize({ height: 600, withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") } });
  }
  content.push({
    type: "text",
    text: [
      "You check products before they go into a beauty app's catalogue, where each product's photo stands cut out on a glass shelf.",
      `Brand: ${f.brand}\nName: ${f.name}\nCategory: ${f.category}\nShades or sizes: ${f.variants.map((v) => v.label).join(", ") || "none"}`,
      photo ? "The image is the product photo after its background was removed (shown on white)." : "There is no photo.",
      `Reply with JSON only: {"single_product": true if the photo shows exactly one product and nothing else (no box beside it, no hand, no person, no props, not a set), "clean_packshot": true if it is a clear front view of the whole product that would look good standing on a shelf, "matches_name": true if the product in the photo plausibly is the named product, "category": one of ${CATEGORIES.join(", ")}, "name": the product's name as the brand writes it, without the brand, sizes or shop wording, "problems": short plain sentences for anything an editor should look at (empty if none)}`,
    ].join("\n\n"),
  });
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5", max_tokens: 400, messages: [{ role: "user", content }] }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { content?: { type: string; text?: string }[] };
    const text = data.content?.find((c) => c.type === "text")?.text ?? "";
    const json = /\{[\s\S]*\}/.exec(text)?.[0];
    return json ? (JSON.parse(json) as ModelLook) : null;
  } catch {
    return null;
  }
}

/** Results so far, per product and photo, so checking again or switching back is instant. */
const checked = new Map<string, Checked>();

/** After the cut-out or the rules change: check everything afresh. */
export function forgetChecks() {
  checked.clear();
}

export async function checkFound(f: Found, onlyPhoto?: string | null): Promise<Checked> {
  const cacheKey = `${f.key}|${onlyPhoto ?? "auto"}|${f.name}|${f.category}`;
  const hit = checked.get(cacheKey);
  if (hit) return hit;

  // The photos to try, best first; Open Beauty Facts phone photos only when nothing else.
  const candidates =
    onlyPhoto !== undefined
      ? onlyPhoto
        ? [onlyPhoto]
        : []
      : [...new Set([f.imageUrl, ...f.images].filter((u): u is string => Boolean(u)))].slice(0, 4);
  let best: PhotoLook | null = null;
  let bestProblems: string[] = candidates.length ? [] : ["It has no photo."];
  for (const url of candidates) {
    const look = await lookAt(url);
    if (look.preview && look.problems.length === 0) {
      best = look as PhotoLook;
      bestProblems = [];
      break;
    }
    if (look.preview && (!best || look.problems.length < bestProblems.length)) {
      best = look as PhotoLook;
      bestProblems = look.problems;
    } else if (!best && bestProblems.length === 0) {
      bestProblems = look.problems;
    }
  }
  // Its own photos aren't good (none, a phone snapshot, or not clean): look for the product on
  // the web, where shops show it on a plain background, and try those (one search each).
  let webPhotos: string[] | undefined;
  if (onlyPhoto === undefined && searchConfigured() && (!best || bestProblems.length > 0 || f.photoIsSnapshot)) {
    const found = await searchPhotos(`${f.brand} ${f.name}`).catch(() => []);
    webPhotos = found.map((p) => p.full).slice(0, 8);
    for (const url of webPhotos.slice(0, 4)) {
      const look = await lookAt(url);
      if (look.preview && look.problems.length === 0) {
        best = look as PhotoLook;
        bestProblems = [];
        break;
      }
    }
  }
  if (f.photoIsSnapshot && best && f.images.includes(best.url)) bestProblems.push("It’s a phone photo from Open Beauty Facts.");

  let name = f.name;
  let category = f.category;
  const reasons = [...bestProblems, ...nameProblems(f)];
  const look = await modelLook(f, best?.body ?? null);
  if (look) {
    if (look.single_product === false) reasons.push("The photo shows more than one thing.");
    if (look.clean_packshot === false) reasons.push("The photo isn’t a clean front view.");
    if (look.matches_name === false) reasons.push("The photo may not be this product.");
    const c = CATEGORIES.find((x) => x === look.category);
    if (c && c !== category) {
      if (category === "other") category = c;
      else reasons.push(`It may be ${c}, not ${category}.`);
    }
    if (look.name && look.name.trim() && look.name.trim().toLowerCase() !== name.toLowerCase() && look.name.length <= 120) name = look.name.trim();
    for (const p of look.problems ?? []) if (typeof p === "string" && p.trim() && reasons.length < 8) reasons.push(p.trim());
  }
  // The name the model suggested is used; the category it doubts is only flagged.
  const unique = [...new Set(reasons.filter((r) => !(r === CATEGORY_UNKNOWN && category !== "other")))];
  const result: Checked = {
    key: f.key,
    verdict: unique.length === 0 && best ? "approved" : "review",
    reasons: unique,
    imageUrl: best?.url ?? null,
    preview: best?.preview ?? null,
    name,
    category,
    ai: Boolean(look),
    webPhotos,
  };
  checked.set(cacheKey, result);
  if (checked.size > 300) checked.delete(checked.keys().next().value as string);
  return result;
}
