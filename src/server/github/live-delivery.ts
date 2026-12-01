import "server-only";

import { createSign } from "node:crypto";
import { z } from "zod";
import { DeliveryError, type DeliveryAdapter, type DeliveryCheck, type DeliveryContext } from "./delivery-adapter";

const githubId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const sha = z.string().regex(/^[0-9a-f]{40}$/);
const login = z.string().regex(/^[a-z\d](?:[a-z\d-]{0,38})$/i);
const name = z.string().regex(/^[a-z\d_-][\w.-]{0,99}$/i);
const person = z.object({ id: githubId, login, type: z.literal("User") });
const forkRepository = z.object({ id: githubId, name, owner: person, private: z.literal(true), fork: z.literal(true) });
const revision = z.object({
  id: githubId, number: githubId, state: z.enum(["open", "closed"]), merged: z.boolean(), draft: z.boolean(), updated_at: z.iso.datetime(),
  user: person, base: z.object({ ref: z.literal("main"), sha, repo: z.object({ id: githubId, private: z.literal(true) }) }),
  head: z.object({ sha, repo: forkRepository }),
  merged_at: z.iso.datetime().nullish(), merge_commit_sha: sha.nullish(),
  merged_by: z.object({ login: z.string(), type: z.string() }).nullish(),
});
const invitations = z.array(z.object({ id: githubId, invitee: person, permissions: z.string() }).loose().or(
  z.object({ id: githubId, invitee: z.null() }),
));
const checkRuns = z.object({ check_runs: z.array(z.object({
  id: githubId, name: z.string(), external_id: z.string().nullable(), head_sha: sha, status: z.string(),
  conclusion: z.string().nullable(), app: z.object({ id: githubId }).nullable(),
})) });
const unavailable = () => new DeliveryError("GitHub could not verify repository delivery. Check the private fork, App permissions, and trusted checks.");
const baseUrl = "https://api.github.com";

export function checkEvidenceId(context: DeliveryContext, pr: number, forkId: string, headSha: string) {
  return `civicspec:${context.repository.id}:${pr}:${forkId}:${headSha}`;
}

