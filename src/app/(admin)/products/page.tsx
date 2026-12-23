import type { Metadata } from "next";
import Link from "next/link";
import { PageTitle } from "@/components/fields";
import { deleteUnusedPhotos, shrinkLargePhotos } from "@/actions/catalog-photos";
import { fillMissingPhotos } from "@/actions/review";
import { ActionButton, ConfirmButton } from "@/components/form";
import { Pager } from "@/components/pager";
import { ProductImage } from "@/components/product-image";
import { Empty } from "@/components/shelf";
import { CATEGORIES, categoryLabel, catalogImageUrl, pageNumber, textParam } from "@/lib/format";
import { offsetFor } from "@/lib/page";
import { bytesLabel, catalogPhotos, largeOf, totalBytes, unusedOf } from "@/lib/catalog-photos";
import { rpc } from "@/lib/rpc";
import type { MissingPhoto, Page, ProductRow } from "@/lib/types";

export const metadata: Metadata = { title: "Products" };

export default async function Products({ searchParams }: PageProps<"/products">) {
  const params = await searchParams;
  const q = textParam(params.q);
  const category = CATEGORIES.find((c) => c === params.category);
  const status = params.status === "archived" ? "archived" : params.status === "all" ? null : "active";
  const page = pageNumber(params.page);
  const { total, rows } = await rpc<Page<ProductRow>>("admin_list_products", {
    p_query: q ?? null,
    p_category: category ?? null,
    p_status: status,
    p_limit: 50,
    p_offset: offsetFor(page),
  });

  const missing = await rpc<MissingPhoto[]>("admin_products_missing_photo").catch(() => [] as MissingPhoto[]);
  // Catalogue photo housekeeping (D107): files nothing uses, and big ones the app downloads.
  const photos = await catalogPhotos().catch(() => []);
  const unused = unusedOf(photos);
  const large = largeOf(photos);

  const hrefFor = (p: number) => {
    const s = new URLSearchParams();
    if (q) s.set("q", q);
    if (category) s.set("category", category);
    if (status !== "active") s.set("status", status ?? "all");
    s.set("page", String(p));
    return `/products?${s}`;
  };

  return (
    <>
      <PageTitle action={<Link href="/products/new" className="button button-primary">Add product</Link>}>
        Products
      </PageTitle>
      {missing.length > 0 && (
        <div className="notice-row">
          <p>
            {missing.length === 1 ? "1 product has" : `${missing.length} products have`} no photo, but{" "}
            {missing.length === 1 ? "was" : "were"} added with one. It’s cut out and becomes the catalogue photo.
          </p>
          <ActionButton action={fillMissingPhotos}>Add the photos they were added with</ActionButton>
        </div>
      )}
      {unused.length > 0 && (
        <div className="notice-row">
          <p>
            {unused.length === 1 ? "1 photo isn’t" : `${unused.length} photos aren’t`} used by any product or shade
            ({bytesLabel(totalBytes(unused))}). Usually an older photo that was replaced.
          </p>
          <ConfirmButton
            label="Delete unused photos"
            title={`Delete ${unused.length === 1 ? "1 unused photo" : `${unused.length} unused photos`}?`}
            body="No product or shade shows them, and none was added in the last day. They’re deleted from storage. This can’t be undone."
            action={deleteUnusedPhotos}
          />
        </div>
      )}
      {large.length > 0 && (
        <div className="notice-row">
          <p>
            {large.length === 1 ? "1 photo the app shows is" : `${large.length} photos the app shows are`} large
            ({bytesLabel(totalBytes(large))}). Making them WebPs of at most 900 px keeps them looking the same.
          </p>
          <ActionButton action={shrinkLargePhotos}>Make them smaller</ActionButton>
        </div>
      )}
      <form className="filters" role="search">
        <input type="search" name="q" defaultValue={q} placeholder="Search products or brands" aria-label="Search products or brands" />
        <select name="category" defaultValue={category ?? ""} aria-label="Category">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
        </select>
        <select name="status" defaultValue={status ?? "all"} aria-label="Status">
          <option value="active">Active</option>
          <option value="archived">Archived</option>
          <option value="all">All statuses</option>
        </select>
        <button type="submit" className="button button-secondary">Search</button>
      </form>

      {rows.length > 0 ? (
        <table>
          <thead>
            <tr><th colSpan={2}>Product</th><th>Category</th><th>Shades and sizes</th><th>Status</th></tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td className="thumb"><ProductImage src={catalogImageUrl(p.image_url)} alt="" /></td>
                <td>
                  <Link href={`/products/${p.id}`}>{p.name}</Link>
                  <small>{p.brand_name}</small>
                </td>
                <td>{categoryLabel(p.category)}</td>
                <td>{p.variant_count}</td>
                <td>{p.catalog_status === "archived" ? "Archived" : p.is_public === false ? "Private" : p.is_public ? "Public" : "Active"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty action={<Link href="/products/new" className="button button-primary">Add product</Link>}>
          {q ? `No matches for “${q}”.` : "No products match these filters."}
        </Empty>
      )}
      <Pager page={page} total={total} href={hrefFor} />
    </>
  );
}
