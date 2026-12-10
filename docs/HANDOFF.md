# ShowUp handoff

The Cloudflare demo implements the approved matching fallback. Choose other languages before starting a search. The Worker includes them after 20 seconds, can pair different durations at the shorter length and returns the shared language and duration for both users to review before accepting. See the [API contract](CONTRACT.md) and [backend handoff](BACKEND-HANDOFF.md).

The pending matchmaking update uses the language chosen at sign-up and removes the language controls from workout setup. The Worker can pair different language preferences once both searches have waited 20 seconds and still prioritizes a shared preferred language. The match card shows the companion's preference when there is no known shared language.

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
| `pnpm -r run test` | Passed all 55 tests, including a signed Worker scenario that waits for language fallback, matches two different durations and verifies the shorter workout timer. |
| SQLite migration smoke | An existing search and workout survived the schema upgrade and repeated initialization. |
| Chromium and the local Worker | Two browser sessions exercised QR enrollment, visit management, matching and mode consent, muted audio and reconnect, failed-leave recovery, in-person sessions, mutual feedback, invitation acceptance and start, reporting, and persistent blocks. The Worker and SQLite were real. Clerk credentials and LiveKit media were supplied by test fixtures. |
| Hono CLI `routes`, `request /api/health`, `snapshot --status-only` and `batch --compact` | Discovered 25 routes and passed 27 credential-free HTTP expectations on `workerd`, including the removed guest route. |
| `pnpm exec wrangler dev --local` and HTTP smoke against an isolated Worker | Health returned `200`. Private state returned `401` and `Cache-Control: no-store`. |
| `git diff --check` and local Markdown links | Passed. |

The [authenticated Worker scenario](../apps/server/test/m2.test.mjs) uses signed Clerk fixtures and mocked Clerk and LiveKit HTTP. It runs the production Hono Worker, SQLite Durable Object and LiveKit signing code. The [alarm test](../apps/server/test/session-alarm.test.mjs) accelerates the stored deadline in an isolated test fixture and observes cleanup with no client request, then retries a provider failure after a Worker restart.

## Next action

`pnpm deploy:demo` published commit `c6329e7` as version `190576bf-ba06-48bf-a1b9-a25182acddc1` on the [Cloudflare demo origin](https://showup-server.demostore.workers.dev). Remote checks passed for the home page, QR deep link, the exact built JavaScript containing the new language control, API health (`200`), and signed-out state (`401` with `Cache-Control: no-store`). The build used the same Clerk publishable key as the previous demo.

For the pending update, `pnpm typecheck`, `pnpm -r run test` (all 56 tests), and `pnpm deploy:demo --dry-run` passed on the committed baseline with only the matchmaking changes applied. Shared-workspace checks during development encountered separate in-progress buddy and invitation changes. The pending matchmaking update has not been deployed.

After the next deployment, run the [live acceptance checks](BACKEND-HANDOFF.md#live-acceptance) on two signed-in phones. Search from two accounts with different preferred languages and durations and enable remote matches on both if they do not share an active gym visit. Verify automatic pairing after the wait, the shorter duration on both phones, and the other person's preferred language before acceptance.