export function createLiveDeliveryAdapter(config: {
  appId: string; privateKey: string; checkAppId: string; organization: string; fetch?: typeof fetch;
}): Extract<DeliveryAdapter, { kind: "github" }> {
  const request = config.fetch ?? fetch;
  const tokens = new Map<string, { value: string; expiresAt: number; slug?: string }>();

  async function api(path: string, credential: string, options: { method?: string; data?: unknown; missing?: boolean } = {}) {
    try {
      const response = await request(`${baseUrl}${path}`, {
        method: options.method ?? "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(6000),
        headers: {
          Authorization: `Bearer ${credential}`, Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28", ...(options.data ? { "Content-Type": "application/json" } : {}),
        },
        ...(options.data ? { body: JSON.stringify(options.data) } : {}),
      });
      if (response.status === 404 && options.missing) return null;
      if (!response.ok || response.headers.get("link")?.includes('rel="next"')) throw unavailable();
      if (response.status === 204) return null;
      const reader = response.body?.getReader();
      if (!reader) throw unavailable();
      const parts: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) return JSON.parse(Buffer.concat(parts, size).toString("utf8")) as unknown;
          size += chunk.value.byteLength;
          if (size > 2_000_000) { await reader.cancel(); throw unavailable(); }
          parts.push(chunk.value);
        }
      } finally { reader.releaseLock(); }
    } catch { throw unavailable(); }
  }

  async function scoped(context: DeliveryContext, merge = false) {
    try {
      const repository = context.repository;
      const repositoryId = githubId.parse(Number(repository.id));
      if (String(repositoryId) !== repository.id || repository.owner.toLowerCase() !== config.organization.toLowerCase() ||
        !login.safeParse(context.identity.handle).success || !/^[1-9]\d*$/.test(context.identity.id)) throw unavailable();
      const repo = `/repos/${login.parse(repository.owner)}/${name.parse(repository.name)}`;
      const key = `${repository.id}:${merge ? "merge" : "delivery"}`;
      let token = tokens.get(key);
      if (!token || token.expiresAt <= Date.now() + 60_000) {
        const issued = Math.floor(Date.now() / 1000);
        const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
        const claims = `${encoded({ alg: "RS256", typ: "JWT" })}.${encoded({ iss: config.appId, iat: issued - 30, exp: issued + 540 })}`;
        const signature = createSign("RSA-SHA256").update(claims).sign(config.privateKey.replaceAll("\\n", "\n"), "base64url");
        const jwt = `${claims}.${signature}`;
        const installation = z.object({ id: githubId, app_slug: z.string().optional() }).parse(await api(`${repo}/installation`, jwt));
        const access = z.object({ token: z.string().min(1), expires_at: z.iso.datetime() }).parse(
          await api(`/app/installations/${installation.id}/access_tokens`, jwt, {
            method: "POST", data: {
              repository_ids: [repositoryId], permissions: merge ? { contents: "write", pull_requests: "read" }
                : { administration: "write", contents: "read", checks: "read", pull_requests: "read", actions: "read" },
            },
          }),
        );
        token = { value: access.token, expiresAt: Date.parse(access.expires_at), slug: installation.app_slug };
        if (tokens.size >= 128) tokens.clear();
        tokens.set(key, token);
      }
      return { repo, token: token.value, slug: token.slug };
    } catch { throw unavailable(); }
  }

  async function verifyUpstream(context: DeliveryContext, route: Awaited<ReturnType<typeof scoped>>) {
    const personRecord = person.parse(await api(`/users/${context.identity.handle}`, route.token));
    if (String(personRecord.id) !== context.identity.id || personRecord.login.toLowerCase() !== context.identity.handle.toLowerCase()) throw unavailable();
    const repository = z.object({
      id: githubId, private: z.literal(true), allow_forking: z.literal(true), default_branch: z.literal("main"),
      fork: z.literal(false), archived: z.literal(false), disabled: z.literal(false),
    }).parse(await api(route.repo, route.token));
    if (String(repository.id) !== context.repository.id) throw unavailable();
  }

  async function collaborator(context: DeliveryContext, route: Awaited<ReturnType<typeof scoped>>) {
    const path = `${route.repo}/collaborators/${context.identity.handle}`;
    const permission = z.object({ permission: z.string(), user: z.object({ id: githubId, permissions: z.object({
      pull: z.boolean(), push: z.boolean(), admin: z.boolean(), maintain: z.boolean().optional(), triage: z.boolean().optional(),
    }) }).nullable() }).nullable().parse(await api(`${path}/permission`, route.token, { missing: true }));
    if (permission?.permission && permission.permission !== "none") {
      const user = permission.user;
      if (permission.permission !== "read" || !user || String(user.id) !== context.identity.id ||
        !user.permissions.pull || user.permissions.push || user.permissions.admin || user.permissions.maintain || user.permissions.triage) {
        throw new DeliveryError("GitHub must report read-only upstream access for this builder.");
      }
      return { state: "READ" as const, path };
    }
    const pending = invitations.parse(await api(`${route.repo}/invitations?per_page=100`, route.token))
      .find(invitation => String(invitation.invitee?.id) === context.identity.id);
    if (pending && (!("permissions" in pending) || !["read", "pull"].includes(String(pending.permissions)))) {
      throw new DeliveryError("GitHub must report a read-only upstream invitation for this builder.");
    }
    return pending ? { state: "INVITED" as const, invitationId: pending.id, path } : { state: "NONE" as const, path };
  }

  return {
    kind: "github",
    async merge(context, fork, number, prId, expectedSha, acceptedAt) {
      const route = await scoped(context, true);
      const path = `${route.repo}/pulls/${number}`;
      const pull = revision.parse(await api(path, route.token));
      if (String(pull.id) !== prId || pull.number !== number || String(pull.base.repo.id) !== context.repository.id ||
        String(pull.head.repo.id) !== fork.id || String(pull.head.repo.owner.id) !== context.identity.id ||
        String(pull.user.id) !== context.identity.id || pull.head.sha !== expectedSha || pull.draft) throw unavailable();
      if (pull.merged) {
        const floor = Math.floor(acceptedAt.getTime() / 1000) * 1000;
        if (route.slug && pull.merged_by?.type === "Bot" && pull.merged_by.login === `${route.slug}[bot]` &&
          pull.merged_at && Date.parse(pull.merged_at) >= floor && pull.merge_commit_sha) return pull.merge_commit_sha;
        throw unavailable();
      }
      if (pull.state !== "open") throw unavailable();
      return z.object({ merged: z.literal(true), sha }).parse(await api(`${path}/merge`, route.token, {
        method: "PUT", data: { sha: expectedSha, merge_method: "merge" },
      })).sha;
    },
    async access(context) {
      const route = await scoped(context);
      await verifyUpstream(context, route);
      return (await collaborator(context, route)).state;
    },
    async invite(context) {
      const route = await scoped(context);
      const member = await collaborator(context, route);
      if (member.state !== "NONE") return false;
      const result = await api(member.path, route.token, { method: "PUT", data: { permission: "pull" } });
      return z.object({ id: githubId, invitee: person }).safeParse(result).data?.invitee.id === Number(context.identity.id);
    },
    async provision(context) {
      const route = await scoped(context);
      if ((await collaborator(context, route)).state !== "READ") return null;
      z.object({
        run_workflows_from_fork_pull_requests: z.literal(true),
        send_write_tokens_to_workflows: z.literal(false), send_secrets_and_variables: z.literal(false),
      }).parse(await api(`${route.repo}/actions/permissions/fork-pr-workflows-private-repos`, route.token));
      const forks = z.array(z.object({ id: githubId, owner: z.object({ id: githubId }).loose() }).loose())
        .parse(await api(`${route.repo}/forks?per_page=100`, route.token))
        .filter(fork => String(fork.owner.id) === context.identity.id);
      if (!forks.length) return null;
      if (forks.length !== 1) throw unavailable();
      const fork = forkRepository.parse(forks[0]);
      return { id: String(fork.id), owner: fork.owner.login, name: fork.name };
    },
    async revoke(context) {
      const route = await scoped(context);
      // Reconfirm account ownership before mutating collaborator access.
      const account = person.parse(await api(`/users/${context.identity.handle}`, route.token));
      if (String(account.id) !== context.identity.id) throw unavailable();
      const current = await collaborator(context, route);
      if (current.state === "INVITED") {
        await api(`${route.repo}/invitations/${current.invitationId}`, route.token, { method: "DELETE", missing: true });
      }
      if (current.state === "READ") await api(current.path, route.token, { method: "DELETE", missing: true });
      if ((await collaborator(context, route)).state !== "NONE") throw unavailable();
    },
    async readPull(context, fork, number) {
      const route = await scoped(context);
      await verifyUpstream(context, route);
      if ((await collaborator(context, route)).state !== "READ") throw unavailable();
      const pullPath = `${route.repo}/pulls/${number}`;
      const pull = revision.parse(await api(pullPath, route.token));
      if (pull.number !== number || String(pull.base.repo.id) !== context.repository.id || String(pull.head.repo.id) !== fork.id ||
        String(pull.head.repo.owner.id) !== context.identity.id || String(pull.user.id) !== context.identity.id) throw unavailable();
      const headSha = pull.head.sha;
      const workflowPath = ".github/workflows/civicspec-security.yml";
      const pending: DeliveryCheck = { sha: headSha, status: "PENDING" };
      const snapshot = {
        id: String(pull.id), number, repositoryId: String(pull.base.repo.id), forkId: String(pull.head.repo.id),
        authorId: String(pull.user.id), baseBranch: pull.base.ref, headSha, draft: pull.draft, updatedAt: new Date(pull.updated_at),
        state: pull.merged ? "MERGED" as const : pull.state === "open" ? "OPEN" as const : "CLOSED" as const,
      };
      if (!context.workflowSha || snapshot.state !== "OPEN" || snapshot.draft) return { ...snapshot, gitleaks: pending, ci: pending };
      const file = z.object({ sha });
      const [baseWorkflow, headWorkflow, runs] = await Promise.all([
        api(`${route.repo}/contents/${workflowPath}?ref=${pull.base.sha}`, route.token, { missing: true }),
        api(`${route.repo}/contents/${workflowPath}?ref=${headSha}`, route.token, { missing: true }),
        api(`${route.repo}/commits/${headSha}/check-runs?filter=all&per_page=100`, route.token),
      ]);
      if (file.safeParse(baseWorkflow).data?.sha !== context.workflowSha || file.safeParse(headWorkflow).data?.sha !== context.workflowSha) {
        return { ...snapshot, gitleaks: { sha: headSha, status: "FAILED" }, ci: { sha: headSha, status: "FAILED" } };
      }
      const accepted = checkRuns.parse(runs).check_runs.filter(run =>
        String(run.app?.id) === config.checkAppId && run.head_sha === headSha &&
        run.external_id === checkEvidenceId(context, number, fork.id, headSha));
      function check(name: "Gitleaks" | "CI"): DeliveryCheck {
        const result = accepted.filter(run => run.name === name).sort((a, b) => b.id - a.id)[0];
        return { sha: headSha, status: result?.status === "completed" ? result.conclusion === "success" ? "PASSED" : "FAILED" : "PENDING" };
      }
      const latest = revision.parse(await api(pullPath, route.token));
      if (latest.head.sha !== headSha || latest.base.sha !== pull.base.sha || latest.state !== pull.state || latest.draft !== pull.draft) throw unavailable();
      return { ...snapshot, gitleaks: check("Gitleaks"), ci: check("CI") };
    },
  };
}
