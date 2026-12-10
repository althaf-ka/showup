# ShowUp

**Meet. Move. Repeat.**

Cardio can feel repetitive, approaching unfamiliar gym members can be awkward, and working out alone can make it harder to stay motivated. ShowUp helps adults who go to the gym alone find company for comfortable walking or other light cardio. The hypothesis is that enjoyable social workouts make people more willing to return.

## Core journey

1. Sign in with Google through Clerk. ShowUp uses Clerk's sign-in flow. After sign-in, check the user's state and show onboarding if needed. Onboarding asks for a language preference, adult confirmation and an optional gym community code. ShowUp takes the user's name and profile picture from Clerk. Returning users with a completed profile skip onboarding.
2. Choose up to 10, 15 or 20 minutes, decide whether remote company is acceptable and optionally select other languages they can speak.
3. Try the preferred language first, then include selected languages after a short wait. Pair people who share an eligible language and use the shorter workout length when durations differ. Prioritize people in the same gym community among equally preferred language matches and allow remote matches only when both opt in. Show the shared language and workout length before acceptance. Let users cancel or continue solo.
4. Both accept the match before beginning. Provide an audio-only session with a shared timer and mute, leave, block and report controls. If both agree and are physically at the same gym, they may meet in person.
5. After the workout, privately choose **Run It Back** or finish. Create a buddy connection only if both say yes. Keep unilateral choices and rejections private.
6. Buddies can propose a future workout online or in person at their shared gym. Both confirm the plan.

## Scope

- **P0 for the demo:** Google sign-in, onboarding, gym membership, matching, audio, session lifecycle, safety controls, mutual Run It Back, buddies and next-workout proposals and acceptance.
- **P1 after P0:** Lock In (flexible shared weekly workout goals), personal progress, Hype reactions and optional static conversation starters. These work without AI.
- **Out of scope:** Full chat, feeds, swiping, XP, Gym Bonds, leaderboards, workout planning, GPS, wearables, treadmill integration, AI coaching and gym management.

## Consent and safety

- Keep audio opt-in and initially muted. Do not record audio, enable cameras or track exact location.
- A gym code establishes community membership. Physical presence is self-reported.
- Let people stop or leave at any time. Users must be able to participate without interacting with their phones while the treadmill is moving.
- Avoid claims about verified exercise or proven improvements in consistency.

## Demo acceptance

- On two real phones, users sign in with Google, complete onboarding, join the same gym community, match, accept, establish two-way audio, end a short demo session, mutually connect and confirm a future workout.
- A unilateral Run It Back produces no connection. A blocked pair cannot rematch.
- Clearly label any mock behavior shown in the demo.
