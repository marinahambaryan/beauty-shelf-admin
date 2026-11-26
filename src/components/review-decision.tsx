"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import {
  approveSubmission,
  previewPagePhoto,
  previewTheirPhoto,
  previewUpload,
  rejectSubmission,
  type Preview,
} from "@/actions/review";
import { ActionForm, SubmitButton } from "@/components/form";
import { BrandField, LongText, Text } from "@/components/fields";
import { categoryLabel, CATEGORIES } from "@/lib/format";
import { ProductImage } from "@/components/product-image";
import { hostOf, isShopLink, shopFromLink } from "@/lib/links";
import { standBox } from "@/lib/shelf";

type Neighbour = { id: string; name: string; category: string; src: string };
type Link = { url: string; shop: string };

export type ReviewDecisionProps = {
  id: string;
  name: string;
  brand: string;
  category: string;
  variantLabel: string | null;
  /** A short-lived link to the photo they sent, if any. */
  ownPhoto: string | null;
  photoShared: boolean;
  pagePhotos: string[];
  sourceUrl: string | null;
  neighbours: Neighbour[];
  brands: { id: string; name: string }[];
  /** "Already in the catalogue?", rendered on the server. */
  similar?: ReactNode;
};

type Choice = "theirs" | "upload" | "none" | `page:${number}`;

/**
 * The review decision (D70): on the left the product as it will stand on a shelf, on the right
 * the photo, the details, where to buy, and Add to catalogue or Reject.
 */
