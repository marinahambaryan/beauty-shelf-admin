"use client";

import { useEffect, useRef, useState, useTransition, type PointerEvent, type ReactNode } from "react";
import {
  originalPhoto,
  originalUpload,
  previewPhoto,
  previewUpload,
  type Original,
  type PhotoSource,
  type Preview,
} from "@/actions/review";
import { ProductImage } from "@/components/product-image";
import { type Adjust, adjustKey, type Crop, NO_ADJUST, type Turn } from "@/lib/adjust";
import { standBox } from "@/lib/shelf";

export type Neighbour = { id: string; name: string; category: string; src: string };

/** What stands on the shelf: a photo to cut out, a catalogue photo as it is, or nothing yet. */
export type StudioPhoto =
  | { kind: "source"; source: PhotoSource }
  | { kind: "upload"; file: File }
  | { kind: "existing"; src: string }
  | { kind: "none" };

/** Below this, a product is likely to look soft on the shelf (photos are shown up to ~400 px). */
const SHARP_ENOUGH = 400;

const photoKey = (p: StudioPhoto) =>
  p.kind === "source"
    ? p.source.kind === "theirs"
      ? `theirs:${p.source.submissionId}`
      : p.source.kind === "page"
        ? `page:${p.source.submissionId}:${p.source.index}`
        : `link:${p.source.address}`
    : p.kind === "upload"
      ? `upload:${p.file.name}:${p.file.size}:${p.file.lastModified}`
      : p.kind;

/**
 * The product on a shelf between two catalogue products, as it will look in the app (D70).
 * A photo is cut out on the server; it can be compared with what was sent, turned, cropped and
 * cut out again. Nothing is stored here: the surrounding form sends `photo_adjust`, and the
 * approval repeats exactly this.
 */
