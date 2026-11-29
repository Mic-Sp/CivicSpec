import "server-only";
import { createHash } from "node:crypto";
import { load } from "js-yaml";
import { z } from "zod";

export class RepositoryVerificationError extends Error {}
export type RepositoryProof = {
  githubRepoId: string; githubOwner: string; githubRepoName: string; headSha: string; workflowSha: string; runbookSha: string;
  templateRepo: string; templateVersion: string; controlsHash: string;
};
export type RepositoryRequest = { slug: string; templateRepo: string; templateVersion: string; licenseSpdx: string };
export type RepositoryVerifier = { verify(input: RepositoryRequest): Promise<RepositoryProof> };
const object = z.record(z.string(), z.unknown());
const fileSchema = z.object({ sha: z.string().min(1), encoding: z.literal("base64"), content: z.string().max(500000) });
export function verifySecurityWorkflow(source: string) {
  const workflow = object.parse(load(source));
  const triggers = typeof workflow.on === "string" ? [workflow.on] : Array.isArray(workflow.on) ? workflow.on : Object.keys(object.parse(workflow.on));
  if (!triggers.includes("pull_request") || triggers.some(event => !["pull_request", "push", "workflow_dispatch"].includes(String(event)))) throw new RepositoryVerificationError("The trusted security workflow must run on pull requests without privileged triggers.");
  if (workflow.on && typeof workflow.on === "object" && !Array.isArray(workflow.on)) {
    const trigger = object.parse(workflow.on).pull_request;
    if (trigger !== null && trigger !== undefined && Object.keys(object.parse(trigger)).length) throw new RepositoryVerificationError("Mandatory pull request checks cannot use path, branch, or activity filters.");
  }
  const permissions = object.parse(workflow.permissions);
  if (permissions.contents !== "read" || Object.values(permissions).some(value => !["read", "none"].includes(String(value)))) throw new RepositoryVerificationError("Security CI must use read-only permissions.");
  const jobs = object.parse(workflow.jobs);
  let scan = false, tests = false;
  for (const raw of Object.values(jobs)) {
    const job = object.parse(raw);
    if (job.if || job["continue-on-error"] || job.uses) throw new RepositoryVerificationError("Mandatory security jobs cannot be conditional, optional, or opaque reusable workflows.");
    if (job.permissions && Object.values(object.parse(job.permissions)).some(value => !["read", "none"].includes(String(value)))) throw new RepositoryVerificationError("Jobs cannot elevate workflow permissions.");
    if (!Array.isArray(job.steps)) throw new RepositoryVerificationError("Security jobs must expose their mandatory steps.");
    for (const rawStep of job.steps) {
      const step = object.parse(rawStep);
      if (typeof step.uses === "string" && !/^[\w.-]+\/[\w./-]+@[a-f\d]{40}$/i.test(step.uses)) throw new RepositoryVerificationError("Pin workflow actions to full commit SHAs.");
      if (!step.if && !step["continue-on-error"]) {
        if (typeof step.uses === "string" && /^gitleaks\/gitleaks-action@/.test(step.uses)) scan = true;
        if (typeof step.run === "string" && /^\s*(?:npm (?:run )?test|npx vitest run|(?:python3? -m )?pytest|cargo test|go test|dotnet test|mvn test)(?:[ \t]+[\w./=-]+)*\s*$/.test(step.run) && !/(?:\|\||continue-on-error|--if-present|--passWithNoTests)/.test(step.run)) tests = true;
      }
    }
  }
  if (!scan || !tests) throw new RepositoryVerificationError("The trusted workflow needs mandatory Gitleaks and test steps.");
}

