import Link from "next/link";
import { SiteFrame } from "@/components/SiteFrame";
export default function ProjectNotFound() {
  return <SiteFrame><section className="catalog-intro"><h1>Project unavailable</h1><p>This project is not available for public discovery.</p><Link className="primary-button" href="/projects" prefetch={false}>Browse available projects</Link></section></SiteFrame>;
}
