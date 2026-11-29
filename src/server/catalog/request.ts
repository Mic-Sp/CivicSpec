import "server-only";
import { connection } from "next/server";
import { prisma } from "@/lib/prisma";
import { createCatalogService, type CatalogParams } from "./service";

const catalog = createCatalogService(prisma);
export async function readCatalog(params: CatalogParams = {}, limit = 12) {
  await connection();
  return catalog.list(params, limit);
}
export async function readPublicProject(slug: string) {
  await connection();
  return catalog.detail(slug);
}
