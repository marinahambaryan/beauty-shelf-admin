import "server-only";
import { fetchPageHtml, fetchPublicText } from "@/lib/images";
import { type Category, guessCategory, parseProductPage, tidyName } from "@/lib/product-page";
import { searchShops } from "@/lib/web-search";

/**
 * Finding a brand's products to add to the catalogue in one go (D92). Three sources, best first:
 * the brand's own shop when it runs on Shopify (its public products.json lists every product
 * with shades, barcodes and photos), Open Beauty Facts (open data, with barcodes), and product
 * pages found on the brand's site with a web search, read like "Add from a link".
 */
export type Found = {
  key: string;
  source: "site" | "obf" | "web";
  brand: string;
  name: string;
  category: Category;
  description: string | null;
  imageUrl: string | null;
  /** Shades or sizes, with a barcode when the source has one. */
  variants: { label: string; barcode: string | null }[];
  /** For a product without shades. */
  barcode: string | null;
  /** Where it was found: a shop page, or its Open Beauty Facts page. */
  url: string | null;
};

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

/** The brand's own site: the first search result whose address carries the brand's name. */
export async function findBrandSite(brand: string): Promise<string | null> {
  const results = await searchShops(`${brand} official site`).catch(() => []);
  const b = squash(brand);
  const own = results.find((r) => squash(r.host).includes(b) || (b.length > 4 && b.includes(squash(r.host.split(".")[0] ?? ""))));
  return own ? own.host : null;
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

/** Every product of a Shopify shop (two pages of 250 at most). Null when it isn't Shopify. */
export async function shopifyProducts(site: string, brand: string, words: string): Promise<Found[] | null> {
  const all: ShopifyProduct[] = [];
  for (const page of [1, 2]) {
    let data: { products?: ShopifyProduct[] };
    try {
      const { html } = await fetchPublicText(`https://${site}/products.json?limit=250&page=${page}`, "application/json");
      data = JSON.parse(html);
    } catch {
      if (page === 1) return null;
      break;
    }
    if (!Array.isArray(data.products)) return page === 1 ? null : all.length ? mapShopify(all, site, brand, words) : null;
    all.push(...data.products);
    if (data.products.length < 250) break;
  }
  return mapShopify(all, site, brand, words);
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
    // Gift cards, bundles and samples aren't shelf products.
    if (/gift ?card|e-?gift|bundle|sample|mystery|subscription/i.test(`${name} ${p.product_type ?? ""}`)) continue;
    const real = (p.variants ?? []).filter((v) => v.title && !/^default title$/i.test(v.title));
    out.push({
      key: `site:${site}:${p.handle ?? name}`,
      source: "site",
      brand: vendor,
      name,
      category: guessCategory(p.product_type, name, description) ?? "other",
      description,
      imageUrl: sized(p.images?.[0]?.src),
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
      variants: [],
      barcode: barcode(p.code),
      url: p.code ? `https://world.openbeautyfacts.org/product/${p.code}` : null,
    });
    if (out.length >= MAX) break;
  }
  return out;
}

/** Product pages on the brand's site found with a web search, read like "Add from a link". */
export async function webProducts(site: string | null, brand: string, words: string): Promise<Found[]> {
  const query = site ? `site:${site} ${words || brand}` : `${brand} ${words}`.trim();
  const results = await searchShops(query).catch(() => []);
  const pages = await Promise.allSettled(
    results.slice(0, 8).map(async (r) => {
      const { html, url } = await fetchPageHtml(r.url);
      return { product: parseProductPage(html, url.href), url: url.href };
    }),
  );
  const out: Found[] = [];
  for (const page of pages) {
    if (page.status !== "fulfilled") continue;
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
      variants: p.variants.map((label) => ({ label, barcode: null })),
      barcode: p.variants.length ? null : p.barcode,
      url,
    });
  }
  return out;
}
