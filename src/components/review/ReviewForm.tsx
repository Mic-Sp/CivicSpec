"use client";

import { useActionState } from "react";
import type { ReviewState } from "@/app/app/(workspace)/review/actions";

export type FormAction = (previous: ReviewState, form: FormData) => Promise<ReviewState>;
export const emptyState: ReviewState = { status: "", message: "" };

export function ReviewFeedback({ state }: { state: ReviewState }) {
  if (!state.message) return null;
  const error = state.status === "error";
  return <p className={error ? "form-errors" : "field-help"} role={error ? "alert" : "status"}>{state.message}</p>;
}

export function ReviewForm({ action, children, label }: { action: FormAction; children?: React.ReactNode; label: string }) {
  const [state, dispatch, pending] = useActionState(action, emptyState);
  return <form action={dispatch} className="review-form" aria-busy={pending} onReset={event => event.preventDefault()}>
    {children}
    <button className="secondary-button" disabled={pending} type="submit">{pending ? "Working…" : label}</button>
    <ReviewFeedback state={state} />
  </form>;
}
