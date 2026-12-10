# ShowUp handoff

The Cloudflare demo uses the language chosen at sign-up. The Worker prioritizes a shared preferred language and can pair different language preferences once both searches have waited 20 seconds. Different workout lengths use the shorter choice. The match card shows the companion's preference when there is no known shared language. See the [API contract](CONTRACT.md) and [backend handoff](BACKEND-HANDOFF.md).

## Running locally

- Run `pnpm dev`. Copy [the frontend example](../apps/web/.env.example) to `apps/web/.env.local` and set its Clerk publishable key. Configure [the Worker variables](BACKEND-HANDOFF.md#worker-configuration) for the same Clerk instance, gym codes, and LiveKit Cloud sandbox. Enable Google as the only Clerk sign-in method and authorize `http://127.0.0.1:5173`.
- Scan a configured gym QR or open its `/join/:gymCode` path. The path survives sign-in. Joining or switching a gym and checking in are separate confirmations.
- The Worker controls search leases, match acceptance, workout deadlines, companion identities, plans and safety actions. Open audio explicitly after both people accept. The client starts muted and stops local audio immediately on leave. Feedback choices go only to the Worker.
- The frontend fixtures and simulation controls have been removed. The [design notes](../DESIGN.md) and [welcome artwork](../apps/web/src/assets/golden-gym-motion.png) describe the frontend presentation.

## Verification

| Command | Integrated result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed. |
| `pnpm typecheck` | Passed for shared, server and web. |
| `pnpm --filter @showup/server exec wrangler types --check` | Passed. |
| `pnpm build` | Passed for the web build and Wrangler dry run. |
| `pnpm deploy:demo --dry-run` | Passed with the Vite assets and Hono Worker bundled for the demo. |
| `pnpm -r run test` | Passed all 56 tests on the deployed matchmaking revision, including a signed Worker scenario that automatically pairs different language preferences and verifies the shorter workout timer. |
| SQLite migration smoke | An existing search and workout survived the schema upgrade and repeated initialization. |
| Chromium and the local Worker | Two browser sessions exercised QR enrollment, visit management, matching and mode consent, muted audio and reconnect, failed-leave recovery, in-person sessions, mutual feedback, invitation acceptance and start, reporting, and persistent blocks. The Worker and SQLite were real. Clerk credentials and LiveKit media were supplied by test fixtures. |
| Hono CLI `routes`, `request /api/health`, `snapshot --status-only` and `batch --compact` | Discovered 25 routes and passed 27 credential-free HTTP expectations on `workerd`, including the removed guest route. |
| `pnpm exec wrangler dev --local` and HTTP smoke against an isolated Worker | Health returned `200`. Private state returned `401` and `Cache-Control: no-store`. |
| `git diff --check` and local Markdown links | Passed. |

The [authenticated Worker scenario](../apps/server/test/m2.test.mjs) uses signed Clerk fixtures and mocked Clerk and LiveKit HTTP. It runs the production Hono Worker, SQLite Durable Object and LiveKit signing code. The [alarm test](../apps/server/test/session-alarm.test.mjs) accelerates the stored deadline in an isolated test fixture and observes cleanup with no client request, then retries a provider failure after a Worker restart.

## Next action

`pnpm deploy:demo` published commit `4442db0` as version `b1781cb7-6f78-4b81-b233-901ba4f5c69c` on the [Cloudflare demo origin](https://showup-server.demostore.workers.dev). Remote checks passed for the home page, QR deep link, the exact JavaScript bundle with automatic search widening, API health (`200`), and signed-out state (`401` with `Cache-Control: no-store`). The build used the same Clerk publishable key as the previous demo. Separate buddy and invitation changes were outside this release.

The next release ranks language preferences on each search with no language timer. A second eligible search can receive a match immediately. `pnpm typecheck`, all 56 tests in `pnpm -r run test`, and `pnpm deploy:demo --dry-run` passed with the matchmaking changes isolated from other work. This change has yet to be deployed.

The [live acceptance checks](BACKEND-HANDOFF.md#live-acceptance) on two signed-in phones are pending. After deploying the ranking change, search from two accounts with different preferred languages and durations and enable remote matches on both if they do not share an active gym visit. Verify that the second search receives a match immediately and that both phones show the shorter duration and the other person's preferred language before acceptance.
