"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { addItems, checkItem, includeLeft, recheckBatch, saveEdits, searchAgain, setSkipped } from "@/actions/import";
import { ActionForm, SubmitButton } from "@/components/form";
import { CATEGORY_UNKNOWN } from "@/lib/check-words";
import { CATEGORIES, categoryLabel } from "@/lib/format";
import type { Found } from "@/lib/import-sources";
import type { Edits, LoadedItem } from "@/lib/import-store";
import type { Verdict } from "@/lib/product-check";

type Batch = { id: string; brand: string; words: string; site: string | null; source_note: string | null; searched_at: string };
type Row = LoadedItem & { checking?: boolean; error?: string };

const SOURCE: Record<Found["source"], string> = { site: "Brand’s shop", obf: "Open Beauty Facts", web: "Brand’s page", shop: "Shop’s page" };
const AT_ONCE = 3;
const LEFT_WORDS = {
  bundle: "Bundles or sets",
  mini: "Minis of a product that’s also here",
  duplicate: "The same product again",
  other_brand: "Other brands",
  no_data: "Pages without a name or photo",
  unreadable: "Pages that couldn’t be read",
  words: "Not matching your words",
} as const;
const MAX_ADD = 60;

/**
 * A saved brand search (D94), as in the canvas mock: products checked by the reviewer (D93)
 * standing on two shelves, Needs a look and Approved; a panel for the clicked one; ticks for
 * several at once; one Add at the bottom. Everything decided is saved as it happens.
 * `top` is the page's title, search form and saved searches: they share the shelves' column, so
 * the panel starts at the top of the window instead of below them.
 */
