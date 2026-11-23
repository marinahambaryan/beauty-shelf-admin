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

export default async function Reviews({ searchParams }: PageProps<"/reviews">) {
  const page = pageNumber((await searchParams).page);
  // One more than a page, to know whether there's a next one (the function returns no total).
  const fetched = await rpc<Review[]>("admin_list_reviews", { p_limit: PAGE_SIZE + 1, p_offset: offsetFor(page) });
  const rows = fetched.slice(0, PAGE_SIZE);
  const hasNext = fetched.length > PAGE_SIZE;
  const images = await productImages(rows);

  return (
    <>
      <PageTitle>Reviews</PageTitle>
      <p className="lede">
        The latest reviews people shared, newest first. You see the review, not who wrote it. Remove one only if it
        breaks the rules.
      </p>

      {rows.length > 0 ? (
        <ul className="reviews">
          {rows.map((r) => (
            <li key={r.id} className="review-row">
              <span className="thumb"><ProductImage src={catalogImageUrl(images.get(r.product_id))} alt="" /></span>
              <div>
                <Link href={`/products/${r.product_id}`}>{r.product_name}</Link>
                <Stars rating={r.rating} />
                <p>{r.body}</p>
                <small>{formatDate(r.updated_at)}</small>
              </div>
              <ConfirmButton
                label="Remove"
                title={`Remove this review of ${r.product_name}?`}
                body="It’s deleted from the product page. This can’t be undone."
                action={deleteReview.bind(null, r.id)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <Empty>{page > 1 ? "No more reviews." : "Reviews people share will show up here."}</Empty>
      )}

      {(page > 1 || hasNext) && (
        <nav className="pager" aria-label="Pages">
          {page > 1 ? <Link href={`/reviews?page=${page - 1}`}>Previous</Link> : <span />}
          <span>Page {page}</span>
          {hasNext ? <Link href={`/reviews?page=${page + 1}`}>Next</Link> : <span />}
        </nav>
      )}
    </>
  );
}
