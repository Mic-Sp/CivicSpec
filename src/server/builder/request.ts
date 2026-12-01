import "server-only";

import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { createAuthGuards } from "@/server/auth/guards";
import { createClaimService } from "@/server/routing/claims";
import { createBuilderService, localBuilderSandboxEnabled } from "./service";

export const localBuilderSandbox = localBuilderSandboxEnabled(env.APP_URL, env.NODE_ENV, env.CIVICSPEC_LOCAL_BUILDER_SANDBOX === "1");
const resolveBuilderUser = cache(getCurrentUser);
const { requireAuthentication } = createAuthGuards({ resolveUser: resolveBuilderUser, redirect });
export const builderService = createBuilderService(prisma, resolveBuilderUser, localBuilderSandbox);
export const builderClaims = createClaimService(prisma, resolveBuilderUser, { allowLocalSandbox: localBuilderSandbox });

export async function requireBuilderPage(returnTo: string) {
  const user = await requireAuthentication({ kind: "page", returnTo });
  if (!user.roles.includes("DEVELOPER")) notFound();
  return user;
}
