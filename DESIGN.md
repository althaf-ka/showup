# ShowUp design system

ShowUp helps adults find company for a short walk or light cardio. The interface should feel like an athletic editorial with the calm of a two-person call. Its signature is a shared countdown above two equally prominent people, with clear audio status and controls within easy reach.

Use this document for frontend design decisions, the [PRD](docs/PRD.md) for scope and privacy, and the [approved API contract, once available](docs/CONTRACT.md), for integration. The approved M2 contract covers Clerk onboarding, gym visits, workouts, safety, buddies, and invitations. The [handoff](docs/HANDOFF.md) records milestone status. The [design references](docs/design-references/README.md) record the evidence and decisions behind this system.

## Visual identity

- Lead with one strong headline, one clear next action, and enough space to read either while distracted. Use matter-of-fact copy such as “Find a companion,” “Waiting for your companion,” and “Session ended.” Use **Run It Back** for the established product action and explain it in plain language where it first appears.
- Build hierarchy with type, spacing, and dividers. Use the raised surface for input grouping and dialogs. Use lime for primary actions, selected controls, and keyboard focus, with a text, border, or shape cue alongside color. Use flat fills and solid backgrounds. Skip gradients, glass effects, decorative badges, ornamental icons, and grids of cards.
- Confine editorial photography to the welcome screen. Use one owned or licensed image of adults doing everyday light cardio, with natural light, believable gym details, and relaxed posture. Use the supplied portrait artwork as the full-viewport welcome background. Keep the wordmark at the top and the headline and action at the bottom, with a dark scrim behind the text for contrast. Crop responsively without obscuring the subject. Use empty alt text when the image is purely decorative. The layout works without an image while suitable photography is unavailable. Use initials for participants when authorized profile data provides only names, with the same treatment for both people.

## Foundations and tokens

Declare colors, fonts, spacing, radii, and motion in a shared CSS token block. Map Tailwind utilities to those roles and use semantic roles in components.

| Color token | Value | Use |
| --- | --- | --- |
| `--color-canvas` | `#101110` | Default page and active session background |
| `--color-surface` | `#1D1F1C` | Inputs, dialogs, and grouped controls |
| `--color-text` | `#F5F5EF` | Primary text on canvas or surface |
| `--color-text-secondary` | `#A1A49C` | Supporting text on canvas or surface |
| `--color-action`, `--color-focus` | `#D4FA48` | Primary fill, selected outline, and focus ring on dark surfaces |
| `--color-on-action` | `#101110` | Text and icons on the primary action |
| `--color-outline` | `#6B7066` | Interactive boundaries and dividers |
| `--color-warning` | `#F5CB74` | Recoverable issues on dark surfaces |
| `--color-danger` | `#FF9388` | Errors and destructive actions on dark surfaces |

Primary and secondary text reach at least 15.17:1 and 6.57:1 on the specified dark backgrounds. Text on the primary fill reaches 15.83:1. The interactive outline reaches at least 3:1 against either dark background. Use a dark offset between the lime focus outline and a lime control so both edges remain distinguishable. Keep labels on solid backgrounds and verify contrast for each actual pairing.

| Type role | Family and weight | Size / line height |
| --- | --- | --- |
| Session countdown | Barlow Condensed 700 | 72–120 px equivalent, with fixed-width digit slots and a stable colon |
| Screen title | Barlow Condensed 700 | 40 / 40 px equivalent |
| Section heading | Barlow Condensed 700 | 28 / 32 px equivalent |
| Names, actions, and form labels | Inter 600 | 16 / 24 px equivalent |
| Body | Inter 400 | 16 / 24 px equivalent |
| Supporting and status text | Inter 400–600 | 14 / 20 px equivalent |

Implement type in `rem` with a legible fallback. Use tabular numerals if supported and fixed-width digit slots through font loading. Keep headings and labels in sentence case. Use Lucide at 20–24 px with consistent stroke weight. Pair icons with visible text for essential controls and give icon-only buttons an accessible name. Mark icons decorative when adjacent text already names the action.

Use spacing steps of 4, 8, 12, 16, 20, 24, 32, 40, 48, and 64 px. Default to 20 px inline gutters and 16 px below 360 CSS px. Use 8 px control corners, 12 px dialog corners, and circular identity marks. Primary buttons have a 52 px minimum height. Every interactive target has at least a 44 × 44 CSS px hit area.

## Component anatomy

