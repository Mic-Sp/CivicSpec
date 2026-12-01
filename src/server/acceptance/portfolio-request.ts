import "server-only";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { createPortfolioService } from "./portfolio";

export const portfolio = createPortfolioService(prisma, getCurrentUser);
