# Anonymous public catalog (Step 5C)

`/`, `/projects`, and `/projects/:opaqueSlug` use the same public catalog service.
Its only database entry point is `AnonymousProjectProfile`. Explicit related
Project fields are limited to the opaque slug, allowlisted SPDX license, fixed
defect-window flag, and a template availability boolean. Template names, versions,
language/framework text, and repository paths are deliberately excluded because
they have not passed the anonymous content review. Technology and skills come
from the reviewed anonymous profile. Raw requirements, discovery, submissions,
stakeholders, repository references, and confidential routing records are never
queried by this service, nor spread into page props or metadata.

Only PUBLISHED projects with human anonymization evidence, publication timestamps,
and an elapsed `catalogAvailableAt` are discoverable. This server-only field
materializes the general-release boundary at publication; a PostgreSQL trigger
synchronizes it when an authorized routing policy changes or is removed. Missing
release evidence fails closed. Neither the boundary nor other routing data is
serialized. Early restricted discovery and all claiming/readiness interactions
remain Step 6. Visitors and signed-in participants receive identical catalog data.
Closed and draft states return the same neutral 404 as absent slugs.

The migration backfills existing published/reviewed release boundaries. The only
content backfill is explicitly authored synthetic CS-001 metadata; no private
Project or Specification strings are copied into anonymous fields. The seed now
creates this safe metadata for fresh databases as well.

Filtering is bounded, parameterized, case-insensitive text matching against the
anonymous projection (keyword, technical stack, category, complexity). Pagination
reads at most thirteen rows and emits at most twelve; no private aggregate counts
or hidden-result facet lists are queried. GET forms work without JavaScript.
Dynamic server reads avoid shared response/data caches; links disable speculative
prefetch. Anonymous wording renders as escaped plain text, never markup. Publication
is the identity-validation boundary; no public request loads stakeholder identities
to re-run the private matching validator.

Tests inspect query SQL and DTO allowlists, SSR HTML and React server responses,
unassigned-builder views, hidden states, routing boundary changes, filtering,
JavaScript-free navigation, keyboard focus, minimum control size, 320px reflow,
and Light/Dark axe scans.