| Component | Anatomy and behavior |
| --- | --- |
| App shell | One main heading, a main content region, and a short labeled navigation for **Work out** and **Buddies** when idle. Matching and session flows use their own header and purpose-specific actions. |
| Buttons | Solid lime with dark text for the primary action, outline or text for secondary actions, and danger text or outline for destructive actions. Define default, hover where supported, pressed, focus-visible, pending, disabled, and error recovery states. Pending actions preserve their dimensions and prevent repeat submissions. Place actionable errors beside the action that triggered them. |
| Fields and choices | Visible label, control, optional help, and reserved space for validation when needed. Use native semantics for groups, checkboxes, and fields. Duration uses one horizontal row with an underline marking the selection. Checkbox rows sit directly on the canvas with a visible checkmark when selected. Associate help and errors programmatically with the input and preserve values on failure. |
| Participant identity | Equal-sized identity mark, display name, and audio status. The local participant also has a “You” label. Names wrap without widening the columns. A steady outline plus “Speaking” indicates speech without moving the layout. Reserve the same status area for both participants. |
| Status and retry | Pair a brief plain-language status with a next action when recovery is available. Use a static loading placeholder shaped like the eventual content. Use inline status for recoverable problems and reserve dismissible dialogs for decisions that require focus. |
| Safety menu and dialog | Labeled “Safety” trigger opens **Block** and **Report**. A block confirmation explains that the session and connection with that person will end. Report uses a reason field and acknowledges successful submission privately. Dialogs have a title, dismiss action, deliberate focus placement, and focus restoration. **Leave session** remains outside the menu. |

## Screen layouts and transitions

### Welcome and onboarding

Use the ShowUp wordmark, one editorial headline, a short line about finding company for light cardio, and **Continue with Google** through Clerk’s sign-in flow. Show a stable loading state while the signed-in app checks `GET /api/state`. On failure, offer a retry or return to Clerk when authentication has expired. Authenticated requests use the Clerk session token at runtime. Keep secrets and tokens out of UI and logs.