export function createGitHubPublicationVerifier(config: { token?: string; organization: string; maintainers: string[]; fetch?: typeof fetch }): RepositoryVerifier {
  const request = config.fetch ?? fetch;
  async function get(path: string): Promise<unknown> {
    const response = await request(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${config.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || response.headers.get("link")?.includes('rel="next"')) throw new RepositoryVerificationError("GitHub controls could not be completely verified. Check read permissions and repository size.");
    const reader = response.body?.getReader();
    if (!reader) throw new RepositoryVerificationError("GitHub returned no verification evidence.");
    let size = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const chunk = await reader.read(); if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 750000) { await reader.cancel(); throw new RepositoryVerificationError("GitHub verification evidence is too large."); }
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }
  return { async verify(input) {
    if (!config.token || !config.maintainers.length) throw new RepositoryVerificationError("Repository verification is not configured. An administrator must configure GitHub read credentials and authorized maintainer logins.");
    if (!/^[\w.-]+$/.test(config.organization) || !/^[\w.-]+\/[\w.-]+$/.test(input.templateRepo)) throw new RepositoryVerificationError("Use a configured organization and a catalog template repository.");
    try {
      const name = `${input.slug.toLowerCase()}-workspace`;
      const base = `/repos/${encodeURIComponent(config.organization)}/${name}`;
      const repo = z.object({ id: z.number().int(), private: z.literal(true), allow_forking: z.literal(true), archived: z.literal(false), disabled: z.literal(false), fork: z.literal(false),
        owner: z.object({ login: z.string() }), name: z.string(), default_branch: z.string(), permissions: z.object({ admin: z.literal(true) }),
        template_repository: z.object({ full_name: z.string() }), license: z.object({ spdx_id: z.string() }),
      }).parse(await get(base));
      if (repo.owner.login.toLowerCase() !== config.organization.toLowerCase() || repo.name !== name || repo.template_repository.full_name.toLowerCase() !== input.templateRepo.toLowerCase() || repo.license.spdx_id !== input.licenseSpdx) throw new RepositoryVerificationError("The private neutral repository must use the selected template and license.");
      const org = z.object({ default_repository_permission: z.enum(["none", "read"]), members_can_fork_private_repositories: z.literal(true) }).parse(await get(`/orgs/${encodeURIComponent(config.organization)}`));
      const collaborators = z.array(z.object({ login: z.string(), permissions: z.object({ push: z.boolean(), maintain: z.boolean().optional(), admin: z.boolean() }) })).max(100).parse(await get(`${base}/collaborators?affiliation=all&per_page=100`));
      if (collaborators.some(person => (person.permissions.push || person.permissions.admin || person.permissions.maintain) && !config.maintainers.some(login => login.toLowerCase() === person.login.toLowerCase()))) throw new RepositoryVerificationError("A repository writer is outside the configured reviewer/maintainer allowlist.");
      const commit = z.object({ sha: z.string().regex(/^[a-f\d]{40}$/i) }).parse(await get(`${base}/commits/${encodeURIComponent(repo.default_branch)}`));
      const path = "/contents/.github/workflows/civicspec-security.yml";
      const [workflow, trusted, runbook] = await Promise.all([
        get(`${base}${path}?ref=${commit.sha}`).then(value => fileSchema.parse(value)),
        get(`/repos/${input.templateRepo}${path}?ref=${encodeURIComponent(input.templateVersion)}`).then(value => fileSchema.parse(value)),
        get(`${base}/readme?ref=${commit.sha}`).then(value => fileSchema.parse(value)),
      ]);
      const source = Buffer.from(workflow.content, "base64").toString("utf8");
      if (source !== Buffer.from(trusted.content, "base64").toString("utf8")) throw new RepositoryVerificationError("Restore the exact versioned template security workflow before verification.");
      verifySecurityWorkflow(source);
      const readme = Buffer.from(runbook.content, "base64").toString("utf8");
      if (!["setup", "tests", "deployment", "maintenance", "handoff"].every(section => new RegExp(`^#{1,6}\\s+${section}\\b`, "im").test(readme))) throw new RepositoryVerificationError("The runbook needs Setup, Tests, Deployment, Maintenance, and Handoff sections.");
      collaborators.sort((a, b) => a.login.localeCompare(b.login));
      const controlsHash = createHash("sha256").update(JSON.stringify({ org, collaborators, workflow: workflow.sha, runbook: runbook.sha, head: commit.sha, template: input.templateVersion, license: repo.license.spdx_id })).digest("hex");
      return { githubRepoId: String(repo.id), githubOwner: repo.owner.login, githubRepoName: name, headSha: commit.sha, workflowSha: workflow.sha, runbookSha: runbook.sha, templateRepo: input.templateRepo, templateVersion: input.templateVersion, controlsHash };
    } catch (error) {
      if (error instanceof RepositoryVerificationError) throw error;
      throw new RepositoryVerificationError("Repository verification failed closed. Check private forks, read-only base permissions, template controls, workflow pins, runbook, and GitHub read access.");
    }
  } };
}
