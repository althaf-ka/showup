# ShowUp

**Meet. Move. Repeat.**

ShowUp helps adults who go to the gym alone find company for light cardio. The current milestone includes the web scaffold, public health endpoint and authenticated onboarding API.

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

The Worker uses Clerk for authenticated state and onboarding. The React integration will use Clerk's Google sign-in flow and send a session token as `Authorization: Bearer <token>`. See the [backend handoff](docs/BACKEND-HANDOFF.md) for the Clerk setup and API contract.

## Environment

The public health check and fixture tests run without real credentials. For authenticated development, copy [the server environment example](apps/server/.dev.vars.example) to `apps/server/.dev.vars` and set the [Worker configuration](docs/BACKEND-HANDOFF.md#worker-configuration) for your Clerk development instance. Keep secret keys on the server and out of version control. The LiveKit values in the example are reserved for the audio milestone.

## Ownership

| Location | Owner and scope |
| --- | --- |
| `apps/server` | Developer 1 owns the Hono Worker, including authentication, onboarding persistence and backend tests. |
| `apps/web` | Developer 2 owns the React, Vite and Tailwind app. Mobile UI, TanStack Query integration, audio client and UI tests follow in later milestones. |
| `packages/shared`, `docs`, root tooling | Both developers own API types and Zod schemas, product scope, integration and demo. |

Read the [PRD](docs/PRD.md) for product scope, the [API contract](docs/CONTRACT.md) for the shared interface, and the [handoff](docs/HANDOFF.md) for verified progress and next steps. Approve contract changes together before implementing them.
