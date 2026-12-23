// Copied from the app (beauty-shelf/supabase/functions/_shared/product-page.ts): how a product page
// is read. Keep the two in step when one changes.
// Reads a shop's product page into the few facts Beauty Shelf needs (DECISIONS.md D34).
// Pure code with no Deno or browser APIs, so the app's tests can run it on saved pages.
// Sources, best first: the schema.org Product data shops publish for search engines
// (JSON-LD), Shopify's product JSON, then the share-preview tags (Open Graph), then <title>.

export type Category = 'makeup' | 'skincare' | 'fragrance' | 'haircare' | 'body' | 'tools' | 'other';

export type LinkProduct = {
  brand: string | null;
  name: string | null;
  /** The shade or size in the link, when the page says which one it is. */
  variant: string | null;
  /** Every shade or size the page lists (at most 30). */
  variants: string[];
  /** A guess from the page's words; the person confirms it. */
  category: Category | null;
  imageUrl: string | null;
  /** Every product photo on the page (at most 6), for the catalogue reviewer to look at. */
  images: string[];
  barcode: string | null;
  /** The shop's address, e.g. "glowmart.com". */
  site: string;
};

export type LinkLookup = {
  product: LinkProduct;
  /** Which of brand, name and photo the page didn't give. */
  missing: ('brand' | 'name' | 'photo')[];
  /** The same product already in the catalogue. */
  match: { productId: string; variantId: string | null; brand: string; name: string; imagePath: string | null } | null;
  /** The address after redirects; saved with the product. */
  sourceUrl: string;
};

const MAX_VARIANTS = 30;
const MAX_IMAGES = 6;

/** Distinct web addresses, in order, at most six. */
const uniqueImages = (list: (string | null)[]): string[] =>
  [...new Set(list.filter((u): u is string => Boolean(u)))].slice(0, MAX_IMAGES);

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

const clean = (v: unknown, max = 200): string | null => {
  if (typeof v !== 'string') return null;
  const s = decodeEntities(v)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s ? s.slice(0, max) : null;
};

