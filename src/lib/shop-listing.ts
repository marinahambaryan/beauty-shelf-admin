import "server-only";
import { fetchPageHtml } from "@/lib/images";
import type { Found, LeftReason } from "@/lib/import-sources";
import { jsonLdObjects, parseProductPage } from "@/lib/product-page";
import { searchShops } from "@/lib/web-search";

/**
 * A brand's products at a shop that sells many brands (D96): the admin pastes the shop's page
 * for the brand (YesStyle's Purito SEOUL page, say), or just the shop, and we find its brand
 * page. The page's product links are followed through its next pages, each product page is read
 * like "Add from a link", and the product's name, size and packshot are kept. Bundles, sets and
 * minis are left out; the page's language is kept when the shop has several.
 */
const MAX_PAGES = 10;
const MAX_PRODUCTS = 150;
const AT_ONCE = 4;

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const LOCALE = /^\/([a-z]{2}(?:[-_][a-zA-Z]{2,4})?)(?=\/|$)/;
const localeOf = (path: string) => LOCALE.exec(path)?.[1]?.toLowerCase() ?? null;
/** Paths that are one product, on the shops people buy beauty from. */
const PRODUCT_PATH = /\/(products?|p|dp|item|items|goods|prd|product-detail)\/|info\.html|pid\.\d|-p-\d|\/\d{6,}(\/|$|\.html)|\.html$/i;
const LISTING_PATH = /\/(c|brands?|collections?|category|categories|search|blogs?|cart|account|login|help|pages)(\/|$|\?)|list\.html|\/(shop-all|all-products)(\/|$)/i;
/** Several products, or not a product: never one product standing on a shelf. */
const NOT_ONE = /\b(bundle|set|duo|trio|kit|sample|samples|refill only|\d+\s?pcs|\d+\s?pack|twin pack|pack of \d+|gift|mystery|box)\b/i;
/** A small size: left out only when the full size is on the page too. */
const MINI = /\b(mini|minis|travel size|travel-size|deluxe sample|trial size)\b/i;
const withoutMini = (name: string) => name.replace(MINI, " ").replace(/\b(yesstyle exclusive|exclusive)\b/gi, " ");

/** Whether the admin's address is a page (a brand page) or only a shop's address. */
export function isPageAddress(input: string) {
  try {
    const u = new URL(/^https?:\/\//.test(input) ? input : `https://${input}`);
    const path = u.pathname.replace(LOCALE, "").replace(/\/+$/, "");
    return path.length > 1 || u.search.length > 1;
  } catch {
    return false;
  }
}

/** The shop's page for the brand, found with one web search when only the shop was given. */
export async function findBrandPage(shopInput: string, brand: string): Promise<string | null> {
  let shop: URL;
  try {
    shop = new URL(/^https?:\/\//.test(shopInput) ? shopInput : `https://${shopInput}`);
  } catch {
    return null;
  }
  const host = shop.hostname.replace(/^www\./, "");
  const locale = localeOf(shop.pathname);
  const results = await searchShops(`site:${host} ${brand}`).catch(() => []);
  const b = squash(brand);
  const pages = results
    .map((r) => new URL(r.url))
    .filter((u) => u.hostname.replace(/^www\./, "") === host && !PRODUCT_PATH.test(u.pathname) && squash(u.pathname).includes(b));
  const sameLanguage = pages.find((u) => localeOf(u.pathname) === (locale ?? "en"));
  const pick = sameLanguage ?? pages[0];
  if (!pick) return null;
  // The same brand page in the language asked for (or English), when the shop puts it in the path.
  const want = locale ?? "en";
  const theirs = localeOf(pick.pathname);
  if (theirs && theirs !== want) pick.pathname = pick.pathname.replace(LOCALE, `/${want}`);
  return pick.href;
}

/** Product links on a listing page, in page order: from its ItemList data, else its links. */
function productLinks(html: string, page: URL, brand: string) {
  const out: string[] = [];
  const add = (href: unknown) => {
    if (typeof href !== "string") return;
    let u: URL;
    try {
      u = new URL(href.replace(/&amp;/g, "&"), page);
    } catch {
      return;
    }
    if (u.protocol !== "https:" || u.hostname !== page.hostname) return;
    u.hash = "";
    // A product link with tracking: the path names the product.
    if (!/info\.html|pid\./.test(u.pathname)) u.search = "";
    if (LISTING_PATH.test(u.pathname) || !PRODUCT_PATH.test(u.pathname)) return;
    const pageLocale = localeOf(page.pathname);
    const linkLocale = localeOf(u.pathname);
    if (pageLocale && linkLocale && linkLocale !== pageLocale) return;
    if (!out.includes(u.href)) out.push(u.href);
  };
  for (const o of jsonLdObjects(html)) {
    const types = [o["@type"]].flat();
    if (types.includes("ItemList") && Array.isArray(o.itemListElement)) {
      for (const el of o.itemListElement as Record<string, unknown>[]) add(el?.url ?? (el?.item as Record<string, unknown>)?.url ?? el?.item);
    }
  }
  if (out.length === 0) for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi)) add(m[1]);
  // Links that name the brand first: a brand page also links "you may also like" products.
  const b = squash(brand);
  const named = out.filter((l) => squash(new URL(l).pathname).includes(b));
  return named.length >= Math.min(3, out.length) ? named : out;
}

