import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { keepPrivate, publishProduct } from "@/actions/publish";
import { clearVariantPhoto } from "@/actions/photos";
import { ProductImage } from "@/components/product-image";
import { clearProductImage, deleteVariant, saveOtherNames, saveVariant, setProductStatus } from "@/actions/catalog";
import { ActionButton, ActionForm, ConfirmButton, SubmitButton } from "@/components/form";
import { LongText, ShadeAndSize, splitVariant, Text } from "@/components/fields";
import { ProductForm } from "@/components/product-form";
import { PhotoPicker } from "@/components/photo-picker";
import { OnGlass } from "@/components/shelf";
import { SentPhotos } from "@/components/sent-photos";
import { ShopLinks } from "@/components/shop-links";
import { catalogImageUrl, textParam } from "@/lib/format";
import { shelfNeighbours } from "@/lib/neighbours";
import { obfPhotos, type Photo, shopPagePhotos } from "@/lib/photo-sources";
import { RpcError, rpc } from "@/lib/rpc";
import { searchConfigured, searchPhotos } from "@/lib/web-search";
import { createClient } from "@/lib/supabase/server";
import type { Brand, Product, SentPhoto, Variant } from "@/lib/types";

export const metadata: Metadata = { title: "Product" };

/** Its shade and size; one saved before they were separate is split from its label. */
function shadeAndSize(v: Variant) {
  if (v.shade_name || v.size_label) return { shade: v.shade_name, size: v.size_label };
  return splitVariant(v.label);
}

function VariantRow({ productId, variant, canDelete }: { productId: string; variant: Variant; canDelete: boolean }) {
  const name = variant.label ?? "This product has no shade or size";
  const held = variant.in_libraries === 1 ? "In 1 library" : `In ${variant.in_libraries} libraries`;
  return (
    <details className="variant">
      <summary>
        {variant.image_url && (
          <span className="variant-thumb"><ProductImage src={catalogImageUrl(variant.image_url)} alt="" /></span>
        )}
        <span>{name}</span>
        <small>{held}{variant.image_url ? " · own photo" : ""}</small>
      </summary>
      {variant.image_url && (
        <ActionButton action={clearVariantPhoto.bind(null, productId, variant.id)} variant="plain">
          Use the product photo for this one
        </ActionButton>
      )}
      <ActionForm action={saveVariant.bind(null, productId, variant.id)} className="stack">
        <ShadeAndSize {...shadeAndSize(variant)} />
        <Text label="Barcode" name="barcode" defaultValue={variant.barcode ?? ""} inputMode="numeric" />
        <div className="actions">
          <SubmitButton variant="secondary">Save changes</SubmitButton>
        </div>
      </ActionForm>
      {canDelete && (
        <ConfirmButton
          label="Delete"
          title={`Delete ${variant.label ?? "this entry"}?`}
          body="It leaves the catalogue. This only works if nobody has it in their library or shopping list."
          action={deleteVariant.bind(null, productId, variant.id)}
        />
      )}
    </details>
  );
}

/** Photos people sent of it, with short-lived links to show them. */
async function sentPhotos(productId: string) {
  const rows = await rpc<SentPhoto[]>("admin_list_product_photos", { p_product_id: productId }).catch(() => []);
  if (rows.length === 0) return [];
  const supabase = await createClient();
  const { data } = await supabase.storage.from("product-photos").createSignedUrls(rows.map((r) => r.image_path), 600);
  return rows.flatMap((r, i) => {
    const src = data?.[i]?.signedUrl;
    return src
      ? [{ submissionId: r.submission_id, src, by: r.submitted_by, shared: r.photo_shared, fromShop: r.photo_from_shop, variantId: r.variant_id, variantLabel: r.variant_label }]
      : [];
  });
}

/** Web searches already made, so reloading the page doesn't spend search credit again. */
const webSearches = new Map<string, { query: string; photos: Photo[]; error: string | null }>();

async function webPhotos(query: string | undefined) {
  const q = query?.trim().slice(0, 200);
  if (!q || !searchConfigured()) return null;
  const hit = webSearches.get(q);
  if (hit) return hit;
  try {
    const found = await searchPhotos(q);
    const result = { query: q, photos: found.map((f) => ({ full: f.full, small: f.full, thumb: f.thumb })), error: null };
    webSearches.set(q, result);
    if (webSearches.size > 100) webSearches.delete(webSearches.keys().next().value as string);
    return result;
  } catch (e) {
    return { query: q, photos: [], error: e instanceof RpcError ? e.message : "Searching failed. Try again." };
  }
}

async function pagePhotos(address: string | undefined) {
  if (!address) return null;
  let host = address;
  try {
    host = new URL(address).hostname.replace(/^www\./, "");
  } catch {
    return { url: address, host, photos: [], error: "That isn’t a full link. Paste the https:// address of the page." };
  }
  return { url: address, host, ...(await shopPagePhotos(address)) };
}

