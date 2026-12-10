# ShowUp API contract

**Jointly approved for Backend Milestone 1.** Health, state and onboarding are in scope for this milestone. The remaining routes describe proposed interfaces for later milestones. The browser and Worker share types and validation schemas from `@showup/shared` in [contract.ts](../packages/shared/src/contract.ts).

## Conventions

- All paths are under `/api`. Success uses `{ data: T }`. Failure uses `{ error: { code: string, message: string } }` and an appropriate HTTP error status. The code is stable for clients and the message is safe to display. The draft uses `INVALID_INPUT` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404) and `CONFLICT` (409) for the corresponding cases.
- IDs are opaque strings. Timestamps are ISO 8601 UTC strings ending in `Z`. The server provides event times and session deadlines. A requested invitation start time is client input, validated and confirmed by the server.
- Health is public. The frontend signs in with Google through Clerk and sends a Clerk session token as `Authorization: Bearer <token>` to authenticated endpoints. The server resolves the acting user from that credential. Require ownership of a buddy relationship or participation in a session or invitation before exposing it or accepting a mutation. Treat inaccessible resources as missing.
- Successful routes return HTTP 200 with the response type below inside `data`. Requests with a body use JSON. `Acknowledged` is `{ ok: true }`.

## Routes

| Method and path | JSON body | Response data |
| --- | --- | --- |
| `GET /health` | — | `Health` (`{ ok: true }`) |
| `GET /state` | — | `State` |
| `POST /onboarding` | `OnboardingInput` | `State` |
| `POST /queue` | `QueueInput` | `State` |
| `POST /queue/cancel` | — | `State` |
| `POST /sessions/:id/accept` | `AcceptSessionInput` | `State` |
| `POST /sessions/:id/end` | — | `State` |
| `POST /sessions/:id/audio-token` | — | `AudioToken` |
| `POST /sessions/:id/feedback` | `FeedbackInput` | `Acknowledged` |
| `GET /buddies` | — | `Buddy[]` |
| `DELETE /buddies/:id` | — | `Acknowledged` |
| `GET /invites` | — | `Invitation[]` |
| `POST /invites` | `InviteInput` | `Invitation` |
| `POST /invites/:id/respond` | `RespondToInviteInput` | `Invitation` |
| `POST /blocks` | `BlockInput` | `Acknowledged` |
| `POST /reports` | `ReportInput` | `Acknowledged` |

## Request and response types

| Type | Shape |
| --- | --- |
| `OnboardingInput` | Strict JSON object containing `language: string`, `isAdult: true` and optional `gymCode: string`. Both strings are trimmed and must be nonempty when supplied. |
| `Profile` | `id: string` (ShowUp ID), `displayName: string`, `imageUrl: string \| null` (URL), `language: string`, `gymId: string \| null` |
| `QueueInput` | `durationMinutes: 10 \| 15 \| 20`, `allowRemote: boolean` |
| `State` | `serverTime: string` and either `{ onboardingRequired: true, profile: null, activity: { status: "idle" } }` or `{ onboardingRequired: false, profile: Profile, activity: Activity }`. In Milestone 1, activity is always idle. |
| `Activity` | Discriminated by `status`. `idle` has no payload. `searching` has `queue: QueueInput` and `queuedAt`. `matched` has `match: Match`. `active` has `session: Session`. `ended` has `match: Match`, nullable `startedAt` and `endedAt`. |
| `Match` | `id`, `companion` (public `id`, `displayName`, `language`), `durationMinutes`, `sameGym: boolean`, `matchedAt`, nullable `yourAcceptedMode` and `companionAcceptedMode` |
| `Session` | `Match` fields plus `mode`, `startedAt`, `scheduledEndAt`. The session keeps the match ID. |
| `AcceptSessionInput` | `mode: "audio" \| "in_person"`. This mode enum also applies to sessions and invitations. |
| `AudioToken` | `url`, `roomName`, `token`, `expiresAt` |
| `FeedbackInput` | `runItBack: boolean` |
| `Buddy` | Relationship `id`, public `companion`, `connectedAt` |
| `InviteInput` | `buddyId`, `startsAt`, `durationMinutes`, `mode` |
| `Invitation` | `InviteInput` fields plus `id`, `proposedBy` (ShowUp user ID), `status: "pending" \| "accepted" \| "declined"`, `createdAt` |
| `RespondToInviteInput` | `response: "accept" \| "decline"` |
| `BlockInput` | `userId` |
| `ReportInput` | `userId`, `reason`, optional `sessionId` |

## Lifecycle and privacy

- State reads report whether a completed ShowUp profile exists. Onboarding creates it from the verified Clerk identity and saves the language, adult confirmation and optional gym membership. Read the name and photo from Clerk. Use `ShowUp member` when a name is missing and `null` when a photo is missing. Match the gym code exactly after trimming. Omitting it gives a null `gymId`. Repeating onboarding with a valid body returns the saved profile and preserves the original choices.
- For state and onboarding, missing or rejected credentials and pending Clerk sessions return `401 UNAUTHORIZED`. An invalid onboarding body returns `400 INVALID_INPUT`. An unknown gym code for a new profile returns `400 INVALID_GYM_CODE`. Missing Worker auth configuration or a failed Clerk profile lookup returns `503 SERVICE_UNAVAILABLE`. Unexpected Worker errors return `500 INTERNAL_ERROR`. See the [backend handoff](BACKEND-HANDOFF.md) for integration details.
- Responses omit Clerk user and session identifiers, authentication tokens, email addresses, adult confirmation and gym codes.
- Keep at most one queue entry or live match per user. Pair atomically, preferring eligible same-gym entries with a common language and duration. A pair outside the same gym community is eligible only when both allow remote matching. Recheck availability and blocks in the pairing operation.
- Use REST polling of `GET /state` while searching, matched or active. Cancel only a pending search. Use the session end route to leave after pairing. Both participants must accept the same mode before activation. In-person acceptance confirms the participant is at the shared gym. The server sets the activity deadline when the session starts and makes end requests safe to retry.
- Issue short-lived, room-scoped audio tokens only to participants of an active audio session. Joining requires an explicit user action and starts muted. Follow the PRD's recording and camera restrictions.
- Accept feedback from participants only after a workout session has started and ended. Both choices return the same acknowledgment. Create at most one buddy connection per pair, atomically, when both have privately chosen Run It Back and neither has blocked the other. The connection becomes visible via `GET /buddies`. Keep individual choices out of state, feedback responses and notifications.
- Only connected buddies can invite one another. The proposal counts as the sender's confirmation. Only the recipient may accept or decline. Validate that a proposed start is in the future and that an in-person invite belongs to a shared gym.
- A block in either direction prevents pairing, buddy creation and invitations. End the pair's current session, revoke ongoing audio access, remove their buddy connection and hide their invitations. Keep the blocker and reports private. Where a report includes a session ID, verify the reporter and reported user were its participants.

## Implementation direction

Use one SQLite-backed Durable Object for pilot state and a REST API with polling. The backend will issue LiveKit Cloud room tokens. Agree on any contract edits in the same change as the shared schemas before implementing affected routes.
