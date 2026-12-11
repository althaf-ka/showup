# ShowUp handoff

The Cloudflare demo uses the language chosen at sign-up. The Worker prioritizes a shared preferred language on every search and can immediately pair available companions with different preferences. Different workout lengths use the shorter choice. The match card shows the companion's preference when there is no known shared language. See the [API contract](CONTRACT.md) and [backend handoff](BACKEND-HANDOFF.md).

The UI polish adds clearer check-in and audio matching options, buddy availability, immediate audio invitations, scheduled plans and a shared incoming invitation indicator. The frontend uses the existing API client and server deadlines. The contract and Worker are unchanged.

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
| `pnpm -r run test` | Passed 64 tests on the deployed merge revision, including profile retry and signed Worker scenarios for immediate matching and buddy invitations. |
| SQLite migration smoke | An existing search and workout survived the schema upgrade and repeated initialization. |
| Chromium and the local Worker | Two browser sessions exercised QR enrollment, visit management, matching and mode consent, muted audio and reconnect, failed-leave recovery, in-person sessions, mutual feedback, invitation acceptance and start, reporting, and persistent blocks. The Worker and SQLite were real. Clerk credentials and LiveKit media were supplied by test fixtures. |
| Hono CLI `routes`, `request /api/health`, `snapshot --status-only` and `batch --compact` | Discovered 25 routes and passed 27 credential-free HTTP expectations on `workerd`, including the removed guest route. |
| `pnpm exec wrangler dev --local` and HTTP smoke against an isolated Worker | Health returned `200`. Private state returned `401` and `Cache-Control: no-store`. |
| `git diff --check` and local Markdown links | Passed. |
| Google sign-in UI | Chromium with a Clerk test adapter verified the welcome screen during delayed initialization, direct Google OAuth initiation, retry after an OAuth start error, gym QR return to onboarding, and rejection of external callback destinations. Live Google sign-in still needs verification. |
| Clerk profile photo | Chromium with Clerk fixtures and the local Worker verified the signed-in header, the user's workout tile, and initials for missing or failed images. `pnpm typecheck` and `pnpm deploy:demo --dry-run` passed. |
| Buddy photos and layout | Chromium with Clerk fixtures and the local Worker verified the shorter copy, the saved photo after mutual Run It Back, and initials for a buddy without a photo. Checked the dividers and controls at mobile and desktop sizes. `pnpm typecheck`, all 53 tests, 26 Hono CLI expectations and `pnpm deploy:demo --dry-run` passed. |
| Workout buddy photo | Two mobile Chromium sessions against the local Worker with signed Clerk fixtures verified the saved buddy photo in an active workout and after reload. Initials appeared for an unconnected companion, a missing photo, and a failed image load. Web typecheck, tests, and build passed. |
| Account menu | Chromium with Clerk fixtures and the local Worker verified the right-aligned avatar, touch and keyboard access to **Sign out**, outside dismissal, Escape focus restoration, and sign-out back to the gym QR path. |

The [authenticated Worker scenario](../apps/server/test/m2.test.mjs) uses signed Clerk fixtures and mocked Clerk and LiveKit HTTP. It runs the production Hono Worker, SQLite Durable Object and LiveKit signing code. The [alarm test](../apps/server/test/session-alarm.test.mjs) accelerates the stored deadline in an isolated test fixture and observes cleanup with no client request, then retries a provider failure after a Worker restart.

## UI polish verification

| Check | Result |
| --- | --- |
| `pnpm typecheck` | Passed for shared, server and web. |
| `pnpm -r run test` | Passed all 64 tests. |
| `pnpm deploy:demo --dry-run` | Passed. Vite reported the existing large LiveKit client chunk. |
| Chromium mobile viewports at 320 × 568 and 390 × 844 | Two sessions against the production Worker on local workerd with signed Clerk fixtures verified gym enrollment, check-in, extension and checkout. Search required a current visit or an explicit audio match choice. The bottom navigation stayed within the mobile viewport. |
| Mobile buddy flows | Verified mutual Run It Back, availability on and off, automatic clearing when a workout starts, keyboard overflow and dialog controls, immediate invitation acceptance, decline and cancellation, and incoming invitation discovery from workout home and search. Both users reached workout readiness and the audio session screen. Scheduled invitations displayed in the device’s timezone and started within the plan window. Optional conversation starters expanded on the audio screen. |
| `git diff --check` | Passed. |

## Next action

The [Cloudflare demo](https://showup-server.demostore.workers.dev) uses the `demo` environment. Release it with `pnpm deploy:demo` and verify the home page, a QR deep link, `/sso-callback`, the built JavaScript asset, API health, and signed-out state.

The mobile checks used emulation and signed Clerk fixtures. The [live acceptance checks](BACKEND-HANDOFF.md#live-acceptance) on two signed-in phones are pending. Verify Google sign-in, buddy photos, audio, cleanup and stale-token rejection. Search from two accounts with different preferred languages and durations. Verify an immediate match and the shorter duration on both phones.

The profile-loading fix shows a spinner during session restoration and profile fetches. It accepts older responses that omit buddy availability and retries a transient profile read once. Chromium with a Clerk test adapter verified reload and retry. The exact failed response from the live report was unavailable.
