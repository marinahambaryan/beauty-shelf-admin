import "server-only";
import { fetchPageHtml, fetchPublicText } from "@/lib/images";
import { type Category, guessCategory, jsonLdObjects, parseProductPage, tidyName } from "@/lib/product-page";
import { searchShops } from "@/lib/web-search";

/**
 * Finding a brand's products to add to the catalogue in one go (D92). Three sources, best first:
 * the brand's own shop when it runs on Shopify (its public products.json lists every product
 * with shades, barcodes and photos), Open Beauty Facts (open data, with barcodes), and product
 * pages found on the brand's site with a web search, read like "Add from a link".
 */
export type Found = {
  key: string;
  source: "site" | "obf" | "web" | "shop";
  brand: string;
  name: string;
  category: Category;
  description: string | null;
  imageUrl: string | null;
  /** Every photo the source has (at most 6), so a cleaner one can be picked. */
  images: string[];
  /** Open Beauty Facts photos are people's phone photos, rarely clean enough for the shelf. */
  photoIsSnapshot: boolean;
  /** Shades or sizes, with a barcode when the source has one. */
  variants: { label: string; barcode: string | null }[];
  /** For a product without shades. */
  barcode: string | null;
  /** Where it was found: a shop page, or its Open Beauty Facts page. */
  url: string | null;
  /** Why a search left it out (D98): saved so the admin can see it and add it anyway. */
  leftReason?: LeftReason;
  leftDetail?: string;
};

export type LeftReason = "bundle" | "mini" | "duplicate" | "other_brand" | "no_data" | "unreadable" | "words";

const MAX = 120;
const UA = "BeautyShelfAdmin/1.0 (catalogue import)";
const barcode = (v: unknown) => (typeof v === "string" && /^\d{8,14}$/.test(v.trim()) ? v.trim() : null);
const text = (v: unknown, max = 400) =>
  typeof v === "string"
    ? v.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, max) || null
    : null;
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const matchesWords = (words: string, ...texts: (string | null)[]) => {
  const terms = words.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = texts.filter(Boolean).join(" ").toLowerCase();
  return terms.every((t) => hay.includes(t));
};

/** Shops that sell many brands: a page there is a listing or someone else's shop, not the brand. */
const RETAILERS =
  /(^|\.)(amazon|ebay|walmart|target|boots|sephora|ulta|cultbeauty|lookfantastic|stylevana|yesstyle|oliveyoung|lyko|notino|douglas|beautybay|editorialist|boozyshop|koreanskincare|jolse|sokoglam|asos|selfridges|harrods|nordstrom|macys|feelunique|superdrug|allbeauty|dermstore|spacenk|net-a-porter|aliexpress|temu|shein|iherb|bol|zalando|wildberries|ozon|goldapple)\./i;

/**
 * The brand's own site. First its likely addresses (anua.com, anua.global…), checked for a
 * Shopify product list; then a web search, keeping only an address that is the brand's name.
 */
export async function findBrandSite(brand: string): Promise<{ site: string; shopify: Found[] | null } | null> {
  const b = squash(brand);
  if (b.length < 2) return null;
  const guesses = [`${b}.com`, `${b}.global`, `${b}.us`, `${b}.co`, `${b}beauty.com`, `${b}skin.com`, `${b}cosmetics.com`, `${b}.co.uk`];
  const tried = await Promise.all(guesses.map((site) => shopifyProducts(site, brand, "").then((found) => ({ site, found }))));
  const hit = tried.find((t) => t.found && t.found.length > 0);
  if (hit) return { site: hit.site, shopify: hit.found };

  const results = await searchShops(`${brand} official website`).catch(() => []);
  const own = results.find((r) => {
    if (RETAILERS.test(r.host)) return false;
    const label = squash(r.host.replace(/^(www|us|en|global|shop)\./, "").split(".")[0] ?? "");
    return label === b || (label.startsWith(b) && label.length - b.length <= 9);
  });
  return own ? { site: own.host.replace(/^www\./, ""), shopify: null } : null;
}

type ShopifyProduct = {
  title?: string;
  handle?: string;
  vendor?: string;
  product_type?: string;
  body_html?: string;
  images?: { src?: string }[];
  options?: { name?: string }[];
  variants?: { title?: string; barcode?: string | null; option1?: string | null }[];
};

/**
 * Every product of a Shopify shop, read 50 at a time (a page of 250 with descriptions can pass
 * the 3 MB we read). Tries the shop's own list, then its "all" collection. Null when neither is
 * there: it isn't Shopify, or the shop hides the list.
 */
export async function shopifyProducts(site: string, brand: string, words: string, problems?: string[]): Promise<Found[] | null> {
  for (const path of ["/products.json", "/collections/all/products.json"]) {
    const all: ShopifyProduct[] = [];
    let failed: string | null = null;
    for (let page = 1; page <= 12; page++) {
      try {
        const { html } = await fetchPublicText(`https://${site}${path}?limit=50&page=${page}`, "application/json");
        const data = JSON.parse(html) as { products?: ShopifyProduct[] };
        if (!Array.isArray(data.products)) {
          failed = "no product list";
          break;
        }
        all.push(...data.products);
        if (data.products.length < 50) break;
      } catch (e) {
        failed = e instanceof Error ? e.message : String(e);
        break;
      }
    }
    if (all.length) return mapShopify(all, site, brand, words);
    if (failed) {
      console.warn(`shopify list ${site}${path}: ${failed}`);
      problems?.push(failed);
    }
  }
  return null;
}

/** Shopify serves any width of a photo; 1000 px is plenty for the shelf and stays under 2 MB. */
function sized(src: string | undefined) {
  if (!src) return null;
  try {
    const u = new URL(src.startsWith("//") ? `https:${src}` : src);
    if (u.protocol !== "https:") return null;
    u.searchParams.set("width", "1000");
    return u.href;
  } catch {
    return null;
  }
}