/** The listing's next page: rel="next", or a link whose text or label says Next. */
function nextPage(html: string, page: URL): string | null {
  const rel = /<link\b[^>]*rel\s*=\s*["']next["'][^>]*href\s*=\s*["']([^"']+)["']/i.exec(html) ?? /<a\b[^>]*rel\s*=\s*["']next["'][^>]*href\s*=\s*["']([^"']+)["']/i.exec(html);
  const label = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*(?:aria-label|title)\s*=\s*["'](?:next|next page)["']/i.exec(html);
  const text = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>\s*(?:next|next page|›|»|&rsaquo;|&raquo;)\s*<\/a>/i.exec(html);
  const href = rel?.[1] ?? label?.[1] ?? text?.[1];
  if (!href) return null;
  try {
    const u = new URL(href.replace(/&amp;/g, "&"), page);
    return u.hostname === page.hostname ? u.href : null;
  } catch {
    return null;
  }
}

async function inTurns<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>) {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++;
        try {
          out[i] = { status: "fulfilled", value: await fn(items[i]) };
        } catch (e) {
          out[i] = { status: "rejected", reason: e };
        }
      }
    }),
  );
  return out;
}

/** Every link's outcome, in a line: "102 links: 13 added · 41 bundles or sets · …". */
const REASON_WORDS: Record<LeftReason, [one: string, many: string]> = {
  bundle: ["bundle or set", "bundles or sets"],
  mini: ["mini of a product it also has", "minis of a product it also has"],
  duplicate: ["the same product again", "the same product again"],
  other_brand: ["other brand", "other brands"],
  no_data: ["page without a name or photo", "pages without a name or photo"],
  unreadable: ["page that couldn’t be read", "pages that couldn’t be read"],
  words: ["not matching your words", "not matching your words"],
};

