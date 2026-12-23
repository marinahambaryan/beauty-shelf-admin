import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReviewDecision, type Match } from "@/components/review-decision";
import { catalogImageUrl, formatDate } from "@/lib/format";
import { shelfNeighbours } from "@/lib/neighbours";
import { rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";
import type { Brand, Product, Submission } from "@/lib/types";

export const metadata: Metadata = { title: "Review product" };

/** The catalogue products it may already be, with their shades or sizes, photo and shops. */
async function matches(s: Submission): Promise<Match[]> {
  const products = await Promise.all(
    s.similar.map((m) => rpc<Product | null>("admin_get_product", { p_id: m.id }).catch(() => null)),
  );
  return s.similar.map((m, i) => ({
    id: m.id,
    name: m.name,
    brand: m.brand_name,
    category: m.category,
    image: catalogImageUrl(m.image_url),
    variants: m.variants.map((v) => ({ id: v.id, label: v.label })),
    shops: (products[i]?.links ?? []).map((l) => l.shop),
  }));
}

export default async function ReviewProduct({ params }: PageProps<"/review/[id]">) {
  const { id } = await params;
  const s = await rpc<Submission | null>("admin_get_submission", { p_id: id });
  if (!s) notFound();

  const pending = s.status === "pending";
  let photo: string | null = null;
  if (pending && s.image_path) {
    const supabase = await createClient();
    const { data } = await supabase.storage.from("product-photos").createSignedUrl(s.image_path, 600);
    photo = data?.signedUrl ?? null;
  }

  return (
    <>
      <p className="back"><Link href="/review">Review</Link></p>
      <h1 className="title">{s.name}</h1>
      <p className="lede">
        {s.brand_name}, sent by <Link href={`/users/${s.submitter_id}`}>{s.submitted_by}</Link> on {formatDate(s.created_at)}
        {s.barcode ? `. Barcode ${s.barcode}` : ""}
      </p>
      {s.note && <p className="aside">Their note: <span className="hand">{s.note}</span></p>}

      {!pending && (
        <p className="lede">
          {s.status === "approved" ? "Added to the catalogue" : "Rejected"} on {formatDate(s.reviewed_at)}
          {s.reviewer ? ` by ${s.reviewer}` : ""}.{" "}
          {s.product_id && <Link href={`/products/${s.product_id}`}>{s.product_name}</Link>}
          {s.review_note && ` ${s.review_note}`}
        </p>
      )}

      {pending && (
        <ReviewDecision
          id={s.id}
          name={s.name}
          brand={s.brand_name}
          category={s.category}
          variantLabel={s.variant_label}
          ownPhoto={photo}
          photoShared={s.photo_shared ?? null}
          photoFromShop={Boolean(s.photo_from_shop)}
          pagePhotos={s.page_image_urls ?? []}
          sourceUrl={s.source_url}
          neighbours={await shelfNeighbours(s.category, s.similar.map((x) => x.id))}
          brands={await rpc<Brand[]>("admin_list_brands")}
          matches={await matches(s)}
        />
      )}
    </>
  );
}
