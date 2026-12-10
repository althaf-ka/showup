# ShowUp backend handoff

M3 verified the core backend on local `workerd` with the production Hono entry point, SQLite Durable Object, signed Clerk fixtures and mocked Clerk and LiveKit HTTP. The frontend integrates the approved API and the demo serves the web app and API from one Cloudflare Worker. Real Google sign-in, two-device audio and rejection of previously issued LiveKit tokens remain unverified.

The [API contract](CONTRACT.md) lists all routes, bodies, responses and errors. Import the corresponding schemas and types from [`@showup/shared`](../packages/shared/src/contract.ts).

| Feature | Verification |
| --- | --- |
| Health, state and onboarding | Public health, Bearer-only authentication, invalid, expired and pending session rejection, private response caching rules, onboarding persistence, and `503` with recovery after a Clerk signing-key outage. |
| Gyms and visits | Code resolution before onboarding, membership and switching, check-in, checkout, extension and expiry. |
| Queue and sessions | Shared-visit eligibility, bilateral remote consent, concurrent matching, lease expiry, consent, stale actions and reservation release. |
| Audio tokens and cleanup | Two concurrent first joins share one room creation. Verified microphone-only grants, access before and after terminal transitions, block during provisioning, and deadline cleanup with durable retry across a Worker restart. RoomService HTTP was mocked. |
| Feedback, buddies, invites, blocks and reports | Unilateral feedback stays private, mutual feedback makes one buddy, invitations are scoped to the pair and concurrent start makes one match. Cancellation, reporting scope and blocked rematching were exercised. |

## Frontend integration