export default async function ProductPage({ params, searchParams }: PageProps<"/products/[id]">) {
  const { id } = await params;
  const query = await searchParams;
  const photosFrom = textParam(query.photosFrom);
  const webSearch = textParam(query.webSearch);
  const [product, brands] = await Promise.all([
    rpc<Product | null>("admin_get_product", { p_id: id }),
    rpc<Brand[]>("admin_list_brands"),
  ]);
  if (!product) notFound();
  const [obf, page, sent, visibility, web] = await Promise.all([
    obfPhotos(product.variants.map((v) => v.barcode).filter((b): b is string => Boolean(b))),
    pagePhotos(photosFrom),
    sentPhotos(id),
    (await createClient()).from("products").select("is_public, kept_private_at").eq("id", id).maybeSingle(),
    webPhotos(webSearch),
  ]);
  const isPublic = visibility.data?.is_public ?? true;
  const neighbours = await shelfNeighbours(product.category, [id]);
  const archived = product.catalog_status === "archived";
  const unnamed = product.variants.some((v) => v.is_default && !v.label);

  return (
    <>
      <p className="back"><Link href="/products">Products</Link></p>
      <div className="review">
        <section className="sent">
          <OnGlass src={catalogImageUrl(product.image_url)} alt={product.name} />
          {product.image_needs_review && <p className="aside">This photo was flagged as weak on import. Choose a better one below.</p>}
          {product.image_credit && <p className="aside">{product.image_credit}</p>}
          {sent.length > 0 && (
            <SentPhotos
              productId={id}
              name={product.name}
              category={product.category}
              photos={sent}
              neighbours={neighbours}
              hasPhoto={Boolean(product.image_url)}
              variants={product.variants}
            />
          )}
          <PhotoPicker key={product.image_url} productId={id} name={product.name} category={product.category} neighbours={neighbours} variants={product.variants} obf={obf} page={page} web={web} searchFor={searchConfigured() ? `${product.brand_name} ${product.name}` : null} open={Boolean(page) || Boolean(web) || product.image_needs_review || (!product.image_url && sent.length === 0)} />
          {product.image_url && (
            <ActionButton action={clearProductImage.bind(null, id)} variant="plain">Remove image</ActionButton>
          )}
          {product.image_url && (
            <div className="block model-entry">
              <Link className="button button-secondary" href={`/products/${id}/model`}>
                {product.model_id ? "3D model" : "Make a 3D model"}
              </Link>
              <span className="aside">{product.model_id ? "In use: people can turn it around in the app." : "From this photo, free."}</span>
            </div>
          )}
          <div className="block">
            {archived ? (
              <ActionButton action={setProductStatus.bind(null, id, "active")}>Restore</ActionButton>
            ) : (
              <ConfirmButton
                label="Archive"
                title={`Archive ${product.name}?`}
                body="It stops appearing in search. Anyone who has it keeps it in their library."
                action={setProductStatus.bind(null, id, "archived")}
              />
            )}
            {!archived && <p className="aside">It stops appearing in search. Anyone who has it keeps it.</p>}
          </div>
        </section>

        <section>
          <h1 className="title">{product.name}</h1>
          {archived && <p className="lede">Archived. It doesn&rsquo;t appear in search.</p>}
          {!archived && (
            <div className="visibility block">
              {isPublic ? (
                <>
                  <span className="flag flag-quiet">Public</span>
                  <span className="aside">Everyone can find it.</span>
                  <ConfirmButton
                    label="Make private"
                    title={`Make ${product.name} private?`}
                    body="It leaves search and top rated. The people who have it keep it and still see it."
                    action={keepPrivate.bind(null, id)}
                  />
                </>
              ) : (
                <>
                  <span className="flag">{visibility.data?.kept_private_at ? "Kept private" : "Private · to decide"}</span>
                  <span className="aside">Only the people who have it see it.</span>
                  <ActionButton action={publishProduct.bind(null, id)} variant="primary">Publish</ActionButton>
                </>
              )}
            </div>
          )}
          <div className="block">
            <ProductForm key={product.image_url} product={product} brands={brands} />
          </div>

          <div className="block">
            <h2>Other names</h2>
            <ActionForm key={(product.other_names ?? []).join("|")} action={saveOtherNames.bind(null, id)} className="stack">
              <LongText
                label="Search also finds it by"
                name="other_names"
                defaultValue={(product.other_names ?? []).join("\n")}
                rows={2}
                maxLength={2100}
                hint="One per line, up to 10: its name in the brand’s own script, an older name. The app shows only the name above."
              />
              <div className="actions">
                <SubmitButton variant="secondary">Save other names</SubmitButton>
              </div>
            </ActionForm>
          </div>

          <div className="block">
            <h2>Where to buy</h2>
            <ShopLinks productId={id} links={product.links ?? []} />
          </div>

          <div className="block">
            <h2>Shades and sizes</h2>
            {product.variants.map((v) => (
              <VariantRow key={v.id} productId={id} variant={v} canDelete={product.variants.length > 1} />
            ))}
            {unnamed ? (
              <p className="aside">To add shades or sizes, name the entry above first, so people can tell them apart.</p>
            ) : (
              <ActionForm action={saveVariant.bind(null, id, null)} className="stack add-variant" resetOnSave>
                <p className="aside">Add a shade or size. Fill in one or both.</p>
                <ShadeAndSize />
                <Text label="Barcode" name="barcode" inputMode="numeric" hint="Optional. 8 to 14 digits." />
                <SubmitButton variant="secondary">Add</SubmitButton>
              </ActionForm>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
