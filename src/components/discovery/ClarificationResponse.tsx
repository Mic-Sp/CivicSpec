"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { saveInterview } from "@/app/app/(workspace)/submissions/[id]/interview/actions";
import { currentAnswers, isResolved, questions, unknownAnswer, type Interview, type InterviewChange, type QuestionKey } from "@/lib/discovery";

export function ClarificationResponse({ initial, accountId }: { initial: Interview; accountId: string }) {
  const [saved, setSaved] = useState<{ base: Interview; draft: Interview } | null>(null);
  const draft = saved?.base === initial ? saved.draft : initial;
  const [text, setText] = useState(initial.clarification?.response ?? "");
  const [key, setKey] = useState<QuestionKey | "">("");
  const [answer, setAnswer] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const running = useRef(false);
  const retry = useRef<InterviewChange | null>(null);
  const router = useRouter();
  const request = draft.clarification;
  if (!request) return message ? <p role="status" className="owner-notice">{message}</p> : null;
  const answers = currentAnswers(draft.sources);
  const complete = questions.every(question => question.key === key ? Boolean(answer.trim()) && answer !== unknownAnswer : isResolved(answers.get(question.key)));
  async function save(submit: boolean) {
    if (running.current) return;
    if (!text.trim() && !key) { setError("Enter a response or choose an answer to update."); return; }
    const payload = {
      revision: draft.revision, mode: draft.mode, step: draft.step, responseForm: true as const,
      ...(text.trim() ? { clarification: text } : {}),
      ...(key ? { answer: { key, content: answer, replaces: answers.get(key)?.id ?? null } } : {}),
      ...(submit ? { submit: true as const } : {}),
    };
    const previous = retry.current;
    const input = { ...payload, requestId: previous && JSON.stringify({ ...previous, requestId: undefined }) === JSON.stringify(payload) ? previous.requestId : crypto.randomUUID() };
    retry.current = input;
    running.current = true; setPending(true); setError(""); setMessage("");
    try {
      const result = await saveInterview(draft.id, accountId, input);
      if (!result.ok) { setError(result.message); return; }
      setSaved({ base: initial, draft: result.interview }); setKey(""); setAnswer(""); retry.current = null;
      setMessage(submit ? "Your response was saved and your request was resubmitted for human review." : "Response saved. Submit when you’re ready; clarification is still pending.");
      router.refresh();
    } catch { setError("We couldn’t confirm the save. Keep your text and retry."); }
    finally { running.current = false; setPending(false); }
  }
  return <section id="clarification-response" className="workspace-panel clarification-response" aria-labelledby="reviewer-feedback">
    <h2 id="reviewer-feedback" tabIndex={-1}>Reviewer requested clarification</h2>
    <p className="verbatim">{request.feedback}</p>
    <p>Reply here, update an answer, or do both. Your original answers and each correction stay in the discovery history.</p>
    {draft.canEdit ? <form className="review-form" aria-busy={pending} onSubmit={event => { event.preventDefault(); void save(true); }}>
      <div className="form-field"><label htmlFor="direct-clarification">Clarification response</label>
        <textarea id="direct-clarification" rows={4} maxLength={4000} value={text} onChange={event => setText(event.target.value)} readOnly={pending} aria-describedby="response-help" />
        <p id="response-help" className="field-help">Up to 4,000 characters. Please leave out passwords and sensitive personal records.</p>
      </div>
      <div className="form-field"><label htmlFor="clarification-answer">Update a specific answer (optional)</label>
        <select id="clarification-answer" value={key} disabled={pending} onChange={event => {
          const value = event.target.value as QuestionKey | ""; setKey(value); setAnswer(value ? answers.get(value)?.content ?? "" : "");
        }}><option value="">Keep existing answers</option>{questions.map(question => <option key={question.key} value={question.key}>{question.title}</option>)}</select>
      </div>
      {key && <div className="form-field"><label htmlFor="clarification-correction">{questions.find(question => question.key === key)?.text}</label>
        <textarea id="clarification-correction" rows={4} maxLength={4000} required value={answer} onChange={event => setAnswer(event.target.value)} readOnly={pending} />
      </div>}
      {!draft.canSubmit && <p><Link className="text-button" href="/app/owner/eligibility">Verify noncommercial eligibility</Link> before resubmitting. You can save your response now.</p>}
      {!complete && <p>Complete the four required discovery answers before resubmitting. You can update them here or in the interview.</p>}
      <div className="owner-actions">
        <button type="button" className="secondary-button" disabled={pending} onClick={() => void save(false)}>Save response</button>
        <button type="submit" className="primary-button" disabled={pending || !draft.canSubmit || !complete}>Save response and resubmit</button>
      </div>
      {error && <p className="form-errors" role="alert">{error}</p>}
      <p role="status">{pending ? "Saving clarification…" : message}</p>
    </form> : <p>Review your eligibility and request status before responding.</p>}
  </section>;
}
