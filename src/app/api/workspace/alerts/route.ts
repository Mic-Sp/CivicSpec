import { connection } from "next/server";
import { workspaceRoles } from "@/lib/workspace";
import type { RoleType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { AuthError } from "@/server/auth/errors";
import { createAlertService } from "@/server/workspace/alerts";

export async function GET(request: Request) {
  await connection();
  const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
  try {
    const user = await getCurrentUser();
    if (!user) throw new AuthError(401);
    if (new URL(request.url).searchParams.get("account") !== user.id) throw new AuthError(403);
    const role = new URL(request.url).searchParams.get("role");
    if (role && !workspaceRoles.includes(role as RoleType)) throw new AuthError(403);
    return Response.json(await createAlertService(prisma, async () => user).read(role ? role as RoleType : undefined), { headers });
  } catch (error) {
    return Response.json({ error: "Workspace alerts unavailable." }, { status: error instanceof AuthError ? error.status : 503, headers });
  }
}
