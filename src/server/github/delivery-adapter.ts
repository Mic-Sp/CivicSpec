import "server-only";

import { createHash } from "node:crypto";
import type { DeliveryCheckStatus } from "@prisma/client";

export const isHeadSha = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
export class DeliveryError extends Error {}

export type DeliveryRepository = { id: string; owner: string; name: string };
export type DeliveryIdentity = { id: string; handle: string };
export type DeliveryFork = { id: string; owner: string; name: string };
export type DeliveryContext = {
  repository: DeliveryRepository;
  identity: DeliveryIdentity;
  assignmentId: string;
  workflowSha?: string;
};
export type DeliveryCheck = { sha: string; status: DeliveryCheckStatus };
export type DeliveryPull = {
  id: string;
  number: number;
  repositoryId: string;
  forkId: string;
  authorId: string;
  baseBranch: string;
  headSha: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  draft: boolean;
  updatedAt?: Date;
  gitleaks: DeliveryCheck;
  ci: DeliveryCheck;
};
export type PullObservation = Pick<DeliveryPull, "headSha" | "state" | "draft">;

type PullReader = {
  readPull(context: DeliveryContext, fork: DeliveryFork, number: number, observation: PullObservation | null): Promise<DeliveryPull>;
  merge?: (context: DeliveryContext, fork: DeliveryFork, number: number, prId: string, expectedSha: string, acceptedAt: Date) => Promise<string>;
};
export type DeliveryAdapter = PullReader & ({
  kind: "mock";
  provision(context: DeliveryContext): Promise<DeliveryFork>;
} | {
  kind: "github";
  access(context: DeliveryContext): Promise<"NONE" | "INVITED" | "READ">;
  invite(context: DeliveryContext): Promise<boolean>;
  provision(context: DeliveryContext): Promise<DeliveryFork | null>;
  revoke(context: DeliveryContext): Promise<void>;
});

export function pullChecks(pull: DeliveryPull, observedHead: string | null) {
  if (!isHeadSha(pull.headSha)) throw new DeliveryError("The pull request revision could not be verified.");
  const current = !observedHead || observedHead === pull.headSha;
  const gitleaksStatus = current && pull.gitleaks.sha === pull.headSha ? pull.gitleaks.status : "PENDING";
  const ciStatus = current && pull.ci.sha === pull.headSha ? pull.ci.status : "PENDING";
  const verifiedHeadSha = current && pull.state === "OPEN" && !pull.draft && gitleaksStatus === "PASSED" && ciStatus === "PASSED"
    ? pull.headSha : null;
  return { gitleaksStatus, ciStatus, verifiedHeadSha, gitleaksPassed: gitleaksStatus === "PASSED", ciChecksPassed: ciStatus === "PASSED" };
}

export function createMockDeliveryAdapter(override?: (pull: DeliveryPull) => DeliveryPull): Extract<DeliveryAdapter, { kind: "mock" }> {
  return {
    kind: "mock",
    async provision(context) {
      return {
        id: `synthetic:fork:${context.assignmentId}`,
        owner: context.identity.handle,
        name: `${context.repository.name}-fork`,
      };
    },
    async merge(context, _fork, _number, prId, expectedSha) {
      return createHash("sha1").update(`${context.assignmentId}:${prId}:${expectedSha}:merged`).digest("hex");
    },
    async readPull(context, fork, number, observation) {
      const id = `synthetic:pr:${context.repository.id}:${number}`;
      const initial = createHash("sha1").update(id).digest("hex");
      const headSha = observation?.headSha ?? initial;
      const pending = headSha !== initial || number >= 4;
      const pull: DeliveryPull = {
        id, number, repositoryId: context.repository.id, forkId: fork.id, authorId: context.identity.id,
        baseBranch: "main", headSha, draft: observation?.draft ?? false, state: observation?.state ?? "OPEN",
        gitleaks: { sha: headSha, status: pending ? "PENDING" : number === 2 ? "FAILED" : "PASSED" },
        ci: { sha: headSha, status: pending ? "PENDING" : number === 3 ? "FAILED" : "PASSED" },
      };
      return override?.(pull) ?? pull;
    },
  };
}
