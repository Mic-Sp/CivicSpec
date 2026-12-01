import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { PullObservation } from "./delivery-adapter";

export const maximumWebhookBytes = 1024 * 1024;
export const validDeliveryId = (value: string) => /^[\w-]{1,128}$/.test(value);

export function verifyGitHubSignature(payload: Uint8Array, signature: string | null, secret: string) {
  if (!secret || !signature || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const digest = createHmac("sha256", secret).update(payload).digest();
  return timingSafeEqual(digest, Buffer.from(signature.slice(7), "hex"));
}

const id = z.union([z.number().int().positive(), z.string().regex(/^(?:\d+|synthetic:[\w:.-]+)$/).max(160)]).transform(String);
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const pullEvent = z.object({
  action: z.string(),
  repository: z.object({ id }),
  pull_request: z.object({
    id,
    number: z.number().int().min(1).max(2147483647),
    head: z.object({ sha }),
    updated_at: z.iso.datetime(),
    state: z.enum(["open", "closed"]),
    draft: z.boolean().optional(),
    merged: z.boolean().optional(),
  }),
});

const checkEvent = z.object({ action: z.string(), repository: z.object({ id }), check_run: z.object({ head_sha: sha }) });
const workflowEvent = z.object({ action: z.string(), repository: z.object({ id }), workflow_run: z.object({ head_sha: sha }) });

export type GitHubWebhookSignal =
  | { kind: "pull"; repositoryId: string; pullId: string; number: number; observation: PullObservation; updatedAt: Date }
  | { kind: "check"; repositoryId: string; headSha: string };
export function parseDeliveryWebhook(event: string, body: unknown): GitHubWebhookSignal | null {
  if (event === "check_run") {
    const payload = checkEvent.parse(body);
    return payload.action === "completed" ? { kind: "check", repositoryId: payload.repository.id, headSha: payload.check_run.head_sha } : null;
  }
  if (event === "workflow_run") {
    const payload = workflowEvent.parse(body);
    return payload.action === "completed" ? { kind: "check", repositoryId: payload.repository.id, headSha: payload.workflow_run.head_sha } : null;
  }
  if (event !== "pull_request") return null;
  const payload = pullEvent.parse(body);
  if (!["opened", "reopened", "synchronize", "closed", "ready_for_review", "converted_to_draft", "edited"].includes(payload.action)) return null;
  const pull = payload.pull_request;
  return {
    kind: "pull", repositoryId: payload.repository.id, pullId: pull.id, number: pull.number, updatedAt: new Date(pull.updated_at),
    observation: { headSha: pull.head.sha, state: pull.merged ? "MERGED" : pull.state === "closed" ? "CLOSED" : "OPEN", draft: pull.draft ?? false },
  };
}

export async function readWebhookBytes(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return Buffer.concat(parts, size);
      size += chunk.value.byteLength;
      if (size > maximumWebhookBytes) {
        await reader.cancel();
        return null;
      }
      parts.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
}
