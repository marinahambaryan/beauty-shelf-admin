"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  approveSubmission,
  findPhotosOnPage,
  linkSubmission,
  rejectSubmission,
  searchTheWeb,
  type PhotoSource,
  type WebFinds,
} from "@/actions/review";
import { ActionForm, SubmitButton } from "@/components/form";
import { BrandField, LongText, Text } from "@/components/fields";
import { PhotoStudio, type Neighbour, type StudioPhoto } from "@/components/photo-studio";
import { ProductImage } from "@/components/product-image";
import { categoryLabel, CATEGORIES } from "@/lib/format";
import { hostOf, isShopLink, shopFromLink } from "@/lib/links";

type Link = { url: string; shop: string };

export type Match = {
  id: string;
  name: string;
  brand: string;
  category: string;
  image: string | null;
  variants: { id: string; label: string | null }[];
  shops: string[];
};

export type ReviewDecisionProps = {
  id: string;
  name: string;
  brand: string;
  category: string;
  variantLabel: string | null;
  /** A short-lived link to the photo they sent, if any. */
  ownPhoto: string | null;
  /** Their answer to sharing it: yes, no, or null if they were never asked (D70). */
  photoShared: boolean | null;
  pagePhotos: string[];
  sourceUrl: string | null;
  neighbours: Neighbour[];
  brands: { id: string; name: string }[];
  /** Catalogue products it may already be, best first. */
  matches: Match[];
};

/**
 * The review decision (D70). If it may already be in the catalogue, that's the first question:
 * the same product is linked (and can take their photo); a new one is added. Either way, the
 * left column shows it standing on a shelf.
 */
export function ReviewDecision(p: ReviewDecisionProps) {
  const [mode, setMode] = useState<"same" | "new" | null>(p.matches.length ? null : "new");
  const [matchId, setMatchId] = useState(p.matches[0]?.id);
  const match = p.matches.find((m) => m.id === matchId) ?? p.matches[0];

  return (
    <>
      {p.matches.length > 0 && match && (
        <section className="same-card" aria-labelledby="same-title">
          <h2 id="same-title">Is this already in the catalogue?</h2>
          <div className="same-compare">
            <div className="same-side">
              <span className="thumb-lg">
                {p.ownPhoto ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a signed link to their photo
                  <img src={p.ownPhoto} alt="" className="cover" />
                ) : (
                  <ProductImage src={null} alt="" />
                )}
              </span>
              <div>
                <strong>What they sent</strong>
                <small>{[p.brand, p.name, p.variantLabel].filter(Boolean).join(", ")}</small>
              </div>
            </div>
            <span className="same-sign" aria-hidden="true">≈</span>
            <div className="same-side">
              <span className="thumb-lg"><ProductImage src={match.image} alt="" /></span>
              <div>
                <strong>{match.name}</strong>
                <small>
                  {[match.brand, categoryLabel(match.category), match.image ? null : "no photo yet"].filter(Boolean).join(", ")}
                </small>
              </div>
            </div>
          </div>
          <div className="chips" role="radiogroup" aria-label="Is it the same product?">
            <Chip on={mode === "same"} onPick={() => setMode("same")}>Same product</Chip>
            <Chip on={mode === "new"} onPick={() => setMode("new")}>It’s a different product</Chip>
          </div>
          {p.matches.length > 1 && (
            <p className="aside">
              Or compare with{" "}
              {p.matches
                .filter((m) => m.id !== match.id)
                .map((m, i, all) => (
                  <span key={m.id}>
                    <button type="button" className="text-button" onClick={() => setMatchId(m.id)}>{m.name}</button>
                    {i < all.length - 1 ? ", " : ""}
                  </span>
                ))}
            </p>
          )}
        </section>
      )}

      {mode === "same" && match && <LinkForm key={match.id} p={p} match={match} />}
      {mode === "new" && <NewForm p={p} />}
      {mode === null && (
        <div className="decide-later">
          <p className="aside">Choose one to continue.</p>
          <RejectButton id={p.id} />
        </div>
      )}
    </>
  );
}

type PhotoChoice = "theirs" | "upload" | "none" | "keep" | "link" | "web" | `page:${number}`;

