"use client";

import { useActionState, useState } from "react";
import { boundedListFields, maxRequirements, specificationFields, type DraftRequirement, type ReviewDraftInput } from "@/lib/intake-review";
import { emptyState, ReviewFeedback, type FormAction } from "./ReviewForm";

type Evidence = { id: string; sequenceNumber: number; label: string };
type Template = { id: string; displayName: string; templateVersion: string };
const newRequirement: DraftRequirement = { statement: "", origin: "SOURCE", sourceIds: [], rationale: "" };
const requiredText = new Set(["title", "plainLanguageSummary", "technicalStack"]);
const optionalLists = new Set(["technicalConstraints", "deliverables"]);

export function SpecificationEditor({ initial, action, sources, templates, disabled }: {
  initial: ReviewDraftInput; action: FormAction; sources: Evidence[]; templates: Template[]; disabled: boolean;
}) {
  const [state, dispatch, pending] = useActionState(action, emptyState);
  const [draft, setDraft] = useState(initial);
  const [listText, setListText] = useState(() => Object.fromEntries(Object.keys(boundedListFields).map(key =>
    [key, initial[key as keyof typeof boundedListFields].join("\n")])));

  function replaceRequirement(index: number, change: Partial<DraftRequirement>) {
    setDraft(current => ({ ...current, requirements: current.requirements.map((row, i) => i === index ? { ...row, ...change } : row) }));
  }

  const encoded = JSON.stringify({ ...draft, ...Object.fromEntries(Object.entries(listText).map(([key, value]) =>
    [key, value.split("\n").map(line => line.trim()).filter(Boolean)])), version: state.version ?? initial.version });
  const sizeError = new TextEncoder().encode(encoded).byteLength > 12000;

  return <form action={dispatch} className="review-form" aria-busy={pending}>
    <input type="hidden" name="draft" value={encoded} />
    <fieldset disabled={disabled || pending} className="review-fields">
      <legend className="sr-only">Specification draft</legend>
      <div className="form-field">
        <label htmlFor="spec-title">Specification title</label>
        <input id="spec-title" required maxLength={160} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} />
      </div>
      <div className="form-field">
        <label htmlFor="spec-summary">Plain-language summary</label>
        <textarea id="spec-summary" rows={3} required maxLength={1000} value={draft.plainLanguageSummary}
          onChange={event => setDraft({ ...draft, plainLanguageSummary: event.target.value })} />
      </div>
      {(Object.keys(boundedListFields) as (keyof typeof boundedListFields)[]).map(key => <div className="form-field" key={key}>
        <label htmlFor={`spec-${key}`}>{boundedListFields[key]}</label>
        <textarea id={`spec-${key}`} required={!optionalLists.has(key)} rows={3} aria-describedby="spec-item-help" value={listText[key]}
          onChange={event => setListText({ ...listText, [key]: event.target.value })} />
      </div>)}
      <p id="spec-item-help" className="field-help">Enter one item per line. Use observable outcomes for acceptance criteria.</p>
      <div className="form-field">
        <label htmlFor="spec-stack">Technical stack</label>
        <input id="spec-stack" required maxLength={350} value={draft.technicalStack}
          onChange={event => setDraft({ ...draft, technicalStack: event.target.value })} />
      </div>
      <div className="form-field">
        <label htmlFor="spec-template">Repository template</label>
        <select id="spec-template" value={draft.templateId ?? ""} onChange={event => setDraft({ ...draft, templateId: event.target.value || null })}>
          <option value="">Undecided</option>
          {draft.templateId && !templates.some(template => template.id === draft.templateId) &&
            <option value={draft.templateId} disabled>Previously selected template is unavailable</option>}
          {templates.map(template => <option key={template.id} value={template.id}>{template.displayName} · {template.templateVersion}</option>)}
        </select>
      </div>
      <details className="review-details">
        <summary>Additional specification details</summary>
        <div className="review-fields">
          {(Object.keys(specificationFields) as (keyof typeof specificationFields)[]).filter(key => !requiredText.has(key)).map(key => <div className="form-field" key={key}>
            <label htmlFor={`spec-${key}`}>{specificationFields[key]}</label>
            <textarea id={`spec-${key}`} rows={3} maxLength={["problemStatement", "objective"].includes(key) ? 1000 : 700}
              value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
          </div>)}
        </div>
      </details>
      <h3>Requirements and evidence</h3>
      {draft.requirements.map((row, index) => <fieldset className="review-requirement review-fields" key={index}>
        <legend>Requirement {index + 1}</legend>
        <div className="form-field">
          <label htmlFor={`statement-${index}`}>Requirement {index + 1} statement</label>
          <textarea id={`statement-${index}`} required maxLength={700} rows={3} value={row.statement}
            onChange={event => replaceRequirement(index, { statement: event.target.value })} />
        </div>
        <div className="form-field">
          <label htmlFor={`origin-${index}`}>Requirement {index + 1} provenance</label>
          <select id={`origin-${index}`} value={row.origin}
            onChange={event => replaceRequirement(index, { origin: event.target.value as DraftRequirement["origin"], sourceIds: [], rationale: "" })}>
            <option value="SOURCE">Stakeholder evidence</option>
            <option value="REVIEWER">Reviewer constraint</option>
            <option value="SYSTEM">System constraint</option>
          </select>
        </div>
        {row.origin === "SOURCE" ? <>
          <details className="review-details">
            <summary>Choose stakeholder evidence ({row.sourceIds.length} linked)</summary>
            {sources.length === 0 && <p>No current answers are available.</p>}
            {sources.map(source => <label key={source.id} className="terms-choice">
              <input type="checkbox" checked={row.sourceIds.includes(source.id)}
                onChange={event => replaceRequirement(index, { sourceIds: event.target.checked
                  ? [...row.sourceIds, source.id] : row.sourceIds.filter(id => id !== source.id) })} />
              <span>Record {source.sequenceNumber} · {source.label}</span>
            </label>)}
          </details>
          {row.sourceIds.map(id => {
            const source = sources.find(item => item.id === id);
            return source
              ? <a key={id} href={`#source-${id}`} className="text-button">Inspect linked record {source.sequenceNumber}</a>
              : <button key={id} type="button" className="secondary-button"
                onClick={() => replaceRequirement(index, { sourceIds: row.sourceIds.filter(item => item !== id) })}>Remove unavailable evidence</button>;
          })}
        </> : <div className="form-field">
          <label htmlFor={`rationale-${index}`}>Constraint rationale</label>
          <textarea id={`rationale-${index}`} required rows={3} maxLength={700} value={row.rationale}
            onChange={event => replaceRequirement(index, { rationale: event.target.value })} />
        </div>}
        {draft.requirements.length > 1 && <button type="button" className="secondary-button"
          onClick={() => setDraft(current => ({ ...current, requirements: current.requirements.filter((_, i) => i !== index) }))}>Remove requirement {index + 1}</button>}
      </fieldset>)}
      <div className="owner-actions">
        <button type="button" className="secondary-button" disabled={draft.requirements.length >= maxRequirements}
          onClick={() => setDraft(current => ({ ...current, requirements: [...current.requirements, newRequirement] }))}>Add requirement</button>
        <button type="submit" className="primary-button" disabled={sizeError}>Save specification draft</button>
      </div>
    </fieldset>
    {sizeError && <p role="alert" className="form-errors">The draft exceeds 12 KB. Shorten it before saving.</p>}
    {pending && <p role="status">Saving specification…</p>}
    <ReviewFeedback state={state} />
  </form>;
}