function mapShopify(products: ShopifyProduct[], site: string, brand: string, words: string): Found[] {
  const out: Found[] = [];
  for (const p of products) {
    const vendor = text(p.vendor, 120) ?? brand;
    const name = tidyName(text(p.title, 200), vendor, site);
    if (!name) continue;
    const description = text(p.body_html);
    if (words && !matchesWords(words, name, p.product_type ?? null, description)) continue;
    // Gift cards, sets and samples aren't one product standing on a shelf.
    if (/gift ?card|e-?gift|bundle|sample|mystery|subscription|\b(set|duo|trio|kit|routine|collection)\b|\bpouch\b|\bmerch/i.test(`${name} ${p.product_type ?? ""}`)) continue;
    const real = (p.variants ?? []).filter((v) => v.title && !/^default title$/i.test(v.title));
    out.push({
      key: `site:${site}:${p.handle ?? name}`,
      source: "site",
      brand: vendor,
      name,
      category: guessCategory(p.product_type, name, description) ?? "other",
      description,
      imageUrl: sized(p.images?.[0]?.src),
      images: (p.images ?? []).slice(0, 6).map((i) => sized(i.src)).filter((u): u is string => Boolean(u)),
      photoIsSnapshot: false,
      variants: real.slice(0, 30).map((v) => ({ label: text(v.title, 80) ?? "", barcode: barcode(v.barcode) })).filter((v) => v.label),
      barcode: real.length ? null : barcode(p.variants?.[0]?.barcode),
      url: p.handle ? `https://${site}/products/${p.handle}` : null,
    });
    if (out.length >= MAX) break;
  }
  return out;
}

type ObfProduct = {
  code?: string;
  product_name?: string;
  brands?: string;
  generic_name?: string;
  quantity?: string;
  categories?: string;
  image_front_url?: string;
};

/** Open Beauty Facts products of the brand (open data: photos need credit, which we add). */
export async function obfProducts(brand: string, words: string): Promise<Found[]> {
  const params = new URLSearchParams({
    action: "process",
    tagtype_0: "brands",
    tag_contains_0: "contains",
    tag_0: brand,
    json: "1",
    page_size: "100",
    fields: "code,product_name,brands,generic_name,quantity,categories,image_front_url",
  });
  if (words) params.set("search_terms", words);
  let products: ObfProduct[] = [];
  try {
    const res = await fetch(`https://world.openbeautyfacts.org/cgi/search.pl?${params}`, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(12_000),
      next: { revalidate: 3600 },
    });
    if (res.ok) products = ((await res.json()) as { products?: ObfProduct[] }).products ?? [];
  } catch {
    return [];
  }
  const out: Found[] = [];
  const seen = new Set<string>();
  for (const p of products) {
    const own = text(p.brands?.split(",")[0], 120) ?? brand;
    const name = tidyName(text(p.product_name, 200), own, "openbeautyfacts.org");
    if (!name || seen.has(squash(name))) continue;
    seen.add(squash(name));
    out.push({
      key: `obf:${p.code ?? name}`,
      source: "obf",
      brand: own,
      name,
      category: guessCategory(p.categories, name, p.generic_name) ?? "other",
      description: text(p.generic_name),
      imageUrl: p.image_front_url?.startsWith("https://") ? p.image_front_url : null,
      images: p.image_front_url?.startsWith("https://") ? [p.image_front_url] : [],
      photoIsSnapshot: true,
      variants: [],
      barcode: barcode(p.code),
      url: p.code ? `https://world.openbeautyfacts.org/product/${p.code}` : null,
    });
    if (out.length >= MAX) break;
  }
  return out;
}

/** A page that is one product: not a brand page, a listing, a blog post or a search. */
const LISTING = /\/(c|brands?|collections?(?!\/[^/]+\/products)|category|categories|blogs?|news|pages|search|shop-all)(\/|$|\?)/i;
const hasProductData = (html: string) =>
  jsonLdObjects(html).some((o) => [o["@type"]].flat().some((t) => t === "Product" || t === "ProductGroup"));

/**
 * Product pages on the brand's own site found with a web search, read like "Add from a link".
 * Only pages that describe one product in schema.org data; never other shops' pages.
 */
export async function webProducts(site: string, brand: string, words: string, problems?: string[]): Promise<Found[]> {
  const results = await searchShops(`site:${site} ${words || brand}`).catch(() => []);
  const own = results.filter((r) => r.host.replace(/^www\./, "").endsWith(site) && !LISTING.test(new URL(r.url).pathname));
  const pages = await Promise.allSettled(
    own.slice(0, 8).map(async (r) => {
      const { html, url } = await fetchPageHtml(r.url);
      if (!hasProductData(html)) throw new Error("not a product page");
      return { product: parseProductPage(html, url.href), url: url.href };
    }),
  );
  const out: Found[] = [];
  for (const page of pages) {
    if (page.status !== "fulfilled") {
      const why = page.reason instanceof Error ? page.reason.message : String(page.reason);
      if (why !== "not a product page") problems?.push(why);
      continue;
    }
    const { product: p, url } = page.value;
    if (!p.name || !p.imageUrl) continue;
    out.push({
      key: `web:${url}`,
      source: "web",
      brand: p.brand ?? brand,
      name: p.name,
      category: p.category ?? "other",
      description: null,
      imageUrl: p.imageUrl,
      images: p.images.length ? p.images : [p.imageUrl],
      photoIsSnapshot: false,
      variants: p.variants.map((label) => ({ label, barcode: null })),
      barcode: p.variants.length ? null : p.barcode,
      url,
    });
  }
  return out;
}