/** The shop links this review will add: the page they came from, then any added here. */
function useShopLinks(p: ReviewDecisionProps) {
  return useState<Link[]>(
    p.sourceUrl && isShopLink(p.sourceUrl) ? [{ url: p.sourceUrl, shop: shopFromLink(p.sourceUrl) }] : [],
  );
}
type ShopLinksState = ReturnType<typeof useShopLinks>;

/** The photo chips, an upload field, and what stands on the shelf for the choice. */
function usePhotoChoice(p: ReviewDecisionProps, initial: PhotoChoice, shop: ShopLinksState) {
  const [choice, setChoice] = useState<PhotoChoice>(initial);
  const [file, setFile] = useState<File>();
  const [linkPhoto, setLinkPhoto] = useState<string>();
  // Where the photo from a link or the web search was found, to say so under the shelf.
  const [foundOn, setFoundOn] = useState<{ link?: string; web?: string }>({});
  const [webPhoto, setWebPhoto] = useState<string>();
  // A page to open in "From a link", from a web search result.
  const [linkSeed, setLinkSeed] = useState<{ page: string; at: number }>();
  const fileRef = useRef<HTMLInputElement>(null);
  const studio = (existing?: string | null): StudioPhoto => {
    if (choice === "theirs") return { kind: "source", source: { kind: "theirs", submissionId: p.id } };
    if (choice === "link") return linkPhoto ? { kind: "source", source: { kind: "link", address: linkPhoto } } : { kind: "none" };
    if (choice === "web") return webPhoto ? { kind: "source", source: { kind: "link", address: webPhoto } } : { kind: "none" };
    if (choice.startsWith("page:")) {
      const source: PhotoSource = { kind: "page", submissionId: p.id, index: Number(choice.slice(5)) };
      return { kind: "source", source };
    }
    if (choice === "upload") return file ? { kind: "upload", file } : { kind: "none" };
    if (choice === "keep" && existing) return { kind: "existing", src: existing };
    return { kind: "none" };
  };
  const uploadChip = (
    <label className={`chip${choice === "upload" ? " chip-on" : ""}`}>
      <input
        type="radio"
        name="photo"
        value="upload"
        checked={choice === "upload"}
        onChange={() => {
          setChoice("upload");
          if (!file) fileRef.current?.click();
        }}
      />
      Upload one
    </label>
  );
  const fileInput = (
    <input
      ref={fileRef}
      type="file"
      name="image"
      accept="image/webp,image/png,image/jpeg"
      aria-label="Photo to upload"
      hidden={choice !== "upload"}
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (f) {
          setFile(f);
          setChoice("upload");
        }
      }}
    />
  );
  const linkChip = <RadioChip value="link" choice={choice} onPick={setChoice}>From a link</RadioChip>;
  const linkPicker =
    choice === "link" ? <LinkPhotos
        key={linkSeed?.at}
        picked={linkPhoto}
        onPick={(src, page) => {
          setLinkPhoto(src);
          setFoundOn((f) => ({ ...f, link: page }));
        }}
        shop={shop}
        seed={linkSeed}
      /> : null;
  // A photo picked from the web search goes in like a photo from a link.
  const webChip =
    choice === "web" && webPhoto ? (
      <>
        <span className="chip chip-on">Photo from the web</span>
        <input type="hidden" name="photo" value="link" />
        <input type="hidden" name="link_photo" value={webPhoto} />
      </>
    ) : null;
  const web = {
    picked: choice === "web" ? webPhoto : undefined,
    pick: (src: string, host: string) => {
      setWebPhoto(src);
      setFoundOn((f) => ({ ...f, web: host }));
      setChoice("web");
    },
    openPage: (page: string) => {
      setLinkSeed({ page, at: Date.now() });
      setChoice("link");
    },
  };
  const source =
    choice === "web" && foundOn.web ? (
      <p className="aside">From {foundOn.web}, found on the web.</p>
    ) : choice === "link" && linkPhoto && foundOn.link ? (
      <p className="aside">From {hostOf(foundOn.link)}.</p>
    ) : null;
  return { choice, setChoice, studio, uploadChip, fileInput, linkChip, linkPicker, webChip, web, source };
}

