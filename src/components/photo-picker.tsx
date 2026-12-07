import { choosePhoto } from "@/actions/photos";
import { ActionForm, SubmitButton } from "@/components/form";
import type { Photo } from "@/lib/photo-sources";

function Grid({ photos, kind, name }: { photos: Photo[]; kind: "obf" | "page" | "web"; name: string }) {
  return (
    <div className="page-photos">
      {photos.map((p, i) => (
        <label key={p.full} className="page-photo">
          <input
            type="radio"
            name="photo"
            value={kind === "obf" ? `obf|${p.full}|${p.small}` : `page|${p.full}`}
            aria-label={`${kind === "obf" ? "Open Beauty Facts" : kind === "web" ? "Web" : "Shop"} photo ${i + 1} of ${name}`}
          />
          {/* eslint-disable-next-line @next/next/no-img-element -- remote photos, shown to choose from */}
          <img src={p.thumb} alt="" referrerPolicy="no-referrer" loading="lazy" />
        </label>
      ))}
    </div>
  );
}

/**
 * Choosing a catalogue photo (D44): photos found on the web (Brave Search), Open Beauty Facts
 * photos for the product's barcodes, photos from a shop page the admin pastes, or an upload.
 * Every one is cut out for the shelf. Plain radios and a GET
 * form for the shop page, so it all works before the page hydrates.
 */
export function PhotoPicker({
  productId,
  name,
  obf,
  page,
  web,
  searchFor,
  open,
}: {
  productId: string;
  name: string;
  obf: Photo[];
  page: { url: string; host: string; photos: Photo[]; error: string | null } | null;
  /** Photos found on the web for `query`, or null before searching (or when search isn't set up). */
  web: { query: string; photos: Photo[]; error: string | null } | null;
  /** What to search for by default (brand and name), or null when search isn't set up. */
  searchFor: string | null;
  open: boolean;
}) {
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
              <>
                <Grid photos={web.photos} kind="web" name={name} />
                <small>Pick one and Use this photo: it&rsquo;s cut out for the shelf.</small>
              </>
            ) : (
              <p className="aside">No photos found. Try fewer words, or the brand&rsquo;s own name for it.</p>
            )}
          </>
        )}

        {page && (
          <>
            <span className="option-title">From {page.host}</span>
            {page.error ? <p className="aside">{page.error}</p> : <Grid photos={page.photos} kind="page" name={name} />}
          </>
        )}

        <span className="option-title">From Open Beauty Facts</span>
        {obf.length > 0 ? (
          <>
            <Grid photos={obf} kind="obf" name={name} />
            <small>Free to use with credit. The app shows the credit under the photo.</small>
          </>
        ) : (
          <p className="aside">No photos for this product&rsquo;s barcodes. Add a barcode to a shade or size to look there.</p>
        )}

        <label className="option">
          <input type="radio" name="photo" value="upload" />
          <span>Upload an image</span>
        </label>
        <input type="file" name="image" accept="image/webp,image/png,image/jpeg" aria-label="Image to upload" />
        <small>WebP, PNG or JPG, up to 2 MB, on a plain background. Use images you have the rights to.</small>

        <div className="actions">
          <SubmitButton>Use this photo</SubmitButton>
        </div>
      </ActionForm>
    </details>
  );
}
