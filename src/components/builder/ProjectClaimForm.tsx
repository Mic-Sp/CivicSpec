"use client";

import { useActionState, useEffect, useRef } from "react";
import { AlertCircle } from "lucide-react";
import type { BuilderFormState } from "@/lib/builder";

const initial: BuilderFormState = { status: "idle", message: "" };

export function ProjectClaimForm({ action, confirmation, label }: {
  action: (previous: BuilderFormState, data: FormData) => Promise<BuilderFormState>;
  confirmation: string;
  label: string;
}) {
  const [state, submit, pending] = useActionState(action, initial);
  const error = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.status === "error") error.current?.focus();
  }, [state]);

  return <form action={submit} className="builder-form" aria-busy={pending}>
    {state.status === "error" && <div ref={error} className="form-errors builder-feedback" role="alert" tabIndex={-1}>
      <AlertCircle size={20} aria-hidden="true" />{state.message}
    </div>}
    <label className="builder-claim-confirmation">
      <input type="checkbox" name="confirmed" value="yes" required />
      <span>{confirmation}</span>
    </label>
    <button type="submit" className="primary-button" disabled={pending}>{pending ? "Saving…" : label}</button>
  </form>;
}
