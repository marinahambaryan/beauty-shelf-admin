import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { saveBrand } from "@/actions/catalog";
import { mergeBrand } from "@/actions/brands";
import { BrandSources } from "@/components/brand-sources";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/form";
import { Text } from "@/components/fields";
import { ProductImage } from "@/components/product-image";
import { catalogImageUrl, categoryLabel, CATEGORIES, formatDate, textParam } from "@/lib/format";
import { rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";
import type { Brand } from "@/lib/types";

export const metadata: Metadata = { title: "Brand" };

type P = {
  id: string;
  name: string;
  category: string;
  image_url: string | null;
  is_public: boolean;
  kept_private_at: string | null;
  review_note: string | null;
  product_variants: { label: string | null; image_url: string | null }[];
};
type Show = "all" | "public" | "decide" | "nophoto";
const vis = (p: P) => (p.is_public ? "public" : p.kept_private_at ? "private" : "decide");
const VIS_LABEL = { public: "Public", decide: "To decide", private: "Private" } as const;

export default async function BrandPage({ params, searchParams }: PageProps<"/brands/[id]">) {
  const { id } = await params;
  const raw = textParam((await searchParams).show);
  const show: Show = raw === "public" || raw === "decide" || raw === "nophoto" ? raw : "all";
  const supabase = await createClient();
  const { data: brand } = await supabase.from("brands").select("id, name, aliases, site, shop_pages").eq("id", id).maybeSingle();
  if (!brand) notFound();
  const [{ data: rows }, brands, { data: batches }] = await Promise.all([
    supabase
      .from("products")
      .select("id, name, category, image_url, is_public, kept_private_at, review_note, product_variants(label, image_url)")
      .eq("brand_id", id)
      .eq("catalog_status", "active")
      .order("name")
      .limit(1000),
    rpc<Brand[]>("admin_list_brands"),
    supabase.from("import_batches").select("id, brand, words, site, searched_at").order("searched_at", { ascending: false }).limit(200),
  ]);
  const products = (rows ?? []) as P[];
  const names = [brand.name, ...(brand.aliases ?? [])].map((n: string) => n.toLowerCase());
  const searches = (batches ?? []).filter((b) => names.includes(String(b.brand).toLowerCase()));

  const counts = {
    all: products.length,
    public: products.filter((p) => vis(p) === "public").length,
    decide: products.filter((p) => vis(p) === "decide").length,
    nophoto: products.filter((p) => !p.image_url).length,
  };
  const shown = products.filter((p) =>
    show === "all" ? true : show === "nophoto" ? !p.image_url : show === "public" ? vis(p) === "public" : vis(p) === "decide",
  );
  const byCategory = CATEGORIES.map((c) => ({ c, list: shown.filter((p) => p.category === c) })).filter((g) => g.list.length);
  const toFix = products
    .filter((p) => !p.image_url || vis(p) === "decide")
    .slice(0, 12)
    .map((p) => ({ p, why: !p.image_url ? "No photo" : p.review_note ? `To decide: ${p.review_note}` : "To decide" }));
  const others = brands.filter((b) => b.id !== id);
  const sizeOf = (p: P) =>
    p.product_variants
      .map((v) => v.label)
      .filter(Boolean)
      .slice(0, 2)
      .join(" · ");

  return (
    <>
      <p className="back"><Link href="/brands">Brands</Link></p>
      <div className="brand-head">
        <div>
          <h1 className="title">{brand.name}</h1>
          <p className="lede">{brand.aliases?.length ? `Also known as ${brand.aliases.join(", ")}` : "No other names yet."}</p>
        </div>
        <div className="brand-tools">
          <details className="brand-rename">
            <summary className="button button-secondary">Rename</summary>
            <ActionForm action={saveBrand.bind(null, id)} className="inline-form">
              <Text label="Name" name="name" defaultValue={brand.name} required maxLength={120} />
              <SubmitButton variant="secondary">Save</SubmitButton>
            </ActionForm>
          </details>
          {others.length > 0 && (
            <ConfirmButton
              label="Merge into…"
              title={`Merge ${brand.name} into another brand?`}
              body={`Its ${products.length} products move to that brand (a product both have is merged into the other's), and “${brand.name}” becomes one of its other names, so new adds join it.`}
              action={mergeBrand.bind(null, id)}
            >
              <label className="field">
                <span>It’s the same brand as</span>
                <select name="into" required defaultValue="">
                  <option value="" disabled>Choose a brand</option>
                  {others.map((b) => (
                    <option key={b.id} value={b.id}>{b.name} ({b.product_count})</option>
                  ))}
                </select>
              </label>
            </ConfirmButton>
          )}
        </div>
      </div>

      <nav className="pills" aria-label="Show">
        {(
          [
            ["all", `All ${counts.all}`],
            ["public", `Public ${counts.public}`],
            ["decide", `To decide ${counts.decide}`],
            ["nophoto", `No photo ${counts.nophoto}`],
          ] as const
        ).map(([k, label]) => (
          <Link key={k} href={k === "all" ? `/brands/${id}` : `/brands/${id}?show=${k}`} className={`pill${show === k ? " pill-on" : ""}`}>
            {label}
          </Link>
        ))}
      </nav>

      <div className="board">
        <section className="board-main">
          {byCategory.length === 0 && <p className="aside shelf-empty">No products here.</p>}
          {byCategory.map(({ c, list }) => (
            <div key={c}>
              <div className="shelf-title">
                <h3>{categoryLabel(c)}</h3>
                <span className="aside">{list.length}</span>
              </div>
              <ul className="import-shelf">
                {list.map((p) => {
                  const v = vis(p);
                  return (
                    <li key={p.id} className="tile">
                      <span className="tile-cat">{sizeOf(p) || categoryLabel(p.category)}</span>
                      <Link href={`/products/${p.id}`} className="tile-stand" aria-label={p.name}>
                        {p.image_url ? <ProductImage src={catalogImageUrl(p.image_url)} alt="" /> : <span className="tile-empty">No photo</span>}
                      </Link>
                      <Link href={`/products/${p.id}`} className="tile-name">{p.name}</Link>
                      <span className={`tile-vis vis-${v}`}>{VIS_LABEL[v]}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <p className="aside" style={{ marginTop: 16 }}>
            Public: anyone can find it. To decide: private, waiting in <Link href="/publish">To publish</Link>. Private: kept private.
          </p>
        </section>

        <div className="brand-side">
          <BrandSources
            id={brand.id}
            name={brand.name}
            aliases={brand.aliases ?? []}
            site={brand.site}
            shopPages={brand.shop_pages ?? []}
          />
          {searches.length > 0 && (
            <div className="card2">
              <h3>Saved searches</h3>
              {searches.map((b) => (
                <div key={b.id} className="src">
                  <span>
                    <b>{b.brand}{b.words ? ` · ${b.words}` : ""}</b>
                    <br />
                    <span className="aside">{formatDate(b.searched_at)}</span>
                  </span>
                  <Link href={`/import?batch=${b.id}`}>Open</Link>
                </div>
              ))}
            </div>
          )}
          {toFix.length > 0 && (
            <div className="card2">
              <h3>To fix · {toFix.length}</h3>
              {toFix.map(({ p, why }) => (
                <div key={p.id} className="src">
                  <span>{p.name}</span>
                  <Link href={vis(p) === "decide" ? "/publish" : `/products/${p.id}`} className="aside">{why.length > 40 ? `${why.slice(0, 40)}…` : why}</Link>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
