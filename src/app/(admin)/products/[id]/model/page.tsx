import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ModelMaker } from "@/components/model-maker";
import { catalogImageUrl } from "@/lib/format";
import { photoFrom } from "@/lib/model-3d";
import { guessShape, labelMl } from "@/lib/model-shape";
import { rpc } from "@/lib/rpc";
import type { Product, ProductModel } from "@/lib/types";

export const metadata: Metadata = { title: "3D model" };

/** Below this height the label looks soft on the model. */
const SHARP_PX = 600;

export default async function ModelPage({ params }: PageProps<"/products/[id]/model">) {
  const { id } = await params;
  const [product, models] = await Promise.all([
    rpc<Product | null>("admin_get_product", { p_id: id }),
    rpc<ProductModel[]>("admin_list_product_models", { p_product_id: id }),
  ]);
  if (!product) notFound();
  const src = catalogImageUrl(product.image_url);
  const photo = src ? await photoFrom(src).catch(() => null) : null;
  const sizes = product.variants.map((v) => v.size_label ?? v.label).concat(product.name);
  const ml = sizes.map(labelMl).find((n) => n !== null) ?? null;

  return (
    <>
      <p className="back"><Link href={`/products/${id}`}>{product.brand_name} · {product.name}</Link></p>
      <h1 className="title">3D model</h1>
      <p className="lede">
        Made from the product’s front photo: its outline sets the shape, and the photo goes on the front. Once
        one is in use, people can turn the product around on its page in the app. The shelf keeps the photo.
      </p>
      {!src && <p className="aside">Add a front photo to the product first.</p>}
      {src && !photo && (
        <p className="aside">The photo’s outline couldn’t be read. It needs a cut-out photo on a clear background; choose another on the product page.</p>
      )}
      {src && photo && (
        <ModelMaker
          productId={id}
          name={product.name}
          photoSrc={src}
          outline={photo.outline}
          soft={photo.height < SHARP_PX}
          guess={guessShape(photo.outline, product.category)}
          labelMl={ml}
          models={models.map((m) => ({ ...m, url: catalogImageUrl(m.path)! }))}
          inUse={product.model_id ?? null}
        />
      )}
    </>
  );
}
