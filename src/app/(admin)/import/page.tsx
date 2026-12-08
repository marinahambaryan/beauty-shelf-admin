import type { Metadata } from "next";
import { PageTitle } from "@/components/fields";
import { ImportList } from "@/components/import-list";
import { textParam } from "@/lib/format";
import { findBrandSite, type Found, obfProducts, shopifyProducts, webProducts } from "@/lib/import-sources";
import { createClient } from "@/lib/supabase/server";
import { searchConfigured } from "@/lib/web-search";

export const metadata: Metadata = { title: "Add from the web" };

/** "www.brand.com/en" or "https://brand.com" → "brand.com". */
function siteOf(input: string | undefined) {
  if (!input) return null;
  try {
    return new URL(/^https?:\/\//.test(input) ? input : `https://${input}`).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Products of the brand already in the catalogue, by name and by barcode. */
async function inCatalogue(brand: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("products")
    .select("id, name, brands!inner(name), product_variants(barcode)")
    .ilike("brands.name", brand)
    .limit(1000);
  const names = new Map<string, string>();
  const codes = new Map<string, string>();
  for (const p of (data ?? []) as unknown as { id: string; name: string; product_variants: { barcode: string | null }[] }[]) {
    names.set(squash(p.name), p.id);
    for (const v of p.product_variants) if (v.barcode) codes.set(v.barcode, p.id);
  }
  return (f: Found) =>
    names.get(squash(f.name)) ??
    (f.barcode ? codes.get(f.barcode) : undefined) ??
    f.variants.map((v) => (v.barcode ? codes.get(v.barcode) : undefined)).find(Boolean) ??
    null;
}

export default async function AddFromWeb({ searchParams }: PageProps<"/import">) {
  const q = await searchParams;
  const brand = textParam(q.brand)?.trim().slice(0, 120) ?? "";
  const words = textParam(q.words)?.trim().slice(0, 120) ?? "";
  const siteInput = textParam(q.site)?.trim();

  let site: string | null = null;
  let siteNote: string | null = null;
  let found: Found[] = [];
  if (brand) {
    const typed = siteOf(siteInput);
    const [brandSite, fromObf] = await Promise.all([
      typed ? Promise.resolve({ site: typed, shopify: null }) : findBrandSite(brand),
      obfProducts(brand, words),
    ]);
    site = brandSite?.site ?? null;
    // Its whole Shopify list (already read when found by its address), narrowed to the words.
    const fromSite = site
      ? brandSite?.shopify && !words
        ? brandSite.shopify
        : await shopifyProducts(site, brand, words)
      : null;
    // Not a Shopify shop: read product pages found on its own site instead.
    const fromWeb = site && fromSite === null && searchConfigured() ? await webProducts(site, brand, words) : [];
    siteNote = !site
      ? "Couldn’t find the brand’s own site, so only Open Beauty Facts was searched. Paste the site’s address to read its shop."
      : fromSite
        ? `Read every product on ${site}, the brand’s own shop.`
        : `${site} doesn’t list its products openly, so these are product pages found on it.`;
    // The brand's own shop first; Open Beauty Facts adds what it doesn't have (and barcodes).
    const seen = new Set<string>();
    found = [...(fromSite ?? []), ...fromWeb, ...fromObf].filter((f) => {
      const k = squash(f.name);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  const existing = brand ? await inCatalogue(brand) : () => null;
  const rows = found.map((f) => ({ ...f, existingId: existing(f) }));

  return (
    <>
      <PageTitle>Add from the web</PageTitle>
      <p className="lede">
        Find a brand&rsquo;s products and add the ones you want to the catalogue at once, with their photos cut out for the
        shelf, shades or sizes, barcodes and a Where to buy link. They&rsquo;re public straight away.
      </p>

      <form method="get" className="import-search">
        <label className="field">
          <span>Brand</span>
          <input name="brand" defaultValue={brand} required maxLength={120} placeholder="Anua" />
        </label>
        <label className="field">
          <span>Only these (optional)</span>
          <input name="words" defaultValue={words} maxLength={120} placeholder="toner" />
        </label>
        <label className="field">
          <span>Brand&rsquo;s site (optional)</span>
          <input name="site" defaultValue={siteInput ?? ""} maxLength={200} placeholder="anua.global" />
        </label>
        <button type="submit" className="button button-secondary">Find products</button>
      </form>

      {brand && (
        <>
          {siteNote && <p className="aside">{siteNote}{searchConfigured() ? "" : " Web search needs BRAVE_SEARCH_API_KEY."}</p>}
          <ImportList key={`${brand}|${words}|${site}`} rows={rows} />
        </>
      )}
    </>
  );
}
