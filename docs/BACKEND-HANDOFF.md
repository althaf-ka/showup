# ShowUp backend handoff

M2 implements the jointly approved core backend. The authoritative route, body, response and error reference is the [API contract](CONTRACT.md). Import the corresponding schemas and types from [`@showup/shared`](../packages/shared/src/contract.ts). The frontend can integrate against the local Worker. The live Clerk Google sign-in, two-device audio and stale-token rejection checks remain open.

| Feature | Verification |
| --- | --- |
| Clerk, onboarding and gym membership | Real Clerk SDK and SQLite-backed Worker with signed fixtures and mocked Clerk HTTP. Local onboarding and restart persistence passed. Google sign-in awaits live verification. |
| QR code resolution and gym visits | Gym resolution, joining, switching, visit check-in, expiry, checkout and extension are implemented. Local SQLite and Worker fixture coverage passed. The frontend owns the QR landing and confirmation screens. |
| Matching and sessions | Local fixtures cover shared-visit eligibility, bilateral remote consent, parallel matching, leases, acceptance, cancellation, stale actions and blocks. |
| Audio and cleanup | Real SDK signing on `workerd`, mocked LiveKit RoomService, and a test-only accelerated deadline cover grants, authorization, termination and durable retry across restart. Live audio and provider revocation remain open. |
| Private feedback, buddies, invitations and safety | Local fixtures cover private Run It Back, deduplicated buddies, invitation confirmation and explicit start, cancellation, scoped reports and blocked rematching. |
| P1 | Weekly goals, progress and other optional features are deferred. |

## Frontend integration

1. Configure `VITE_CLERK_PUBLISHABLE_KEY` in `apps/web/.env.local` for the same Clerk development instance as the Worker. Enable Google as the only sign-in and sign-up method. After Clerk loads, obtain a session token with `getToken()`, call `GET /api/state` and send a current Bearer token with every private API request. Use relative `/api` URLs through the existing Vite proxy. On `401`, reacquire a token or sign in and restore the user's internal return path. [Clerk authenticated requests](https://clerk.com/docs/guides/development/making-requests)
2. **QR and visits.** Open `/join/:gymCode`, preserve that internal path through sign-in, then resolve the code. New members can pass it to onboarding. Returning users confirm joining or switching independently. Send the current `profile.gymId` as `switchFromGymId` after confirming a switch. An unknown code allows return to the normal flow. Check-in is another explicit action with `gymCheckInVersion`. If a visit already exists, show its expiry, checkout and extension. Use `serverTime` and `gymVisit.expiresAt` for the countdown. Refresh on expiry, stale versions or uncertain network outcomes.
3. **Search.** Send the selected duration, remote preference and `queueJoinVersion` as `joinVersion` to `POST /api/queue`. Poll state about every two seconds while searching, matched or active. Renew every 20 seconds while explicitly searching, using `activity.searchId`. Cancel uses the same ID. Stop renewal as soon as search is cancelled or replaced by a match. On a version conflict, refresh and preserve the user's current intent.
4. **Match and workout.** Display the modes in `match.availableModes`, both acceptance states and the remaining time to `acceptBy`. Call accept, decline or end with the match ID. The second matching acceptance starts the server timer. Render `scheduledEndAt` using the server clock. A stale response can refer to a different activity, so render the returned state by ID.
5. **Audio.** After active audio state and an explicit tap, request `POST /api/sessions/:id/audio-token` and connect to the returned `url` with the token. Start with the microphone muted and require a separate unmute action. Handle mobile autoplay when enabling playback and reconnect only while the same audio session remains active. The token lasts up to 60 seconds for joining. On `503`, a bounded retry while still active can handle room provisioning. On `409`, refresh state before attempting another join. On leave, stop tracks and disconnect locally, then send the end mutation. On a terminal state, disconnect and discard credentials. Never persist or log the Clerk or LiveKit token.
6. **Run It Back and plans.** Use `lastSession` and `feedbackUntil` to present the private choice after a started workout ends. Both responses produce the same acknowledgment. Refresh `GET /api/buddies` to discover a mutual connection. Send future invitation times in UTC and display them locally. A confirmed plan becomes a pending match only after an explicit start near the plan time, then both participants accept again. A cancelled plan or removed buddy releases its linked pending match. Active workouts use the normal end control.
7. **Safety.** Provide block and report actions for the companion. Report with the relevant session ID when available. Block ends the pair's current workout and prevents future matching. Keep reports and individual feedback choices out of UI logs and analytics.

