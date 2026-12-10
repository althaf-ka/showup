# ShowUp handoff

Backend Milestones 1 and 1.1 are implemented and verified locally. The [M1.2 QR entry and gym visit proposal](BACKEND-HANDOFF.md#m12-frontend-integration-proposal) is awaiting API approval from both developers. The Clerk Google sign-in smoke test is pending.

## Current state

- The Worker serves public `GET /api/health`, authenticated `GET /api/state` and authenticated `POST /api/onboarding`. The backend uses Clerk session Bearer tokens, validates the signature, expiration, issuer and authorized party, and resolves identity from the session.
- Onboarding saves the Clerk name and image, language, adult confirmation and optional gym membership in one SQLite-backed Durable Object. The Clerk user ID is unique and maps to an opaque ShowUp ID. Repeated onboarding returns the original profile.
- The [API contract](CONTRACT.md) and [shared schemas](../packages/shared/src/contract.ts) reflect the jointly approved Milestone 1 interface. The [backend handoff](BACKEND-HANDOFF.md) documents configuration, request and response shapes, frontend behavior and live verification.
- The web scaffold uses the existing Vite API proxy. Frontend Clerk integration belongs to Developer 2.
- An isolated LiveKit probe verified room-token signing and verification in local `workerd`, using fixture credentials. See the [backend handoff](BACKEND-HANDOFF.md#implementation-and-verification) for the runtime versions and scope.
- The backend runs Hono `5.0.0`. The server workspace has `@hono/cli@1.0.0`, and Codex has the official repository-level Hono skill. The [server agent guide](../apps/server/AGENTS.md) and [backend handoff](BACKEND-HANDOFF.md#milestone-11-hono-and-agent-tooling) document the CLI workflow.

## Verification

| Check | Result |
| --- | --- |
| `pnpm install` and `pnpm install --frozen-lockfile` | Passed. Dependency resolution reported the existing transitive deprecation for `node-domexception@1.0.0`. |
| `pnpm typecheck` | Passed for shared, server and web. |
| `pnpm --filter @showup/server exec wrangler types --check` | Passed. |
| `pnpm -r run test` | Passed all 18 existing M1 checks on Hono `5.0.0` during the M1.2 proposal review. Wrangler runs the real Worker and the Clerk SDK on local `workerd` against mocked Clerk HTTP responses and signed fixture sessions. |
| `pnpm build` | Passed for the web app and the Worker dry run. |
| Hono CLI `routes`, `snapshot` and `batch` | M1 route discovery, status snapshot and all four baseline batch expectations passed during the M1.2 proposal review. Request execution uses `--runtime workerd` for this Worker's Durable Object import. |
| `pnpm dev` | Passed the same HTTP checks directly on port 8787 and through the Vite proxy on port 5173. Health returned 200, unauthenticated state and onboarding returned 401, and the former guest route returned 404. |
| `pnpm run lint` | The repository has no lint script. |
| `git diff --check` and local Markdown links | Passed. |

## Next action

Both developers will review the [proposed M1.2 requests, responses and QR flow](BACKEND-HANDOFF.md#m12-frontend-integration-proposal). Joint approval is needed before changing the API contract, shared schemas or Worker. Developer 2 can integrate the existing Clerk flow using [the frontend handoff](BACKEND-HANDOFF.md#frontend-integration). Both developers need a configured Clerk development instance with Google as the sole sign-in method to run [the live smoke test](BACKEND-HANDOFF.md#implementation-and-verification).
