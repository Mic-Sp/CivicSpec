import "server-only";
import type { Prisma } from "@prisma/client";

// Shared by owner lists, alerts, detail reads, and discovery writes.
export function ownerSubmissionScope(userId: string): Prisma.ProblemSubmissionWhereInput {
  return { OR: [{ ownerId: userId }, { organization: { members: { some: { userId } } } }] };
}
