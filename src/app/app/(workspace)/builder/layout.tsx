import type { Metadata } from "next";
import { requireBuilderPage } from "@/server/builder/request";

export const metadata: Metadata = { title: "Builder readiness | CivicSpec", robots: { index: false, follow: false } };

export default async function BuilderLayout({ children }: { children: React.ReactNode }) {
  // Resolve access before the route's loading boundary can begin streaming.
  await requireBuilderPage("/app/builder");
  return children;
}
