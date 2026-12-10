# ShowUp handoff

**Milestone:** Initial scaffold complete. API contract pending joint approval.

## Current state

- `apps/web` serves a React, Vite and Tailwind landing placeholder on `127.0.0.1:5173`. Vite forwards `/api` to the local Worker.
- `apps/server` serves `GET /api/health` on `127.0.0.1:8787`, returning `{"data":{"ok":true}}`. Missing routes return a JSON 404. The environment example reserves server-only LiveKit variables for later use.
- `packages/shared` exports API types and Zod schemas from `@showup/shared` and the health path from `@showup/shared/health`. Both apps resolve the local workspace package.
- Product scope, ownership and development commands are in the [PRD](PRD.md), [contract](CONTRACT.md), [agent instructions](../AGENTS.md) and [README](../README.md). The remaining API routes are draft interfaces. Product features and cloud resources are pending.

## Decisions and changed interfaces

- Use Clerk on the React frontend with Google as the sole sign-in method. Use Clerk's sign-in flow without custom login or registration screens.
- After sign-in, call `GET /api/state` to determine whether onboarding is required. Onboarding collects a language preference, adult confirmation and an optional gym code. Send the Clerk session token as `Authorization: Bearer <token>` on authenticated API requests.
- The existing draft and shared schemas still contain guest authentication. The revised contract and backend handoff will specify the exact onboarding and state response types.
- Keep one SQLite-backed Durable Object, REST polling, and LiveKit Cloud as the planned backend direction. Add TanStack Query in the web app when integrating data. Introduce a separately labeled mock adapter only when the frontend needs it.
- The Worker compatibility date is `2026-12-10`, the UTC setup date. Local development uses fixed loopback ports and a same-origin proxy.

## Verification

| Command or check | Result |
| --- | --- |
| `node -v`, `pnpm -v` | Node `v24.15.0` and pnpm `11.24.0`. |
| `pnpm install`, `pnpm install --frozen-lockfile` | Passed. Initial dependency resolution reported one deprecated Wrangler transitive package, `node-domexception@1.0.0`. |
| `pnpm typecheck` | Passed for web, server and shared. Worker declarations generated locally. |
| `pnpm --filter @showup/server exec wrangler types --check` | Passed. Worker declarations are current. |
| `pnpm build` | Passed. Vite built the frontend and Wrangler bundled the Worker in dry-run mode. |
| `pnpm dev` and `pnpm dev:server` with `pnpm dev:web` | Both startup modes served the landing HTML and app module. HTTP checks returned 200 and the exact health payload directly on port 8787 and through Vite on port 5173. `GET /api/state` returned the JSON 404 through Vite. |
| Inline Node schema assertions | Passed for the health envelope, activity discriminator, duration, adult confirmation, private feedback input shape and UTC invitations. |
| Local Markdown link check | Passed for the README, agent instructions and all three project docs. |
| Clerk documentation revision | `git diff --check` and the local Markdown link check passed. |

## Pending work by owner

| Owner | First task after joint approval |
| --- | --- |
| Developer 1 | Implement Clerk token verification and authenticated onboarding and state in the SQLite-backed Durable Object once the revised contract is approved. |
| Developer 2 | Integrate Clerk Google sign-in in React and use the approved state contract to prompt for onboarding. |
| Both | Review and approve the draft first. Use the scaffold commit on `main` as the baseline for the backend and frontend branches. |

No local development blocker remains. The authentication contract revision and joint approval are pending. The two-phone product demo belongs to the feature milestone.
