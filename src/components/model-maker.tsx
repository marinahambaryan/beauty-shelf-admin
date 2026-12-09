"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { makeModel, putModelInUse } from "@/actions/models";
import { ModelStage } from "@/components/model-stage";
import {
  DEFAULT_THICKNESS,
  type ModelSettings,
  type ModelShape,
  type Outline,
  planModel,
  SHAPES,
  thicknessFor,
} from "@/lib/model-shape";
import type { ProductModel } from "@/lib/types";

type Made = ProductModel & { url: string };

/** A public .glb's address, like catalogImageUrl on the server. */
const modelUrl = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/+$/, "")}/storage/v1/object/public/${path}`;

/** A first guess at the widest point, when nobody has measured it. */
const WIDTH_GUESS: Record<ModelShape, number> = { tube: 46, round: 50, flat: 60 };

const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;
const ml = (n: number) => `${Math.round(n)} ml`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function startingSettings(guess: ModelShape, last: Made | undefined, outline: Outline, labelMl: number | null): ModelSettings {
  if (last) return { shape: last.shape, widthMm: Number(last.width_mm), thickness: Number(last.thickness) };
  const s = { shape: guess, widthMm: WIDTH_GUESS[guess], thickness: DEFAULT_THICKNESS };
  return guess === "tube" && labelMl ? { ...s, thickness: thicknessFor(outline, s, labelMl) } : s;
}

export function ModelMaker({
  productId,
  name,
  photoSrc,
  outline,
  soft,
  guess,
  labelMl,
  models: saved,
  inUse: savedInUse,
}: {
  productId: string;
  name: string;
  photoSrc: string;
  outline: Outline;
  soft: boolean;
  guess: ModelShape;
  labelMl: number | null;
  models: Made[];
  inUse: string | null;
}) {
  const router = useRouter();
  // What this page just did, shown at once rather than after the page reloads its data.
  const [made, setMade] = useState<Made[]>([]);
  const [usedNow, setUsedNow] = useState<{ id: string | null } | null>(null);
  const models = [...made.filter((m) => !saved.some((s) => s.id === m.id)), ...saved];
  const inUse = usedNow ? usedNow.id : savedInUse;
  const [settings, setSettings] = useState<ModelSettings>(() => startingSettings(guess, models[0], outline, labelMl));
  const [width, setWidth] = useState(String(settings.widthMm));
  const [showing, setShowing] = useState<string | null>(models[0]?.id ?? null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [making, startMaking] = useTransition();
  const [saving, startSaving] = useTransition();
  const plan = useMemo(() => planModel(outline, settings), [outline, settings]);
  const shown = models.find((m) => m.id === showing) ?? null;

  const change = (next: Partial<ModelSettings>) => {
    setSettings((s) => ({ ...s, ...next }));
    setShowing(null);
    setMessage(null);
  };
  const pickShape = (shape: ModelShape) => {
    const widthMm = settings.widthMm === WIDTH_GUESS[settings.shape] ? WIDTH_GUESS[shape] : settings.widthMm;
    setWidth(String(widthMm));
    const s = { shape, widthMm, thickness: DEFAULT_THICKNESS };
    change(shape === "tube" && labelMl ? { ...s, thickness: thicknessFor(outline, s, labelMl) } : s);
  };

  const make = () =>
    startMaking(async () => {
      setMessage(null);
      const result = await makeModel(productId, settings);
      if (result.error || !result.model) {
        setMessage({ text: result.error ?? "That didn’t work. Try again.", error: true });
        return;
      }
      const model = { ...result.model, url: modelUrl(result.model.path) };
      setMade((list) => [model, ...list]);
      setShowing(model.id);
      setMessage({ text: `Version ${result.model.version} made. Look it over, then put it in use.` });
      router.refresh();
    });

  const use = (modelId: string | null) =>
    startSaving(async () => {
      const result = await putModelInUse(productId, modelId);
      setMessage(result.error ? { text: result.error, error: true } : { text: result.saved ?? "" });
      if (!result.error) setUsedNow({ id: modelId });
      router.refresh();
    });

  const volume = shown ? Number(shown.volume_ml) : (plan.holdsMl ?? plan.wholeMl);
  const holds = shown ? shown.holds : plan.holdsMl !== null;
  const nearLabel = labelMl !== null && holds && Math.abs(volume - labelMl) / labelMl < 0.12;
  const shapeLine = SHAPES.find((s) => s.value === settings.shape)?.line;

  return (
    <div className="model-maker">
      <section className="model-controls" aria-label="Settings">
        <div className="model-block">
          <div className="model-head">
            <h2>Photo</h2>
            {soft && <span className="flag">Small photo</span>}
          </div>
          <div className="model-photo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photoSrc} alt={`Front photo of ${name}`} />
            <div>
              <p className="aside">The product’s front photo. Its outline sets the shape; the photo goes on the front.</p>
              {soft && <p className="aside">It’s small, so the label will look soft up close. A bigger photo on the product page makes it sharp.</p>}
              <a href={`/products/${productId}`} className="model-link">Choose another photo</a>
            </div>
          </div>
        </div>

        <div className="model-block">
          <div className="model-head">
            <h2>Shape</h2>
            {settings.shape === guess && <span className="aside">Picked from the outline</span>}
          </div>
          <div className="model-options" role="group" aria-label="Shape">
            {SHAPES.map((s) => (
              <button key={s.value} type="button" aria-pressed={settings.shape === s.value} onClick={() => pickShape(s.value)}>
                {s.label}
              </button>
            ))}
          </div>
          <p className="aside">{shapeLine}</p>
        </div>

        <div className="model-block">
          <h2>Real size</h2>
          <div className="model-size">
            <label htmlFor="model-width">{settings.shape === "tube" ? "Width at the seal" : "Width at the widest"}</label>
            <span>
              <input
                id="model-width"
                
                type="number"
                inputMode="decimal"
                min={10}
                max={300}
                step={0.5}
                value={width}
                onChange={(e) => {
                  setWidth(e.target.value);
                  const n = Number(e.target.value);
                  if (n >= 10 && n <= 300) change({ widthMm: n });
                }}
              />{" "}
              mm
            </span>
            <span className="aside">Measure it, or keep the guess.</span>
            <span>Height</span>
            <output htmlFor="model-width">{Math.round(plan.heightMm)} mm</output>
            <span className="aside">From the photo’s proportions.</span>
          </div>
        </div>

        {settings.shape !== "round" && (
          <div className="model-block">
            <h2>Thickness</h2>
            <input
              id="model-thickness"
              type="range"
              min={0.4}
              max={1.6}
              step={0.01}
              value={settings.thickness}
              aria-label="Thickness"
              onChange={(e) => change({ thickness: Number(e.target.value) })}
            />
            <div className="model-ends"><span>Flatter</span><span>Fuller</span></div>
            {settings.shape === "tube" && (
              <div className="model-volume">
                <span>Holds about <b>{ml(plan.holdsMl ?? 0)}</b></span>
                {labelMl !== null && (
                  <>
                    <span className={Math.abs((plan.holdsMl ?? 0) - labelMl) / labelMl < 0.12 ? "flag flag-quiet" : "flag"}>
                      Label says {ml(labelMl)}
                    </span>
                    <button type="button" className="model-link" onClick={() => change({ thickness: thicknessFor(outline, settings, labelMl) })}>
                      Match {ml(labelMl)}
                    </button>
                  </>
                )}
              </div>
            )}
            <p className="aside">A front photo can’t show depth{settings.shape === "tube" ? ", so the thickness is set so the tube holds what its label says." : ". Set it by eye from the side view."}</p>
          </div>
        )}

        <div className="model-block">
          <h2>The back</h2>
          <p className="aside">Plain, in the product’s own colours at each height. The label stays on the front, so nothing on the back is made up.</p>
        </div>

        <div className="model-make">
          <button type="button" className="button button-primary" onClick={make} disabled={making}>
            {making ? "Making…" : "Make 3D model"}
          </button>
          <span className="aside">Free: made here in about a second.</span>
        </div>
        <p className={message?.error ? "message message-error" : "message"} role="status" aria-live="polite">{message?.text}</p>
      </section>

      <section className="model-view" aria-label="Model">
        <ModelStage
          plan={shown ? null : plan}
          url={shown?.url ?? null}
          note={making ? "Making…" : shown ? `Version ${shown.version}${shown.id === inUse ? " · in use" : ""} · drag to turn` : "Draft · Make 3D model builds it"}
        />
        <ul className="model-checks">
          <li><span>Closed, with no holes</span><span>{shown ? "✓" : "Not made yet"}</span></li>
          <li>
            <span>{holds ? "Holds about" : "Whole shape"}</span>
            <span>{ml(volume)}{nearLabel ? " ✓" : labelMl !== null && holds ? ` · label says ${ml(labelMl)}` : ""}</span>
          </li>
          <li><span>Real size</span><span>{Math.round(shown ? Number(shown.height_mm) : plan.heightMm)} × {Math.round(shown ? Number(shown.width_mm) : settings.widthMm)} mm</span></li>
          <li><span>File for phones</span><span>{shown ? `${kb(shown.bytes)} · ${shown.triangles.toLocaleString("en-GB")} triangles` : "–"}</span></li>
        </ul>
        {shown && (
          <div className="model-actions">
            {shown.id === inUse ? (
              <button type="button" className="button button-secondary" onClick={() => use(null)} disabled={saving}>Stop showing it</button>
            ) : (
              <button type="button" className="button button-primary" onClick={() => use(shown.id)} disabled={saving}>Use this model</button>
            )}
            <a className="button button-secondary" href={shown.url} download={`${name.replace(/[^\w -]+/g, "").trim() || "model"} v${shown.version}.glb`}>Download GLB</a>
          </div>
        )}

        <div className="model-versions">
          <h2>Versions</h2>
          {models.length === 0 && <p className="aside">None yet.</p>}
          {models.map((m) => (
            <button key={m.id} type="button" className="model-version" aria-pressed={m.id === showing} onClick={() => { setShowing(m.id); setMessage(null); }}>
              <span>
                <b>Version {m.version}</b> · {SHAPES.find((s) => s.value === m.shape)?.label.toLowerCase()} · {Math.round(Number(m.width_mm))} mm wide
                {m.holds && m.volume_ml !== null ? ` · ${ml(Number(m.volume_ml))}` : ""} · {day(m.created_at)}
              </span>
              <span className={m.id === inUse ? "flag flag-live" : "flag flag-quiet"}>{m.id === inUse ? "In use" : "Not used"}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
