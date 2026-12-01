"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import type { BuilderFormState } from "@/lib/builder";

const initial: BuilderFormState = { status: "idle", message: "" };

export function DecisionForm({ action, label, children }: {
  action: (state: BuilderFormState, data: FormData) => Promise<BuilderFormState>;
  label: string;
  children?: ReactNode;
}) {
  const [state, submit, pending] = useActionState(action, initial);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.status === "error") feedback.current?.focus();
  }, [state]);
  return <form className="decision-form" action={submit} aria-busy={pending}>
    {state.status === "error" && <div className="form-errors builder-feedback" ref={feedback} tabIndex={-1} role="alert">
      <AlertCircle size={20} aria-hidden="true" />{state.message}
    </div>}
    {children}
    <button className="primary-button" type="submit" disabled={pending}>{pending ? "Saving…" : label}</button>
  </form>;
}
