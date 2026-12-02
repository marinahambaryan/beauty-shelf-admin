import type { Metadata } from "next";
import Link from "next/link";
import { mergeProducts, removeAdded, resolveReports } from "@/actions/recent";
import { PageTitle } from "@/components/fields";
import { ConfirmButton } from "@/components/form";
import { ProductImage } from "@/components/product-image";
import { Empty } from "@/components/shelf";
import { catalogImageUrl, formatDate, pageNumber } from "@/lib/format";
import { offsetFor, PAGE_SIZE } from "@/lib/page";
import { rpc } from "@/lib/rpc";
import type { RecentlyAdded } from "@/lib/types";

export const metadata: Metadata = { title: "Recently added" };

const REASON_WORD = (n: number) => (n === 1 ? "Reported once" : `Reported ${n} times`);

export default async function Recent({ searchParams }: PageProps<"/recent">) {
  const page = pageNumber((await searchParams).page);
  const fetched = await rpc<RecentlyAdded[]>("admin_recently_added", { p_limit: PAGE_SIZE + 1, p_offset: offsetFor(page) });
  const rows = fetched.slice(0, PAGE_SIZE);
  const hasNext = fetched.length > PAGE_SIZE;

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
                    {[r.brand_name, r.variant_label, r.new_product ? null : "added to an existing product"]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <small>
                    {r.added_by ? `Added by ${r.added_by}` : "Added by someone who has since left"} · {formatDate(r.created_at)}
                  </small>
                  <div className="flags">
                    {archived && <span className="flag flag-quiet">Removed</span>}
                    {r.short_name && !archived && <span className="flag">Short name: add the full one</span>}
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
