# Shared authenticated workspace

`/app/layout.tsx` resolves authentication for every app route. The `(workspace)`
route group template reloads the role-aware shell on each navigation and sends accounts without assigned roles
to `/app/onboarding`. Dashboard/account pages also resolve their own authenticated
state on each request, since shared layouts can survive client navigation. Place
future workspace pages in this protected route group and enforce authorization
again in every data query and mutation.

`preferences.ts` reads only basic authenticated identity plus the account's own
UserPreference.theme/activeRole. It never queries confidential eligibility,
referrals, organizations, discovery records, repositories, or project tables.
Dashboard cards describe upcoming capabilities without inventing live task counts.
Unavailable navigation entries are labelled Coming soon and have no links.

UserPreference.activeRole is a view preference. Reads fall back to an actually
assigned role when a preference is missing or stale. Writes lock and reread User
and current roles, rejecting suspension, unauthenticated access, and unassigned
role values. Only UserPreference is updated; existing RBAC/resource guards remain
authoritative for permissions. The role switcher updates navigation and dashboard
only after server confirmation. Changing role does not create UserRole records.

POST `/api/workspace/preferences` accepts exactly one of:

```json
{ "expectedUserId": "current-account-id", "theme": "light" }
```

```json
{ "expectedUserId": "current-account-id", "activeRole": "REVIEWER" }
```

Theme values are light/dark/system. expectedUserId must match the session actor;
it prevents delayed/cross-tab requests from writing after an account switch and
never determines authentication. Unknown fields are rejected. The endpoint
requires the configured APP_URL origin, JSON content type, a body of at most
1024 bytes, and a valid database session. Mutations are limited to 120 requests
per account per ten-minute window, using the existing shared HMAC-keyed throttle.
Responses include only theme, effective activeRole, and authorizedRoles; errors
are generic and responses use Cache-Control: no-store.

The root layout reads an authenticated account's theme before rendering HTML.
Its head script resolves the active scheme before the body appears. New accounts
and existing `SYSTEM` records follow the device live until the user chooses
Light or Dark. Signed-in choices are saved to the account. Visitors keep their
own local choice, including on a browser shared with a signed-in account.

Theme changes apply locally immediately, then save through the preference
endpoint without navigation, route refresh, cookie changes, or form resets.
Writes are serialized so rapid changes persist in order. A failed final save
restores the last confirmed appearance and announces the failure. Account changes
cancel queued work; every mutation also checks its expected actor server-side.
The semantic CSS tokens also follow the OS when scripts are unavailable and the
server has rendered an unset preference.

The shell uses a 240px desktop sidebar at 1200px+, a native collapsible navigation
menu below that, and a single column on phones. All new controls have 44px targets,
visible token-based focus, and semantic Light/Dark colors. Account settings display
basic identity, assigned roles, theme controls, and session termination.

Verification:

```sh
npm test
npm run test:auth:db
npm run build
npm run test:auth:browser
```

The database suite checks role forgery/revocation, actor binding, suspension,
privacy DTOs, and theme/role updates preserving each other. Browser checks exercise
seeded single/multi-role users, roleless routing, saved themes before body insertion,
draft/focus/URL/session retention, failed-save recovery, desktop/mobile layouts,
Light/Dark axe scans, and authenticated public entry. Browser fixtures restore the
seed accounts' original preferences and clean up their own temporary records.

## Actionable alerts

`alerts.ts` derives non-dismissible tasks from current workflow state in a
repeatable-read transaction. It rereads the account's roles and suspension state.
Owners receive acknowledged clarification requests they own directly or through organization membership (title and a
short preview of owner-facing reviewer feedback) and their membership-scoped
NEEDS_INFO eligibility tasks. Internal eligibility notes are excluded. Staff
receive generic request/attestation notices without titles, identities, source
text, priority eligibility, or referral data. Reviewers receive unclaimed items
or their own assignments; admins can open all authorized intake items. Self
reviews and self-verification tasks are excluded.

The uncached dynamic workspace template receives this explicit alert DTO at render time. The dashboard consumes the same live role-scoped data for its next action. GET
`/api/workspace/alerts?account=<current-account-id>&role=<active-role>` reauthenticates, binds the
expected account, validates the requested role against current grants, and returns private/no-store responses. The shell refreshes
on route changes, tab return, and every 30 seconds while visible. Workflow
writes also revalidate the workspace layout. Failed refreshes retain existing
tasks and show a retry status; authorization failures clear them. Displayed
lists are bounded to 20 items per category, with exact total counts and links
to the authoritative owner/review lists. Three items are expanded initially;
the rest use a keyboard-accessible disclosure. A filtered review queue link
opens the exact unclaimed item, including items beyond the first queue page.

Alerts include only the selected workspace role, including for multi-role accounts. Responses carry the effective role so delayed requests cannot replace the current role’s tasks. Active specification reviews remain actionable without requiring an AI escalation flag. The dynamic template prevents a preserved layout from retaining an old sign-in or navigation snapshot.