const absolute = (u: unknown, base: string): string | null => {
  if (typeof u !== 'string' || !u.trim()) return null;
  try {
    const url = new URL(u.trim().startsWith('//') ? `https:${u.trim()}` : u.trim(), base);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
};

export const siteOf = (pageUrl: string) => {
  try {
    return new URL(pageUrl).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

const barcodeOf = (v: unknown): string | null => {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.replace(/\D/g, '') : '';
  return /^\d{8,14}$/.test(s) ? s : null;
};

/** "Dew Drops Toner" from "Selin Dew Drops Toner | Glowmart" when the brand is Selin. */
export function tidyName(name: string | null, brand: string | null, site: string): string | null {
  if (!name) return null;
  let n = name;
  // Drop a trailing " | Shop" or " - Shop" that names the site.
  const siteWord = site.split('.')[0]?.toLowerCase() ?? '';
  n = n.replace(/\s+[|–—-]\s+([^|–—-]+)$/u, (m, tail: string) =>
    siteWord && tail.toLowerCase().replace(/\s/g, '').includes(siteWord) ? '' : m,
  );
  // "BB Cream - 6 Colors", "Cushion (3 Shades)": how many there are isn't part of the name (D108).
  n = n.replace(/\s*(?:[-–—,:]\s*|\()\d+\s+(?:colou?rs?|shades?|types?|tones?|scents?|options?|kinds?)\)?\s*$/iu, '');
  if (brand && n.toLowerCase().startsWith(`${brand.toLowerCase()} `) && n.length > brand.length + 2) {
    n = n.slice(brand.length).replace(/^[\s:–—-]+/u, '');
  }
  return n.trim() || null;
}

// Checked in this order; the first that matches wins. Specific groups come first so a
// "Volume & Curl Mascara" is makeup (not haircare) and a "Lash Curler" is a tool.
// Every word may take a plural ending: "face creams", "lipsticks", "brushes".
const words = (list: string) => new RegExp(`\\b(?:${list})(?:e?s)?\\b`, 'i');
const CATEGORY_WORDS: [Category, RegExp][] = [
  ['fragrance', words('eaux? de (?:parfum|toilette|cologne)|parfum|perfume|fragrance|cologne|body mist|body spray|hair mist|extrait')],
  ['tools', words('brush|sponge|curler|tweezer|sharpener|applicator|razor|blender|gua sha|jade roller|face roller|nail file')],
  // Eye and brow products before haircare: lash and brow serums, "curl" mascaras.
  ['makeup', words('mascara|lash|eyelash|brow|eyebrow|eyeliner|kohl')],
  ['body', words('body (?:lotion|wash|oil|butter|scrub|cream|powder|serum|care|milk|balm|sunscreen|spf)|hand (?:cream|balm|wash|lotion)|foot (?:cream|balm)|shower|deodorant|antiperspirant|bath|hair removal')],
  ['haircare', words('shampoo|conditioner|hair|scalp|curl')],
  // Skincare that a later makeup or fragrance word would otherwise take: a cleansing powder, a
  // sleeping pack, a spot patch, toner pads (D104).
  ['skincare', words('cleansing (?:balm|oil|water|foam|milk|gel|powder|pad)|enzyme powder|sleeping (?:pack|mask)|(?:spot|pimple|acne|blemish|eye|nose) patch|(?:toner|cotton|peeling|exfoliating|glow) pad|clay pack|wash-off pack|micellar')],
  // Lip care is skincare, before the lip makeup below: a lip balm, mask or scrub, a chapstick.
  ['skincare', words('lip ?(?:balm|mask|scrub|care|treatment|butter|repair|sleeping mask)|chap ?stick|protector labial|baume (?:à |a )?l[eè]vres|bálsamo labial')],
  ['makeup', words('lip|lipstick|gloss|lip (?:gloss|liner|tint|oil)|eyeshadow|foundation|concealer|blush|bronzer|highlighter|primer|setting (?:spray|powder|mist)|powder|palette|cushion|nail polish|nail lacquer|make ?up|bb cream|cc cream|tinted (?:moisturi[sz]er|sunscreen|balm)|skin tint')],
  ['skincare', words('serum|toner|cleanser|cleansing|moisturi[sz]er|cream|essence|sunscreen|sun cream|sun stick|spf|mask|exfoliant|peel|peeling|retinol|ampoule|face oil|eye cream|lotion|gel|emulsion|milk|balm|mist|spray|patch|pad|pack|skin ?care|face care|facial')],
];

// "Fragrance-free", "without perfume", "oil-free": what a product leaves out says nothing about what it is.
const SCENT = '(?:fragrance|perfume|parfum|scent)s?';
const LEFT_OUT = [
  // An ingredient list names "Parfum" in most creams: from "Ingredients:" to the end of its paragraph (D104).
  /\b(?:ingredients?|inci|composition|full ingredients list)\s*:[^\n]*/gi,
  /\b[a-z]+[\s-]*free\b/gi,
  // "No fragrance", "without added synthetic perfume", "free from artificial scents".
  new RegExp(`\\b(?:no|without|zero|free\\s+(?:from|of))\\s+(?:[a-z]+\\s+){0,2}${SCENT}\\b`, 'gi'),
  // "Fragrance: none", "Scent – no".
  new RegExp(`\\b${SCENT}\\s*[:–—-]\\s*(?:none|no|0|free)\\b`, 'gi'),
  /\bunscented\b/gi,
];
const withoutLeftOut = (text: string) => LEFT_OUT.reduce((t, re) => t.replace(re, ' '), text);

function categoryOf(text: string): Category | null {
  const t = withoutLeftOut(text);
  for (const [cat, re] of CATEGORY_WORDS) if (re.test(t)) return cat;
  return null;
}

/**
 * Guesses a category from texts given strongest first (e.g. the shop's own category, then
 * the product name, then its description). The first text that names a category decides,
 * so one word in a marketing paragraph can't outvote the product's name.
 */
export function guessCategory(...texts: (string | null | undefined)[]): Category | null {
  for (const text of texts) {
    if (!text) continue;
    const cat = categoryOf(text);
    if (cat) return cat;
  }
  return null;
}

// ---------------------------------------------------------------------------
// JSON-LD (schema.org)
// ---------------------------------------------------------------------------
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const typesOf = (o: Json): string[] => {
  const t = o['@type'];
  return (Array.isArray(t) ? t : [t]).filter((x): x is string => typeof x === 'string');
};

/** Every JSON-LD object on the page, with @graph and arrays flattened. */
export function jsonLdObjects(html: string): Json[] {
  const out: Json[] = [];
  const re = /<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    const raw = (m[1] ?? '').replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '').trim();
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      continue;
    }
    const walk = (v: unknown, depth: number) => {
      if (depth > 4) return;
      if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1));
      else if (isObj(v)) {
        out.push(v);
        if (Array.isArray(v['@graph'])) walk(v['@graph'], depth + 1);
      }
    };
    walk(data, 0);
  }
  return out;
}

