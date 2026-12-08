"use client";

import Link from "next/link";
import { useState } from "react";
import { importProducts } from "@/actions/import";
import { ActionForm, SubmitButton } from "@/components/form";
import { CATEGORIES, categoryLabel } from "@/lib/format";
import type { Found } from "@/lib/import-sources";

type Row = Found & { existingId: string | null };

const SOURCE: Record<Found["source"], string> = {
  site: "Brand’s shop",
  obf: "Open Beauty Facts",
  web: "Found on the web",
};

/**
 * The products found, to pick from (D92). Names and categories can be fixed before adding;
 * ones already in the catalogue are shown, not offered.
 */
export function ImportList({ rows }: { rows: Row[] }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, { name?: string; category?: string; photo?: string | null }>>({});
  // Open Beauty Facts photos are phone snapshots: none unless one is picked on purpose.
  const photoOf = (r: Row) => (edits[r.key] && "photo" in edits[r.key] ? edits[r.key].photo ?? null : r.photoIsSnapshot ? null : r.imageUrl);
  const fresh = rows.filter((r) => !r.existingId);
  const items = fresh
    .filter((r) => picked.has(r.key))
    .map((r) => ({ ...r, images: [], name: edits[r.key]?.name ?? r.name, category: edits[r.key]?.category ?? r.category, imageUrl: photoOf(r) }));
  const toggle = (key: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const edit = (key: string, change: { name?: string; category?: string; photo?: string | null }) =>
    setEdits((all) => ({ ...all, [key]: { ...all[key], ...change } }));

  if (rows.length === 0) return <p className="aside">Nothing found. Check the brand&rsquo;s spelling, or paste its site.</p>;

  return (
    <ActionForm action={importProducts} className="import-list">
      <input type="hidden" name="items" value={JSON.stringify(items)} />
      <div className="import-bar">
        <span>
          {rows.length} found · {rows.length - fresh.length} already in the catalogue
        </span>
        <span className="row-actions">
          <button type="button" className="text-button" onClick={() => setPicked(new Set(fresh.slice(0, 25).map((r) => r.key)))}>
            Pick the first {Math.min(25, fresh.length)}
          </button>
          <button type="button" className="text-button" onClick={() => setPicked(new Set())}>
            Clear
          </button>
          <SubmitButton>{items.length ? `Add ${items.length} to the catalogue` : "Add to the catalogue"}</SubmitButton>
        </span>
      </div>

      <ul className="import-rows">
        {rows.map((r) => {
          const on = picked.has(r.key);
          return (
            <li key={r.key} className={`import-row${r.existingId ? " import-row-there" : ""}`}>
              <label className="import-pick">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={Boolean(r.existingId)}
                  onChange={() => toggle(r.key)}
                  aria-label={`Add ${r.name}`}
                />
              </label>
              <span className="import-thumb">
                {photoOf(r) ? (
                  // eslint-disable-next-line @next/next/no-img-element -- remote photos, shown to choose from
                  <img src={photoOf(r) ?? ""} alt="" referrerPolicy="no-referrer" loading="lazy" />
                ) : (
                  <span className="aside">No photo</span>
                )}
              </span>
              <div className="import-main">
                {on ? (
                  <input
                    className="import-name"
                    value={edits[r.key]?.name ?? r.name}
                    onChange={(e) => edit(r.key, { name: e.target.value })}
                    aria-label="Name"
                    maxLength={200}
                  />
                ) : (
                  <strong>{r.name}</strong>
                )}
                <small>
                  {r.brand} · {SOURCE[r.source]}
                  {r.variants.length > 0 && ` · ${r.variants.length} ${r.variants.length === 1 ? "shade or size" : "shades or sizes"}`}
                  {(r.barcode || r.variants.some((v) => v.barcode)) && " · barcode"}
                  {r.url && (
                    <>
                      {" · "}
                      <a href={r.url} target="_blank" rel="noreferrer noopener">page</a>
                    </>
                  )}
                </small>
                {on && r.images.length > 0 && (
                  <div className="import-photos" role="radiogroup" aria-label={`Photo for ${r.name}`}>
                    {r.images.map((src, i) => (
                      <label key={src} className="import-photo">
                        <input type="radio" checked={photoOf(r) === src} onChange={() => edit(r.key, { photo: src })} aria-label={`Photo ${i + 1}`} />
                        {/* eslint-disable-next-line @next/next/no-img-element -- remote photos, shown to choose from */}
                        <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" />
                      </label>
                    ))}
                    <label className="import-photo import-photo-none">
                      <input type="radio" checked={photoOf(r) === null} onChange={() => edit(r.key, { photo: null })} />
                      <span>No photo</span>
                    </label>
                  </div>
                )}
                {r.photoIsSnapshot && r.imageUrl && (
                  <small>Open Beauty Facts has only a phone photo{on ? ": pick it only if it’s clean" : ""}.</small>
                )}
                {r.variants.length > 0 && (
                  <small className="import-shades">{r.variants.slice(0, 8).map((v) => v.label).join(", ")}{r.variants.length > 8 ? "…" : ""}</small>
                )}
              </div>
              <div className="import-side">
                {r.existingId ? (
                  <Link href={`/products/${r.existingId}`}>In the catalogue</Link>
                ) : (
                  <select
                    value={edits[r.key]?.category ?? r.category}
                    onChange={(e) => edit(r.key, { category: e.target.value })}
                    aria-label={`Category of ${r.name}`}
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>{categoryLabel(c)}</option>
                    ))}
                  </select>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </ActionForm>
  );
}
