# ShowUp API contract

**Jointly approved for Backend M2.** The Worker and browser use the schemas in [`@showup/shared`](../packages/shared/src/contract.ts). M2 adds gym visits, workouts, safety, buddies and invitations. The existing M1 health, state and onboarding routes and onboarding body carry forward. State and the draft workout types gain the fields described below.

## Conventions

- All paths are under `/api`. Success is HTTP 200 with `{ data: T }`. Failure is `{ error: { code: string, message: string } }`. `Acknowledged` is `{ ok: true }`.
- Health is public. Every other route requires a current Clerk session token in `Authorization: Bearer <token>` and uses `Cache-Control: no-store`. The server resolves the acting user from Clerk. Access to workouts, buddies and invitations is participant-scoped.
- Send strict JSON objects for routes with a body. IDs and versions are opaque. Server timestamps are UTC ISO 8601 ending in `Z`. Duration is 10, 15 or 20 minutes. A session mode is `audio` or `in_person`.
- The API keeps Clerk IDs, email addresses, gym codes, adult confirmations, individual feedback and reports private. Companion payloads contain only `id`, `displayName` and `language`. A gym visit is self-reported presence and expires at the server deadline.

## Routes

| Method and path | JSON body | Response data |
| --- | --- | --- |
| `GET /health` | — | `{ ok: true }` |
| `GET /state` | — | `State` |
| `POST /onboarding` | `{ language, isAdult: true, gymCode? }` | `State` |
| `POST /gyms/resolve` | `{ gymCode }` | `{ gymId }` |
| `POST /gyms/join` | `{ gymCode, switchFromGymId? }` | `State` |
| `POST /gym-visits/check-in` | `{ checkInVersion, gymCode? }` | `State` |
| `POST /gym-visits/checkout` | `{ visitId }` | `State` |
| `POST /gym-visits/extend` | `{ visitId, visitVersion }` | `State` |
| `POST /queue` | `{ durationMinutes, allowRemote, joinVersion, fallbackLanguages? }` | `State` |
| `POST /queue/renew` | `{ searchId }` | `State` |
| `POST /queue/cancel` | `{ searchId }` | `State` |
| `POST /sessions/:id/accept` | `{ mode }` | `State` |
| `POST /sessions/:id/decline` | — | `State` |
| `POST /sessions/:id/end` | — | `State` |
| `POST /sessions/:id/audio-token` | — | `AudioToken` |
| `POST /sessions/:id/feedback` | `{ runItBack: boolean }` | `Acknowledged` |
| `GET /buddies` | — | `Buddy[]` |
| `DELETE /buddies/:id` | — | `Acknowledged` |
| `GET /invites` | — | `Invitation[]` |
| `POST /invites` | `{ buddyId, startsAt, durationMinutes, mode }` | `Invitation` |
| `POST /invites/:id/respond` | `{ response: "accept" \| "decline" }` | `Invitation` |
| `POST /invites/:id/cancel` | — | `Invitation` |
| `POST /invites/:id/start` | — | `State` |
| `POST /blocks` | `{ userId }` | `Acknowledged` |
| `POST /reports` | `{ userId, reason, sessionId? }` | `Acknowledged` |

## State

| Type | Fields |
| --- | --- |
| `State` | `serverTime`, `onboardingRequired`, `profile`, `activity`, nullable `gymVisit`, `gymCheckInVersion`, `queueJoinVersion` and `lastSession`. Before onboarding, activity is idle and all five nullable fields, including profile, are null. |
| `Profile` | `id`, `displayName`, nullable `imageUrl`, `language`, nullable `gymId`. |
| `GymVisit` | `id`, `gymId`, `checkedInAt`, `expiresAt`, `version`. |
| Idle activity | `{ status: "idle" }`. |
| Searching activity | `{ status: "searching", queue: { durationMinutes, allowRemote, fallbackLanguages? }, queuedAt, searchId, expiresAt }`. |
| Matched activity | `{ status: "matched", match: Match }`. |
| Active activity | `{ status: "active", session: Session }`. |
| `EndedActivity` | `{ status: "ended", match: Match, startedAt, endedAt, reason, feedbackUntil }`. `startedAt` and `feedbackUntil` can be null. Reasons are `completed`, `declined`, `expired`, `left` and `failed`. `lastSession` holds the most recent ended activity even during a new search or workout. |
| `Match` | `id`, `companion`, `durationMinutes`, nullable `sharedLanguage` (a language both people indicated, when available), `sameGym` (shared non-null membership), `matchedAt`, `acceptBy`, `availableModes` and nullable `yourAcceptedMode` and `companionAcceptedMode`. |
| `Session` | `Match` fields plus `mode`, `startedAt` and `scheduledEndAt`. Keeps the match ID. |
| `AudioToken` | `url`, `roomName`, `token`, `expiresAt`. |
| `Buddy` | Relationship `id`, `companion`, `connectedAt`. |
| `Invitation` | Proposal fields plus `id`, `proposedBy` (ShowUp ID), `status` (`pending`, `accepted`, `declined`, `cancelled`) and `createdAt`. |

### Onboarding and gym visits

