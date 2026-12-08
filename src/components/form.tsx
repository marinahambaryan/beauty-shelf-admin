"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { idle, type ActionState } from "@/actions/state";

/** The app's Button variants (components/ui.tsx), plus a red text button that opens a confirmation. */
export type ButtonVariant = "primary" | "secondary" | "plain" | "danger" | "danger-text";

type FormAction = (state: ActionState, form: FormData) => Promise<ActionState>;

export function ActionForm({
  action,
  children,
  className,
  resetOnSave,
  id,
}: {
  action: FormAction;
  children: ReactNode;
  className?: string;
  resetOnSave?: boolean;
  /** For fields elsewhere on the page that join this form with form="…". */
  id?: string;
}) {
  const [state, formAction, pending] = useActionState(action, idle);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnSave && state.saved) ref.current?.reset();
  }, [state, resetOnSave]);
  // Submitted by hand, not through <form action>: React resets a form after every form action,
  // which wiped what you typed whenever the server said no. Now it resets only with resetOnSave.
  return (
    <form
      ref={ref}
      id={id}
      className={className}
      onSubmit={(e) => {
        // A form in a dialog portalled out of this one still bubbles here through React; not ours.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(() => formAction(data));
      }}
    >
      <Pending.Provider value={pending}>{children}</Pending.Provider>
      <FormMessage state={state} />
    </form>
  );
}

/** Whether the surrounding ActionForm is saving (useFormStatus only sees <form action>). */
const Pending = createContext(false);

export function FormMessage({ state }: { state: ActionState }) {
  return (
    <p className={state.error ? "message message-error" : "message"} role="status" aria-live="polite">
      {state.error ?? state.saved}
    </p>
  );
}

export function SubmitButton({
  children,
  variant = "primary",
  pendingLabel,
}: {
  children: ReactNode;
  variant?: ButtonVariant;
  /** Shown while the form is being sent, for slow work ("Finding products…"). */
  pendingLabel?: ReactNode;
}) {
  const { pending } = useFormStatus();
  const saving = useContext(Pending);
  const busy = pending || saving;
  return (
    <button type="submit" className={`button button-${variant}`} disabled={busy} aria-busy={busy}>
      {busy && pendingLabel ? pendingLabel : children}
    </button>
  );
}

/** A button that runs one action straight away, for changes that are easy to undo. */
export function ActionButton({
  action,
  children,
  variant = "secondary",
}: {
  action: () => Promise<ActionState>;
  children: ReactNode;
  variant?: ButtonVariant;
}) {
  const [state, formAction] = useActionState(() => action(), idle);
  return (
    <form action={formAction} className="inline-action">
      <SubmitButton variant={variant}>{children}</SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}

/** Names what will be lost before doing it. Pass `typeToConfirm` for what can't be undone. */
export function ConfirmButton({
  label,
  title,
  body,
  action,
  typeToConfirm,
  children,
}: {
  label: string;
  title: string;
  body: string;
  action: FormAction;
  typeToConfirm?: string;
  /** Extra fields sent with the confirmation, such as a choice. */
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, formAction] = useActionState(action, idle);
  const [typed, setTyped] = useState("");
  const armed = !typeToConfirm || typed.trim().toLowerCase() === typeToConfirm.toLowerCase();

  useEffect(() => {
    if (state.saved) dialog.current?.close();
  }, [state]);

  return (
    <>
      <button type="button" className="button button-danger-text" onClick={() => dialog.current?.showModal()}>
        {label}
      </button>
      <dialog ref={dialog} className="confirm">
        <h2>{title}</h2>
        <p>{body}</p>
        <form action={formAction}>
          {children}
          {typeToConfirm && (
            <label className="field">
              <span>Type {typeToConfirm} to confirm</span>
              <input
                name="confirm"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          )}
          <div className="actions">
            {armed ? <SubmitButton variant="danger">{label}</SubmitButton> : (
              <button type="button" className="button button-danger" disabled>{label}</button>
            )}
            <button type="button" className="button button-plain" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
          </div>
          <FormMessage state={state} />
        </form>
      </dialog>
    </>
  );
}
