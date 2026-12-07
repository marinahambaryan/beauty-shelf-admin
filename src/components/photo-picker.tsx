"use client";

import { useState } from "react";
import { choosePhoto } from "@/actions/photos";
import { ActionForm, SubmitButton } from "@/components/form";
import { PhotoStudio, type Neighbour, type StudioPhoto } from "@/components/photo-studio";
import { PhotoFor } from "@/components/photo-for";
import type { Photo } from "@/lib/photo-sources";
import type { Variant } from "@/lib/types";

type Kind = "obf" | "page" | "web";
const valueOf = (kind: Kind, p: Photo) => (kind === "obf" ? `obf|${p.full}|${p.small}` : `page|${p.full}`);

function Grid({
  photos,
  kind,
  name,
  picked,
  onPick,
}: {
  photos: Photo[];
  kind: Kind;
  name: string;
  picked: string | null;
  onPick: (value: string) => void;
}) {
  return (
    <div className="page-photos">
      {photos.map((p, i) => {
        const value = valueOf(kind, p);
        return (
          <label key={p.full} className="page-photo">
            <input
              type="radio"
              name="photo"
              value={value}
              checked={picked === value}
              onChange={() => onPick(value)}
              aria-label={`${kind === "obf" ? "Open Beauty Facts" : kind === "web" ? "Web" : "Shop"} photo ${i + 1} of ${name}`}
            />
            {/* eslint-disable-next-line @next/next/no-img-element -- remote photos, shown to choose from */}
            <img src={p.thumb} alt="" referrerPolicy="no-referrer" loading="lazy" />
          </label>
        );
      })}
    </div>
  );
}

/** What the picked option stands on the shelf as: every photo is cut out on the server first. */
function studioPhoto(picked: string | null, file: File | null): StudioPhoto {
  if (picked === "upload") return file ? { kind: "upload", file } : { kind: "none" };
  if (picked?.startsWith("obf|")) return { kind: "source", source: { kind: "link", address: picked.split("|")[1] ?? "" } };
  if (picked?.startsWith("page|")) return { kind: "source", source: { kind: "link", address: picked.slice(5) } };
  return { kind: "none" };
}

/**
 * Choosing a catalogue photo (D44): photos found on the web (Brave Search), Open Beauty Facts
 * photos for the product's barcodes, photos from a shop page the admin pastes, or an upload.
 * The picked one stands on a shelf between two catalogue products, cut out, before it's saved,
 * and can be turned and cropped; saving repeats exactly that.
 */
export function PhotoPicker({
  productId,
  name,
  category,
  neighbours,
  variants,
  obf,
  page,
  web,
  searchFor,
  open,
}: {
  productId: string;
  name: string;
  category: string;
  neighbours: Neighbour[];
  variants: Variant[];
  obf: Photo[];
  page: { url: string; host: string; photos: Photo[]; error: string | null } | null;
  /** Photos found on the web for `query`, or null before searching (or when search isn't set up). */
  web: { query: string; photos: Photo[]; error: string | null } | null;
  /** What to search for by default (brand and name), or null when search isn't set up. */
  searchFor: string | null;
  open: boolean;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const photo = studioPhoto(picked, file);
  const grid = (photos: Photo[], kind: Kind) => (
    <Grid photos={photos} kind={kind} name={name} picked={picked} onPick={setPicked} />
  );

  return (
    <details className="photo-picker" open={open}>
      <summary>Choose another photo</summary>

      {searchFor !== null && (
        <form method="get" className="inline-form photo-lookup">
          <label className="field">
            <span>Search the web for photos</span>
            <input name="webSearch" defaultValue={web?.query ?? searchFor} required maxLength={200} />
          </label>
          <button type="submit" className="button button-secondary">{web ? "Search again" : "Search"}</button>
        </form>
      )}

      <form method="get" className="stack photo-lookup">
        <label className="field">
          <span>Photos from a shop or brand page</span>
          <input type="url" name="photosFrom" defaultValue={page?.url} placeholder="https://" required />
        </label>
        <button type="submit" className="button button-secondary">Find photos</button>
      </form>

      <ActionForm action={choosePhoto.bind(null, productId, name)} className="image-choice">
        {web && (
          <>
            <span className="option-title">Found on the web</span>
            {web.error ? (
              <p className="aside">{web.error}</p>
            ) : web.photos.length > 0 ? (
              grid(web.photos, "web")
            ) : (
              <p className="aside">No photos found. Try fewer words, or the brand&rsquo;s own name for it.</p>
            )}
          </>
        )}

        {page && (
          <>
            <span className="option-title">From {page.host}</span>
            {page.error ? <p className="aside">{page.error}</p> : grid(page.photos, "page")}
          </>
        )}

        <span className="option-title">From Open Beauty Facts</span>
        {obf.length > 0 ? (
          <>
            {grid(obf, "obf")}
            <small>Free to use with credit. The app shows the credit under the photo.</small>
          </>
        ) : (
          <p className="aside">No photos for this product&rsquo;s barcodes. Add a barcode to a shade or size to look there.</p>
        )}

        <label className="option">
          <input type="radio" name="photo" value="upload" checked={picked === "upload"} onChange={() => setPicked("upload")} />
          <span>Upload an image</span>
        </label>
        <input
          type="file"
          name="image"
          accept="image/webp,image/png,image/jpeg"
          aria-label="Image to upload"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setPicked("upload");
          }}
        />
        <small>WebP, PNG or JPG, up to 2 MB. Use images you have the rights to.</small>

        {photo.kind !== "none" ? (
          <PhotoStudio photo={photo} name={name} category={category} neighbours={neighbours} />
        ) : (
          <p className="aside">Pick a photo or choose a file to see it on the shelf.</p>
        )}

        <PhotoFor variants={variants} />
        <div className="actions">
          <SubmitButton>Use this photo</SubmitButton>
        </div>
      </ActionForm>
    </details>
  );
}