/**
 * A photo from any shop or brand page: paste the link, pick one of the photos found on it. The
 * page can go to Where to buy too.
 */
function LinkPhotos({
  picked,
  onPick,
  shop,
  seed,
}: {
  picked?: string;
  onPick: (src: string, page: string) => void;
  shop: ShopLinksState;
  seed?: { page: string; at: number };
}) {
  const [page, setPage] = useState(seed?.page ?? "");
  const [found, setFound] = useState<{ page: string; photos: string[]; error: string | null }>();
  const [finding, startFinding] = useTransition();
  const [links, setLinks] = shop;
  // The box shows whether the page is in Where to buy; ticking adds it there, unticking removes it.
  const listed = Boolean(found && links.some((l) => l.url === found.page));
  const setListed = (url: string, on: boolean) =>
    setLinks((all) =>
      on ? (all.some((l) => l.url === url) ? all : [...all, { url, shop: shopFromLink(url) }]) : all.filter((l) => l.url !== url),
    );

  const find = (from = page) =>
    startFinding(async () => {
      const address = from.trim();
      if (!address) return;
      const result = await findPhotosOnPage(address);
      const full = /^https?:\/\//i.test(address) ? address : `https://${address}`;
      setFound({ page: full, ...result });
      if (result.photos[0]) {
        onPick(result.photos[0], full);
        if (isShopLink(full)) setListed(full, true);
      }
    });

  // "Photos from this page" in the web search: open that page here and look straight away.
  // (The component is keyed by the request, so this runs once for each.)
  useEffect(() => {
    if (seed) find(seed.page);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per request
  }, []);

  return (
    <div className="link-photos">
      <div className="inline-form">
        <label className="field">
          <span>Shop or brand page</span>
          <input
            type="url"
            value={page}
            placeholder="https://"
            onChange={(e) => setPage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                find();
              }
            }}
          />
        </label>
        <button type="button" className="button button-secondary" onClick={() => find()} disabled={finding}>
          {finding ? "Finding…" : "Find photos"}
        </button>
      </div>
      {found?.error && <small className="message-error-text">{found.error}</small>}
      {found && found.photos.length > 0 && (
        <>
          <div className="page-photos" role="radiogroup" aria-label="Photos on the page">
            {found.photos.map((src, i) => (
              <label key={src} className="page-photo">
                <input
                  type="radio"
                  name="link_photo"
                  value={src}
                  checked={picked === src}
                  onChange={() => onPick(src, found.page)}
                  aria-label={`Photo ${i + 1} on the page`}
                />
                {/* eslint-disable-next-line @next/next/no-img-element -- remote shop images, shown to choose from */}
                <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" />
              </label>
            ))}
          </div>
          <label className="option">
            <input type="checkbox" checked={listed} onChange={(e) => setListed(found.page, e.target.checked)} />
            <span>Add this page to Where to buy</span>
          </label>
        </>
      )}
    </div>
  );
}

/**
 * When the catalogue has a photo, their shelf shows it instead of their own (D63), unless this
 * is ticked. For anyone who sent a photo, whether or not they agreed to share it: it stays on
 * their own shelf. With no catalogue photo yet it still counts, for when one is added later.
 */
function KeepPolaroid({ p, choice }: { p: ReviewDecisionProps; choice: PhotoChoice }) {
  if (!p.ownPhoto) return null;
  return (
    <>
      <label className="option">
        <input type="checkbox" name="keep_polaroid" />
        <span>Keep their photo as a Polaroid on their shelf</span>
      </label>
      <small>
        {choice === "none"
          ? "It has no catalogue photo yet, so they see their Polaroid anyway. Ticked, they keep it when one is added."
          : "Everyone else sees the catalogue photo. They can switch on the product’s page."}
      </small>
    </>
  );
}

function TheirPhotoNote({ p }: { p: ReviewDecisionProps }) {
  if (!p.ownPhoto) return null;
  return (
    <div className="sent-photo">
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed link to their photo */}
      <img src={p.ownPhoto} alt="The photo they sent" />
      <p className="aside">
        {p.photoShared === true
          ? "They said yes to sharing it when they sent the product."
          : p.photoShared === null
            ? "They sent it before we asked about sharing photos."
            : "They chose not to share it, so it’s only for reviewing."}{" "}
        <a href={p.ownPhoto} target="_blank" rel="noreferrer noopener">Open it</a>
      </p>
    </div>
  );
}

