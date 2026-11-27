import "server-only";

import { notFound } from "next/navigation";
import { hasIntakeReviewRole } from "@/lib/intake-review";
import { prisma } from "@/lib/prisma";
import { getCurrentUser, requireAuthentication } from "@/server/auth";
import { createReviewService, ReviewUnavailable } from "./service";

export const reviewService = createReviewService(prisma, getCurrentUser);

export async function requireReviewPage(returnTo: string) {
  const user = await requireAuthentication({ kind: "page", returnTo });
  if (!hasIntakeReviewRole(user.roles)) notFound();
  return user;
}

export function unavailableReviewPage(error: unknown): never {
  if (error instanceof ReviewUnavailable) notFound();
  throw error;
}
