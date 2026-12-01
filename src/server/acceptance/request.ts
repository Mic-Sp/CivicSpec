import "server-only";

import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { builderDelivery } from "@/server/github/delivery-request";
import { createAcceptanceService } from "./service";

export const deliveryAcceptance = createAcceptanceService(prisma, getCurrentUser, builderDelivery);