const canUseTheirs = (p: ReviewDecisionProps) => Boolean(p.ownPhoto && p.photoShared !== false);

function NewForm({ p }: { p: ReviewDecisionProps }) {
  const shop = useShopLinks(p);
  const photo = usePhotoChoice(p, canUseTheirs(p) ? "theirs" : "none", shop);
  const [category, setCategory] = useState(p.category);
  const { choice, setChoice } = photo;

  return (
    <ActionForm action={approveSubmission.bind(null, p.id)} className="decision">
      <PhotoStudio photo={photo.studio()} name={p.name} category={category} neighbours={p.neighbours}>
        {photo.source}
        <TheirPhotoNote p={p} />
      </PhotoStudio>

      <div className="decision-form decision-steps">
        <WebSearch p={p} photo={photo} shop={shop} />
        <fieldset className="step">
          <legend>Photo</legend>
          <div className="chips" role="radiogroup" aria-label="Catalogue photo">
            {canUseTheirs(p) && <RadioChip value="theirs" choice={choice} onPick={setChoice}>Their photo</RadioChip>}
            {p.pagePhotos.length > 0 && (
              <RadioChip value="page:0" choice={choice.startsWith("page:") ? "page:0" : choice} onPick={setChoice}>
                Shop photo
              </RadioChip>
            )}
            {photo.webChip}
            {photo.linkChip}
            {photo.uploadChip}
            <RadioChip value="none" choice={choice} onPick={setChoice}>No photo yet</RadioChip>
          </div>
          {photo.linkPicker}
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
            </>
          )}
          {photo.fileInput}
          <KeepPolaroid p={p} choice={choice} />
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
          <ShadeOrSize initial={p.variantLabel} />
        </fieldset>

        <ShopLinksStep shop={shop} existing={[]} />

        <div className="step decide">
          <div className="actions">
            <SubmitButton>Add to catalogue</SubmitButton>
            <RejectButton id={p.id} />
          </div>
          <small>They’ll see on Home that it joined the catalogue.</small>
        </div>
      </div>
    </ActionForm>
  );
}

function LinkForm({ p, match }: { p: ReviewDecisionProps; match: Match }) {
  const shop = useShopLinks(p);
  const photo = usePhotoChoice(p, match.image ? "keep" : canUseTheirs(p) ? "theirs" : "none", shop);
  const { choice, setChoice } = photo;
  // Their shade or size: the one with the same label, else the first.
  const guess =
    match.variants.find((v) => v.label && p.variantLabel && v.label.toLowerCase() === p.variantLabel.toLowerCase()) ??
    match.variants[0];
  const adding = choice === "theirs" || choice === "upload" || choice === "link";

  return (
    <ActionForm action={linkSubmission.bind(null, p.id)} className="decision">
      <PhotoStudio photo={photo.studio(match.image)} name={match.name} category={match.category} neighbours={p.neighbours}>
        {photo.source}
        <TheirPhotoNote p={p} />
      </PhotoStudio>

      <div className="decision-form decision-steps">
        <input type="hidden" name="product_name" value={match.name} />
        <fieldset className="step">
          <legend>Their shade or size</legend>
          <input type="hidden" name="product_id" value={match.id} />
          <VariantPicker variants={match.variants} guess={guess?.id} theirs={p.variantLabel} />
          <small>Their library entry becomes this catalogue product.</small>
        </fieldset>

        <WebSearch p={p} photo={photo} shop={shop} fixed={searchWords(match.brand, match.name, null)} />
        <fieldset className="step">
          <legend>Photo for the catalogue product</legend>
          <div className="chips" role="radiogroup" aria-label="Catalogue photo">
            {match.image && <RadioChip value="keep" choice={choice} onPick={setChoice}>Keep its photo</RadioChip>}
            {canUseTheirs(p) && (
              <RadioChip value="theirs" choice={choice} onPick={setChoice}>
                {match.image ? "Use their photo instead" : "Use their photo"}
              </RadioChip>
            )}
            {photo.webChip}
            {photo.linkChip}
            {photo.uploadChip}
            {!match.image && <RadioChip value="none" choice={choice} onPick={setChoice}>Leave without a photo</RadioChip>}
          </div>
          {photo.linkPicker}
          {photo.fileInput}
          <KeepPolaroid p={p} choice={choice} />
          <small>
            {match.image
              ? "Everyone who has it sees its photo. Replace it only if this one is better."
              : "It has no photo yet, so everyone who has it would see this one."}
          </small>
        </fieldset>

        <ShopLinksStep shop={shop} existing={match.shops} />

        <div className="step decide">
          <div className="actions">
            <SubmitButton>{adding ? "Link and add the photo" : "Link"}</SubmitButton>
            <RejectButton id={p.id} />
          </div>
          <small>They’ll see on Home that it’s in the catalogue.</small>
        </div>
      </div>
    </ActionForm>
  );
}