export function ReviewDecision(p: ReviewDecisionProps) {
  const canUseTheirs = Boolean(p.ownPhoto && p.photoShared);
  const [choice, setChoice] = useState<Choice>(canUseTheirs ? "theirs" : "none");
  const [previews, setPreviews] = useState<Record<string, Preview>>({});
  const [loading, startLoading] = useTransition();
  const [links, setLinks] = useState<Link[]>(
    p.sourceUrl && isShopLink(p.sourceUrl) ? [{ url: p.sourceUrl, shop: shopFromLink(p.sourceUrl) }] : [],
  );
  const [linkDraft, setLinkDraft] = useState("");
  const [linkError, setLinkError] = useState<string>();
  const fileRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState(p.category);

  // Cut out the chosen photo once; switching back shows the result again straight away.
  const load = (key: string, make: () => Promise<Preview>) => {
    if (previews[key]) return;
    startLoading(async () => {
      const result = await make();
      setPreviews((prev) => ({ ...prev, [key]: result }));
    });
  };
  useEffect(() => {
    if (choice === "theirs") load("theirs", () => previewTheirPhoto(p.id));
    if (choice.startsWith("page:")) load(choice, () => previewPagePhoto(p.id, Number(choice.slice(5))));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the choice changes
  }, [choice]);

  const onFile = (file: File | undefined) => {
    if (!file) return;
    const key = `upload:${file.name}:${file.size}:${file.lastModified}`;
    setChoice("upload");
    setPreviews((prev) => ({ ...prev, upload: prev[key] ?? { src: undefined } }));
    const data = new FormData();
    data.set("image", file);
    startLoading(async () => {
      const result = await previewUpload(data);
      setPreviews((prev) => ({ ...prev, upload: result, [key]: result }));
    });
  };

  const current = choice === "none" ? null : previews[choice.startsWith("upload") ? "upload" : choice];
  const box = standBox(category);

  const addLink = () => {
    const url = linkDraft.trim();
    if (!url) return;
    const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    if (!isShopLink(full)) return setLinkError("That isn’t a web link. Paste the shop’s full address.");
    if (links.some((l) => l.url === full)) return setLinkError("That link is already here.");
    setLinks([...links, { url: full, shop: shopFromLink(full) }]);
    setLinkDraft("");
    setLinkError(undefined);
  };

  return (
    <div className="decision">
      {/* What it will look like */}
      <section className="decision-preview" aria-labelledby="preview-title">
        <h2 id="preview-title">How it will look on a shelf</h2>
        <div className="preview-shelf">
          {p.neighbours.slice(0, 1).map((n) => (
            <Stand key={n.id} box={standBox(n.category)}>
              <ProductImage src={n.src} alt={`${n.name}, for scale`} />
            </Stand>
          ))}
          <Stand box={box} current>
            {current?.src ? (
              // eslint-disable-next-line @next/next/no-img-element -- a preview made on the server
              <img src={current.src} alt={`${p.name}, as it will stand`} />
            ) : (
              <ProductImage src={null} alt="" />
            )}
          </Stand>
          {p.neighbours.slice(1, 2).map((n) => (
            <Stand key={n.id} box={standBox(n.category)}>
              <ProductImage src={n.src} alt={`${n.name}, for scale`} />
            </Stand>
          ))}
        </div>
        <p className="preview-status" role="status" aria-live="polite">
          {loading && !current?.src
            ? "Removing the background…"
            : current?.error
              ? <span className="message-error-text">{current.error}</span>
              : choice === "none"
                ? "No photo: it stands as the drawing until it has one."
                : current?.src
                  ? `Background removed${current.straightened ? `, straightened by ${current.straightened}°` : ""}, standing on its base.`
                  : ""}
        </p>

        {p.ownPhoto && (
          <div className="sent-photo">
            {/* eslint-disable-next-line @next/next/no-img-element -- a signed link to their photo */}
            <img src={p.ownPhoto} alt="The photo they sent" />
            <p className="aside">
              {canUseTheirs
                ? "What they sent. They agreed to share it when they sent the product."
                : "What they sent. They didn’t agree to share it, so it’s only for reviewing."}{" "}
              <a href={p.ownPhoto} target="_blank" rel="noreferrer noopener">Open it</a>
            </p>
          </div>
        )}
      </section>

      {/* The decision */}
      <section className="decision-form">
        {p.similar}

        <ActionForm action={approveSubmission.bind(null, p.id)} className="decision-steps">
          <fieldset className="step">
            <legend>Photo</legend>
            <div className="chips" role="radiogroup" aria-label="Catalogue photo">
              {canUseTheirs && <ChoiceChip value="theirs" choice={choice} onPick={setChoice}>Their photo</ChoiceChip>}
              {p.pagePhotos.length > 0 && (
                <ChoiceChip value="page:0" choice={choice.startsWith("page:") ? "page:0" : choice} onPick={setChoice}>
                  Shop photo
                </ChoiceChip>
              )}
              <label className={`chip${choice === "upload" ? " chip-on" : ""}`}>
                <input
                  type="radio"
                  name="photo"
                  value="upload"
                  checked={choice === "upload"}
                  onChange={() => {
                    setChoice("upload");
                    if (!fileRef.current?.files?.length) fileRef.current?.click();
                  }}
                />
                Upload one
              </label>
              <ChoiceChip value="none" choice={choice} onPick={setChoice}>No photo yet</ChoiceChip>
            </div>
            {choice.startsWith("page:") && (
              <>
                <div className="page-photos">
                  {p.pagePhotos.map((src, i) => (
                    <label key={src} className="page-photo">
                      <input
                        type="radio"
                        name="photo"
                        value={`page:${i}`}
                        checked={choice === `page:${i}`}
                        onChange={() => setChoice(`page:${i}`)}
                        aria-label={`Shop photo ${i + 1}`}
                      />
                      {/* eslint-disable-next-line @next/next/no-img-element -- remote shop images, shown for reference */}
                      <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" />
                    </label>
                  ))}
                </div>
                <label className="option">
                  <input type="checkbox" name="permission" />
                  <span>The brand or shop allows us to use this photo</span>
                </label>
              </>
            )}
            <input
              ref={fileRef}
              type="file"
              name="image"
              accept="image/webp,image/png,image/jpeg"
              aria-label="Photo to upload"
              hidden={choice !== "upload"}
              onChange={(e) => onFile(e.target.files?.[0])}
            />
          </fieldset>

          <fieldset className="step">
            <legend>Details</legend>
            <BrandField brands={p.brands} defaultValue={p.brand} />
            <Text label="Name" name="name" defaultValue={p.name} required maxLength={200} />
            <label className="field">
              <span>Category</span>
              <select name="category" value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{categoryLabel(c)}</option>
                ))}
              </select>
            </label>
            {p.variantLabel && (
              <Text label="Shade or size" name="variant" defaultValue={p.variantLabel} maxLength={120}
                hint="Empty it if the product comes in one version." />
            )}
          </fieldset>

          <fieldset className="step">
            <legend>Where to buy</legend>
            {links.length === 0 && <p className="aside">No shop links yet. People see them when they tap BUY.</p>}
            <ul className="rows shop-rows">
              {links.map((l) => (
                <li key={l.url} className="row">
                  <span>
                    <span className="shop-name">{l.shop}</span>
                    <small><a href={l.url} target="_blank" rel="noreferrer noopener">{hostOf(l.url)}</a></small>
                  </span>
                  <button type="button" className="button button-danger-text"
                    onClick={() => setLinks(links.filter((x) => x.url !== l.url))}
                    aria-label={`Remove ${l.shop}`}>
                    Remove
                  </button>
                  <input type="hidden" name="link_url" value={l.url} />
                  <input type="hidden" name="link_shop" value={l.shop} />
                </li>
              ))}
            </ul>
            <div className="inline-form">
              <label className="field">
                <span>Add a shop link</span>
                <input
                  type="url"
                  value={linkDraft}
                  placeholder="https://"
                  onChange={(e) => setLinkDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addLink();
                    }
                  }}
                  aria-invalid={linkError ? true : undefined}
                />
              </label>
              <button type="button" className="button button-secondary" onClick={addLink}>Add</button>
            </div>
            <small className={linkError ? "message-error-text" : undefined}>
              {linkError ?? "We fill in the shop’s name from the link."}
            </small>
          </fieldset>

          <div className="step decide">
            <div className="actions">
              <SubmitButton>Add to catalogue</SubmitButton>
              <RejectButton id={p.id} />
            </div>
            <small>They’ll see on Home that it joined the catalogue.</small>
          </div>
        </ActionForm>
      </section>
    </div>
  );
}

