# ShowUp backend handoff

The Milestone 1 contract is jointly approved and implemented. Local Worker verification passed using Clerk API fixtures. The live Clerk and Google smoke test is pending. The [M1.2 frontend integration proposal](#m12-frontend-integration-proposal) is awaiting approval from both developers.

## Frontend integration

- Set `VITE_CLERK_PUBLISHABLE_KEY` in `apps/web/.env.local` to the publishable key for the same Clerk instance as the Worker. Developer 2 can follow the Clerk React quickstart for `@clerk/react` and `ClerkProvider`. [Clerk setup guide](https://clerk.com/SKILL.md) · [React quickstart](https://clerk.com/docs/react/getting-started/quickstart)
- In the Clerk Dashboard for that instance, enable Google as the sole sign-in and sign-up method. Disable password, email or SMS codes, and any other providers. Keep the Worker secret key server-side. [Clerk Google setup](https://clerk.com/docs/guides/configure/auth-strategies/social-connections/google) · [Sign-in options](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options)
- After Clerk sign-in, use `useAuth().getToken()` without a template to get the current session token for each authenticated request. Wait for Clerk to load and for a token to be available before calling the API. Pass `Authorization: Bearer <token>` on both state and onboarding. Keep the token out of application logs, persistent app storage and request bodies. [Clerk authenticated requests](https://clerk.com/docs/guides/development/making-requests)
- Use relative `/api` URLs with the Vite proxy. The expected local browser origin is `http://127.0.0.1:5173`. Include that exact origin in the Worker's configured authorized parties when using the local frontend.

## M1.2 frontend integration proposal

**Status: proposed for Developer 1 and Developer 2 review.** The live API still follows the [approved M1 contract](CONTRACT.md). After joint approval, update the contract and shared TypeScript schemas together, then implement and verify these routes.

### Proposed API

All five additions require a Clerk session token in `Authorization: Bearer <token>`. Requests use strict JSON objects. `gymCode` is trimmed, must be nonempty when supplied, and is case-sensitive. IDs and version strings are opaque. Responses use the existing success and error envelopes. The server derives the acting user from Clerk and resolves gym membership targets from codes.

| Method and path | Request body | HTTP 200 response |
| --- | --- | --- |
| `POST /api/gyms/resolve` | `{ gymCode: string }` | `{ data: { gymId: string } }` |
| `POST /api/gyms/join` | `{ gymCode: string, switchFromGymId?: string }` | `{ data: State }` |
| `POST /api/gym-visits/check-in` | `{ checkInVersion: string, gymCode?: string }` | `{ data: State }` |
| `POST /api/gym-visits/checkout` | `{ visitId: string }` | `{ data: State }` |
| `POST /api/gym-visits/extend` | `{ visitId: string, visitVersion: string }` | `{ data: State }` |

`GET /api/state` and `POST /api/onboarding` keep their existing methods and bodies. Their `State` responses, and the new mutations that return `State`, add these required fields:

```ts
type GymVisit = {
  id: string;
  gymId: string;
  checkedInAt: string;
  expiresAt: string;
  version: string;
};

type GymStateFields = {
  gymVisit: GymVisit | null;
  gymCheckInVersion: string | null;
};
```

- `gymVisit` is the current active visit. It is null at and after expiry, after checkout, after switching gyms and before onboarding. `gymCheckInVersion` is an opaque, server-generated precondition available only to onboarded members without an active visit. Send its value as `checkInVersion`. It stays stable across reads and is rotated on check-in and membership changes so a delayed request cannot create a second visit or check in to a changed membership.
- Resolve is read-only and is available before onboarding. Returning users join through `/api/gyms/join`. Joining the current gym returns current state and preserves any active visit. A switch requires the current `profile.gymId` as `switchFromGymId`, sent only after the user confirms. The server compares it with the saved membership and applies the change and visit invalidation atomically. If the saved membership differs from the supplied gym ID at the time of the write, the switch requires fresh confirmation. Onboarding continues to accept an optional `gymCode` and preserves an existing profile on repeat submissions.
- Check-in is explicit and requires gym membership. When `gymCode` is supplied, its resolved gym must match that membership. Without a code, check-in uses the saved membership. Repeated check-in for the current gym returns the existing active visit with its original expiry. If that visit has since ended, retrying with a consumed version returns a conflict. The server sets `checkedInAt` and `expiresAt` in UTC. The proposed `GYM_VISIT_DURATION_MINUTES` setting defaults to 90 minutes. Expiry is evaluated on request, and the store keeps at most the current visit per user.
- Checkout for the active `visitId` ends it. Repeated checkout, checkout of an expired visit and checkout of an older visit return current state without altering a newer visit. Extend requires the current active visit ID and version. It adds 30 minutes to the stored expiry and changes the visit version so replaying the same request cannot add another 30 minutes. An expired or replaced visit cannot be extended. Mutations use the caller's persisted profile and visit. Client timestamps are rejected.
- A Clerk session authenticates the caller. A gym membership persists until explicitly switched. A gym visit is temporary, self-reported presence. QR scanning, resolution, membership and visits leave workout activity idle and confer no matchmaking consent. When active workout sessions are implemented, reject conflicting gym membership changes while one is active.

Failures use `{ error: { code: string, message: string } }`. Existing auth, configuration and server error behavior carries over.

| Status and code | When to expect it |
| --- | --- |
| `400 INVALID_INPUT` | Malformed JSON, missing required fields, unknown fields or wrong types. |
| `400 INVALID_GYM_CODE` | A supplied code does not resolve. Saved membership and visits are preserved. |
| `401 UNAUTHORIZED` | Missing, invalid, expired or pending Clerk session. |
| `409 ONBOARDING_REQUIRED` | A gym join or visit mutation requires a completed profile. |
| `409 GYM_SWITCH_CONFIRMATION_REQUIRED` | Switching needs confirmation bound to the current membership. Refresh state before prompting again. |
| `409 GYM_MEMBERSHIP_REQUIRED` | Check-in requires membership in the requested gym, or any gym when no code is supplied. |
| `409 STALE_GYM_VISIT` | The check-in version was consumed or changed, or extension no longer targets the active visit and version. Refresh state. |
| `503 SERVICE_UNAVAILABLE` | Required server configuration is unavailable, or onboarding could not load the Clerk profile. |
| `500 INTERNAL_ERROR` | Unexpected Worker error. |

### QR and visit UI

1. Scanning opens `/join/:gymCode`. Preserve the encoded path through Clerk's Google sign-in using an internal return path. After Clerk finishes loading and supplies a token, load state and resolve the code. Show a loading state while these requests are pending. A bad code offers a way home or onboarding without a gym and leaves existing data intact.
2. For a new user, carry the code into onboarding and submit it as `gymCode` if they choose to join. For a returning user without a gym, show **Join gym**, then call join after confirmation. For a user in another gym, show **Switch gym**, explain that switching ends the old visit, then send `switchFromGymId` after confirmation. Cancel leaves both membership and the visit intact.
3. For a user who already belongs to the resolved gym, route to home with a check-in prompt if they have no active visit. After a new join or switch, use the returned state for the same decision. Make check-in a separate confirmation. An active visit shows its expiry and checkout and extension actions. Rescanning leaves the active visit's expiry intact.
4. Restore the UI from `GET /api/state` after reload or auth return, and use the state returned by each successful mutation. Use `serverTime` and `expiresAt` for the countdown. At expiry, mark the visit inactive and refresh state before enabling check-in again. While an action is pending, disable duplicate submits. On stale state, refresh and ask for a fresh confirmation if the action still applies. After a network failure, fetch state or retry using the original preconditions. On `401`, restart sign-in and preserve the QR path.

### Development testing after implementation

- Proposed local codes are `SHOWUP-DEV-A` and `SHOWUP-DEV-B`, configured as `PILOT_GYM_CODE` and `SECOND_GYM_CODE` in `apps/server/.dev.vars`. They are example values for local Worker testing. The existing pilot gym keeps its ID. Each configured code must be unique. Use `/join/SHOWUP-DEV-A` and `/join/SHOWUP-DEV-B` with the Vite proxy and a configured Clerk Google test instance.
- With a new Google test user, follow the QR through sign-in and onboarding, verify membership with `gymVisit: null`, then check in explicitly. Refresh and rescan to confirm the visit and expiry stay the same. Extend, check out, and sign out and back in to verify membership persists. With a returning user who skipped the gym, join directly and verify their ShowUp profile ID stays the same. Try an unknown code, cancel a switch, then confirm a switch and verify old presence is cleared. Use a shorter local `GYM_VISIT_DURATION_MINUTES` value to exercise expiry.
- Backend acceptance also covers unauthenticated calls, concurrent joins and check-ins, repeated checkout, replayed extension, delayed requests against a newer visit, onboarding regression and Worker restart persistence. The current tests cover M1 only. M1.2 and the live Clerk QR flow still require verification after implementation.

## Worker configuration

Copy [the example](../apps/server/.dev.vars.example) to `apps/server/.dev.vars` and fill in the values for the development instance. Run `pnpm dev:server` from the repository root. For a deployed Worker, set the secret key and any pilot gym code as Worker secrets and configure the other values as Worker environment variables. [Worker environment variables and secrets](https://developers.cloudflare.com/workers/local-development/environment-variables/)

| Variable | Value |
| --- | --- |
| `CLERK_SECRET_KEY` | Server-side key from Clerk Dashboard. |
| `CLERK_PUBLISHABLE_KEY` | Publishable key for the same instance as the secret and the frontend. |
| `CLERK_ISSUER` | Exact Clerk Frontend API URL for the instance, such as `https://your-site.clerk.accounts.dev`, without a trailing slash. |
| `CLERK_AUTHORIZED_PARTIES` | Comma-separated browser origins with scheme and port where applicable. Only tokens issued for one of these origins are accepted. |
| `PILOT_GYM_CODE` | Optional server-side code for one pilot gym. Leaving it empty disables this code. Changing it takes effect when the Durable Object starts with the new configuration. Existing memberships retain their gym ID. |

## API contract

| Method and path | Request | HTTP 200 response |
| --- | --- | --- |
| `GET /api/health` | Public, no body | `{ "data": { "ok": true } }` |
| `GET /api/state` | Bearer token, no body | `{ data: State }` |
| `POST /api/onboarding` | Bearer token, JSON body `OnboardingInput` | `{ data: State }` |

```ts
type OnboardingInput = {
  language: string;
  isAdult: true;
  gymCode?: string;
};

type Profile = {
  id: string;
  displayName: string;
  imageUrl: string | null;
  language: string;
  gymId: string | null;
};

type State = {
  serverTime: string;
} & (
  | { onboardingRequired: true; profile: null; activity: { status: "idle" } }
  | { onboardingRequired: false; profile: Profile; activity: Activity }
);
```

- The onboarding body accepts only the listed fields. `language` and `gymCode` are trimmed and must be nonempty when supplied. Gym codes are matched exactly after trimming. `serverTime` is an ISO 8601 UTC timestamp ending in `Z`.
- `id` is the opaque ShowUp user ID. The Worker takes the display name and image from Clerk. A missing name uses `ShowUp member`, and a missing profile photo uses `null`. Omitting the gym code stores `gymId: null`.
- `Activity` retains the [existing draft union](CONTRACT.md#request-and-response-types). In Milestone 1, every successful response has `activity: { status: "idle" }`.
- For a first-time user, `GET /api/state` returns `onboardingRequired: true` until `POST /api/onboarding` succeeds. Successful onboarding returns `onboardingRequired: false` with the saved profile. Returning users get the same state from `GET /api/state` and skip onboarding. A repeat submission with a valid body returns the saved profile and preserves the original choices.
- Failures use `{ error: { code: string, message: string } }`. `401 UNAUTHORIZED` covers missing, malformed, invalid or expired credentials, invalid issuer or authorized party, and a Clerk session pending completion. `400 INVALID_INPUT` covers malformed JSON and invalid fields. A new user who supplies an unknown gym code gets `400 INVALID_GYM_CODE` and can retry with a valid code or omit it. Missing Worker auth configuration or a failed Clerk profile lookup returns `503 SERVICE_UNAVAILABLE`. Unexpected Worker errors return `500 INTERNAL_ERROR`.
- Responses omit Clerk user and session identifiers, authentication tokens, email addresses, adult confirmation and gym codes.

## Implementation and verification

The reusable Hono middleware uses `@clerk/backend@3.36.0` to verify the Clerk session JWT signature, expiration, issuer and authorized party. The SQLite-backed Durable Object initializes the users and gyms tables and creates profiles atomically. A Clerk user ID maps to one opaque ShowUp ID.

- `pnpm -r run test` passed all 18 checks on local `workerd` via Wrangler. The suite uses the actual Clerk backend SDK and signed fixture tokens with mocked Clerk JWKS and user responses. It verifies auth failures, profile privacy, onboarding and retries, invalid gym codes, concurrent submissions and persistence across a Worker restart.
- The live Clerk smoke test needs a configured development instance and a Google sign-in from an authorized browser origin. After signing in as a new test user, confirm that state requires onboarding. Submit onboarding and verify the name, photo and saved preferences. Sign out and return with Google, then confirm that state returns the same ShowUp ID and skips onboarding. Confirm an expired token gets HTTP 401. Signed JWTs are checked locally with Clerk keys and remain subject to their expiry after session revocation. [Clerk session security](https://clerk.com/articles/how-to-secure-monitor-and-revoke-user-sessions-with-clerk)
- The separate LiveKit probe bundled and ran `livekit-server-sdk@2.20.2` on local `workerd` with Wrangler `4.171.1` and compatibility date `2026-12-10`, without `nodejs_compat`. It signed and verified a 60-second fixture token scoped to one room with microphone-only publishing. LiveKit Cloud and WebRTC remain unverified. [LiveKit SDK reference](https://docs.livekit.io/reference/server-sdk-js/classes/AccessToken.html)

## Milestone 1.1 Hono and agent tooling

The Worker was upgraded from Hono `4.13.24` to stable `5.0.0`. The existing ESM package, TypeScript bundler resolution and Node `24.15.0` meet the v5 requirements. The Worker uses Hono's core and factory exports. The dependency change required zero application source or Wrangler configuration edits. Release `5.0.1` was inside the pnpm minimum release age window during verification. [Hono v5 release](https://github.com/honojs/hono/releases/tag/v5.0.0) · [Migration guide](https://hono.dev/docs/guides/migrating-to-v5)

`@hono/cli@1.0.0` is pinned as a server dev dependency. Its internal dependency resolves to Hono `4.13.24`, and the Worker resolves to `5.0.0`. The official Hono skill is installed at repository level for Codex. The server's agent guide was generated with `pnpm exec hono agent-init --no-install` after installing the pinned CLI and adapted for this Worker. [Server agent guide](../apps/server/AGENTS.md) · [Installed Hono skill](../.agents/skills/hono/SKILL.md) · [Official Hono Skills](https://github.com/honojs/skills)

Run the CLI from `apps/server`.

```sh
pnpm exec hono --help
pnpm exec hono routes
pnpm exec hono request /api/health --runtime workerd
pnpm exec hono batch --runtime workerd - <<'JSONL'
{"path":"/api/health","expect":{"status":200,"body":{"data":{"ok":true}}}}
{"path":"/api/state","expect":{"status":401,"body":{"error":{"code":"UNAUTHORIZED"}}}}
{"method":"POST","path":"/api/onboarding","body":{"language":"en","isAdult":true},"expect":{"status":401,"body":{"error":{"code":"UNAUTHORIZED"}}}}
{"method":"POST","path":"/api/guest","expect":{"status":404,"body":{"error":{"code":"NOT_FOUND"}}}}
JSONL
```

`routes` discovers the three current API routes. The health request returned 200, and the batch passed all four expectations. For a quick status capture, `pnpm exec hono snapshot --status-only --runtime workerd` prints JSONL. It leaves POST expectations for the caller to supply. All four snapshot lines passed replay after adding the onboarding 401 expectation. Use credential-free CLI checks and keep real user data and credentials out of snapshots. Node-mode request and snapshot commands on this Worker fail to resolve `cloudflare:workers`. [Hono CLI guide](https://hono.dev/docs/agents/cli)

The 18 backend tests, workspace type checks and builds passed on both Hono versions. The upgraded configuration also passed the frozen-lockfile install and Wrangler type declaration check. Continue using `pnpm --filter @showup/server test` from the root for Clerk authentication, onboarding and SQLite persistence on `workerd`. Those tests use signed fixtures and mocked upstream Clerk responses. Live Google sign-in still needs the configured Clerk development instance.
