"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { checkProduct, importProducts } from "@/actions/import";
import { ActionForm, SubmitButton } from "@/components/form";
import { CATEGORIES, categoryLabel } from "@/lib/format";
import type { Found } from "@/lib/import-sources";
import { CATEGORY_UNKNOWN } from "@/lib/check-words";
import type { Checked, Verdict } from "@/lib/product-check";
import { bottleWidth } from "@/lib/shelf";

type Row = Found & { existingId: string | null };
type Edit = { name?: string; category?: Found["category"]; verdict?: Verdict };
type Check = Checked | "checking" | { key: string; error: string };

const SOURCE: Record<Found["source"], string> = { site: "Brand’s shop", obf: "Open Beauty Facts", web: "Brand’s page" };
const AT_ONCE = 3;
const MAX_ADD = 40;
const isChecked = (c: Check | undefined): c is Checked => typeof c === "object" && c !== null && "verdict" in c;

/**
 * Products found on the web, standing on a shelf the way they'd stand in the app (D93). A
 * reviewer checks each one as the page opens: its photo cut out and measured, its name and
 * category (and a model's look when the admin has an API key). Approved ones are picked to
 * add; the rest say why, and can be approved anyway, fixed, or added to wait in To publish.
 */
export function ImportList({ rows }: { rows: Row[] }) {
  const fresh = useMemo(() => rows.filter((r) => !r.existingId), [rows]);
  const there = rows.filter((r) => r.existingId);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [photos, setPhotos] = useState<Record<string, string | null>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [show, setShow] = useState<"all" | "approved" | "review">("all");
  const touched = useRef(new Set<string>());

  const run = async (r: Row, photo?: string | null) => {
    setChecks((c) => ({ ...c, [r.key]: "checking" }));
    const result = await checkProduct(r, photo);
    setChecks((c) => ({ ...c, [r.key]: result }));
    // The first time: approved ones are picked to add, unless the admin already decided.
    if (isChecked(result) && result.verdict === "approved" && !touched.current.has(r.key)) {
      setPicked((s) => (s.size >= MAX_ADD ? s : new Set(s).add(r.key)));
    }
  };

  // Check every product, a few at a time, as soon as the list is here.
  useEffect(() => {
    let stop = false;
    const queue = [...fresh];
    const worker = async () => {
      while (!stop && queue.length) {
        const r = queue.shift();
        if (r) await run(r);
      }
    };
    void Promise.all(Array.from({ length: AT_ONCE }, worker));
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per list
  }, [fresh]);

  /** What still needs a look: picking a category settles "couldn't work out its category". */
  const reasonsOf = (r: Row) => {
    const c = checks[r.key];
    if (!isChecked(c)) return [];
    return edits[r.key]?.category ? c.reasons.filter((why) => why !== CATEGORY_UNKNOWN) : c.reasons;
  };
  const verdictOf = (r: Row): Verdict | null => {
    const c = checks[r.key];
    if (edits[r.key]?.verdict) return edits[r.key].verdict ?? null;
    if (!isChecked(c)) return null;
    return c.verdict === "review" && c.preview && reasonsOf(r).length === 0 ? "approved" : c.verdict;
  };
  const nameOf = (r: Row) => edits[r.key]?.name ?? (isChecked(checks[r.key]) ? (checks[r.key] as Checked).name : r.name);
  const categoryOf = (r: Row) => edits[r.key]?.category ?? (isChecked(checks[r.key]) ? (checks[r.key] as Checked).category : r.category);
  const photoOf = (r: Row) => {
    if (r.key in photos) return photos[r.key];
    const c = checks[r.key];
    return isChecked(c) ? c.imageUrl : r.photoIsSnapshot ? null : r.imageUrl;
  };
  const edit = (key: string, change: Edit) => setEdits((all) => ({ ...all, [key]: { ...all[key], ...change } }));
  const choose = (key: string, on: boolean) => {
    touched.current.add(key);
    setPicked((s) => {
      const next = new Set(s);
      if (on && next.size < MAX_ADD) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const counts = {
    approved: fresh.filter((r) => verdictOf(r) === "approved").length,
    review: fresh.filter((r) => verdictOf(r) === "review").length,
    checking: fresh.filter((r) => !isChecked(checks[r.key])).length,
  };
  const shown = fresh.filter((r) => show === "all" || verdictOf(r) === show);
  const selected = fresh.filter((r) => picked.has(r.key));
  const toAdd = selected.map((r) => {
    const c = checks[r.key];
    return {
      ...r,
      images: [],
      name: nameOf(r),
      category: categoryOf(r),
      imageUrl: photoOf(r),
      verdict: verdictOf(r) ?? "review",
      reasons: isChecked(c) ? reasonsOf(r) : ["It wasn’t checked."],
    };
  });
  const goingPublic = toAdd.filter((t) => t.verdict === "approved").length;
  const setVerdict = (verdict: Verdict) => selected.forEach((r) => edit(r.key, { verdict }));
  const setCategory = (category: Found["category"]) => selected.forEach((r) => edit(r.key, { category }));

  if (rows.length === 0) return <p className="aside">Nothing found. Check the brand&rsquo;s spelling, or paste its site.</p>;

  return (
    <ActionForm action={importProducts} className="import-list">
      <input type="hidden" name="items" value={JSON.stringify(toAdd)} />

      <div className="import-bar">
        <nav className="tabs import-tabs" aria-label="Show">
          {(
            [
              ["all", `All ${fresh.length}`],
              ["approved", `Approved ${counts.approved}`],
              ["review", `Needs a look ${counts.review}`],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" className="text-button" aria-current={show === id ? "page" : undefined} onClick={() => setShow(id)}>
              {label}
            </button>
          ))}
          {counts.checking > 0 && <span className="aside">Checking {counts.checking}…</span>}
        </nav>
        <div className="import-actions">
          <button type="button" className="text-button" onClick={() => shown.forEach((r) => choose(r.key, true))}>
            Select shown
          </button>
          <button type="button" className="text-button" onClick={() => setPicked(new Set())}>
            Clear
          </button>
          {selected.length > 0 && (
            <>
              <button type="button" className="button button-secondary" onClick={() => setVerdict("approved")}>
                Approve {selected.length}
              </button>
              <button type="button" className="button button-secondary" onClick={() => setVerdict("review")}>
                Needs a look
              </button>
              <select aria-label="Category of the selected" value="" onChange={(e) => e.target.value && setCategory(e.target.value as Found["category"])}>
                <option value="">Category…</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{categoryLabel(c)}</option>
                ))}
              </select>
            </>
          )}
          <SubmitButton>
            {selected.length
              ? `Add ${selected.length}: ${goingPublic} public, ${selected.length - goingPublic} to To publish`
              : "Add to the catalogue"}
          </SubmitButton>
        </div>
      </div>
      <p className="aside">
        Approved ones are public straight away. The others wait in To publish → To decide, with why. Up to {MAX_ADD} at a time.
      </p>

      <ul className="import-shelf">
        {shown.map((r) => {
          const c = checks[r.key];
          const verdict = verdictOf(r);
          const category = categoryOf(r);
          const photo = photoOf(r);
          const preview = isChecked(c) && c.imageUrl === photo ? c.preview : null;
          const width = Math.round((bottleWidth[category] ?? 38) * 2.2);
          return (
            <li key={r.key} className={`import-slot${verdict ? ` slot-${verdict}` : ""}${picked.has(r.key) ? " slot-picked" : ""}`}>
              <select
                className="slot-category"
                value={category}
                onChange={(e) => edit(r.key, { category: e.target.value as Found["category"] })}
                aria-label={`Category of ${nameOf(r)}`}
              >
                {CATEGORIES.map((x) => (
                  <option key={x} value={x}>{categoryLabel(x)}</option>
                ))}
              </select>
              <div className="slot-stand">
                <div className={`slot-box${preview ? "" : " slot-box-raw"}`} style={{ width }}>
                  {preview ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the cut-out made by the check
                    <img src={preview} alt={`${nameOf(r)}, cut out`} />
                  ) : photo ? (
                    // eslint-disable-next-line @next/next/no-img-element -- the shop's photo, before it's cut out
                    <img src={photo} alt="" className="slot-raw" referrerPolicy="no-referrer" loading="lazy" />
                  ) : (
                    <span className="aside">No photo</span>
                  )}
                </div>
              </div>
              <small className={`slot-photo-state${preview ? " is-cut" : ""}`}>
                {preview
                  ? "Background removed"
                  : c === "checking" || !c
                    ? "Original photo · removing the background…"
                    : photo
                      ? "Original photo · background not removed"
                      : "No photo"}
              </small>
              <label className="slot-pick">
                <input type="checkbox" checked={picked.has(r.key)} onChange={(e) => choose(r.key, e.target.checked)} />
                <span className={`flag ${verdict === "approved" ? "flag-ok" : verdict === "review" ? "" : "flag-quiet"}`}>
                  {c === "checking" || !c ? "Checking…" : verdict === "approved" ? "Approved" : verdict === "review" ? "Needs a look" : "Couldn’t check"}
                  {isChecked(c) && c.ai ? " · AI" : ""}
                </span>
              </label>
              <textarea className="slot-name" rows={2} value={nameOf(r)} onChange={(e) => edit(r.key, { name: e.target.value })} aria-label="Name" maxLength={200} />
              <small className="slot-meta">
                {SOURCE[r.source]}
                {r.variants.length > 0 && ` · ${r.variants.length} shade${r.variants.length === 1 ? "" : "s"}`}
                {r.url && (
                  <>
                    {" · "}
                    <a href={r.url} target="_blank" rel="noreferrer noopener">page</a>
                  </>
                )}
              </small>
              {verdict === "review" && reasonsOf(r).length > 0 && (
                <ul className="slot-reasons">
                  {reasonsOf(r).map((why) => <li key={why}>{why}</li>)}
                </ul>
              )}
              {"error" in (typeof c === "object" ? c : {}) && <small className="message-error-text">{(c as { error: string }).error}</small>}
              {r.images.length > 1 && (
                <div className="import-photos" role="radiogroup" aria-label={`Photo for ${nameOf(r)}`}>
                  {r.images.map((src, i) => (
                    <label key={src} className="import-photo">
                      <input
                        type="radio"
                        checked={photo === src}
                        onChange={() => {
                          setPhotos((p) => ({ ...p, [r.key]: src }));
                          setEdits((all) => ({ ...all, [r.key]: { ...all[r.key], verdict: undefined } }));
                          void run(r, src);
                        }}
                        aria-label={`Photo ${i + 1}`}
                      />
                      {/* eslint-disable-next-line @next/next/no-img-element -- remote photos, shown to choose from */}
                      <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" />
                    </label>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {there.length > 0 && (
        <details className="import-there">
          <summary>{there.length} already in the catalogue</summary>
          <ul>
            {there.map((r) => (
              <li key={r.key}>
                <Link href={`/products/${r.existingId}`}>{r.name}</Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </ActionForm>
  );
}