- Onboarding trims language and optional gym code and saves the Clerk name and photo. Missing name becomes `ShowUp member` and missing photo becomes null. A valid repeated onboarding request preserves the existing profile.
- Resolve codes exactly after trimming. Resolve works before onboarding. Joining the currently saved gym preserves the visit. To switch, confirm with the user and send their current `profile.gymId` as `switchFromGymId`. Switches release an existing search, clear the previous visit and rotate check-in and search preconditions. Pending or active workouts must be ended first.
- Check in separately with the current `gymCheckInVersion` as `checkInVersion`. With a code, the resolved gym must match membership. An active visit is reused without extending it. Once it ends, the consumed version cannot create another visit. Visits last 90 minutes by default. Checkout only affects the referenced visit. Extend adds 30 minutes once per visit version. Refresh after expiry or a stale mutation.

### Queue and workout

- Start with `queueJoinVersion` as `joinVersion`. Reuse the same version and body to retry. A duplicate for the current search keeps its original place and expiry. After that search is gone, the version returns a conflict. Renew only the named search. Cancel is idempotent and an old search ID cannot cancel a newer search.
- The search lease defaults to 60 seconds. Poll state about every two seconds and renew when the language search widens and around every 20 seconds while search is explicitly enabled. Polling does not renew. Candidates are evaluated on joining or renewing a search.
- Each search starts with the profile's preferred language. When both searches have waited at least five seconds, the pair is eligible even with different preferences. The match shows the companion's preferred language when there is no known shared language. Older clients may still send `fallbackLanguages` (English, Hindi, Malayalam, Spanish or French). Those choices become eligible after the selecting user has waited five seconds and can identify a shared language. The choices belong to the search and are visible only to its user.
- The server prefers pairs that share their primary language, then pairs with another known shared language, then pairs with different preferences. Within each language tier, the server prioritizes a shared visit, shared gym community and remote pairing in that order, then exact duration, then the oldest search. Different durations use the shorter choice. Outside a shared active visit, queue matches require bilateral remote opt-in. In-person acceptance requires an active shared visit and both users choosing that mode.
- The acceptance window defaults to 30 seconds. A pending participant can change their mode until both agree. The second matching acceptance starts the timer. Decline, end and timeout release both reservations without requeueing. A stale terminal-session mutation cannot change a newer workout. A visit ending does not terminate agreed audio.
- Request an audio token only after mutual audio acceptance and an explicit media join or reconnect action. Tokens expire in at most 60 seconds and no later than the workout deadline. Start muted. At end, block or deadline, the Worker denies fresh tokens and schedules room revocation and deletion. A provider outage can delay disconnection. Use explicit leave and the workout deadline as the fallback when the media client disconnects.

### Feedback, invitations and safety

- Within 24 hours of a started workout ending, either participant can submit their first Run It Back choice. Both choices and retries acknowledge identically. The only public result is a buddy connection after mutual yes. A relevant report or block suppresses buddy creation without exposing private decisions.
- Only buddies can send invitations. Use a future UTC start and display it in the user's timezone. The proposal counts as the sender's confirmation. Only the recipient may accept or decline. The proposer may cancel a future pending or accepted plan. Repeating an identical proposal returns the existing invitation, including a terminal status. Reschedule by proposing a different time. Disconnecting or blocking removes access to that relationship's invitations.
- Either buddy may explicitly open a pending match for an accepted invitation from five minutes before until fifteen minutes after the scheduled start. Both must be free, and both must explicitly accept the prescribed mode. One invitation allocates at most one match. In-person plans require shared membership and active shared visits at workout acceptance.
- Blocks prevent future pairing and audio credentials for the pair, end their pending or active workout and remove buddy and invitation access. The public terminal reason follows the ordinary decline or leave path. A report must identify the other participant of the named session or a current buddy when no session is supplied. Reasons are trimmed, nonempty and at most 500 characters. Reports have no user-facing read route.

## Errors and recovery

| Status | Code and meaning |
| --- | --- |
| 400 | `INVALID_INPUT` for malformed or invalid JSON. `INVALID_GYM_CODE` for an unknown code. |
| 401 | `UNAUTHORIZED` for missing, rejected or pending Clerk sessions. Reacquire a session token or sign in. |
| 404 | `NOT_FOUND` for missing routes, unavailable objects and objects outside the caller's scope. |
| 409 | `CONFLICT` for a stale or unavailable transition. Refresh state or invitations. `ONBOARDING_REQUIRED`, `GYM_SWITCH_CONFIRMATION_REQUIRED`, `GYM_MEMBERSHIP_REQUIRED` and `STALE_GYM_VISIT` identify the gym and onboarding recovery paths. |
| 429 | `RATE_LIMITED`. Per-user fixed windows permit 30 queue join/renew attempts per minute, 15 eligible audio requests per minute, 20 invite proposals per hour and 10 relevant reports per hour. |
| 503 | `SERVICE_UNAVAILABLE` for unavailable Clerk configuration/profile or LiveKit configuration/provisioning. Retry while the operation is still applicable. |
| 500 | `INTERNAL_ERROR` for unexpected Worker errors. |
