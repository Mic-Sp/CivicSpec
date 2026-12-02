"use client";

import { AlertCircle } from "lucide-react";

export default function AdminError({ reset }: { reset: () => void }) {
  return <section className="workspace-panel governance-view" aria-labelledby="governance-error">
    <h1 id="governance-error">Governance workspace unavailable</h1>
    <p className="governance-feedback" role="alert"><AlertCircle size={20} aria-hidden="true" />The requested information couldn’t be loaded.</p>
    <button className="secondary-button" type="button" onClick={reset}>Try again</button>
  </section>;
}
