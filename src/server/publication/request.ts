import "server-only";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/server/auth";
import { createGitHubPublicationVerifier } from "@/server/github/publication-verifier";
import { createPublicationService } from "./service";
export const publicationService = createPublicationService(prisma, getCurrentUser, {
  governanceMode: env.GITHUB_GOVERNANCE_MODE, githubOrganization: env.GITHUB_ORG,
  verifier: createGitHubPublicationVerifier({ token: env.GITHUB_REPOSITORY_READ_TOKEN, organization: env.GITHUB_ORG,
    maintainers: env.GITHUB_REVIEW_MAINTAINERS?.split(",").map(value => value.trim()).filter(Boolean) ?? [] }),
});