## Worker configuration

Copy [`.dev.vars.example`](../apps/server/.dev.vars.example) to the server workspace's ignored `.dev.vars`. Run `pnpm dev:server`. Keep service secrets server-side. Set the approved local frontend origin exactly, including the port. [Worker environment variables and secrets](https://developers.cloudflare.com/workers/local-development/environment-variables/)

| Setting | Purpose |
| --- | --- |
| `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_ISSUER` | Use one configured Clerk development instance. Set the issuer to its exact Frontend API URL without a trailing slash. |
| `CLERK_AUTHORIZED_PARTIES` | Comma-separated browser origins. The Vite proxy setup uses `http://127.0.0.1:5173`. |
| `PILOT_GYM_CODE`, `SECOND_GYM_CODE` | Two distinct optional gym codes. Local examples are `SHOWUP-DEV-A` and `SHOWUP-DEV-B`. Configure the codes before opening their QR URLs. |
| `GYM_VISIT_DURATION_MINUTES` | Defaults to 90. Extension adds 30 minutes. |
| `SEARCH_LEASE_SECONDS`, `MATCH_ACCEPT_SECONDS` | Default to 60 and 30. The client should use the returned deadlines. |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Use one LiveKit Cloud sandbox. Disable **Automatically create rooms on participant join** in that project. The Worker explicitly creates each unique room before issuing credentials and deletes it on termination. [LiveKit room creation and deletion](https://docs.livekit.io/intro/basics/rooms-participants-tracks/rooms/) |

The Worker denies new tokens at the server deadline or terminal transition. SQLite stores cleanup with the finished session, and a Durable Object alarm retries temporary failures. Revocation or deletion can be delayed by outages or alarm scheduling. Use explicit leave and the deadline for media disconnect handling. Browser polling does not establish media presence. [Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) · [LiveKit token revocation](https://docs.livekit.io/frontends/reference/tokens-grants/#token-revocation)

For the local pilot, authorized operators with filesystem access can review the `reports` table through a restricted, read-only SQLite inspection of the isolated Wrangler persistence directory. Review only the relevant records and keep report text, internal IDs and exports private. There is no user-facing report retrieval endpoint or operator dashboard.

## Live acceptance

- Sign in as two distinct Google test users, check in to the same configured gym, match, accept audio and explicitly connect on two phones. Verify that both start muted, then verify two-way audio, mute, leave, block and deadline disconnect. Finish a session, choose Run It Back on both devices and confirm a future workout.
- In the configured LiveKit Cloud project, try previously issued tokens after leave, block and deadline. Test a token for a participant who never joined and both original and refreshed credentials from connected clients. Verify that the deleted room cannot be recreated with any of those tokens. Use a valid control-room token to distinguish access rejection from network failure.
- The live Google flow, two-phone demo and safety checks for public stranger use remain blocked on the configured frontend, a Clerk development instance, a LiveKit Cloud sandbox and two clients. Local tests use fixture credentials and provider mocks.

## Milestone 1.1 Hono and agent tooling

The Worker retains Hono `5.0.0`, Hono CLI `1.0.0` and Wrangler `4.171.1`. LiveKit is pinned to `livekit-server-sdk@2.20.2`. The [official Hono skill](../.agents/skills/hono/SKILL.md) and [server guide](../apps/server/AGENTS.md) apply. Run these from `apps/server` with credential-free fixtures. Request execution uses `workerd` for the Durable Object import. [Hono CLI guide](https://hono.dev/docs/agents/cli)

```sh
pnpm exec hono routes
pnpm exec hono snapshot --status-only --runtime workerd
pnpm exec hono batch --runtime workerd --compact - <<'JSONL'
{"path":"/api/health","expect":{"status":200,"body":{"data":{"ok":true}}}}
{"path":"/api/state","expect":{"status":401,"body":{"error":{"code":"UNAUTHORIZED"}}}}
{"method":"POST","path":"/api/queue","expect":{"status":401}}
{"method":"POST","path":"/api/sessions/fixture/audio-token","expect":{"status":401}}
JSONL
```

See [HANDOFF.md](HANDOFF.md#verification) for the integrated check results and the [authenticated Worker scenario](../apps/server/test/m2.test.mjs) for test setup.
