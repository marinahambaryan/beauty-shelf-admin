import "server-only";
import { findBrandSite, type Found, obfProducts, shopifyProducts, webProducts } from "@/lib/import-sources";
import type { Checked, Verdict } from "@/lib/product-check";
import { brandFor } from "@/lib/brands";
import { RpcError, rpc } from "@/lib/rpc";
import { findBrandPage, isPageAddress, leftSummary, shopListingProducts } from "@/lib/shop-listing";
import { createClient } from "@/lib/supabase/server";
import { searchConfigured } from "@/lib/web-search";

/**
 * Saved "Add from the web" searches (D94): one batch per brand (and words), its products with
 * their check, the admin's changes and what became of each. Stored in import_batches and
 * import_items (admins only); cut-outs in the private import-previews bucket.
 */
export const PREVIEWS = "import-previews";

export type Edits = { name?: string; category?: Found["category"]; verdict?: Verdict; photo?: string | null };
export type StoredCheck = Omit<Checked, "preview"> & { previewPath: string | null };
export type ItemStatus = "open" | "added" | "held" | "skipped" | "left";
export type Item = {
  id: string;
  key: string;
  found: Found;
  check: StoredCheck | null;
  edits: Edits;
  status: ItemStatus;
  product_id: string | null;
  is_new: boolean;
};
export type BatchSummary = {
  id: string;
  brand: string;
  words: string;
  site: string | null;
  source_note: string | null;
  searched_at: string;
  found: number;
  added: number;
  held: number;
  skipped: number;
  approved: number;
  look: number;
  unchecked: number;
};

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** "www.brand.com/en" or "https://brand.com" → "brand.com". */
export function siteOf(input: string | null | undefined) {
  if (!input) return null;
  try {
    return new URL(/^https?:\/\//.test(input) ? input : `https://${input}`).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Shops that sell many brands: given one, its page for the brand is read (D96). */
const SHOPS = /(^|\.)(yesstyle|stylevana|oliveyoung|sephora|ulta|cultbeauty|lookfantastic|boots|notino|douglas|beautybay|jolse|sokoglam|dermstore|spacenk|amazon|iherb|goldapple|letu|wildberries|ozon)\./i;

/** The brand at a shop: its brand page there (pasted, or found), every product on it, plus Open Beauty Facts. */
async function runShopSearch(brand: string, words: string, input: string) {
  const problems: string[] = [];
  const page = isPageAddress(input) ? (/^https?:\/\//.test(input) ? input : `https://${input}`) : await findBrandPage(input, brand);
  const host = siteOf(input) ?? input;
  const [shop, fromObf] = await Promise.all([
    page ? shopListingProducts(page, brand, words, problems) : Promise.resolve({ found: [] as Found[], left: [] as Found[], pages: 0, links: 0 }),
    obfProducts(brand, words),
  ]);
  const note = !page
    ? `Couldn’t find ${brand}’s page on ${host}. Paste the address of that page (where the shop lists ${brand}’s products).`
    : shop.found.length
      ? `${shop.links} product links on ${host}${shop.pages > 1 ? ` (${shop.pages} pages)` : ""}: ${shop.found.length} products${shop.left.length ? ` · left out ${leftSummary(shop.left)}` : ""}.${problems.find((p) => /refused/.test(p)) ? " Some pages refused us." : ""}`
      : `Nothing could be read from ${brand}’s page on ${host}${problems[0] ? `: ${problems[0]}` : "."} These come from Open Beauty Facts.`;
  const seen = new Set<string>();
  const found = [...shop.found, ...fromObf].filter((f) => {
    const k = squash(f.name);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { site: page ?? host, note, found, left: shop.left };
}

/** The three sources, best first, without repeats (D92). */
async function runSearch(brand: string, words: string, siteInput: string | null) {
  // A shop that sells many brands, or a page address: read the brand's page there (D96).
  if (siteInput && (SHOPS.test(siteOf(siteInput) ?? "") || isPageAddress(siteInput))) return runShopSearch(brand, words, siteInput);
  const typed = siteOf(siteInput);
  const [brandSite, fromObf] = await Promise.all([
    typed ? Promise.resolve({ site: typed, shopify: null }) : findBrandSite(brand),
    obfProducts(brand, words),
  ]);
  const site = brandSite?.site ?? null;
  const problems: string[] = [];
  const fromSite = site ? (brandSite?.shopify && !words ? brandSite.shopify : await shopifyProducts(site, brand, words, problems)) : null;
  const fromWeb = site && fromSite === null && searchConfigured() ? await webProducts(site, brand, words, problems) : [];
  const refused = problems.find((p) => /refused/.test(p));
  const note = !site
    ? "Couldn’t find the brand’s own site, so only Open Beauty Facts was searched. Search again with its address."
    : fromSite
      ? `Read every product on ${site}, the brand’s own shop.`
      : refused
        ? `${site} refused to let us read it (it blocks automated visits), so these come from Open Beauty Facts; photos are looked for on the web for each one.`
        : fromWeb.length
          ? `${site} doesn’t list its products openly, so these are product pages found on it.`
          : `Nothing could be read from ${site}${problems[0] ? ` (${problems[0]})` : ""}, so these come from Open Beauty Facts; photos are looked for on the web for each one.`;
  const seen = new Set<string>();
  const found = [...(fromSite ?? []), ...fromWeb, ...fromObf].filter((f) => {
    const k = squash(f.name);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { site, note, found, left: [] as Found[] };
}

/**
 * Searches and saves: a new batch, or the same brand's batch again. Products already in it keep
 * their check, changes and status; ones it didn't have before are marked new.
 */
export async function saveSearch(brand: string, words: string, siteInput: string | null) {
  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("import_batches")
    .select("id, site")
    .ilike("brand", brand.replace(/[%_\\]/g, "\\$&"))
    .ilike("words", words.replace(/[%_\\]/g, "\\$&"))
    .maybeSingle();
  // The brand's own page in the console knows where its products are (D97).
  const theBrand = await brandFor(brand);
  const input = siteInput ?? existing?.site ?? theBrand?.shop_pages?.[0] ?? theBrand?.site ?? null;
  const { site, note, found, left } = await runSearch(brand, words, input);
  // And remembers where they came from, for next time.
  if (theBrand && input) {
    const isShop = /^https?:\/\//.test(input) || SHOPS.test(siteOf(input) ?? "");
    const page = isShop && site && /^https:\/\//.test(site) ? site : null;
    const shopPages = page && !theBrand.shop_pages.includes(page) ? [...theBrand.shop_pages, page] : theBrand.shop_pages;
    const ownSite = !isShop ? (siteOf(input) ?? theBrand.site) : theBrand.site;
    if (shopPages !== theBrand.shop_pages || ownSite !== theBrand.site) {
      await rpc("admin_save_brand_details", { p_id: theBrand.id, p_aliases: theBrand.aliases, p_site: ownSite, p_shop_pages: shopPages }).catch(() => {});
    }
  }

  let batchId = existing?.id as string | undefined;
  if (batchId) {
    await supabase.from("import_batches").update({ site, source_note: note, searched_at: new Date().toISOString() }).eq("id", batchId);
  } else {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from("import_batches")
      .insert({ brand, words, site, source_note: note, created_by: user?.id ?? null })
      .select("id")
      .single();
    if (error || !data) throw new RpcError("The search couldn’t be saved. Try again.");
    batchId = data.id as string;
  }

  const { data: had } = await supabase.from("import_items").select("key, status").eq("batch_id", batchId);
  const statusOf = new Map((had ?? []).map((r) => [r.key as string, r.status as ItemStatus]));
  await supabase.from("import_items").update({ is_new: false }).eq("batch_id", batchId);
  const known = found.filter((f) => statusOf.has(f.key)).map((f) => ({ batch_id: batchId, key: f.key, found: f }));
  const fresh = found.filter((f) => !statusOf.has(f.key)).map((f) => ({ batch_id: batchId, key: f.key, found: f, is_new: Boolean(existing) }));
  if (known.length) await supabase.from("import_items").upsert(known, { onConflict: "batch_id,key" });
  // Left out before, a product now: back to deciding.
  const back = found.filter((f) => statusOf.get(f.key) === "left").map((f) => f.key);
  if (back.length) await supabase.from("import_items").update({ status: "open" }).eq("batch_id", batchId).in("key", back);
  if (fresh.length) {
    const { error } = await supabase.from("import_items").insert(fresh);
    if (error) throw new RpcError("The products found couldn’t be saved. Try again.");
  }
  // What was left out, with why; one the admin already brought in keeps its status.
  const leftKnown = left.filter((f) => statusOf.has(f.key) && statusOf.get(f.key) === "left").map((f) => ({ batch_id: batchId, key: f.key, found: f }));
  const leftFresh = left.filter((f) => !statusOf.has(f.key) && !found.some((x) => x.key === f.key)).map((f) => ({ batch_id: batchId, key: f.key, found: f, status: "left" }));
  if (leftKnown.length) await supabase.from("import_items").upsert(leftKnown, { onConflict: "batch_id,key" });
  if (leftFresh.length) await supabase.from("import_items").insert(leftFresh);
  return { batchId, added: existing ? fresh.length : 0 };
}

const verdictOf = (row: { check: StoredCheck | null; edits: Edits }) => row.edits?.verdict ?? row.check?.verdict ?? null;

export async function listBatches(): Promise<BatchSummary[]> {
  const supabase = await createClient();
  const { data: batches } = await supabase
    .from("import_batches")
    .select("id, brand, words, site, source_note, searched_at")
    .order("searched_at", { ascending: false })
    .limit(30);
  if (!batches?.length) return [];
  const { data: items } = await supabase
    .from("import_items")
    .select("batch_id, status, check, edits")
    .in(
      "batch_id",
      batches.map((b) => b.id),
    )
    .limit(10000);
  return batches.map((b) => {
    const mine = (items ?? []).filter((i) => i.batch_id === b.id) as { status: ItemStatus; check: StoredCheck | null; edits: Edits }[];
    const open = mine.filter((i) => i.status === "open");
    const kept = mine.filter((i) => i.status !== "left");
    return {
      ...(b as Omit<BatchSummary, "found" | "added" | "held" | "skipped" | "approved" | "look" | "unchecked">),
      found: kept.length,
      added: mine.filter((i) => i.status === "added").length,
      held: mine.filter((i) => i.status === "held").length,
      skipped: mine.filter((i) => i.status === "skipped").length,
      approved: open.filter((i) => verdictOf(i) === "approved").length,
      look: open.filter((i) => verdictOf(i) === "review").length,
      unchecked: open.filter((i) => !i.check).length,
    };
  });
}

/** Products of the brand already in the catalogue, by name and by barcode. */
async function inCatalogue(brand: string) {
  const supabase = await createClient();
  const known = await brandFor(brand);
  const query = supabase.from("products").select("id, name, brands!inner(name), product_variants(barcode)");
  const { data } = await (known ? query.eq("brand_id", known.id) : query.ilike("brands.name", brand)).limit(2000);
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

export type LoadedItem = Item & { previewUrl: string | null; existingId: string | null };

export async function loadBatch(id: string) {
  const supabase = await createClient();
  const { data: batch } = await supabase
    .from("import_batches")
    .select("id, brand, words, site, source_note, searched_at")
    .eq("id", id)
    .maybeSingle();
  if (!batch) return null;
  const { data: rows } = await supabase
    .from("import_items")
    .select("id, key, found, check, edits, status, product_id, is_new")
    .eq("batch_id", id)
    .order("created_at")
    .limit(2000);
  const items = (rows ?? []) as Item[];
  const paths = items.map((i) => i.check?.previewPath).filter((p): p is string => Boolean(p));
  const signed = new Map<string, string>();
  for (let i = 0; i < paths.length; i += 200) {
    const { data } = await supabase.storage.from(PREVIEWS).createSignedUrls(paths.slice(i, i + 200), 3600);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }
  const existing = await inCatalogue(batch.brand as string);
  return {
    batch: batch as { id: string; brand: string; words: string; site: string | null; source_note: string | null; searched_at: string },
    items: items.map((i) => ({
      ...i,
      edits: i.edits ?? {},
      previewUrl: i.check?.previewPath ? (signed.get(i.check.previewPath) ?? null) : null,
      existingId: i.status === "open" ? existing(i.found) : null,
    })) as LoadedItem[],
  };
}
