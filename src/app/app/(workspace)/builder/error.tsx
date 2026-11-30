"use client";

export default function BuilderError({ reset }: { reset: () => void }) {
  return <section className="workspace-panel">
    <h1>Builder readiness unavailable</h1>
    <p>Your readiness details could not be loaded.</p>
    <button className="primary-button" type="button" onClick={reset}>Try again</button>
  </section>;
}
