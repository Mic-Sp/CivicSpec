"use client";
import Link from "next/link";
export default function CatalogError({ reset }: { reset: () => void }) {
  return <main className="site-shell" id="main-content"><h1>Projects could not load</h1><p>Please try again shortly.</p><div className="landing-actions"><button className="primary-button" onClick={reset}>Try again</button><Link className="secondary-button" href="/">Return home</Link></div></main>;
}
