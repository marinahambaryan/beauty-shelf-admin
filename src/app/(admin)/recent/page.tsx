import type { Metadata } from "next";
import Link from "next/link";
import { mergeInto, mergeProducts, removeAdded, resolveReports } from "@/actions/recent";
import { PageTitle } from "@/components/fields";
import { ConfirmButton } from "@/components/form";
import { ProductImage } from "@/components/product-image";
import { Empty } from "@/components/shelf";
import { catalogImageUrl, categoryLabel, formatDate, pageNumber } from "@/lib/format";
import { offsetFor, PAGE_SIZE } from "@/lib/page";
import { rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";
import { nameIssues } from "@/lib/names";
import type { RecentlyAdded } from "@/lib/types";

export const metadata: Metadata = { title: "Recently added" };

const REASON_WORD = (n: number) => (n === 1 ? "Reported once" : `Reported ${n} times`);

/** The other active products of each brand, for "Merge into…" on a short name. */
async function brandProducts(brands: string[]) {
  const out = new Map<string, { id: string; name: string }[]>();
  if (brands.length === 0) return out;
  const supabase = await createClient();
  const { data } = await supabase
    .from("products")
    .select("id, name, brands!inner(name)")
    .in("brands.name", [...new Set(brands)])
    .eq("catalog_status", "active")
    .order("name")
    .limit(200);
  for (const p of (data ?? []) as unknown as { id: string; name: string; brands: { name: string } }[]) {
    out.set(p.brands.name, [...(out.get(p.brands.name) ?? []), { id: p.id, name: p.name }]);
  }
  return out;
}

export default async function Recent({ searchParams }: PageProps<"/recent">) {
  const page = pageNumber((await searchParams).page);
  const fetched = await rpc<RecentlyAdded[]>("admin_recently_added", { p_limit: PAGE_SIZE + 1, p_offset: offsetFor(page) });
  const rows = fetched.slice(0, PAGE_SIZE);
  const hasNext = fetched.length > PAGE_SIZE;
  const siblings = await brandProducts(rows.filter((r) => r.short_name).map((r) => r.brand_name));

  return (
    <>
      <PageTitle>Recently added</PageTitle>
      <p className="lede">
        Products people put straight into the catalogue, newest first. Check them after, not before: fix the details
        (a short name like “toner” is flagged), add a photo, merge a duplicate or take it out.
      </p>

      {rows.length > 0 ? (
        <ul className="reviews">
          {rows.map((r) => {
            const archived = r.catalog_status === "archived";
            return (
              <li key={r.submission_id} className="review-row recent-row">
                <span className="thumb"><ProductImage src={catalogImageUrl(r.image_url)} alt="" /></span>
                <div>
                  <Link href={`/products/${r.product_id}`}>{r.name}</Link>
                  <p className="recent-meta">
                    {[r.brand_name, r.category ? categoryLabel(r.category) : null, r.variant_label, r.new_product ? null : "added to an existing product"]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <small>
                    {r.added_by ? `Added by ${r.added_by}` : "Added by someone who has since left"} · {formatDate(r.created_at)}
                  </small>
                  <div className="flags">
                    {archived && <span className="flag flag-quiet">Removed</span>}
                    {r.short_name && !archived && <span className="flag">Short name: add the full one</span>}
                    {!archived && nameIssues(r.name).map((i) => <span key={i} className="flag">{i}</span>)}
                    {!r.image_url && <span className="flag flag-quiet">{r.has_their_photo ? "No photo · theirs offered" : "No photo"}</span>}
                    {r.duplicate_id && !archived && (
                      <span className="flag">
                        Looks like <Link href={`/products/${r.duplicate_id}`}>{r.duplicate_name}</Link>
                      </span>
                    )}
                    {r.open_reports > 0 && <span className="flag">{REASON_WORD(r.open_reports)}</span>}
                  </div>
                </div>
                <div className="recent-actions">
                  <Link className="button button-secondary" href={`/products/${r.product_id}`}>Fix</Link>
                  {r.duplicate_id && !archived && (
                    <ConfirmButton
                      label="Merge"
                      title={`Merge ${r.name} into ${r.duplicate_name}?`}
                      body={`Its shades, sizes, shop links, reviews and people's entries move to ${r.duplicate_name}. ${r.name} is archived.`}
                      action={mergeProducts.bind(null, r.product_id, r.duplicate_id)}
                    />
                  )}
                  {r.short_name && !archived && (siblings.get(r.brand_name) ?? []).some((p) => p.id !== r.product_id) && (
                    <ConfirmButton
                      label="Merge into…"
                      title={`Which ${r.brand_name} product is “${r.name}”?`}
                      body="Its people's entries, reviews and shop links move there, and this one is archived."
                      action={mergeInto.bind(null, r.product_id)}
                    >
                      <label className="field">
                        <span>It’s this one</span>
                        <select name="into" required defaultValue="">
                          <option value="" disabled>Choose a product</option>
                          {(siblings.get(r.brand_name) ?? [])
                            .filter((p) => p.id !== r.product_id)
                            .map((p) => (
                              <option key={p.id} value={p.id}>{p.name}</option>
                            ))}
                        </select>
                      </label>
                    </ConfirmButton>
                  )}
                  {r.open_reports > 0 && (
                    <ConfirmButton
                      label="Clear reports"
                      title={`Clear the reports on ${r.name}?`}
                      body="Do this once you've fixed it or checked it's fine."
                      action={resolveReports.bind(null, r.product_id)}
                    />
                  )}
                  {!archived && (
                    <ConfirmButton
                      label="Remove"
                      title={`Remove ${r.name} from the catalogue?`}
                      body="It's archived: nobody can find or add it, and people who have it keep their entry. You can restore it from Products."
                      action={removeAdded.bind(null, r.product_id)}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty>{page > 1 ? "Nothing more." : "Products people add will show up here."}</Empty>
      )}

      {(page > 1 || hasNext) && (
        <nav className="pager" aria-label="Pages">
          {page > 1 ? <Link href={`/recent?page=${page - 1}`}>Previous</Link> : <span />}
          <span>Page {page}</span>
          {hasNext ? <Link href={`/recent?page=${page + 1}`}>Next</Link> : <span />}
        </nav>
      )}
    </>
  );
}
