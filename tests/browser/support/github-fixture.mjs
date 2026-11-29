// Test-server preload only. Production code has no mock or bypass switch.
import { readFileSync } from "node:fs";
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.origin !== "https://api.github.com") return original(input, init);
  const manifest = JSON.parse(readFileSync(process.env.CIVICSPEC_GITHUB_FIXTURE_FILE, "utf8"));
  const found = manifest.repos?.find(repo => url.pathname.startsWith(`/repos/${repo.owner}/${repo.name}`));
  const template = manifest.repos?.find(repo => url.pathname === `/repos/${repo.templateRepo}/contents/.github/workflows/civicspec-security.yml`);
  const workflow = `on: [pull_request]\npermissions:\n  contents: read\njobs:\n  checks:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@${"d".repeat(40)}\n      - uses: gitleaks/gitleaks-action@${"e".repeat(40)}\n      - run: npm test\n`;
  const file = (content, sha) => ({ content: Buffer.from(content).toString("base64"), encoding: "base64", sha });
  let body;
  if (url.pathname === "/orgs/synthetic-org") body = { default_repository_permission: "none", members_can_fork_private_repositories: true };
  else if ((found || template) && url.pathname.endsWith("/contents/.github/workflows/civicspec-security.yml")) body = file(workflow, "b".repeat(40));
  else if (found && url.pathname.endsWith("/collaborators")) body = [{ login: "synthetic-maintainer", permissions: { push: true, admin: true } }];
  else if (found && url.pathname.endsWith("/commits/main")) body = { sha: "a".repeat(40) };
  else if (found && url.pathname.endsWith("/readme")) body = file("# Runbook\n## Setup\nLocal setup.\n## Tests\nRun npm test.\n## Deployment\nLocal only.\n## Maintenance\nMaintainer.\n## Handoff\nTransfer checklist.", "c".repeat(40));
  else if (found && url.pathname === `/repos/${found.owner}/${found.name}`) body = { id: found.githubId, owner: { login: found.owner }, name: found.name, private: true, allow_forking: true, archived: false, disabled: false, fork: false,
    default_branch: "main", permissions: { admin: true }, template_repository: { full_name: found.templateRepo }, license: { spdx_id: found.license } };
  return Response.json(body ?? { error: "No synthetic fixture" }, { status: body ? 200 : 404 });
};
