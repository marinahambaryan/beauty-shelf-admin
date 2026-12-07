"use client";

import { useState } from "react";
import { useSentPhoto } from "@/actions/review";
import { ActionForm, SubmitButton } from "@/components/form";
import { PhotoFor } from "@/components/photo-for";
import { PhotoStudio, type Neighbour } from "@/components/photo-studio";
import type { Variant } from "@/lib/types";

export type SentPhotoTile = {
  submissionId: string;
  src: string;
  by: string;
  shared: boolean | null;
  fromShop: boolean;
  /** The shade or size it was added with (D91). */
  variantId: string | null;
  variantLabel: string | null;
};

/**
 * Photos people sent of this product before it went into the catalogue (D70). One can become
 * its catalogue photo, cut out, turned and cropped the same way as in Review.
 */
export function SentPhotos({
  productId,
  name,
  category,
  photos,
  neighbours,
  hasPhoto,
  variants,
}: {
  productId: string;
  name: string;
  category: string;
  photos: SentPhotoTile[];
  neighbours: Neighbour[];
  hasPhoto: boolean;
  variants: Variant[];
}) {
  const [picked, setPicked] = useState<string | null>(hasPhoto ? null : photos[0]?.submissionId ?? null);
  const tile = photos.find((p) => p.submissionId === picked);
  // Open at first when it has no photo; stays as it is after one is chosen, to show the result.
  const [open] = useState(!hasPhoto);

  return (
    <details className="sent-photos" open={open}>
      <summary>Photos people sent ({photos.length})</summary>
      <div className="page-photos" role="radiogroup" aria-label="Photos people sent">
        {photos.map((p) => (
          <label key={p.submissionId} className="page-photo">
            <input
              type="radio"
              name="sent-photo"
              checked={picked === p.submissionId}
              onChange={() => setPicked(p.submissionId)}
              aria-label={`Photo from ${p.by}${p.variantLabel ? `, ${p.variantLabel}` : ""}`}
            />
            {/* eslint-disable-next-line @next/next/no-img-element -- a signed link to their photo */}
            <img src={p.src} alt="" />
            {p.variantLabel && <span className="photo-tag">{p.variantLabel}</span>}
          </label>
        ))}
      </div>
      {tile && (
        <ActionForm action={useSentPhoto.bind(null, productId, name)} className="stack">
          <input type="hidden" name="submission" value={tile.submissionId} />
          <PhotoStudio
            photo={{ kind: "source", source: { kind: "theirs", submissionId: tile.submissionId } }}
            name={name}
            category={category}
            neighbours={neighbours}
          >
            <p className="aside">
              From {tile.by}.{" "}
              {tile.fromShop
                ? "Found online or on a shop’s page when they added it."
                : tile.shared
                  ? "They said yes to sharing it."
                  : "They sent it before we asked about sharing photos."}
            </p>
          </PhotoStudio>
          <PhotoFor key={tile.submissionId} variants={variants} defaultValue={hasPhoto ? tile.variantId : null} />
          <div className="actions">
            <SubmitButton>{hasPhoto ? "Use this photo instead" : "Use this photo"}</SubmitButton>
          </div>
        </ActionForm>
      )}
    </details>
  );
}