const allImages = (v: unknown, base: string): (string | null)[] => {
  if (Array.isArray(v)) return v.flatMap((x) => allImages(x, base));
  if (isObj(v)) return [absolute(v.url ?? v.contentUrl, base)];
  return [absolute(v, base)];
};
const firstImage = (v: unknown): unknown => {
  if (Array.isArray(v)) return firstImage(v[0]);
  if (isObj(v)) return v.url ?? v.contentUrl;
  return v;
};
const brandName = (v: unknown): string | null => (isObj(v) ? clean(v.name, 120) : clean(v, 120));

/** A product variant's own label: its size, colour or shade, else what its name adds. */
function variantLabel(v: Json, baseName: string | null): string | null {
  const direct = clean(v.size, 120) ?? clean(v.color, 120) ?? clean(v.pattern, 120);
  if (direct) return direct;
  const name = clean(v.name, 200);
  if (name && baseName && name.toLowerCase().startsWith(baseName.toLowerCase()) && name.length > baseName.length) {
    return name.slice(baseName.length).replace(/^[\s,–—-]+/u, '').trim() || null;
  }
  return null;
}

function fromJsonLd(objects: Json[], pageUrl: string) {
  const group = objects.find((o) => typesOf(o).includes('ProductGroup'));
  const product = group ?? objects.find((o) => typesOf(o).includes('Product'));
  if (!product) return null;
  const name = clean(product.name);
  const variantsRaw = (Array.isArray(product.hasVariant) ? product.hasVariant : []).filter(isObj);
  const labels = variantsRaw.map((v) => variantLabel(v, name)).filter((l): l is string => Boolean(l));
  // Which variant the link points at: Shopify-style ?variant=, else the matching url, else the product itself.
  const page = new URL(pageUrl);
  const picked =
    variantsRaw.find((v) => {
      const u = absolute(v.url ?? (isObj(v.offers) ? v.offers.url : undefined), pageUrl);
      if (!u) return false;
      const vu = new URL(u);
      const id = page.searchParams.get('variant');
      return id ? vu.searchParams.get('variant') === id : vu.pathname === page.pathname && vu.search === page.search;
    }) ?? null;
  const self = picked ?? (group ? null : product);
  return {
    brand: brandName(product.brand) ?? brandName(product.manufacturer),
    name,
    variant: picked ? variantLabel(picked, name) : group ? null : variantLabel(product, null),
    variants: [...new Set(labels)],
    imageUrl: absolute(firstImage(picked?.image ?? product.image), pageUrl),
    images: uniqueImages([
      ...allImages(picked?.image, pageUrl),
      ...allImages(product.image, pageUrl),
      ...variantsRaw.flatMap((v) => allImages(v.image, pageUrl)),
    ]),
    barcode:
      barcodeOf(self?.gtin13) ?? barcodeOf(self?.gtin12) ?? barcodeOf(self?.gtin14) ?? barcodeOf(self?.gtin8) ?? barcodeOf(self?.gtin),
    description: clean(product.description, 500),
    category: clean(product.category, 200),
  };
}

// ---------------------------------------------------------------------------
// Meta tags and title
// ---------------------------------------------------------------------------
export function metaTags(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const m of html.matchAll(/<meta\s+[^>]*>/gi)) {
    const tag = m[0];
    const key = /(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const content = /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(tag);
    const value = content?.[1] ?? content?.[2];
    if (key && value !== undefined && !tags.has(key)) tags.set(key, value);
  }
  return tags;
}

// ---------------------------------------------------------------------------
// Shopify product JSON (<product url>.js)
// ---------------------------------------------------------------------------
export function fromShopifyJson(data: unknown, pageUrl: string): (LinkProduct & { description: string | null }) | null {
  if (!isObj(data) || typeof data.title !== 'string') return null;
  const variants = (Array.isArray(data.variants) ? data.variants : []).filter(isObj);
  const id = new URL(pageUrl).searchParams.get('variant');
  const picked = (id && variants.find((v) => String(v.id) === id)) || (variants.length === 1 ? variants[0] : null) || null;
  const label = (v: Json) => {
    const t = clean(v.title, 120);
    return t && t.toLowerCase() !== 'default title' ? t : null;
  };
  const labels = variants.map(label).filter((l): l is string => Boolean(l));
  const site = siteOf(pageUrl);
  const brand = clean(data.vendor, 120);
  const description = clean(data.description, 500);
  return {
    brand,
    name: tidyName(clean(data.title), brand, site),
    variant: picked ? label(picked) : null,
    variants: [...new Set(labels)].slice(0, MAX_VARIANTS),
    category: guessCategory(clean(data.type), clean(data.title), description),
    imageUrl: absolute(
      (picked && isObj(picked.featured_image) ? picked.featured_image.src : undefined) ??
        data.featured_image ??
        (Array.isArray(data.images) ? data.images[0] : undefined),
      pageUrl,
    ),
    images: uniqueImages((Array.isArray(data.images) ? data.images : []).map((u) => absolute(u, pageUrl))),
    barcode: picked ? barcodeOf(picked.barcode) : null,
    site,
    description,
  };
}

