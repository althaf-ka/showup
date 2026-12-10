# ShowUp handoff

The M2 backend implements the jointly approved core MVP. It includes the M1.2 gym entry and visit flow, atomic matching, explicit session consent, LiveKit audio credentials and cleanup, block and report, private Run It Back, buddies and workout invitations. Developer 2 owns frontend integration.

The starting checkout was clean and `859f4a9` matched the local `origin/main` ref. Health, Clerk state and onboarding were live in the baseline. Gym visits and the rest of the workout API were drafts. All 18 baseline tests passed. The repository did not contain `docs/prompts/backend-m2.md`. Wave 0 used the supplied `showup-backend-m2.md` attachment.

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
| `pnpm -r run test` | Passed all 52 checks. |
| Hono CLI `routes`, `snapshot --status-only --runtime workerd` and `batch --runtime workerd --compact` | Discovered 25 routes and passed 26 credential-free HTTP expectations, including the removed guest route. |
| `pnpm run` | The repository has no lint script. |
| `git diff --check` and local Markdown links | Passed. |

The [authenticated Worker scenario](../apps/server/test/m2.test.mjs) uses signed Clerk fixtures and mocked Clerk and LiveKit HTTP. It runs the production Hono Worker, SQLite Durable Object and LiveKit signing code. The [alarm test](../apps/server/test/session-alarm.test.mjs) accelerates the stored deadline in an isolated test fixture and observes cleanup with no client request, then retries a provider failure after a Worker restart.

## Next action

Developer 2 can integrate the [API contract](CONTRACT.md) and follow the [frontend integration sequence](BACKEND-HANDOFF.md#frontend-integration). The live demo requires a configured Clerk Google instance, frontend integration, a LiveKit Cloud sandbox with automatic room creation disabled and two clients. Run the [live acceptance checks](BACKEND-HANDOFF.md#live-acceptance) before demo sign-off or public stranger use. P1 remains deferred.
