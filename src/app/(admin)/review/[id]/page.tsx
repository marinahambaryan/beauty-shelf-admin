import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { linkSubmission } from "@/actions/review";
import { ActionForm, SubmitButton } from "@/components/form";
import { ProductImage } from "@/components/product-image";
import { ReviewDecision } from "@/components/review-decision";
import { catalogImageUrl, categoryLabel, formatDate } from "@/lib/format";
import { rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";
import type { Brand, Page, ProductRow, SimilarProduct, Submission } from "@/lib/types";

export const metadata: Metadata = { title: "Review product" };

function Similar({ submissionId, product }: { submissionId: string; product: SimilarProduct }) {
  const action = linkSubmission.bind(null, submissionId);
  const only = product.variants.length === 1 ? product.variants[0] : null;
  return (
    <li>
      <span className="thumb"><ProductImage src={catalogImageUrl(product.image_url)} alt="" /></span>
      <div>
        <Link href={`/products/${product.id}`}>{product.name}</Link>
        <small>{product.brand_name}, {categoryLabel(product.category)}</small>
      </div>
      <ActionForm action={action} className="link-form">
        {only ? (
          <input type="hidden" name="variant" value={only.id} />
        ) : (
          <select name="variant" aria-label={`Shade or size of ${product.name}`} defaultValue="">
            <option value="" disabled>Choose a shade or size</option>
            {product.variants.map((v) => (
              <option key={v.id} value={v.id}>{v.label ?? "No shade or size"}</option>
            ))}
          </select>
        )}
        <SubmitButton variant="secondary">Link to this</SubmitButton>
      </ActionForm>
    </li>
  );
}

/** Two catalogue products with photos to stand either side of it, from the same category if we can. */
async function neighbours(category: string, skip: string[]) {
  const list = (c: string | null) =>
    rpc<Page<ProductRow>>("admin_list_products", { p_query: null, p_category: c, p_status: "active", p_limit: 60, p_offset: 0 })
      .then((p) => p.rows.filter((r) => r.image_url && !skip.includes(r.id)))
      .catch(() => [] as ProductRow[]);
  let rows = await list(category);
  if (rows.length < 2) rows = [...rows, ...(await list(null)).filter((r) => !rows.some((x) => x.id === r.id))];
  return rows.slice(0, 2).map((r) => ({ id: r.id, name: r.name, category: r.category, src: catalogImageUrl(r.image_url)! }));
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
      <p className="back"><Link href="/">Review</Link></p>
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
          photoShared={Boolean(s.photo_shared)}
          pagePhotos={s.page_image_urls ?? []}
          sourceUrl={s.source_url}
          neighbours={await neighbours(s.category, s.similar.map((x) => x.id))}
          brands={await rpc<Brand[]>("admin_list_brands")}
          similar={
            s.similar.length > 0 ? (
              <details className="similar-block">
                <summary>Already in the catalogue? {s.similar.length === 1 ? "1 similar product" : `${s.similar.length} similar products`}</summary>
                <ul className="similar">
                  {s.similar.map((p) => <Similar key={p.id} submissionId={s.id} product={p} />)}
                </ul>
                <p className="aside">Link it to one of these instead of adding it again.</p>
              </details>
            ) : undefined
          }
        />
      )}
    </>
  );
}
