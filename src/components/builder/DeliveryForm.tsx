"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";
import type { BuilderFormState } from "@/lib/builder";

const initial: BuilderFormState = { status: "idle", message: "" };

export function DeliveryForm({ action, label, numberField = false }: {
  action: (state: BuilderFormState, data: FormData) => Promise<BuilderFormState>;
  label: string;
  numberField?: boolean;
}) {
  const [state, submit, pending] = useActionState(action, initial);
  const error = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.status === "error") error.current?.focus();
  }, [state]);
  return <form className="builder-form" action={submit} aria-busy={pending}>
    {numberField && <div className="form-field">
      <label htmlFor="delivery-pr-number">Pull request number</label>
      <input id="delivery-pr-number" name="prNumber" inputMode="numeric" pattern="[0-9]+" maxLength={10} required />
    </div>}
    <button className="primary-button" type="submit" disabled={pending}>{pending ? "Updating…" : label}</button>
    <div role="status">{state.status === "success" ? state.message : ""}</div>
    {state.status === "error" && <div className="form-errors builder-feedback" role="alert" tabIndex={-1} ref={error}>
      <AlertCircle size={20} aria-hidden="true" />{state.message}
    </div>}
  </form>;
}

export function RefreshDelivery() {
  const router = useRouter();
  useEffect(() => {
    function refresh() {
      if (document.visibilityState === "visible") router.refresh();
    }
    window.addEventListener("focus", refresh);
    const interval = window.setInterval(refresh, 15000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(interval);
    };
  }, [router]);
  return null;
}