function Stand({ box, current, children }: { box: { width: number; height: number }; current?: boolean; children: ReactNode }) {
  return (
    <div className={current ? "stand stand-current" : "stand"} style={{ width: box.width, height: box.height }}>
      {children}
    </div>
  );
}

function ChoiceChip({
  value,
  choice,
  onPick,
  children,
}: {
  value: Choice;
  choice: Choice;
  onPick: (c: Choice) => void;
  children: ReactNode;
}) {
  return (
    <label className={`chip${choice === value ? " chip-on" : ""}`}>
      <input type="radio" name="photo" value={value} checked={choice === value} onChange={() => onPick(value)} />
      {children}
    </label>
  );
}

/** Reject asks for an optional reason in a small dialog, rather than a second form on the page. */
function RejectButton({ id }: { id: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="button button-secondary" onClick={() => dialog.current?.showModal()}>
        Reject
      </button>
      <dialog ref={dialog} className="confirm">
        <h2>Reject this product?</h2>
        <p>It stays in their library. They see that it wasn’t added, with your reason.</p>
        <ActionForm action={rejectSubmission.bind(null, id)}>
          <LongText label="Reason" name="reason" maxLength={500} hint="Optional. Write it for the person who sent this." />
          <div className="actions">
            <SubmitButton variant="primary">Reject</SubmitButton>
            <button type="button" className="button button-plain" onClick={() => dialog.current?.close()}>Cancel</button>
          </div>
        </ActionForm>
      </dialog>
    </>
  );
}