/** Product pages on Shopify shops live at /products/<handle>; their JSON is at the same path + ".js". */
export function shopifyJsonUrl(pageUrl: string): string | null {
  try {
    const u = new URL(pageUrl);
    if (!/\/products\/[^/]+\/?$/.test(u.pathname)) return null;
    const json = new URL(u.toString());
    json.pathname = u.pathname.replace(/\/$/, '') + '.js';
    json.search = '';
    json.hash = '';
    return json.toString();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The whole page
// ---------------------------------------------------------------------------
export function parseProductPage(html: string, pageUrl: string): LinkProduct {
  const site = siteOf(pageUrl);
  const ld = fromJsonLd(jsonLdObjects(html), pageUrl);
  const meta = metaTags(html);
  const title = clean(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]);
  const brand = ld?.brand ?? clean(meta.get('product:brand'), 120) ?? clean(meta.get('og:brand'), 120);
  const rawName = ld?.name ?? clean(meta.get('og:title')) ?? clean(meta.get('twitter:title')) ?? title;
  const name = tidyName(rawName, brand, site);
  const description = ld?.description ?? clean(meta.get('og:description'), 500) ?? clean(meta.get('description'), 500);
  return {
    brand,
    name,
    variant: ld?.variant ?? null,
    variants: (ld?.variants ?? []).slice(0, MAX_VARIANTS),
    category: guessCategory(ld?.category, rawName, description),
    imageUrl: ld?.imageUrl ?? absolute(meta.get('og:image:secure_url') ?? meta.get('og:image') ?? meta.get('twitter:image'), pageUrl),
    images: uniqueImages([
      ...(ld?.images ?? []),
      absolute(meta.get('og:image:secure_url') ?? meta.get('og:image'), pageUrl),
      absolute(meta.get('twitter:image'), pageUrl),
    ]),
    barcode: ld?.barcode ?? barcodeOf(meta.get('product:retailer_item_id')) ?? null,
    site,
  };
}

/** Fills what the first source lacks from the second (e.g. Shopify JSON, then the page). */
export function mergeProducts(a: LinkProduct, b: LinkProduct): LinkProduct {
  return {
    brand: a.brand ?? b.brand,
    name: a.name ?? b.name,
    variant: a.variant ?? b.variant,
    variants: a.variants.length ? a.variants : b.variants,
    category: a.category ?? b.category,
    imageUrl: a.imageUrl ?? b.imageUrl,
    images: uniqueImages([...a.images, ...b.images]),
    barcode: a.barcode ?? b.barcode,
    site: a.site || b.site,
  };
}

export function missingOf(p: LinkProduct): LinkLookup['missing'] {
  const m: LinkLookup['missing'] = [];
  if (!p.brand) m.push('brand');
  if (!p.name) m.push('name');
  if (!p.imageUrl) m.push('photo');
  return m;
}

// ---------------------------------------------------------------------------
// Which addresses the server may visit
// ---------------------------------------------------------------------------
/** Normalises what someone pasted: trims, adds https:// when missing, refuses anything but a public web page. */
export function normaliseLink(input: string): URL | null {
  const raw = input.trim().split(/\s+/).find((w) => /^(https?:\/\/)?[^\s/]+\.[^\s/]{2,}/i.test(w));
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '80' && url.port !== '443') return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || host === 'localhost') return null;
  if (isPrivateAddress(host.replace(/^\[|\]$/g, ''))) return null;
  url.hash = '';
  return url;
}

/** True for loopback, private, link-local, carrier-grade NAT and other non-public addresses. */
export function isPrivateAddress(host: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (host.includes(':')) {
    const h = host.toLowerCase();
    if (h === '::' || h === '::1') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    if (mapped?.[1]) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(h);
  }
  return false;
}