1. Configure `VITE_CLERK_PUBLISHABLE_KEY` in `apps/web/.env.local` for the same Clerk development instance as the Worker. Enable Google as the only sign-in and sign-up method. After Clerk loads, obtain a session token with `getToken()`, call `GET /api/state` and send a current Bearer token with every private API request. Use relative `/api` URLs through the existing Vite proxy. On `401`, reacquire a token or sign in and restore the user's internal return path. On an auth `503`, show a temporary service error and retry with a current token. [Clerk authenticated requests](https://clerk.com/docs/guides/development/making-requests)
2. **QR and visits.** Open `/join/:gymCode`, preserve that internal path through sign-in, then resolve the code. New members can pass it to onboarding. Returning users confirm joining or switching independently. Send the current `profile.gymId` as `switchFromGymId` after confirming a switch. An unknown code allows return to the normal flow. Check-in is another explicit action with `gymCheckInVersion`. If a visit already exists, show its expiry, checkout and extension. Use `serverTime` and `gymVisit.expiresAt` for the countdown. Refresh on expiry, stale versions or uncertain network outcomes.
3. **Search.** Send the selected duration, remote preference and `queueJoinVersion` as `joinVersion` to `POST /api/queue`. Poll state about every two seconds while searching, matched or active. Renew every 20 seconds while explicitly searching, using `activity.searchId`. Cancel uses the same ID. Stop renewal as soon as search is cancelled or replaced by a match. On a version conflict, refresh and preserve the user's current intent.
4. **Match and workout.** Display the modes in `match.availableModes`, both acceptance states and the remaining time to `acceptBy`. Call accept, decline or end with the match ID. The second matching acceptance starts the server timer. Render `scheduledEndAt` using the server clock. A stale response can refer to a different activity, so render the returned state by ID.
5. **Audio.** After active audio state and an explicit tap, request `POST /api/sessions/:id/audio-token` and connect to the returned `url` with the token. Start with the microphone muted and require a separate unmute action. Handle mobile autoplay when enabling playback and reconnect only while the same audio session remains active. The token lasts up to 60 seconds for joining. After an uncertain room creation failure, the Worker retains the provisioning lease for up to 15 seconds from the attempt. On `503`, retry with a delay while the same audio workout remains active. On `409`, refresh state before attempting another join. On leave, stop tracks and disconnect locally, then send the end mutation. On a terminal state, disconnect and discard credentials. Never persist or log the Clerk or LiveKit token.
6. **Run It Back, availability and plans.**
   - **Feedback and buddy discovery:** Use `lastSession` and `feedbackUntil` to present the private Run It Back choice after a started workout ends. Both `true` and `false` return `{ ok: true }`. Refresh `GET /api/buddies` after submitting feedback to discover a mutual connection and each buddy's `availability` (`{ available, until }`).
   - **Explicit availability and expiry:** Users toggle their own availability via `POST /api/buddies/availability` (`{ available }`, reflected on `State.buddyAvailability`), which returns `State`, defaults to a 30-minute lease (`until`), clears automatically when any session is created, and returns `409 CONFLICT` while searching, matched, or active. Compare `buddyAvailability.until` and `buddy.availability.until` against `serverTime`, and refresh `GET /api/state` and `GET /api/buddies` when a deadline passes or a session ends.
   - **Incoming invitation polling:** Poll `GET /api/invites` and `GET /api/buddies` periodically (for example every 5–10 seconds while on the buddies view or while `buddyAvailability.available` is true, and on tab focus/`online`) to surface incoming immediate or scheduled invitations and availability changes. While waiting after sending an immediate invite, also poll `GET /api/state` (for example every 2 seconds) so the proposer transitions into `activity.status === "matched"` as soon as the buddy accepts.
   - **Immediate vs. scheduled flows and state transitions:**
     - *Immediate (`{ buddyId, immediate: true, durationMinutes, mode }`):* Only valid when the buddy currently has `availability.available === true` and neither buddy has a live reservation; expires after 2 minutes by default (`expiresAt`). Accepting via `POST /api/invites/:id/respond` revalidates availability, blocks, expiry, and reservations, and atomically transitions both buddies into `activity.status === "matched"` (calling `POST /api/invites/:id/start` later returns that open match idempotently, or `409` once ended).
     - *Scheduled (`{ buddyId, startsAt, durationMinutes, mode }`):* Send `startsAt` in UTC and display locally. Accepting transitions `Invitation.status` to `"accepted"` (`expiresAt = startsAt + 15 minutes`) while leaving `State.activity` unchanged until either buddy explicitly calls `POST /api/invites/:id/start` inside `[startsAt - 5 minutes, startsAt + 15 minutes]`, which transitions both buddies to `activity.status === "matched"`.
     - *Readiness confirmation (`matched` → `active` → `ended`):* Both buddies must call `POST /api/sessions/:id/accept` with the invite's prescribed `mode` before the workout becomes `active` and LiveKit tokens are issued. The frontend may present this existing mutual acceptance step as a **readiness confirmation** (confirming both buddies are ready to start or connect now) rather than asking buddies to accept each other again. In-person invitations are scheduling agreements, not verified physical attendance; active shared gym visits are only required at session acceptance for `in_person` mode.
   - **Query invalidation and cleanup:** Refresh `/api/state` directly from the `State` response on `POST /api/buddies/availability` and `POST /api/invites/:id/start`. After `POST /api/invites`, `POST /api/invites/:id/respond`, or `POST /api/invites/:id/cancel`, invalidate `/api/invites` and `/api/buddies` (and `/api/state` when accepting an immediate invite). After `DELETE /api/buddies/:id` or `POST /api/blocks`, invalidate `/api/buddies`, `/api/invites`, and `/api/state`. Handle `status: "expired"` and `409` conflicts by refreshing `/api/buddies`, `/api/invites`, and `/api/state`. A cancelled plan or removed buddy releases any linked pending match; active workouts use `POST /api/sessions/:id/end`.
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
| `BUDDY_AVAILABILITY_MINUTES`, `IMMEDIATE_INVITE_SECONDS` | Optional leases for explicit buddy availability (default 30 minutes) and immediate buddy invitations (default 120 seconds). |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Use one LiveKit Cloud sandbox. Disable **Automatically create rooms on participant join** in that project. The Worker explicitly creates each unique room before issuing credentials and deletes it on termination. [LiveKit room creation and deletion](https://docs.livekit.io/intro/basics/rooms-participants-tracks/rooms/) |

## Staging deployment

1. Use the `demo` environment in [`apps/server/wrangler.jsonc`](../apps/server/wrangler.jsonc). It targets `showup-server`, publishes Vite's build with SPA fallback for QR links, and sends `/api` and `/api/*` to Hono. It retains the `SHOWUP_STATE` binding and `v1` SQLite migration. [Cloudflare SPA routing](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)
2. Configure the Worker secrets from the table above. The demo environment sets `CLERK_AUTHORIZED_PARTIES` to its public origin. Set `VITE_CLERK_PUBLISHABLE_KEY` for the same Clerk instance before building. Use the Cloudflare dashboard or pass `--secrets-file` with a protected release file when deploying. Existing secrets carry forward on later releases. [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
3. Run `pnpm deploy:demo --dry-run` from the project root to build and validate the bundle. Run `pnpm deploy:demo` to publish to the existing Cloudflare account. Verify the home page and a QR deep link, `GET /api/health` returning `200`, and unsigned `GET /api/state` returning `401` before testing sign-in on the [demo origin](https://showup-server.demostore.workers.dev).

## Known limitations

The Worker denies new tokens at the server deadline or terminal transition. SQLite stores cleanup with the finished session, and a Durable Object alarm retries temporary failures. Revocation or deletion can be delayed by outages or alarm scheduling. Use explicit leave and the deadline for media disconnect handling. Browser polling does not establish media presence. [Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) · [LiveKit token revocation](https://docs.livekit.io/frontends/reference/tokens-grants/#token-revocation)

If a room disappears independently after provisioning, the Worker can still issue credentials for its room name. End the workout and rematch to create a new room. A pending match can have no available modes if required shared presence ends. Offer decline or let the acceptance window expire.

For the local pilot, authorized operators with filesystem access can review the `reports` table through a restricted, read-only SQLite inspection of the isolated Wrangler persistence directory. Review only the relevant records and keep report text, internal IDs and exports private. There is no user-facing report retrieval endpoint or operator dashboard.

## Live acceptance

- Sign in as two distinct Google test users, onboard, join and check in to the same gym, then match. Accept audio on both phones and tap to connect. Verify both start muted, then verify two-way audio, mute and leave. In separate workouts, verify provider disconnection at deadline and after block.
- After a workout, choose Run It Back on one phone and verify that neither sees a buddy. Have the second member choose Run It Back, confirm a future workout, and explicitly start the plan and accept on both phones. After testing a block, verify the pair cannot rematch or access the previous buddy and invitation.
- In the configured LiveKit Cloud project, try previously issued tokens after leave, block and deadline. Check an unused token and both original and refreshed credentials from connected clients. A deleted room must reject rejoin and recreation with those credentials. Use a valid control-room token to distinguish rejection from network failure.
- These checks require the integrated frontend, a reachable HTTPS staging origin, a Clerk development instance, a LiveKit Cloud sandbox and two phones.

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