/**
 * Looks the product up on the web (Brave Search): shops selling it, to add to Where to buy or
 * to take photos from, and product photos, to stand on the shelf. Only when asked, to save
 * searches; results for a query are kept on the server.
 */
function WebSearch({
  p,
  photo,
  shop,
  fixed,
}: {
  p: ReviewDecisionProps;
  photo: ReturnType<typeof usePhotoChoice>;
  shop: ShopLinksState;
  /** Search words that don't come from the form: the catalogue product being linked to. */
  fixed?: string;
}) {
  const [finds, setFinds] = useState<WebFinds>();
  const [query, setQuery] = useState("");
  // Typed in the search box: then it's theirs, and changing the details no longer replaces it.
  const [edited, setEdited] = useState(false);
  const [searching, startSearching] = useTransition();
  const [links, setLinks] = shop;
  const box = useRef<HTMLFieldSetElement>(null);

  /** The brand, name and shade or size as they are in the form now, not as they were sent. */
  const fromForm = () => {
    if (fixed) return fixed;
    const form = box.current?.form;
    const value = (name: string) => {
      const el = form?.elements.namedItem(name);
      return el instanceof HTMLInputElement ? el.value.trim() : "";
    };
    return searchWords(value("brand") || p.brand, value("name") || p.name, value("variant"));
  };

  // Keep the search box in step with the details while the admin hasn't typed in it.
  useEffect(() => {
    const form = box.current?.form;
    if (!form || edited || !finds) return;
    const update = () => setQuery(fromForm());
    form.addEventListener("input", update);
    return () => form.removeEventListener("input", update);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fromForm reads the form when called
  }, [edited, finds]);

  const search = (q: string) =>
    startSearching(async () => {
      const result = await searchTheWeb(p.id, q);
      setFinds(result);
      setQuery(result.query);
    });
  const listed = (url: string) => links.some((l) => l.url === url);
  const toggle = (url: string) =>
    setLinks((all) => (listed(url) ? all.filter((l) => l.url !== url) : [...all, { url, shop: shopFromLink(url) }]));

  return (
    <fieldset className="step web-search" ref={box}>
      <legend>Find on the web</legend>
      {!finds ? (
        <div className="actions">
          <button type="button" className="button button-secondary" onClick={() => search(fromForm())} disabled={searching}>
            {searching ? "Searching…" : "Search for this product"}
          </button>
          <small>Shops selling it and photos of it.</small>
        </div>
      ) : (
        <>
          <div className="inline-form">
            <label className="field">
              <span>Search for</span>
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setEdited(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    search(query);
                  }
                }}
              />
            </label>
            <button type="button" className="button button-secondary" onClick={() => search(edited ? query : fromForm())} disabled={searching}>
              {searching ? "Searching…" : "Search again"}
            </button>
          </div>
          {finds.error && <small className="message-error-text">{finds.error}</small>}

          {finds.photos.length > 0 && (
            <div className="web-photos" role="group" aria-label="Photos found on the web">
              {finds.photos.map((ph, i) => (
                <button
                  key={ph.full}
                  type="button"
                  className="web-photo"
                  aria-pressed={photo.web.picked === ph.full}
                  onClick={() => photo.web.pick(ph.full, ph.host)}
                  title={ph.host}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- search thumbnails */}
                  <img src={ph.thumb} alt={`Photo ${i + 1} from ${ph.host}`} referrerPolicy="no-referrer" loading="lazy" />
                </button>
              ))}
            </div>
          )}
          {finds.photos.length > 0 && <small>Pick a photo to see it on the shelf.</small>}

          {finds.shops.length > 0 && (
            <ul className="rows web-shops">
              {finds.shops.map((r) => (
                <li key={r.url} className="row">
                  <span>
                    <a href={r.url} target="_blank" rel="noreferrer noopener" className="shop-name">{r.title}</a>
                    <small>{r.host}</small>
                  </span>
                  <span className="row-actions">
                    <button type="button" className="text-button" onClick={() => photo.web.openPage(r.url)}>
                      Photos from this page
                    </button>
                    <button type="button" className="text-button" onClick={() => toggle(r.url)} aria-pressed={listed(r.url)}>
                      {listed(r.url) ? "Added to Where to buy" : "Add to Where to buy"}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {!finds.error && finds.shops.length === 0 && finds.photos.length === 0 && (
            <small>Nothing found. Try fewer words, like just the brand and product name.</small>
          )}
        </>
      )}
    </fieldset>
  );
}

/**
 * What to search for: brand, name, and shade or size, since different brands sell products
 * with the same name. The brand isn't repeated when the name already starts with it.
 */
function searchWords(brand: string, name: string, variant: string | null) {
  const b = brand.trim();
  const n = name.trim();
  const named = b && !n.toLowerCase().startsWith(b.toLowerCase()) ? `${b} ${n}` : n;
  return [named, variant?.trim()].filter(Boolean).join(" ");
}

/** "50 ml", "1.7 oz", "30 g" are sizes; anything else is a shade. */
const looksLikeSize = (label: string) => /\d\s*(ml|l|g|kg|oz|fl\.? ?oz)\b/i.test(label);

/** Shade or size and which of the two it is, guessed from the words until it's chosen. */
function LabelAndKind({ name, kindName, initial, label }: { name: string; kindName: string; initial: string; label: string }) {
  const [value, setValue] = useState(initial);
  const [kind, setKind] = useState<"shade" | "size" | null>(null);
  const shown = kind ?? (looksLikeSize(value) ? "size" : "shade");
  return (
    <div className="label-kind">
      <label className="field">
        <span>{label}</span>
        <input name={name} value={value} onChange={(e) => setValue(e.target.value)} maxLength={120} required />
      </label>
      <label className="field">
        <span>It’s a</span>
        <select name={kindName} value={shown} onChange={(e) => setKind(e.target.value as "shade" | "size")}>
          <option value="shade">Shade</option>
          <option value="size">Size</option>
        </select>
      </label>
    </div>
  );
}

/** A new product's shade or size: what they sent, or added here; none if it comes in one version. */
function ShadeOrSize({ initial }: { initial: string | null }) {
  const [open, setOpen] = useState(Boolean(initial));
  if (!open) {
    return (
      <button type="button" className="text-button" onClick={() => setOpen(true)}>
        Add a shade or size
      </button>
    );
  }
  return (
    <div className="stack-sm">
      <LabelAndKind name="variant" kindName="variant_kind" initial={initial ?? ""} label="Shade or size" />
      <button type="button" className="text-button" onClick={() => setOpen(false)}>
        It comes in one version
      </button>
    </div>
  );
}

/**
 * Which of the catalogue product's shades or sizes theirs is, or a new one added here. A
 * product with one unnamed version needs that one named first (D2).
 */
function VariantPicker({
  variants,
  guess,
  theirs,
}: {
  variants: { id: string; label: string | null }[];
  guess?: string;
  theirs: string | null;
}) {
  const known = theirs && variants.some((v) => v.label?.toLowerCase() === theirs.toLowerCase());
  // Their shade or size isn't one of these: start with adding it.
  const [adding, setAdding] = useState(Boolean(theirs && !known && variants.some((v) => v.label)));
  const unnamed = variants.length === 1 && !variants[0].label ? variants[0] : null;

  if (adding) {
    return (
      <div className="stack-sm">
        <input type="hidden" name="variant" value="new" />
        <LabelAndKind name="new_variant" kindName="new_variant_kind" initial={theirs ?? ""} label="New shade or size" />
        {unnamed && (
          <>
            <input type="hidden" name="existing_variant" value={unnamed.id} />
            <LabelAndKind
              name="existing_variant_label"
              kindName="existing_variant_kind"
              initial=""
              label="And the one already in the catalogue is"
            />
            <small>It has no name yet. Name it so people can tell the two apart.</small>
          </>
        )}
        <button type="button" className="text-button" onClick={() => setAdding(false)}>
          {variants.length > 1 ? "Choose one of its shades or sizes" : "Use the one it has"}
        </button>
      </div>
    );
  }
  return (
    <div className="stack-sm">
      {variants.length > 1 ? (
        <label className="field">
          <span className="visually-hidden">Shade or size</span>
          <select name="variant" defaultValue={guess}>
            {variants.map((v) => (
              <option key={v.id} value={v.id}>{v.label ?? "No shade or size"}</option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <input type="hidden" name="variant" value={guess} />
          <p className="aside">{variants[0]?.label ?? "It comes in one version."}</p>
        </>
      )}
      <button type="button" className="text-button" onClick={() => setAdding(true)}>
        Add a new shade or size
      </button>
    </div>
  );
}

function ShopLinksStep({ shop, existing }: { shop: ShopLinksState; existing: string[] }) {
  const [links, setLinks] = shop;
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();

  const add = () => {
    const url = draft.trim();
    if (!url) return;
    const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    if (!isShopLink(full)) return setError("That isn’t a web link. Paste the shop’s full address.");
    if (links.some((l) => l.url === full)) return setError("That link is already here.");
    setLinks([...links, { url: full, shop: shopFromLink(full) }]);
    setDraft("");
    setError(undefined);
  };

  return (
    <fieldset className="step">
      <legend>Where to buy</legend>
      {existing.length > 0 && (
        <p className="aside">
          Already has {existing.length === 1 ? "1 shop" : `${existing.length} shops`}: {existing.join(", ")}.
        </p>
      )}
      {links.length === 0 && existing.length === 0 && <p className="aside">No shop links yet. People see them when they tap BUY.</p>}
      <ul className="rows shop-rows">
        {links.map((l) => (
          <li key={l.url} className="row">
            <span>
              <span className="shop-name">{l.shop}</span>
              <small><a href={l.url} target="_blank" rel="noreferrer noopener">{hostOf(l.url)}</a></small>
            </span>
            <button type="button" className="button button-danger-text"
              onClick={() => setLinks(links.filter((x) => x.url !== l.url))} aria-label={`Remove ${l.shop}`}>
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
            value={draft}
            placeholder="https://"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            aria-invalid={error ? true : undefined}
          />
        </label>
        <button type="button" className="button button-secondary" onClick={add}>Add</button>
      </div>
      <small className={error ? "message-error-text" : undefined}>{error ?? "We fill in the shop’s name from the link."}</small>
    </fieldset>
  );
}

function Chip({ on, onPick, children }: { on: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`chip${on ? " chip-on" : ""}`} onClick={onPick}>
      {children}
    </button>
  );
}

function RadioChip({
  value,
  choice,
  onPick,
  children,
}: {
  value: PhotoChoice;
  choice: PhotoChoice;
  onPick: (c: PhotoChoice) => void;
  children: ReactNode;
}) {
  return (
    <label className={`chip${choice === value ? " chip-on" : ""}`}>
      <input type="radio" name="photo" value={value} checked={choice === value} onChange={() => onPick(value)} />
      {children}
    </label>
  );
}

/**
 * Reject asks for an optional reason in a small dialog. The dialog has its own form, so it's
 * rendered at the end of the page, not inside the approval form (forms can't nest).
 */
function RejectButton({ id }: { id: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // False while rendering on the server, true in the browser.
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  return (
    <>
      <button type="button" className="button button-secondary" onClick={() => dialog.current?.showModal()}>
        Reject
      </button>
      {mounted &&
        createPortal(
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
          </dialog>,
          document.body,
        )}
    </>
  );
}

const noSubscribe = () => () => {};
