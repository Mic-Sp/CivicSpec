"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { GovernanceFormState } from "@/app/app/(workspace)/admin/actions";

const initial: GovernanceFormState = { status: "idle", message: "" };

export function GovernanceForm({ action, label, children, secondary = false }: {
  action: (previous: GovernanceFormState, data: FormData) => Promise<GovernanceFormState>;
  label: string;
  children?: ReactNode;
  secondary?: boolean;
}) {
  const [state, submit, pending] = useActionState(action, initial);
  const error = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state.status === "error") error.current?.focus();
  }, [state]);
  return <form action={submit} className="governance-form" aria-busy={pending}>
    {children}
    <button className={secondary ? "secondary-button" : "primary-button"} disabled={pending}>{pending ? "Saving…" : label}</button>
    <div role="status">{state.status === "success" && <p className="governance-feedback">
      <CheckCircle2 size={20} aria-hidden="true" />{state.message}
    </p>}</div>
    {state.status === "error" && <p className="governance-feedback form-errors" role="alert" tabIndex={-1} ref={error}>
      <AlertCircle size={20} aria-hidden="true" />{state.message}
    </p>}
  </form>;
}
