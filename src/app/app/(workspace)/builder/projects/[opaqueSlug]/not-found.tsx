import Link from "next/link";
import { builderProjectsPath } from "@/lib/builder";

export default function BuilderProjectUnavailable() {
  return <section className="workspace-panel builder-view">
    <h1>Project unavailable</h1>
    <p>Return to Builder projects to see available opportunities.</p>
    <div><Link className="primary-button" href={builderProjectsPath}>Back to Builder projects</Link></div>
  </section>;
}
