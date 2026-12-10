# ShowUp handoff

The frontend integrates the jointly approved core MVP. The current backend revision, `edb88f2`, shares room creation between concurrent audio joins and treats Clerk signing-key service outages as retryable. See the [API contract](CONTRACT.md) and [backend handoff](BACKEND-HANDOFF.md).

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
| `pnpm -r run test` | Passed all 53 tests. |
| Chromium and the local Worker | Two browser sessions exercised QR enrollment, visit management, matching and mode consent, muted audio and reconnect, failed-leave recovery, in-person sessions, mutual feedback, invitation acceptance and start, reporting, and persistent blocks. The Worker and SQLite were real. Clerk credentials and LiveKit media were supplied by test fixtures. |
| Hono CLI `routes`, `request /api/health`, `snapshot --status-only` and `batch --compact` | Discovered 25 routes and passed 27 credential-free HTTP expectations on `workerd`, including the removed guest route. |
| `pnpm exec wrangler dev --local` and HTTP smoke against an isolated Worker | Health returned `200`. Private state returned `401` and `Cache-Control: no-store`. |
| `git diff --check` and local Markdown links | Passed. |
| Google sign-in UI | Chromium with a Clerk test adapter verified the welcome screen during delayed initialization, direct Google OAuth initiation, retry after an OAuth start error, gym QR return to onboarding, and rejection of external callback destinations. Live Google sign-in still needs verification. |
| Clerk profile photo | Chromium with Clerk fixtures and the local Worker verified the signed-in header, the user's workout tile, and initials for missing or failed images. `pnpm typecheck` and `pnpm deploy:demo --dry-run` passed. |
| Buddy photos and layout | Chromium with Clerk fixtures and the local Worker verified the shorter copy, the saved photo after mutual Run It Back, and initials for a buddy without a photo. Checked the dividers and controls at mobile and desktop sizes. `pnpm typecheck`, all 53 tests, 26 Hono CLI expectations and `pnpm deploy:demo --dry-run` passed. |

The [authenticated Worker scenario](../apps/server/test/m2.test.mjs) uses signed Clerk fixtures and mocked Clerk and LiveKit HTTP. It runs the production Hono Worker, SQLite Durable Object and LiveKit signing code. The [alarm test](../apps/server/test/session-alarm.test.mjs) accelerates the stored deadline in an isolated test fixture and observes cleanup with no client request, then retries a provider failure after a Worker restart.

## Next action

The web app and API share the [Cloudflare demo origin](https://showup-server.demostore.workers.dev). The deployed version is `5cd16203-3213-40ce-9e33-6c1df7daaf6d`. The home page, built JavaScript, QR deep link, API health, signed-out state and API 404 passed remote HTTP checks. The Clerk key pair was verified against the configured development instance.

After deploying the buddy photo and layout changes, verify buddy photos during the [live acceptance checks](BACKEND-HANDOFF.md#live-acceptance) on two phones, along with Google sign-in, audio, cleanup and stale-token rejection.
