# ShowUp handoff

The Cloudflare demo uses the language chosen at sign-up. The Worker prioritizes a shared preferred language on every search and can immediately pair available companions with different preferences. Different workout lengths use the shorter choice. The match card shows the companion's preference when there is no known shared language. See the [API contract](CONTRACT.md) and [backend handoff](BACKEND-HANDOFF.md).

## Running locally

- Run `pnpm dev`. Copy [the frontend example](../apps/web/.env.example) to `apps/web/.env.local` and set its Clerk publishable key. Configure [the Worker variables](BACKEND-HANDOFF.md#worker-configuration) for the same Clerk instance, gym codes, and LiveKit Cloud sandbox. Enable Google as the only Clerk sign-in method and authorize `http://127.0.0.1:5173`.
- The welcome screen stays visible while Clerk initializes. **Continue with Google** starts Google OAuth from ShowUp. The app handles OAuth returns at `/sso-callback` and preserves the internal gym QR path.
- The signed-in header and the user's own workout tile display the current Clerk profile photo. Missing or unavailable photos fall back to initials.
- Scan a configured gym QR or open its `/join/:gymCode` path. Joining or switching a gym and checking in are separate confirmations.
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
| `pnpm -r run test` | Passed all 59 tests on the deployed merge revision, including signed Worker scenarios for immediate matching and immediate buddy invitations. |
| SQLite migration smoke | An existing search and workout survived the schema upgrade and repeated initialization. |
| Chromium and the local Worker | Two browser sessions exercised QR enrollment, visit management, matching and mode consent, muted audio and reconnect, failed-leave recovery, in-person sessions, mutual feedback, invitation acceptance and start, reporting, and persistent blocks. The Worker and SQLite were real. Clerk credentials and LiveKit media were supplied by test fixtures. |
| Hono CLI `routes`, `request /api/health`, `snapshot --status-only` and `batch --compact` | Discovered 25 routes and passed 27 credential-free HTTP expectations on `workerd`, including the removed guest route. |
| `pnpm exec wrangler dev --local` and HTTP smoke against an isolated Worker | Health returned `200`. Private state returned `401` and `Cache-Control: no-store`. |
| `git diff --check` and local Markdown links | Passed. |
| Google sign-in UI | Chromium with a Clerk test adapter verified the welcome screen during delayed initialization, direct Google OAuth initiation, retry after an OAuth start error, gym QR return to onboarding, and rejection of external callback destinations. Live Google sign-in still needs verification. |
| Clerk profile photo | Chromium with Clerk fixtures and the local Worker verified the signed-in header, the user's workout tile, and initials for missing or failed images. `pnpm typecheck` and `pnpm deploy:demo --dry-run` passed. |

The [authenticated Worker scenario](../apps/server/test/m2.test.mjs) uses signed Clerk fixtures and mocked Clerk and LiveKit HTTP. It runs the production Hono Worker, SQLite Durable Object and LiveKit signing code. The [alarm test](../apps/server/test/session-alarm.test.mjs) accelerates the stored deadline in an isolated test fixture and observes cleanup with no client request, then retries a provider failure after a Worker restart.

## Next action

`pnpm deploy:demo` published merge commit `fa98f6b` as version `0f5a44ae-d53b-4a61-b736-f574f5a9c1c0` on the [Cloudflare demo origin](https://showup-server.demostore.workers.dev). It includes GitHub's `f11abce` Google sign-in and avatar update and the committed buddy availability and invitation work. Remote checks passed for the home page, QR deep link, `/sso-callback`, the exact JavaScript bundle, API health (`200`), and signed-out state (`401` with `Cache-Control: no-store`). The build used the same Clerk publishable key as the previous demo. Uncommitted buddy and invitation edits were excluded.

The [live acceptance checks](BACKEND-HANDOFF.md#live-acceptance) on two signed-in phones are pending. Search from two accounts with different preferred languages and durations and enable remote matches on both if they do not share an active gym visit. Verify that the second search receives a match immediately and that both phones show the shorter duration and the other person's preferred language before acceptance.

The local profile-loading fix shows a spinner during Clerk session restoration and profile fetches. It accepts older responses that omit buddy availability and retries a transient profile read once. The exact failed response from the live report was unavailable. On the deployed revision plus the isolated frontend patch, `pnpm -r run test` passed all 63 tests, the web type check and demo dry run passed, and Chromium with a Clerk test adapter verified reload, recovery after one malformed response, and the manual retry spinner. This frontend fix has yet to be deployed.
