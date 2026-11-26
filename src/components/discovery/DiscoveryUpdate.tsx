"use client";

import { useActionState, useId, useState } from "react";
import type { Section } from "@/lib/project-profile";

type State = { status: string; message: string };
type Common = { action: (state: State, data: FormData) => Promise<State>; version: number; label: string };
type Update =
  | { kind: "analyze" | "help" | "submit"; disabled?: boolean }
  | { kind: "confirm"; claim: string }
  | { kind: "correct"; section: Section; question: string };

export function DiscoveryUpdate(props: Common & Update) {
  const [state, action, pending] = useActionState(props.action, { status: "", message: "" });
  const [text, setText] = useState("");
  const field = useId();
  return <form action={action} aria-busy={pending} className={props.kind === "correct" ? "profile-correction" : undefined}>
    <input type="hidden" name="kind" value={props.kind} />
    <input type="hidden" name="version" value={props.version} />
    {props.kind === "confirm" && <input type="hidden" name="claim" value={props.claim} />}
    {props.kind === "correct" && <>
      <input type="hidden" name="section" value={props.section} />
      <input type="hidden" name="question" value={props.question} />
      <div className="form-field">
        <label htmlFor={field}>{props.question}</label>
        <textarea id={field} name="content" required rows={3} maxLength={4000} value={text}
          onChange={event => setText(event.target.value)} readOnly={pending} />
      </div>
    </>}
    <button type="submit" className={props.kind === "submit" || props.kind === "analyze" ? "primary-button" : "secondary-button"}
      disabled={pending || ("disabled" in props && props.disabled)}>{pending ? "Working…" : props.label}</button>
    {state.message && <p className={state.status === "error" ? "form-errors" : "field-help"} role={state.status === "error" ? "alert" : "status"}>{state.message}</p>}
  </form>;
}
