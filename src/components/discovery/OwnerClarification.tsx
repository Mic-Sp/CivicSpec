import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { createInterviewService } from "@/server/discovery/interview";
import { ClarificationResponse } from "./ClarificationResponse";

export async function OwnerClarification({ id, accountId }: { id: string; accountId: string }) {
  const interview = await createInterviewService(prisma, getCurrentUser).read(id);
  return <ClarificationResponse initial={interview} accountId={accountId} />;
}
