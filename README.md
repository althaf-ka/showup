# ShowUp

**Meet. Move. Repeat.**

ShowUp helps adults who go to the gym alone find company for light cardio. This scaffold includes a landing placeholder and a working health endpoint.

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
pnpm build
```

Type checking generates the Worker declarations locally. The build bundles the web app and performs a Worker dry run. Both apps write local output under their own `dist/` directories.

## Planned authentication

The React app will use Clerk for Google-only sign-in, with no custom login or registration screens. After sign-in, the app will call `GET /api/state` to check whether onboarding is needed. Onboarding collects a language preference, adult confirmation and an optional gym code. The frontend will send the Clerk session token as `Authorization: Bearer <token>` on authenticated API requests.

## Environment

The current setup runs without environment variables or credentials. At the audio milestone, Developer 1 can copy [the server environment example](apps/server/.dev.vars.example) to `apps/server/.dev.vars` and set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`. Keep those values on the server and out of Vite variables and version control.

## Ownership

| Location | Owner and scope |
| --- | --- |
| `apps/server` | Developer 1 owns the Hono Worker. Persistence, matching, audio tokens, safety and API tests follow in later milestones. |
| `apps/web` | Developer 2 owns the React, Vite and Tailwind app. Mobile UI, TanStack Query integration, audio client and UI tests follow in later milestones. |
| `packages/shared`, `docs`, root tooling | Both developers own API types and Zod schemas, product scope, integration and demo. |

Read the [PRD](docs/PRD.md) for product scope, the [API contract](docs/CONTRACT.md) for the draft interface, and the [handoff](docs/HANDOFF.md) for verified progress and next steps. Approve the contract together before starting features.
