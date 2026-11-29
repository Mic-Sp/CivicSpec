import { randomUUID } from "node:crypto";
import { ReviewForm, type FormAction } from "./ReviewForm";
import type { ChildInput } from "@/server/publication/validation";

type Props = { action: FormAction; submissionVersion: number; specificationId: string; version?: number;
  requirements: { id: string; code: string; statement: string }[];
  templates: { id: string; displayName: string; templateVersion: string }[]; initial?: Partial<ChildInput> };
export function ChildSpecificationForm({ action, submissionVersion, specificationId, version, requirements, templates, initial = {} }: Props) {
  const fields = [
    ["title", "Child title", 160], ["plainLanguageSummary", "Plain-language child summary", 1200],
    ["scopeInclusions", "Child in scope (one per line)", 6000], ["scopeExclusions", "Child out of scope (one per line)", 6000],
    ["deliverables", "Child deliverables (one per line)", 6000], ["acceptanceCriteria", "Child acceptance criteria (one per line)", 6000],
    ["technicalStack", "Child technical stack", 350], ["testingRequirements", "Child testing requirements", 700],
    ["securityNotes", "Child security and risk screening", 700], ["documentationReqs", "Child documentation requirements", 700],
    ["definitionOfDone", "Child definition of done", 700], ["category", "Non-identifying category", 100],
    ["requiredSkills", "Non-identifying skills (one per line)", 1000], ["maintenanceOwner", "Responsible maintainer (private)", 300],
    ["deploymentPlan", "Deployment plan (private)", 700], ["handoffTerms", "Handoff and responsibility cutoff terms", 700],
  ] as const;
  const prefix = `child-${randomUUID()}`;
  return <ReviewForm action={action} label={version ? "Save child revision" : "Create child micro-project"}>
    <input type="hidden" name="requestId" value={randomUUID()} /><input type="hidden" name="submissionVersion" value={submissionVersion} />
    <input type="hidden" name="specificationId" value={specificationId} />{version && <input type="hidden" name="version" value={version} />}
    <fieldset><legend>Parent requirements included in this child</legend>
      {requirements.map(req => <label className="terms-choice" key={req.id}><input type="checkbox" name="requirementIds" value={req.id} defaultChecked={initial.requirementIds?.includes(req.id)} /><span>{req.code}: {req.statement}</span></label>)}
    </fieldset>
    {fields.map(([name, label, max]) => { const value = initial[name]; return <div className="form-field" key={name}>
      <label htmlFor={`${prefix}-${name}`}>{label}</label><textarea id={`${prefix}-${name}`} name={name} rows={2} required maxLength={max} defaultValue={Array.isArray(value) ? value.join("\n") : value ?? ""} />
    </div>; })}
    <div className="form-field"><label htmlFor={`${prefix}-template`}>Child repository template</label><select id={`${prefix}-template`} name="templateId" required defaultValue={initial.templateId ?? ""}>
      <option value="">Select an active template</option>{templates.map(item => <option key={item.id} value={item.id}>{item.displayName} · {item.templateVersion}</option>)}
    </select></div>
    <div className="form-field"><label htmlFor={`${prefix}-complexity`}>Child complexity</label><select id={`${prefix}-complexity`} name="complexity" defaultValue={initial.complexity ?? "FOUNDATIONAL"}><option>FOUNDATIONAL</option><option>INTERMEDIATE</option><option>ADVANCED</option></select></div>
    {(["estimatedHoursMin", "estimatedHoursMax"] as const).map((name, i) => <div className="form-field" key={name}><label htmlFor={`${prefix}-${name}`}>{i ? "Maximum estimated hours" : "Minimum estimated hours"}</label><input id={`${prefix}-${name}`} type="number" name={name} required min={1} max={10000} defaultValue={initial[name] ?? ""} /></div>)}
    <div className="form-field"><label htmlFor={`${prefix}-license`}>Child license</label><select id={`${prefix}-license`} name="licenseSpdx" defaultValue={initial.licenseSpdx ?? "MIT"}><option>MIT</option><option>Apache-2.0</option><option>BSD-3-Clause</option></select></div>
  </ReviewForm>;
}
