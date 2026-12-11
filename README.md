# ShowUp

**Meet. Move. Repeat.**

ShowUp helps adults who go to the gym alone find company for light cardio. The core app includes Clerk onboarding, gym QR entry and visits, workout matching, audio sessions, safety actions, and plans with buddies.

## Why ShowUp

Cardio alone can feel repetitive, and starting a conversation with a stranger at the gym can feel awkward — so people often don't, even when they'd enjoy the company. Finding someone compatible and lining up a next session adds more friction.

Our take: the barrier usually isn't a lack of people nearby, it's the absence of a low-pressure reason to talk. ShowUp gives strangers a short, structured workout (10–20 minutes of light cardio, audio-first and opt-in) and a mutual-consent way to become regular buddies. That small bit of structure turns an awkward cold start into something repeatable — the hypothesis being that more enjoyable workouts are easier to come back to.

## Local development

Use Node.js 24 LTS and pnpm 11.24.0. From the workspace root, run:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the web app at `http://127.0.0.1:5173`. The Worker listens at `http://127.0.0.1:8787`. Vite forwards `/api` requests to the local Worker during development.

To start each app separately, run `pnpm dev:web` and `pnpm dev:server` in separate terminals. With both running, check:

```sh
curl --fail --silent --show-error http://127.0.0.1:8787/api/health
curl --fail --silent --show-error http://127.0.0.1:5173/api/health
```

Both should return `{"data":{"ok":true}}`.

```sh
pnpm typecheck
pnpm -r run test
pnpm build
```

Type checking generates the Worker declarations locally. The build bundles the web app and performs a Worker dry run. Both apps write local output under their own `dist/` directories.

## Authentication

The React app uses Clerk’s Google sign-in flow. Authenticated API requests send the current session token in the `Authorization` header. See the [backend handoff](docs/BACKEND-HANDOFF.md) for the Clerk setup and API contract.

## Environment

The public health check and fixture tests run without real credentials. For authenticated development:

- Copy [the frontend environment example](apps/web/.env.example) to `apps/web/.env.local` and set the Clerk publishable key.
- Copy [the server environment example](apps/server/.dev.vars.example) to `apps/server/.dev.vars` and configure the same Clerk instance, your gym codes, and a LiveKit Cloud sandbox. Keep secret keys in the server configuration. [Worker configuration](docs/BACKEND-HANDOFF.md#worker-configuration)
- Sign in with Google at the local web origin. Open `/join/:gymCode` with a configured code to join a gym. Joining and checking in are separate actions.

## Ownership

| Location | Owner and scope |
| --- | --- |
| `apps/server` | Developer 1 owns the Hono Worker, including authentication, workout and gym state, and backend tests. |
| `apps/web` | Developer 2 owns the React app, Clerk integration, and LiveKit browser client. |
| `packages/shared`, `docs`, root tooling | Both developers own API types and Zod schemas, product scope, integration and demo. |

Read the [PRD](docs/PRD.md) for product scope, the [API contract](docs/CONTRACT.md) for the shared interface, and the [handoff](docs/HANDOFF.md) for verified progress and next steps. Approve contract changes together before implementing them.