export function leftSummary(left: Found[]) {
  const counts = new Map<LeftReason, number>();
  for (const f of left) if (f.leftReason) counts.set(f.leftReason, (counts.get(f.leftReason) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([r, n]) => `${n} ${REASON_WORDS[r][n === 1 ? 0 : 1]}`)
    .join(" · ");
}

/** A product page's address as a name, for a page that couldn't be read. */
function nameFromLink(link: string) {
  try {
    const path = new URL(link).pathname.replace(LOCALE, "");
    const slug = path.split("/").filter((x) => x && !/info\.html|pid\./.test(x)).pop() ?? path;
    return decodeURIComponent(slug).replace(/[-_]+/g, " ").replace(/\.html$/, "").trim().slice(0, 120) || link;
  } catch {
    return link;
  }
}

export async function shopListingProducts(
  listing: string,
  brand: string,
  words: string,
  problems: string[],
): Promise<{ found: Found[]; left: Found[]; pages: number; links: number }> {
  const links: string[] = [];
  let address: string | null = listing;
  let pages = 0;
  const seenPages = new Set<string>();
  while (address && pages < MAX_PAGES && links.length < MAX_PRODUCTS && !seenPages.has(address)) {
    seenPages.add(address);
    let html: string;
    let url: URL;
    try {
      ({ html, url } = await fetchPageHtml(address));
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
      break;
    }
    pages++;
    for (const l of productLinks(html, url, brand)) if (!links.includes(l)) links.push(l);
    address = nextPage(html, url);
  }
  if (pages > 0 && links.length === 0) problems.push("The page shows its products with scripts we can’t read, or has no product links.");

  const b = squash(brand);
  const results = await inTurns(links.slice(0, MAX_PRODUCTS), AT_ONCE, async (link) => {
    const { html, url } = await fetchPageHtml(link);
    return { p: parseProductPage(html, url.href), url: url.href };
  });
  const capital = brand.charAt(0).toUpperCase() + brand.slice(1);
  const base = (link: string, name: string, image: string | null): Found => ({
    key: `shop:${link}`,
    source: "shop",
    brand: capital,
    name,
    category: "other",
    description: null,
    imageUrl: image,
    images: image ? [image] : [],
    photoIsSnapshot: false,
    variants: [],
    barcode: null,
    url: link,
  });
  const left: Found[] = [];
  const leave = (f: Found, reason: LeftReason, detail?: string) => left.push({ ...f, leftReason: reason, leftDetail: detail });

  // First every page as a product, or why it isn't one.
  const candidates: Found[] = [];
  results.forEach((r, i) => {
    const link = links[i];
    if (!r || !link) return;
    if (r.status === "rejected") {
      const why = r.reason instanceof Error ? r.reason.message : String(r.reason);
      leave(base(link, nameFromLink(link), null), "unreadable", why);
      return;
    }
    const { p, url } = r.value;
    if (!p.name || !p.imageUrl) {
      leave(base(url, p.name ?? nameFromLink(url), p.imageUrl), "no_data");
      return;
    }
    const theirBrand = p.brand && squash(p.brand) === b ? p.brand : capital;
    const f: Found = {
      ...base(url, p.name, p.imageUrl),
      brand: theirBrand,
      category: p.category ?? "other",
      images: p.images.length ? p.images : [p.imageUrl],
      variants: p.variants.map((label) => ({ label, barcode: null })),
      barcode: p.variants.length ? null : p.barcode,
    };
    if (p.brand && !squash(p.brand).includes(b) && !b.includes(squash(p.brand))) return leave(f, "other_brand", p.brand);
    const bundle = NOT_ONE.exec(p.name) ?? NOT_ONE.exec(url);
    if (bundle) return leave(f, "bundle", bundle[0]);
    if (words && !words.toLowerCase().split(/\s+/).every((w) => p.name!.toLowerCase().includes(w))) return leave(f, "words");
    candidates.push(f);
  });

  // Minis: left out only when the full size is here too. Then one product per name.
  const fullSizes = new Set(candidates.filter((f) => !MINI.test(f.name)).map((f) => squash(withoutMini(f.name))));
  const found: Found[] = [];
  const names = new Map<string, Found>();
  for (const f of candidates) {
    if (MINI.test(f.name) && fullSizes.has(squash(withoutMini(f.name)))) {
      leave(f, "mini", "the full size is on the page too");
      continue;
    }
    const key = squash(f.name);
    const first = names.get(key);
    if (first) {
      leave(f, "duplicate", first.url ?? undefined);
      continue;
    }
    names.set(key, f);
    found.push(f);
  }
  const refused = left.filter((f) => f.leftReason === "unreadable" && /refused/.test(f.leftDetail ?? "")).length;
  if (refused > 0) problems.push(`The shop refused ${refused} of its product pages (it blocks automated visits).`);
  return { found, left, pages, links: links.length };
}
