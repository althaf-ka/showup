# ShowUp API contract

**Pending joint approval.** Both developers must approve this draft before feature implementation. The scaffold serves `GET /api/health`. The remaining routes below describe the proposed interface. The browser and Worker share types and validation schemas from `@showup/shared` in [contract.ts](../packages/shared/src/contract.ts).

**Authentication revision pending.** Clerk with Google-only sign-in supersedes the guest authentication draft below. The frontend will send a Clerk session token as `Authorization: Bearer <token>` and call `GET /api/state` after sign-in to determine whether onboarding is required. Await the revised request and response types and shared schemas before implementing the affected routes.

## Conventions

- All paths are under `/api`. Success uses `{ data: T }`. Failure uses `{ error: { code: string, message: string } }` and an appropriate HTTP error status. The code is stable for clients and the message is safe to display. The draft uses `INVALID_INPUT` (400), `UNAUTHORIZED` (401), `NOT_FOUND` (404) and `CONFLICT` (409) for the corresponding cases.
- IDs are opaque strings. Timestamps are ISO 8601 UTC strings ending in `Z`. The server provides event times and session deadlines. A requested invitation start time is client input, validated and confirmed by the server.
- Health and guest creation are public. Other endpoints use `Authorization: Bearer <guestToken>`. Resolve the acting guest from that credential. Require ownership of a buddy relationship or participation in a session or invitation before exposing it or accepting a mutation. Treat inaccessible resources as missing.
- Successful routes return HTTP 200 with the response type below inside `data`. Requests with a body use JSON. `Acknowledged` is `{ ok: true }`.

## Routes

| Method and path | JSON body | Response data |
| --- | --- | --- |
| `GET /health` | — | `Health` (`{ ok: true }`) |
| `POST /guest` | `GuestInput` | `Guest` |
| `GET /state` | — | `State` |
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
| `GuestInput` | `displayName`, `language`, `isAdult: true`, optional `gymCode` |
| `Guest` | `profile: Profile`, `guestToken` |
| `Profile` | `id`, `displayName`, `language`, nullable `gymId` |
| `QueueInput` | `durationMinutes: 10 \| 15 \| 20`, `allowRemote: boolean` |
| `State` | `profile: Profile`, `activity: Activity`, `serverTime` |
| `Activity` | Discriminated by `status`. `idle` has no payload. `searching` has `queue: QueueInput` and `queuedAt`. `matched` has `match: Match`. `active` has `session: Session`. `ended` has `match: Match`, nullable `startedAt` and `endedAt`. |
| `Match` | `id`, `companion` (public `id`, `displayName`, `language`), `durationMinutes`, `sameGym: boolean`, `matchedAt`, nullable `yourAcceptedMode` and `companionAcceptedMode` |
| `Session` | `Match` fields plus `mode`, `startedAt`, `scheduledEndAt`. The session keeps the match ID. |
| `AcceptSessionInput` | `mode: "audio" \| "in_person"`. This mode enum also applies to sessions and invitations. |
| `AudioToken` | `url`, `roomName`, `token`, `expiresAt` |
| `FeedbackInput` | `runItBack: boolean` |
| `Buddy` | Relationship `id`, public `companion`, `connectedAt` |
| `InviteInput` | `buddyId`, `startsAt`, `durationMinutes`, `mode` |
| `Invitation` | `InviteInput` fields plus `id`, `proposedBy` (guest ID), `status: "pending" \| "accepted" \| "declined"`, `createdAt` |
| `RespondToInviteInput` | `response: "accept" \| "decline"` |
| `BlockInput` | `userId` |
| `ReportInput` | `userId`, `reason`, optional `sessionId` |

## Lifecycle and privacy

- Validate a supplied gym code during guest creation. A guest without a code has a null `gymId`. Never include a membership code or bearer credential in another guest's view.
- Keep at most one queue entry or live match per guest. Pair atomically, preferring eligible same-gym entries with a common language and duration. A pair outside the same gym community is eligible only when both allow remote matching. Recheck availability and blocks in the pairing operation.
- Use REST polling of `GET /state` while searching, matched or active. Cancel only a pending search. Use the session end route to leave after pairing. Both participants must accept the same mode before activation. In-person acceptance confirms the participant is at the shared gym. The server sets the activity deadline when the session starts and makes end requests safe to retry.
- Issue short-lived, room-scoped audio tokens only to participants of an active audio session. Joining requires an explicit user action and starts muted. Follow the PRD's recording and camera restrictions.
- Accept feedback from participants only after a workout session has started and ended. Both choices return the same acknowledgment. Create at most one buddy connection per pair, atomically, when both have privately chosen Run It Back and neither has blocked the other. The connection becomes visible via `GET /buddies`. Keep individual choices out of state, feedback responses and notifications.
- Only connected buddies can invite one another. The proposal counts as the sender's confirmation. Only the recipient may accept or decline. Validate that a proposed start is in the future and that an in-person invite belongs to a shared gym.
- A block in either direction prevents pairing, buddy creation and invitations. End the pair's current session, revoke ongoing audio access, remove their buddy connection and hide their invitations. Keep the blocker and reports private. Where a report includes a session ID, verify the reporter and reported guest were its participants.

## Implementation direction

Use one SQLite-backed Durable Object for pilot state and a REST API with polling. The backend will issue LiveKit Cloud room tokens. Agree on any contract edits in the same change as the shared schemas before implementing affected routes.
