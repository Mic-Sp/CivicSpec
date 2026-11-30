"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { builderAction } from "@/app/app/(workspace)/builder/actions";
import { calibrationExercise, type BuilderFormState } from "@/lib/builder";

const initial: BuilderFormState = { status: "idle", message: "" };
const labels = { bind: "Bind test handle", start: "Start calibration", submit: "Run calibration checks" };

export function BuilderForm({ mode, userId, attemptToken, retry = false }: {
  mode: keyof typeof labels;
  userId: string;
  attemptToken?: string;
  retry?: boolean;
}) {
  const [state, action, pending] = useActionState(builderAction.bind(null, mode, userId), initial);
  const [solution, setSolution] = useState(calibrationExercise.starter);
  const error = useRef<HTMLDivElement>(null);
  const solutionField = useRef<HTMLTextAreaElement>(null);
  const previousMode = useRef(mode);
  useEffect(() => {
    if (state.status === "error") error.current?.focus();
  }, [state]);
  useEffect(() => {
    // A new form replaces Start calibration after the server saves the attempt.
    if (previousMode.current === "start" && mode === "submit") solutionField.current?.focus();
    previousMode.current = mode;
  }, [mode]);

  return <form action={action} className="builder-form" aria-busy={pending}>
    {state.status === "error" && <div className="form-errors builder-feedback" tabIndex={-1} ref={error} role="alert">
      <AlertCircle size={20} aria-hidden="true" /><span>{state.message}</span>
    </div>}
    {mode === "bind" && <div className="form-field">
      <label htmlFor="github-handle">Test GitHub handle</label>
      <input id="github-handle" name="githubHandle" type="text" maxLength={39} spellCheck={false} autoCapitalize="none"
        aria-describedby="github-handle-help" required />
      <p id="github-handle-help" className="field-help">Use a synthetic handle for this local workspace.</p>
    </div>}
    {mode === "submit" && <div className="form-field">
      <input type="hidden" name="attemptToken" value={attemptToken} />
      <label htmlFor="calibration-solution">Pickup rules JSON</label>
      <textarea id="calibration-solution" name="solution" ref={solutionField} value={solution} maxLength={calibrationExercise.maxLength}
        rows={6} spellCheck={false} required aria-describedby={retry ? "solution-help calibration-result" : "solution-help"}
        onChange={event => setSolution(event.target.value)} />
      <p id="solution-help" className="field-help">Use only the three starter fields and synthetic data. Leave out credentials and personal information.</p>
    </div>}
    <button className="primary-button" type="submit" disabled={pending}>{pending ? "Saving…" : labels[mode]}</button>
    <div className="form-status" role="status">{pending ? "Update in progress." : state.status === "success" ? state.message : ""}</div>
  </form>;
}
