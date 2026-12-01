import "server-only";

import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { localBuilderSandbox } from "@/server/builder/request";
import { createMockDeliveryAdapter } from "./delivery-adapter";
import { createDeliveryService } from "./delivery";
import { createLiveDeliveryAdapter } from "./live-delivery";

const synthetic = createMockDeliveryAdapter();
const github = env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_WEBHOOK_SECRET && env.GITHUB_DELIVERY_CHECK_APP_ID
  ? createLiveDeliveryAdapter({
    appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY,
    checkAppId: env.GITHUB_DELIVERY_CHECK_APP_ID, organization: env.GITHUB_ORG,
  })
  : null;

export const builderDelivery = createDeliveryService(prisma, getCurrentUser, {
  adapterFor(context) {
    if (env.GITHUB_GOVERNANCE_MODE !== "FREE_FORK_CI") return null;
    if (context.repository.id.startsWith("synthetic:")) return localBuilderSandbox ? synthetic : null;
    return context.repository.owner.toLowerCase() === env.GITHUB_ORG.toLowerCase() ? github : null;
  },
});
