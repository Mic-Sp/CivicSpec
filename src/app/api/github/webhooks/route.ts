import { env } from "@/lib/env";
import { builderDelivery } from "@/server/github/delivery-request";
import { parseDeliveryWebhook, readWebhookBytes, validDeliveryId, verifyGitHubSignature } from "@/server/github/webhook";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const secret = env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  const bytes = await readWebhookBytes(request).catch(() => null);
  if (!bytes) return new Response(null, { status: 413 });
  if (!verifyGitHubSignature(bytes, request.headers.get("x-hub-signature-256"), secret)) {
    return new Response(null, { status: 401 });
  }
  const event = request.headers.get("x-github-event") ?? "";
  const deliveryId = request.headers.get("x-github-delivery") ?? "";
  if (!validDeliveryId(deliveryId) || !/^[a-z_]{1,50}$/.test(event)) return new Response(null, { status: 400 });
  let signal;
  try {
    signal = parseDeliveryWebhook(event, JSON.parse(bytes.toString("utf8")));
  } catch {
    return new Response(null, { status: 400 });
  }
  try {
    await builderDelivery.webhook(deliveryId, event, signal);
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
