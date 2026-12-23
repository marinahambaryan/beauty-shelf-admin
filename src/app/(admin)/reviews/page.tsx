import type { Metadata } from "next";
import Link from "next/link";
import { deleteReview } from "@/actions/reviews";
import { PageTitle } from "@/components/fields";
import { ConfirmButton } from "@/components/form";
import { ProductImage } from "@/components/product-image";
import { Empty } from "@/components/shelf";
import { Stars } from "@/components/stars";
import { catalogImageUrl, formatDate, pageNumber } from "@/lib/format";
import { offsetFor, PAGE_SIZE } from "@/lib/page";
import { rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";
import type { Review } from "@/lib/types";

export const metadata: Metadata = { title: "Reviews" };

/** Catalogue photos for the products on this page. Everyone signed in can read the catalogue. */
async function productImages(rows: Review[]) {
  const ids = [...new Set(rows.map((r) => r.product_id))];
  if (ids.length === 0) return new Map<string, string | null>();
  const supabase = await createClient();
  const { data } = await supabase.from("products").select("id, image_url").in("id", ids);
  return new Map((data ?? []).map((p: { id: string; image_url: string | null }) => [p.id, p.image_url]));
}

/** Whether they have the product they rated (D100 lets only Have or Empties post; older ones may not). */
const HAS_IT: Record<NonNullable<Review["has_it"]>, string> = {
  owned: "Has it",
  finished: "Used it up",
  wishlist: "Only in Want",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Ani · ani@mail.com · 12 ratings": who wrote it, as the console shows people. */
function Author({ r, linked }: { r: Review; linked: boolean }) {
  const who = r.author_name ? `${r.author_name} · ${r.author_email ?? "deleted account"}` : (r.author_email ?? "Deleted account");
  const count = `${r.author_ratings} ${r.author_ratings === 1 ? "rating" : "ratings"}`;
  return (
    <small className="review-author">
      <Link href={`/users/${r.user_id}`}>{who}</Link>
      {" · "}
      {linked && r.author_ratings > 1 ? <Link href={`/reviews?user=${r.user_id}`}>{count}</Link> : count}
    </small>
  );
}

export default async function Reviews({ searchParams }: PageProps<"/reviews">) {
  const params = await searchParams;
  const page = pageNumber(params.page);
  const user = typeof params.user === "string" && UUID.test(params.user) ? params.user : null;
  // One more than a page, to know whether there's a next one (the function returns no total).
  const fetched = await rpc<Review[]>("admin_list_reviews", {
    p_limit: PAGE_SIZE + 1,
    p_offset: offsetFor(page),
    p_user_id: user,
  });
  const rows = fetched.slice(0, PAGE_SIZE);
  const hasNext = fetched.length > PAGE_SIZE;
  const images = await productImages(rows);
  const first = rows[0];
  const pageHref = (n: number) => `/reviews?${user ? `user=${user}&` : ""}page=${n}`;

  return (
    <>
      <PageTitle>Reviews</PageTitle>
      {user ? (
        <p className="lede">
          {first ? `Everything ${first.author_name ?? first.author_email ?? "this person"} has rated, newest first.` : "This person hasn’t rated anything."}{" "}
          <Link href="/reviews">All reviews</Link>
        </p>
      ) : (
        <p className="lede">
          The latest ratings and reviews people shared, newest first, with who wrote them and whether they have the
          product. Remove one only if it breaks the rules.
        </p>
      )}

      {rows.length > 0 ? (
        <ul className="reviews">
          {rows.map((r) => (
            <li key={r.id} className="review-row">
              <span className="thumb"><ProductImage src={catalogImageUrl(images.get(r.product_id))} alt="" /></span>
              <div>
                <Link href={`/products/${r.product_id}`}>{r.product_name}</Link>
                <Stars rating={r.rating} />
                {r.body ? <p>{r.body}</p> : <p className="aside">Stars only</p>}
                <Author r={r} linked={!user} />
                <div className="flags">
                  {r.has_it ? (
                    <span className={r.has_it === "wishlist" ? "flag" : "flag flag-quiet"}>{HAS_IT[r.has_it]}</span>
                  ) : (
                    <span className="flag">Not in their products</span>
                  )}
                  <span className="flag flag-quiet">{formatDate(r.updated_at)}</span>
                </div>
              </div>
              <ConfirmButton
                label="Remove"
                title={`Remove this ${r.body ? "review" : "rating"} of ${r.product_name}?`}
                body="It’s deleted from the product page. This can’t be undone."
                action={deleteReview.bind(null, r.id)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <Empty>{page > 1 ? "No more reviews." : user ? "No ratings from this person." : "Ratings and reviews people share will show up here."}</Empty>
      )}

      {(page > 1 || hasNext) && (
        <nav className="pager" aria-label="Pages">
          {page > 1 ? <Link href={pageHref(page - 1)}>Previous</Link> : <span />}
          <span>Page {page}</span>
          {hasNext ? <Link href={pageHref(page + 1)}>Next</Link> : <span />}
        </nav>
      )}
    </>
  );
}
