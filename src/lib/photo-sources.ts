import "server-only";
import { fetchPageHtml } from "@/lib/images";
import { createClient } from "@/lib/supabase/server";

/** Where a catalogue photo can come from, besides an upload (D44). */
export type Photo = { thumb: string; full: string; small: string };

export const OBF_IMAGES = "https://images.openbeautyfacts.org/";
export const OBF_CREDIT = "Photo: Open Beauty Facts contributors · CC BY-SA";
const UA = "BeautyShelfAdmin/1.0 (catalogue photos)";
const MAX_PHOTOS = 16;

/** "3282770204667" → "328/277/020/4667", the way Open Beauty Facts files a product's photos. */
const folder = (code: string) => (code.length > 8 ? code.replace(/^(\d{3})(\d{3})(\d{3})(\d+)$/, "$1/$2/$3/$4") : code);

type ObfImages = Record<string, { rev?: string | number; imgid?: string | number }>;

/**
 * Every photo Open Beauty Facts has for these barcodes: the chosen front photos first, then
 * everything people uploaded, newest first. Empty when it can't be reached.
 */
export async function obfPhotos(barcodes: string[]): Promise<Photo[]> {
  const out: Photo[] = [];
  const seen = new Set<string>();
  for (const code of barcodes.filter((c) => /^\d{8,14}$/.test(c)).slice(0, 4)) {
    let images: ObfImages = {};
    try {
      const res = await fetch(`https://world.openbeautyfacts.org/api/v2/product/${code}.json?fields=images`, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(6000),
        next: { revalidate: 3600 },
      });
      if (!res.ok) continue;
      images = ((await res.json()) as { product?: { images?: ObfImages } }).product?.images ?? {};
    } catch {
      continue;
    }
    const base = `${OBF_IMAGES}images/products/${folder(code)}/`;
    // The chosen front photos are tidied crops of an upload, so that upload isn't listed again.
    const fronts = Object.entries(images).filter(([key, v]) => /^front(_[a-z]{2})?$/.test(key) && v.rev);
    const cropped = new Set(fronts.map(([, v]) => String(v.imgid)));
    const photos: Photo[] = [
      ...fronts.map(([key, v]) => ({ thumb: `${base}${key}.${v.rev}.400.jpg`, full: `${base}${key}.${v.rev}.full.jpg`, small: `${base}${key}.${v.rev}.400.jpg` })),
      ...Object.keys(images)
        .filter((key) => /^\d+$/.test(key) && !cropped.has(key))
        .sort((a, b) => Number(b) - Number(a))
        .map((key) => ({ thumb: `${base}${key}.400.jpg`, full: `${base}${key}.jpg`, small: `${base}${key}.400.jpg` })),
    ];
    for (const photo of photos) {
      if (seen.has(photo.full)) continue;
      seen.add(photo.full);
      out.push(photo);
      if (out.length >= MAX_PHOTOS) return out;
    }
  }
  return out;
}

/**
 * The product photos on a shop page, read by the same Edge Function the app's "Add from a link"
 * uses; if that isn't running (locally, say) or finds none, read from the page here.
 */
export async function shopPagePhotos(url: string): Promise<{ photos: Photo[]; error: string | null }> {
  const supabase = await createClient();
  const { data, error } = await supabase.functions
    .invoke<{ product?: { images?: string[] } }>("product-from-link", { body: { url } })
    .catch((e) => ({ data: null, error: e }));
  const status = (error as { context?: Response } | null)?.context?.status;
  if (status === 429) return { photos: [], error: "Too many page lookups this hour. Try again later." };
  let images = (!error && data?.product?.images) || [];
  let failed: string | null = null;
  if (images.length === 0) {
    images = await photosOnPage(url).catch((e: Error) => {
      failed = e.message;
      return [];
    });
  }
  const photos = images.slice(0, MAX_PHOTOS).map((src) => ({ thumb: src, full: src, small: src }));
  if (photos.length) return { photos, error: null };
  return { photos, error: failed ?? "That page has no product photos we can read. Save the photo and upload it instead." };
}

const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

/**
 * Photos a shop page declares for sharing and search: og:image, twitter:image, image_src and
 * JSON-LD Product images. Absolute https addresses only, in page order, without repeats.
 */
export async function photosOnPage(address: string) {
  const { html, url } = await fetchPageHtml(address);
  return imagesInHtml(html, url);
}

export function imagesInHtml(html: string, url: URL | string) {
  const found: string[] = [];
  const add = (src: unknown) => {
    if (typeof src !== "string" || !src.trim()) return;
    try {
      const u = new URL(decode(src.trim()), url);
      if (u.protocol === "https:" && !found.includes(u.href)) found.push(u.href);
    } catch {
      // not an address
    }
  };
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (key && /^(og:image(:secure_url|:url)?|twitter:image(:src)?)$/.test(key)) add(/content\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  }
  for (const tag of html.match(/<link\b[^>]*rel\s*=\s*["']image_src["'][^>]*>/gi) ?? []) add(/href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  for (const block of html.match(/<script[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) ?? []) {
    try {
      const json = JSON.parse(block.replace(/^<script[^>]*>|<\/script>$/gi, ""));
      const visit = (node: unknown): void => {
        if (Array.isArray(node)) return node.forEach(visit);
        if (!node || typeof node !== "object") return;
        const n = node as Record<string, unknown>;
        const type = [n["@type"]].flat().map(String);
        if (type.includes("Product")) {
          [n.image].flat().forEach((img) => add(typeof img === "object" && img ? (img as { url?: string }).url : img));
        }
        if (n["@graph"]) visit(n["@graph"]);
      };
      visit(json);
    } catch {
      // a broken block; the meta tags still count
    }
  }
  // Gallery photos often sit next to the shared one: same folder, not in the meta tags.
  const folders = new Set(found.map((f) => f.slice(0, f.lastIndexOf("/") + 1)));
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    for (const m of tag.matchAll(/(?:src|data-src|data-zoom-image|data-large_image)\s*=\s*["']([^"']+)["']/gi)) {
      try {
        const u = new URL(decode(m[1]), url);
        if (folders.has(u.href.slice(0, u.href.lastIndexOf("/") + 1))) add(u.href);
      } catch {
        // not an address
      }
    }
  }
  return found;
}