When onboarding is required, show a single form in this order: language preference, adult confirmation, and optional gym community membership. Adult confirmation starts unchecked. Keep entries on validation or request failures and focus the first invalid field after submission. Gym switching and visits follow the [approved frontend integration sequence](docs/BACKEND-HANDOFF.md#frontend-integration). Preserve the gym link through sign-in, ask before joining or switching, and allow onboarding without a gym. Show “Gym community linked” after joining. Check-in is a separate action. Show active visit expiry with options to extend or check out. Never display raw codes or infer someone’s current location from membership.

### Workout setup, search, and match

- **Setup.** Put the 10, 15, and 20 minute choices above the remote opt-in and **Find a companion**. Default to 15 minutes and remote matching off. Explain that ShowUp looks for a common language and duration, prioritizes people checked in at the same gym, and requires both people to opt in to remote matching outside a shared active visit.
- **Searching.** Keep the selected duration and remote preference visible. Provide **Cancel search** and **Continue solo**. Both exit matchmaking once cancellation is confirmed. Continuing solo returns to setup with a brief acknowledgment and starts no tracked session. If pairing wins the cancellation race, refresh state and use the paired flow’s leave action. Use plain progress copy with no fabricated queue position or estimate.
- **Matched.** Show the companion’s name, common language, duration, and same-community context when available. Present audio and eligible in-person modes with concise descriptions. Accepting in person explicitly confirms the user is at the shared gym. Keep the match details and leave action visible while waiting. If the approved state indicates mismatched modes, explain that both people must agree and use the approved acceptance behavior to resolve it. Route into the session only when the server confirms activation.

### Active session

Use three regions in reading order. The top holds a short session-mode label and the safety trigger. The center holds the largest element, the `MM:SS` countdown with a “Time left” label, followed by two equal participant columns. The bottom holds the labeled audio controls and **Leave session**, within thumb reach and above the bottom safe area. The screen has no global navigation. Keep the identities and controls in consistent positions across audio states.

Derive remaining time from the server deadline and server time. Resync on a fresh state response and on return to the foreground. At zero, hold `00:00` and show “Finishing session” until the server confirms the end. During state connection loss, keep the last known deadline visible with an explicit reconnecting status and refresh before showing a completion result.

| Mode or state | Presentation and next action |
| --- | --- |
| Audio ready | **Join audio** is explicit. Explain that the microphone starts muted. |
| Joining | Show “Joining audio” with the action pending. The timer and leave stay available. |
| Connected, muted | Show “Muted” and offer **Unmute**. If the companion is audible while the local mic is muted, the local user is listening. |
| Connected, mic on | Show “Mic on” and offer **Mute**. Show “Speaking” only when the audio client reports speech. |
| Microphone denied | Explain how to allow microphone access in the browser and offer retry. Keep listening available when the audio connection supports it. |
| Reconnecting | Keep the timer and leave available. Identify whether the issue is with session updates or audio. Never unmute as a side effect of recovery. |
| Audio disconnected | Offer **Rejoin audio** after a terminal audio disconnect. Rejoining starts muted. If the companion’s audio is unavailable, describe audio status without claiming they left the workout. |
| In person | Keep the countdown, identities, safety, and leave controls. Omit audio status and microphone controls. |

If leave is invoked during a network loss, stop local audio immediately. Show the server end as pending until acknowledged and allow retry. Use the authoritative result when the peer leaves or a block ends the session. Keep block and report details private. The experience uses no cameras, recordings, or location tracking. Starting and ending a normal session requires no device interaction during the workout after setup and audio consent.

### Completion, buddies, and invitations

- **Completion.** Lead with “Session complete” for a confirmed scheduled end or “Session ended” for an early end. Frame the experience around the shared session. Omit verified-exercise claims and performance figures. Only sessions that started and ended are eligible for feedback. Explain that **Run It Back** creates a buddy only when both people choose it. **Run It Back** and **Finish** receive the same acknowledgment. Do not show pending votes, rejection copy, or response timing. Display a connection only when it appears in the approved buddies data.
- **Buddies.** Use a list of names with an action to propose a workout. The empty state explains how a connection is formed and offers **Find a companion**. Use the buddy relationship’s actions for proposing a workout or removing the relationship. Keep block and report available through the safety pattern when applicable.
- **Invitations.** Show buddy, local date and time, duration, mode, and status. Use local date and time for input and display, with timezone context, and submit the approved UTC representation. Validate future dates and surface server eligibility errors for in-person plans. Show sent and received pending states and accepted or declined results. The proposal counts as the sender’s confirmation. Only the recipient gets explicit accept and decline actions. Preserve inputs on recovery.

### Shared state rules

Initial load uses a stable placeholder and a short status. Background refresh preserves the current view. A failed refresh leaves the last known content visible when safe, labels it as stale, and offers retry. Empty states appear only after a successful empty result. Denied permission explains what to change and which actions still work. Validation errors preserve inputs. Network and server errors explain what to retry without exposing internal details. Mark mock mode visibly whenever a mock adapter supplies the experience.

## Responsive behavior, motion, and accessibility

- Center the app’s single-column layout at a maximum width of 560 CSS px. The welcome artwork extends across the viewport. Use `min-height: 100vh` as a fallback and `min-height: 100dvh` where supported. Apply safe-area padding at the shell and bottom action region. Account for this region in the scroll area so it never covers content. At short heights and when the keyboard opens, let the page scroll and keep focused controls reachable. Allow navigation and actions to wrap or stack when zoom or text size requires it.
- Use 120 ms control feedback and 180 ms state transitions, using opacity or transform for motion. Show content immediately. Keep the timer stable, and use a steady speaking outline. Under reduced motion, remove nonessential animations and transitions. State and consent remain legible without movement, color, or sound.
- Use semantic headings, forms, buttons, and fieldsets. Provide visible `:focus-visible` outlines. Keep focus on the current action through background refresh and move it intentionally on navigation, validation, or modal entry. Restore dialog focus to its trigger or the nearest remaining control. Use a polite status region for important transitions. Keep per-second timer ticks and transient speech activity out of the live region. Give the countdown an accessible “Time left” label that can be read on demand.

## Frontend acceptance

| Area | Verify during implementation |
| --- | --- |
| Layout and access | Narrow and short screens, longer names, portrait and landscape, desktop cap, safe areas, visible mobile keyboard, 200% zoom, keyboard-only operation, screen reader, reduced motion, visual focus, and 44 px hit targets. |
| Match and session | Loading and errors; search cancellation and pairing race; waiting and mismatched acceptance; synced timer on two phones and after foregrounding; audio permission denied; audio-only and state-only disconnects; reconnect, explicit rejoin, immediate local leave, and retry. |
| Privacy and safety | Audio starts muted and never unmutes on recovery. An unstarted match offers no feedback. Unilateral Run It Back stays private. The blocked pair cannot rematch. Reports are private and no UI exposes credentials, membership codes, or exact location. |
| Two-phone demo | Both users sign in with Google and onboard into the same gym community, match and accept, establish two-way audio, end the session, mutually connect, and confirm a future workout. Label any mock behavior in the demo. |
