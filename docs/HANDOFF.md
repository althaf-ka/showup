# ShowUp handoff

M3 verified the jointly approved core backend on local `workerd`. The frontend includes a labeled mock workout preview. Developer 2 owns integrating the product flow and the demo remains open pending staging and two-device acceptance.

The M3 baseline at `a81120e` passed 52 tests. Concurrent first audio joins now share a single room creation, and a Clerk signing-key service outage returns a retryable `503`. The authenticated Worker regression now checks QR resolution before onboarding, concurrent audio joins and invitation starts, and privacy and participant scope for feedback and invitations.

## Frontend mock preview

Run `pnpm dev:web` to open the labeled mock workout journey. The preview uses local mock state and keeps the Vite API proxy available for frontend integration.

- Preview QR entry at `http://127.0.0.1:5173/join/SHOWUP-DEV-A` and gym switching at `/join/SHOWUP-DEV-B`. The sample account preserves membership and visits within the browser tab across reloads.
- Add `?scenario=mode-mismatch`, `?scenario=mic-denied`, `?scenario=audio-disconnect`, `?scenario=state-disconnect`, `?scenario=speaking`, `?scenario=peer-leave`, or `?scenario=scheduled-end` to the welcome or sample QR URL. Mode mismatch requires a sample gym. Scheduled end uses an eight-second timer.
- The frontend branch recorded Chromium checks for phone and desktop layouts, keyboard controls, QR entry, gym switching and the visit flow. See the [design notes](../DESIGN.md) and [welcome artwork](../apps/web/src/assets/golden-gym-motion.png).

## Verification

| Command | Integrated result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed. |
| `pnpm typecheck` | Passed for shared, server and web. |
| `pnpm --filter @showup/server exec wrangler types --check` | Passed. |
| `pnpm build` | Passed for the web build and Wrangler dry run. |
| `pnpm -r run test` | Passed all 53 tests. |
| Hono CLI `routes`, `request /api/health`, `snapshot --status-only` and `batch --compact` | Discovered 25 routes and passed 27 credential-free HTTP expectations on `workerd`, including the removed guest route. |
| `pnpm exec wrangler dev --local` and HTTP smoke against an isolated Worker | Health returned `200`. Private state returned `401` and `Cache-Control: no-store`. |
| `git diff --check` and local Markdown links | Passed. |

The [authenticated Worker scenario](../apps/server/test/m2.test.mjs) uses signed Clerk fixtures and mocked Clerk and LiveKit HTTP. It runs the production Hono Worker, SQLite Durable Object and LiveKit signing code. The [alarm test](../apps/server/test/session-alarm.test.mjs) accelerates the stored deadline in an isolated test fixture and observes cleanup with no client request, then retries a provider failure after a Worker restart.

## Next action

Developer 2 can integrate against the [API contract](CONTRACT.md) using the [frontend integration sequence](BACKEND-HANDOFF.md#frontend-integration). Configure the [staging deployment](BACKEND-HANDOFF.md#staging-deployment) with a Clerk Google instance, LiveKit Cloud sandbox and same-origin HTTPS routing. Run the [live acceptance checks](BACKEND-HANDOFF.md#live-acceptance) on two phones to confirm sign-in, audio, cleanup and stale-token rejection before demo sign-off.
