import { CheckCircle2, Clock3, XCircle } from "lucide-react";

export function ReadinessStatus({ children, tone }: { children: React.ReactNode; tone: "success" | "warning" | "error" }) {
  const Icon = tone === "success" ? CheckCircle2 : tone === "warning" ? Clock3 : XCircle;
  return <span className={`owner-status owner-status-${tone}`}><Icon size={18} aria-hidden="true" />{children}</span>;
}