export function PhotoStudio({
  photo,
  name,
  category,
  neighbours,
  children,
}: {
  photo: StudioPhoto;
  name: string;
  category: string;
  neighbours: Neighbour[];
  /** Shown under the tools: what they sent, a note. */
  children?: ReactNode;
}) {
  const [adjust, setAdjust] = useState<Adjust>(NO_ADJUST);
  const [view, setView] = useState<"cut" | "original">("cut");
  const [results, setResults] = useState<Record<string, Preview>>({});
  const [originals, setOriginals] = useState<Record<string, Original>>({});
  const [loading, startLoading] = useTransition();
  const [cropping, setCropping] = useState(false);

  const key = photoKey(photo);
  const editable = photo.kind === "source" || photo.kind === "upload";
  // A new photo starts again from no adjustment.
  const [lastKey, setLastKey] = useState(key);
  if (lastKey !== key) {
    setLastKey(key);
    setAdjust(NO_ADJUST);
    setView("cut");
  }

  const cutKey = `${key}|${adjustKey(adjust)}`;
  const origKey = `${key}|${adjust.turn}`;
  const current = results[cutKey];
  const orig = originals[origKey];

  useEffect(() => {
    if (!editable || results[cutKey]) return;
    startLoading(async () => {
      let result: Preview;
      if (photo.kind === "upload") {
        const form = new FormData();
        form.set("image", photo.file);
        form.set("photo_adjust", JSON.stringify(adjust));
        result = await previewUpload(form);
      } else if (photo.kind === "source") {
        result = await previewPhoto(photo.source, adjust);
      } else return;
      setResults((prev) => ({ ...prev, [cutKey]: result }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by cutKey
  }, [cutKey]);

  const needOriginal = editable && (view === "original" || cropping);
  useEffect(() => {
    if (!needOriginal || originals[origKey]) return;
    startLoading(async () => {
      let result: Original;
      if (photo.kind === "upload") {
        const form = new FormData();
        form.set("image", photo.file);
        form.set("photo_adjust", JSON.stringify({ turn: adjust.turn }));
        result = await originalUpload(form);
      } else if (photo.kind === "source") {
        result = await originalPhoto(photo.source, adjust.turn);
      } else return;
      setOriginals((prev) => ({ ...prev, [origKey]: result }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by origKey
  }, [origKey, needOriginal]);

  // A crop is drawn on the turned photo, so turning starts the crop again.
  const turn = (step: 90 | -90) =>
    setAdjust((a) => ({ turn: (((a.turn + step) % 360) + 360) % 360 as Turn, crop: null }));

  const box = standBox(category);
  const status = !editable
    ? photo.kind === "existing"
      ? "Its catalogue photo, as everyone sees it now."
      : "No photo: it stands as the drawing until it has one."
    : loading && !current
      ? "Removing the background…"
      : current?.error
        ? null
        : "";

  return (
    <section className="decision-preview" aria-labelledby="preview-title">
      <div className="preview-head">
        <h2 id="preview-title">How it will look on a shelf</h2>
        {editable && (
          <div className="seg" role="radiogroup" aria-label="Show">
            <button type="button" role="radio" aria-checked={view === "cut"} onClick={() => setView("cut")}>Cut out</button>
            <button type="button" role="radio" aria-checked={view === "original"} onClick={() => setView("original")}>
              As sent
            </button>
          </div>
        )}
      </div>

      <div className="preview-shelf">
        {neighbours.slice(0, 1).map((n) => (
          <Stand key={n.id} box={standBox(n.category)}>
            <ProductImage src={n.src} alt={`${n.name}, for scale`} />
          </Stand>
        ))}
        <Stand box={view === "original" && editable ? { width: box.width * 1.6, height: box.height } : box} current>
          {view === "original" && editable ? (
            orig?.src ? (
              // eslint-disable-next-line @next/next/no-img-element -- a preview made on the server
              <img src={orig.src} alt={`${name}, as sent`} className="as-sent" />
            ) : null
          ) : photo.kind === "existing" ? (
            <ProductImage src={photo.src} alt={name} />
          ) : current?.src ? (
            // eslint-disable-next-line @next/next/no-img-element -- a preview made on the server
            <img src={current.src} alt={`${name}, as it will stand`} />
          ) : (
            <ProductImage src={null} alt="" />
          )}
        </Stand>
        {neighbours.slice(1, 2).map((n) => (
          <Stand key={n.id} box={standBox(n.category)}>
            <ProductImage src={n.src} alt={`${n.name}, for scale`} />
          </Stand>
        ))}
      </div>

      {editable && (
        <div className="tools">
          <button type="button" className="tool" onClick={() => turn(-90)} aria-label="Turn left">↺ Turn</button>
          <button type="button" className="tool" onClick={() => turn(90)} aria-label="Turn right">↻ Turn</button>
          <button type="button" className="tool" onClick={() => setCropping(true)} aria-pressed={Boolean(adjust.crop)}>
            {adjust.crop ? "Cropped" : "Crop"}
          </button>
          {(adjust.turn !== 0 || adjust.crop) && (
            <button type="button" className="tool" onClick={() => setAdjust(NO_ADJUST)}>Start again</button>
          )}
        </div>
      )}

      <div role="status" aria-live="polite" className="preview-status">
        {status ? <p>{status}</p> : null}
        {editable && current?.error && <p className="message-error-text">{current.error}</p>}
        {editable && current?.src && (
          <ul className="checks">
            <li><Tick ok />Background removed</li>
            <li>
              <Tick ok />
              {current.straightened ? `Straightened by ${current.straightened}°` : "Already standing straight"}
            </li>
            <li>
              <Tick ok={(current.productHeight ?? 0) >= SHARP_ENOUGH} />
              {(current.productHeight ?? 0) >= SHARP_ENOUGH
                ? `Sharp enough: ${current.productHeight} px tall`
                : `Small: ${current.productHeight} px tall, so it may look soft. Crop closer or upload a bigger photo.`}
            </li>
          </ul>
        )}
        {editable && <p className="aside">Nothing is saved until you approve.</p>}
      </div>

      {children}

      <input type="hidden" name="photo_adjust" value={JSON.stringify(adjust)} />
      {cropping && (
        <CropDialog
          original={orig}
          initial={adjust.crop}
          onClose={() => setCropping(false)}
          onApply={(crop) => {
            setAdjust((a) => ({ ...a, crop }));
            setCropping(false);
            setView("cut");
          }}
        />
      )}
    </section>
  );
}

function Tick({ ok }: { ok: boolean }) {
  return <span className={ok ? "tick" : "tick tick-warn"} aria-hidden="true">{ok ? "✓" : "!"}</span>;
}

function Stand({ box, current, children }: { box: { width: number; height: number }; current?: boolean; children: ReactNode }) {
  return (
    <div className={current ? "stand stand-current" : "stand"} style={{ width: box.width, height: box.height }}>
      {children}
    </div>
  );
}

/** Drag a box over the photo; the cut-out then only looks inside it. */
function CropDialog({
  original,
  initial,
  onApply,
  onClose,
}: {
  original: Original | undefined;
  initial: Crop | null;
  onApply: (crop: Crop | null) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [crop, setCrop] = useState<Crop | null>(initial);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const at = (e: PointerEvent) => {
    const r = frame.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };

  return (
    <dialog ref={dialog} className="confirm crop-dialog" onClose={onClose} aria-labelledby="crop-title">
      <h2 id="crop-title">Crop the photo</h2>
      <p>Drag a box around the product. The background is removed again inside it.</p>
      {original?.src ? (
        <div
          ref={frame}
          className="crop-frame"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = at(e);
            setCrop(null);
          }}
          onPointerMove={(e) => {
            if (!start.current) return;
            const p = at(e);
            const s = start.current;
            setCrop({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
          }}
          onPointerUp={() => {
            start.current = null;
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a preview made on the server */}
          <img src={original.src} alt="The photo to crop" draggable={false} />
          {crop && (
            <span
              className="crop-box"
              style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
            />
          )}
        </div>
      ) : (
        <p className={original?.error ? "message-error-text" : "aside"}>{original?.error ?? "Loading the photo…"}</p>
      )}
      <div className="actions">
        <button
          type="button"
          className="button button-primary"
          disabled={!crop || crop.w < 0.05 || crop.h < 0.05}
          onClick={() => onApply(crop)}
        >
          Use this crop
        </button>
        {initial && (
          <button type="button" className="button button-secondary" onClick={() => onApply(null)}>No crop</button>
        )}
        <button type="button" className="button button-plain" onClick={() => dialog.current?.close()}>Cancel</button>
      </div>
    </dialog>
  );
}
