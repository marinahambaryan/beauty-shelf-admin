import type { Metadata } from "next";
import Link from "next/link";
import { keepPrivate, publishMany, publishProduct } from "@/actions/publish";
import { mergeInto, mergeProducts } from "@/actions/recent";
import { PageTitle } from "@/components/fields";
import { ActionButton, ActionForm, ConfirmButton, SubmitButton } from "@/components/form";
import { ProductImage } from "@/components/product-image";
import { Empty } from "@/components/shelf";
import { catalogImageUrl, formatDate } from "@/lib/format";
import { rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/server";
import { nameIssues } from "@/lib/names";
import type { PrivateProduct } from "@/lib/types";

export const metadata: Metadata = { title: "To publish" };

type Tab = "decide" | "kept" | "published";
const TABS: { id: Tab; label: string }[] = [
  { id: "decide", label: "To decide" },
  { id: "kept", label: "Kept private" },
  { id: "published", label: "Published lately" },
];

const people = (n: number) => (n === 1 ? "1 person has it" : `${n} people have it`);

/** The public products of each brand, for "Merge into…". */
async function brandProducts(brands: string[]) {
  const out = new Map<string, { id: string; name: string }[]>();
  if (brands.length === 0) return out;
  const supabase = await createClient();
  const { data } = await supabase
    .from("products")
    .select("id, name, brands!inner(name)")
    .in("brands.name", [...new Set(brands)])
    .eq("catalog_status", "active")
    .eq("is_public", true)
    .order("name")
    .limit(300);
  for (const p of (data ?? []) as unknown as { id: string; name: string; brands: { name: string } }[]) {
    out.set(p.brands.name, [...(out.get(p.brands.name) ?? []), { id: p.id, name: p.name }]);
  }
  return out;
}

async function publishedLately() {
  const supabase = await createClient();
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const { data } = await supabase
    .from("products")
    .select("id, name, image_url, published_at, brands(name)")
    .eq("is_public", true)
    .gte("published_at", since)
    .order("published_at", { ascending: false })
    .limit(100);
  return (data ?? []) as unknown as { id: string; name: string; image_url: string | null; published_at: string; brands: { name: string } | null }[];
}

/** What changed since it was kept private: the reasons to look again. */
function hints(r: PrivateProduct) {
  return [
    r.more_owners > 0 && (r.more_owners === 1 ? "1 more person added it" : `${r.more_owners} more people added it`),
    r.name_changed && "Its name changed",
    r.photo_added && "It has a photo now",
  ].filter((h): h is string => Boolean(h));
}

function Row({ r, siblings, kept }: { r: PrivateProduct; siblings: { id: string; name: string }[]; kept: boolean }) {
  const others = siblings.filter((p) => p.id !== r.product_id);
  const changed = kept ? hints(r) : [];
  return (
    <li className="review-row recent-row publish-row">
      <input type="checkbox" name="publish" value={r.product_id} form="publish-many" aria-label={`Select ${r.name}`} />
      <span className="thumb"><ProductImage src={catalogImageUrl(r.image_url)} alt="" /></span>
      <div>
        <Link href={`/products/${r.product_id}`}>{r.name}</Link>
        <p className="recent-meta">{[r.brand_name, r.variants, r.shops && `Sold at ${r.shops}`].filter(Boolean).join(" · ")}</p>
        <small>
          {r.owners === 0 && !r.added_by
            ? `Found on the web · ${formatDate(r.created_at)}`
            : `${people(r.owners)} · ${r.added_by ? `added by ${r.added_by}` : "added by someone who has since left"} · ${formatDate(r.created_at)}`}
          {kept && r.kept_private_at && ` · kept private ${formatDate(r.kept_private_at)}`}
        </small>
        {kept && r.kept_private_note && <p className="aside">“{r.kept_private_note}”</p>}
        {r.review_note && <p className="aside review-note">Needs a look: {r.review_note}</p>}
        <div className="flags">
          {changed.map((h) => <span key={h} className="flag">{h}</span>)}
          {r.short_name && <span className="flag">Short name: add the full one</span>}
          {nameIssues(r.name).map((i) => <span key={i} className="flag">{i}</span>)}
          {!r.image_url && <span className="flag flag-quiet">{r.has_sent_photo ? "No photo · theirs is waiting" : "No photo"}</span>}
          {r.image_url && r.image_needs_review && <span className="flag flag-quiet">Photo needs a look</span>}
          {r.duplicate_id && (
            <span className="flag">
              Looks like <Link href={`/products/${r.duplicate_id}`}>{r.duplicate_name}</Link>
            </span>
          )}
        </div>
      </div>
      {/* The buttons every row has come first, in the same places; the merges, which few have, go under them. */}
      <div className="publish-actions">
        <ActionButton action={publishProduct.bind(null, r.product_id)} variant="primary">Publish</ActionButton>
        <Link className="button button-secondary" href={`/products/${r.product_id}`}>Fix</Link>
        {!kept && (
          <ConfirmButton
            label="Keep private"
            title={`Keep ${r.name} private?`}
            body="The people who have it keep it and still see it. Nobody else finds it. It comes back here as a hint if more people add it, its name changes or it gets a photo."
            action={keepPrivate.bind(null, r.product_id)}
          >
            <label className="field">
              <span>Why (optional, only admins see it)</span>
              <input name="note" maxLength={200} autoComplete="off" />
            </label>
          </ConfirmButton>
        )}
        {r.duplicate_id && (
          <ConfirmButton
            label="Merge"
            title={`Merge ${r.name} into ${r.duplicate_name}?`}
            body={`The people who have it get ${r.duplicate_name} instead, with their notes and reviews. ${r.name} is archived.`}
            action={mergeProducts.bind(null, r.product_id, r.duplicate_id)}
          />
        )}
        {others.length > 0 && (
          <ConfirmButton
            label="Merge into…"
            title={`Which ${r.brand_name} product is “${r.name}”?`}
            body="The people who have it get that product instead, with their notes and reviews. This one is archived."
            action={mergeInto.bind(null, r.product_id)}
          >
            <label className="field">
              <span>It’s this one</span>
              <select name="into" required defaultValue="">
                <option value="" disabled>Choose a product</option>
                {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          </ConfirmButton>
        )}
      </div>
    </li>
  );
}

export default async function ToPublish({ searchParams }: PageProps<"/publish">) {
  const raw = (await searchParams).tab;
  const tab: Tab = raw === "kept" || raw === "published" ? raw : "decide";
  const [decide, kept] = await Promise.all([
    rpc<PrivateProduct[]>("admin_private_products", { p_kept: false }),
    rpc<PrivateProduct[]>("admin_private_products", { p_kept: true }),
  ]);
  const withHints = kept.filter((r) => hints(r).length > 0);
  const keptSorted = [...withHints, ...kept.filter((r) => hints(r).length === 0)];
  const rows = tab === "decide" ? decide : tab === "kept" ? keptSorted : [];
  const siblings = await brandProducts(rows.map((r) => r.brand_name));
  const published = tab === "published" ? await publishedLately() : [];

  return (
    <>
      <PageTitle>To publish</PageTitle>
      <p className="lede">
        Products people add are theirs until you publish them: they work fully for whoever has them, and nobody else
        finds them. Publish the real ones, merge duplicates into the product they repeat, keep the rest private.
      </p>

      <nav className="tabs" aria-label="To publish">
        {TABS.map((t) => (
          <Link key={t.id} href={t.id === "decide" ? "/publish" : `/publish?tab=${t.id}`} aria-current={tab === t.id ? "page" : undefined}>
            {t.label}
            {t.id === "decide" && decide.length > 0 && <span className="count">{decide.length}</span>}
            {t.id === "kept" && withHints.length > 0 && (
              <span className="count count-quiet" aria-label={`${withHints.length} with something new`}>{withHints.length}</span>
            )}
          </Link>
        ))}
      </nav>

      {tab === "kept" && withHints.length > 0 && (
        <p className="aside">
          {withHints.length === 1 ? "1 has" : `${withHints.length} have`} changed since you kept {withHints.length === 1 ? "it" : "them"} private. Worth another look; they don’t count toward To decide.
        </p>
      )}

      {tab !== "published" && rows.length > 1 && (
        <ActionForm action={publishMany} className="publish-many-bar" id="publish-many">
          <span className="aside">Tick several to publish them at once.</span>
          <SubmitButton>Publish ticked</SubmitButton>
        </ActionForm>
      )}

      {tab !== "published" &&
        (rows.length > 0 ? (
          <ul className="reviews">
            {rows.map((r) => (
              <Row key={r.product_id} r={r} siblings={siblings.get(r.brand_name) ?? []} kept={tab === "kept"} />
            ))}
          </ul>
        ) : (
          <Empty>{tab === "decide" ? "Nothing to decide. New products people add will show up here." : "Nothing kept private."}</Empty>
        ))}

      {tab === "published" &&
        (published.length > 0 ? (
          <ul className="reviews">
            {published.map((p) => (
              <li key={p.id} className="review-row recent-row">
                <span className="thumb"><ProductImage src={catalogImageUrl(p.image_url)} alt="" /></span>
                <div>
                  <Link href={`/products/${p.id}`}>{p.name}</Link>
                  <p className="recent-meta">{p.brands?.name}</p>
                  <small>Published {formatDate(p.published_at)}</small>
                </div>
                <div className="recent-actions">
                  <ConfirmButton
                    label="Make private"
                    title={`Make ${p.name} private?`}
                    body="It leaves search and top rated. The people who have it keep it and still see it."
                    action={keepPrivate.bind(null, p.id)}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Nothing published in the last 30 days.</Empty>
        ))}

      <p className="aside"><Link href="/recent">Everything added lately</Link>, with reports and removals.</p>
    </>
  );
}