export function ImportBoard({ batch, items, top }: { batch: Batch; items: LoadedItem[]; top?: ReactNode }) {
  const [rows, setRows] = useState<Row[]>(items);
  const [sel, setSel] = useState<string | null>(null);
  const [ticks, setTicks] = useState<Set<string>>(new Set());
  const [, startSaving] = useTransition();
  const started = useRef(false);

  const patch = (id: string, change: Partial<Row>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...change } : r)));
  const run = async (r: Row, photo?: string | null) => {
    patch(r.id, { checking: true, error: undefined });
    const res = await checkItem(r.id, photo);
    if ("error" in res) patch(r.id, { checking: false, error: res.error });
    else
      setRows((all) =>
        all.map((x) =>
          x.id === r.id
            ? {
                ...x,
                checking: false,
                check: res.check,
                previewUrl: res.previewUrl,
                edits: photo === undefined ? x.edits : { ...x.edits, photo, verdict: undefined },
              }
            : x,
        ),
      );
  };

  // Products not checked yet are checked now, a few at a time; the rest were saved.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const queue = rows.filter((r) => r.status === "open" && !r.check && !r.existingId);
    const worker = async () => {
      while (queue.length) {
        const r = queue.shift();
        if (r) await run(r);
      }
    };
    void Promise.all(Array.from({ length: AT_ONCE }, worker));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for what was loaded
  }, []);

  const edit = (ids: string[], change: Edits) => {
    const next = rows.map((r) => (ids.includes(r.id) ? { ...r, edits: { ...r.edits, ...change } } : r));
    setRows(next);
    startSaving(() => {
      void saveEdits(next.filter((r) => ids.includes(r.id)).map((r) => ({ id: r.id, edits: r.edits })));
    });
  };

  const reasonsOf = (r: Row) => (r.check ? (r.edits.category ? r.check.reasons.filter((w) => w !== CATEGORY_UNKNOWN) : r.check.reasons) : []);
  const verdictOf = (r: Row): Verdict | null => {
    if (r.edits.verdict) return r.edits.verdict;
    if (!r.check) return null;
    return r.check.verdict === "review" && r.check.previewPath && reasonsOf(r).length === 0 ? "approved" : r.check.verdict;
  };
  const nameOf = (r: Row) => r.edits.name ?? r.check?.name ?? r.found.name;
  const categoryOf = (r: Row) => r.edits.category ?? r.check?.category ?? r.found.category;
  const photoOf = (r: Row) => ("photo" in r.edits ? (r.edits.photo ?? null) : (r.check?.imageUrl ?? (r.found.photoIsSnapshot ? null : r.found.imageUrl)));
  const cutOut = (r: Row) => (r.check && r.check.imageUrl === photoOf(r) ? r.previewUrl : null);

  const open = useMemo(() => rows.filter((r) => r.status === "open" && !r.existingId), [rows]);
  const look = open.filter((r) => verdictOf(r) !== "approved");
  const approved = open.filter((r) => verdictOf(r) === "approved");
  const done = rows.filter((r) => (r.status !== "open" && r.status !== "left") || (r.status === "open" && r.existingId));
  const left = rows.filter((r) => r.status === "left");
  const leftGroups = (["bundle", "mini", "duplicate", "other_brand", "no_data", "unreadable", "words"] as const)
    .map((reason) => ({ reason, list: left.filter((r) => r.found.leftReason === reason) }))
    .filter((g) => g.list.length);
  const ticked = open.filter((r) => ticks.has(r.id));
  const selected = rows.find((r) => r.id === sel) ?? look[0] ?? approved[0] ?? null;
  const checking = open.filter((r) => r.checking || !r.check).length;
  const toAdd = (ticked.length ? ticked : open.filter((r) => r.check)).slice(0, MAX_ADD);
  const toAddPublic = toAdd.filter((r) => verdictOf(r) === "approved").length;

  const tick = (id: string) =>
    setTicks((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const skip = (ids: string[]) => {
    setRows((all) => all.map((r) => (ids.includes(r.id) ? { ...r, status: "skipped" } : r)));
    setTicks(new Set());
    startSaving(() => {
      void setSkipped(ids, true);
    });
  };
  // The page reloads with them open, and checks them like any product not checked yet.
  const bringIn = (ids: string[]) => {
    setRows((all) => all.map((r) => (ids.includes(r.id) ? { ...r, status: "open", check: null } : r)));
    startSaving(() => {
      void includeLeft(ids);
    });
  };
  const unskip = (id: string) => {
    patch(id, { status: "open" });
    startSaving(() => {
      void setSkipped([id], false);
    });
  };

  const Tile = ({ r }: { r: Row }) => {
    const v = verdictOf(r);
    const photo = photoOf(r);
    const cut = cutOut(r);
    return (
      <li className={`tile${selected?.id === r.id ? " tile-on" : ""}`}>
        <span className="tile-cat">{categoryLabel(categoryOf(r))}</span>
        <button type="button" className="tile-stand" onClick={() => setSel(r.id)} aria-label={`Open ${nameOf(r)}`}>
          {cut ? (
            // eslint-disable-next-line @next/next/no-img-element -- the cut-out made by the check
            <img src={cut} alt="" />
          ) : photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- the shop's photo, not cut out
            <img src={photo} alt="" className="tile-raw" referrerPolicy="no-referrer" loading="lazy" />
          ) : (
            <span className="tile-empty">No photo</span>
          )}
        </button>
        <button type="button" className="tile-name" onClick={() => setSel(r.id)}>
          {nameOf(r)}
        </button>
        <input
          type="checkbox"
          className="tile-tick"
          checked={ticks.has(r.id)}
          onChange={() => tick(r.id)}
          aria-label={`Tick ${nameOf(r)}`}
        />
        <span
          className={`tile-mark ${r.checking || !r.check ? "mark-wait" : v === "approved" ? "mark-ok" : "mark-look"}`}
          title={r.checking || !r.check ? "Checking" : v === "approved" ? "Approved" : "Needs a look"}
        >
          {r.checking || !r.check ? "…" : v === "approved" ? "✓" : "!"}
        </span>
        {r.is_new && <span className="tile-new">New</span>}
      </li>
    );
  };

  const shelf = (list: Row[], empty: string) =>
    list.length ? (
      <ul className="import-shelf">
        {list.map((r) => (
          <Tile key={r.id} r={r} />
        ))}
      </ul>
    ) : (
      <p className="aside shelf-empty">{empty}</p>
    );

  const s = selected;
  return (
    <div className={top ? "board board-page" : "board"}>
      <section className="board-main">
        {top}
        <div className="board-head">
          <div>
            <h2>
              {batch.brand}
              {batch.words ? ` · ${batch.words}` : ""}
            </h2>
            <p className="aside">
              {batch.source_note}{rows.some((r) => r.check?.ai) ? " Checked by AI." : ""}
            </p>
          </div>
          <div className="again-actions">
            <ActionForm action={recheckBatch.bind(null, batch.id)} className="again">
              <SubmitButton variant="plain" pendingLabel="Starting…">Check all again</SubmitButton>
            </ActionForm>
            <ActionForm action={searchAgain.bind(null, batch.id)} className="again">
              <SubmitButton variant="secondary" pendingLabel="Searching again…">Search again</SubmitButton>
            </ActionForm>
          </div>
        </div>
        <div className="pills">
          {rows.some((r) => r.is_new) && <span className="pill">{rows.filter((r) => r.is_new).length} new</span>}
          <span className="pill pill-on">{look.length} need a look</span>
          <span className="pill">{approved.length} approved</span>
          <span className="pill">{rows.filter((r) => r.status === "added").length} added</span>
          <span className="pill">{rows.filter((r) => r.status === "held").length} in To publish</span>
          <span className="pill">{rows.filter((r) => r.status === "skipped").length} skipped</span>
          {checking > 0 ? (
            <span className="aside" role="status">Checking {checking} of {open.length}… keep this page open</span>
          ) : (
            open.length > 0 && <span className="aside" role="status">✓ All checked</span>
          )}
        </div>

        {ticked.length > 0 && (
          <div className="bulk">
            <strong>{ticked.length} ticked</strong>
            <button type="button" onClick={() => edit(ticked.map((r) => r.id), { verdict: "approved" })}>Approve</button>
            <button type="button" onClick={() => edit(ticked.map((r) => r.id), { verdict: "review" })}>Needs a look</button>
            <select
              aria-label="Category of the ticked"
              value=""
              onChange={(e) => e.target.value && edit(ticked.map((r) => r.id), { category: e.target.value as Found["category"] })}
            >
              <option value="">Category…</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{categoryLabel(c)}</option>
              ))}
            </select>
            <button type="button" onClick={() => skip(ticked.map((r) => r.id))}>Skip</button>
            <button type="button" className="bulk-clear" onClick={() => setTicks(new Set())}>Clear</button>
          </div>
        )}

        <div className="shelf-title">
          <h3>Needs a look</h3>
          <span className="aside">{look.length} · click one for why</span>
          {look.length > 0 && (
            <button type="button" className="text-button" onClick={() => setTicks(new Set(look.map((r) => r.id)))}>Tick all</button>
          )}
        </div>
        {shelf(look, "Nothing needs a look.")}

        <div className="shelf-title">
          <h3>Approved</h3>
          <span className="aside">{approved.length} · public straight away when added</span>
          {approved.length > 0 && (
            <button type="button" className="text-button" onClick={() => setTicks(new Set(approved.map((r) => r.id)))}>Tick all</button>
          )}
        </div>
        {shelf(approved, "Nothing approved yet.")}

        <ActionForm action={addItems} className="addbar">
          <input type="hidden" name="ids" value={toAdd.map((r) => r.id).join(",")} />
          <p className="aside">
            {toAdd.length
              ? `${toAddPublic} public straight away · ${toAdd.length - toAddPublic} to To publish → To decide, with why`
              : "Nothing checked to add yet."}
          </p>
          <SubmitButton>{ticked.length ? `Add ${toAdd.length} ticked` : `Add ${toAdd.length} to the catalogue`}</SubmitButton>
        </ActionForm>

        {left.length > 0 && (
          <details className="done left-out">
            <summary>Left out by the search · {left.length}</summary>
            <p className="aside">Links on the shop’s page that didn’t become products, and why. Add one anyway to decide on it like the others.</p>
            {leftGroups.map((g) => (
              <div key={g.reason} className="left-group">
                <div className="left-head">
                  <h4>{LEFT_WORDS[g.reason]} · {g.list.length}</h4>
                  {g.reason !== "unreadable" && g.reason !== "other_brand" && (
                    <button type="button" className="text-button" onClick={() => bringIn(g.list.map((r) => r.id))}>Add all {g.list.length} anyway</button>
                  )}
                </div>
                <ul>
                  {g.list.map((r) => (
                    <li key={r.id}>
                      <span className="left-name">
                        {r.found.url ? (
                          <a href={r.found.url} target="_blank" rel="noreferrer noopener">{r.found.name}</a>
                        ) : (
                          r.found.name
                        )}
                        {r.found.leftDetail && <small className="aside"> · {r.found.leftDetail.length > 60 ? `${r.found.leftDetail.slice(0, 60)}…` : r.found.leftDetail}</small>}
                      </span>
                      {g.reason !== "unreadable" && (
                        <button type="button" className="text-button" onClick={() => bringIn([r.id])}>Add anyway</button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </details>
        )}

        {done.length > 0 && (
          <details className="done">
            <summary>Done · {done.length}</summary>
            <ul>
              {done.map((r) => (
                <li key={r.id}>
                  <span>{nameOf(r)}</span>
                  {r.existingId ? (
                    <Link href={`/products/${r.existingId}`}>Already in the catalogue</Link>
                  ) : r.status === "skipped" ? (
                    <button type="button" className="text-button" onClick={() => unskip(r.id)}>Skipped · bring back</button>
                  ) : r.product_id ? (
                    <Link href={`/products/${r.product_id}`}>{r.status === "added" ? "Added, public" : "In To publish"}</Link>
                  ) : (
                    <span className="aside">{r.status}</span>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {s && (
        <aside className="board-panel" aria-label="Selected product">
          <p className="aside">
            {s.is_new ? "New since the last search · " : ""}
            {s.status !== "open" ? "Done" : s.checking || !s.check ? "Checking…" : verdictOf(s) === "approved" ? "Approved" : "Needs a look"}
          </p>
          <h3>{nameOf(s)}</h3>
          {s.error && <p className="message message-error">{s.error}</p>}
          {verdictOf(s) !== "approved" && reasonsOf(s).length > 0 && (
            <ul className="why">
              {reasonsOf(s).map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {verdictOf(s) === "approved" && s.check && (
            <p className="note-ok">✓ Background removed, one product, sharp; the name and category look right.</p>
          )}
          <label className="field">
            <span>Name</span>
            <input
              key={`${s.id}-name`}
              defaultValue={nameOf(s)}
              onBlur={(e) => e.target.value.trim() && e.target.value !== nameOf(s) && edit([s.id], { name: e.target.value })}
              maxLength={200}
            />
          </label>
          <label className="field">
            <span>Category</span>
            <select value={categoryOf(s)} onChange={(e) => edit([s.id], { category: e.target.value as Found["category"] })}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{categoryLabel(c)}</option>
              ))}
            </select>
          </label>
          <div className="field">
            <span>Photo</span>
            <div className="panel-photos">
              {[...new Set([...s.found.images, ...(s.check?.webPhotos ?? [])])].slice(0, 11).map((src, i) => (
                <button
                  key={src}
                  type="button"
                  className={`ph${photoOf(s) === src ? " ph-on" : ""}`}
                  onClick={() => void run(s, src)}
                  aria-label={`Use photo ${i + 1}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- remote photos, shown to choose from */}
                  <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" />
                </button>
              ))}
              <button type="button" className={`ph ph-none${photoOf(s) === null ? " ph-on" : ""}`} onClick={() => void run(s, null)}>
                No photo
              </button>
            </div>
            <small className="aside">
              {s.checking
                ? "Removing the background…"
                : cutOut(s)
                  ? "✓ Background removed, standing on its base"
                  : photoOf(s)
                    ? "Original photo · background not removed"
                    : "No photo: it can get one on its page after adding."}
            </small>
          </div>
          <p className="aside">
            {SOURCE[s.found.source]}
            {s.found.variants.length > 0 && ` · ${s.found.variants.map((v) => v.label).slice(0, 6).join(", ")}${s.found.variants.length > 6 ? "…" : ""}`}
            {(s.found.barcode || s.found.variants.some((v) => v.barcode)) && " · barcode"}
            {s.found.url && (
              <>
                {" · "}
                <a href={s.found.url} target="_blank" rel="noreferrer noopener">its page</a>
              </>
            )}
          </p>
          {s.status === "open" && !s.existingId && (
            <div className="panel-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={verdictOf(s) === "approved"}
                onClick={() => edit([s.id], { verdict: "approved" })}
              >
                {verdictOf(s) === "approved" ? "Approved" : "Approve"}
              </button>
              {verdictOf(s) === "approved" && (
                <button type="button" className="button button-secondary" onClick={() => edit([s.id], { verdict: "review" })}>
                  Needs a look
                </button>
              )}
              <button type="button" className="button button-secondary" onClick={() => skip([s.id])}>Skip</button>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
