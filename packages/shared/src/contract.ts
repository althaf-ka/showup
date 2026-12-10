import type { ZodType } from "zod";
import { z } from "zod";

const id = z.string().min(1);
const utcTimestamp = z.iso.datetime();
const nonEmptyText = z.string().trim().min(1);
const durationMinutes = z.literal([10, 15, 20]);
const sessionMode = z.enum(["audio", "in_person"]);

export const workoutLanguages = ["English", "Hindi", "Malayalam", "Spanish", "French"] as const;

const languageNames = new Map([
  ["en", "English"], ["hi", "Hindi"], ["ml", "Malayalam"], ["es", "Spanish"], ["fr", "French"],
  ...workoutLanguages.map((name): [string, string] => [name.toLowerCase(), name]),
]);

export function workoutLanguageName(language: string): string {
  return languageNames.get(language.toLowerCase()) ?? language;
}

export type ApiSuccess<T> = { data: T };

export const apiFailureSchema = z.object({
  error: z.object({ code: nonEmptyText, message: nonEmptyText }),
});

export type ApiFailure = z.infer<typeof apiFailureSchema>;
export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export function apiSuccessSchema<T extends ZodType>(data: T) {
  return z.object({ data });
}

export const healthSchema = z.object({ ok: z.literal(true) });
export type Health = z.infer<typeof healthSchema>;

export const acknowledgedSchema = z.object({ ok: z.literal(true) });
export type Acknowledged = z.infer<typeof acknowledgedSchema>;

export const onboardingInputSchema = z.strictObject({
  language: nonEmptyText,
  isAdult: z.literal(true),
  gymCode: nonEmptyText.optional(),
});
export type OnboardingInput = z.infer<typeof onboardingInputSchema>;

const companionSchema = z.object({
  id,
  displayName: nonEmptyText,
  language: nonEmptyText,
});

export const profileSchema = companionSchema.extend({
  imageUrl: z.url().nullable(),
  gymId: id.nullable(),
});
export type Profile = z.infer<typeof profileSchema>;

export const gymResolveInputSchema = z.strictObject({ gymCode: nonEmptyText });
export const gymJoinInputSchema = gymResolveInputSchema.extend({ switchFromGymId: id.optional() });
export const gymCheckInInputSchema = z.strictObject({
  checkInVersion: id,
  gymCode: nonEmptyText.optional(),
});
export const gymCheckoutInputSchema = z.strictObject({ visitId: id });
export const gymExtendInputSchema = gymCheckoutInputSchema.extend({ visitVersion: id });
export const gymVisitSchema = z.object({
  id,
  gymId: id,
  checkedInAt: utcTimestamp,
  expiresAt: utcTimestamp,
  version: id,
});
export type GymVisit = z.infer<typeof gymVisitSchema>;

export const queueInputSchema = z.strictObject({
  durationMinutes,
  allowRemote: z.boolean(),
  // Existing clients may still send selected languages. New clients use the profile language preference.
  fallbackLanguages: z.array(z.enum(workoutLanguages)).max(workoutLanguages.length).optional(),
});
export type QueueInput = z.infer<typeof queueInputSchema>;
export const queueJoinInputSchema = queueInputSchema.extend({ joinVersion: id });
export type QueueJoinInput = z.infer<typeof queueJoinInputSchema>;
export const searchInputSchema = z.strictObject({ searchId: id });

export const matchSchema = z.object({
  id,
  companion: companionSchema,
  sharedLanguage: nonEmptyText.nullable(),
  durationMinutes,
  sameGym: z.boolean(),
  matchedAt: utcTimestamp,
  acceptBy: utcTimestamp,
  availableModes: z.array(sessionMode),
  yourAcceptedMode: sessionMode.nullable(),
  companionAcceptedMode: sessionMode.nullable(),
});
export type Match = z.infer<typeof matchSchema>;

export const sessionSchema = matchSchema.extend({
  mode: sessionMode,
  startedAt: utcTimestamp,
  scheduledEndAt: utcTimestamp,
});
export type Session = z.infer<typeof sessionSchema>;

const idleActivitySchema = z.object({ status: z.literal("idle") });

export const endedActivitySchema = z.object({
  status: z.literal("ended"),
  match: matchSchema,
  startedAt: utcTimestamp.nullable(),
  endedAt: utcTimestamp,
  reason: z.enum(["completed", "declined", "expired", "left", "failed"]),
  feedbackUntil: utcTimestamp.nullable(),
});
export type EndedActivity = z.infer<typeof endedActivitySchema>;

export const activitySchema = z.discriminatedUnion("status", [
  idleActivitySchema,
  z.object({
    status: z.literal("searching"),
    queue: queueInputSchema,
    queuedAt: utcTimestamp,
    searchId: id,
    expiresAt: utcTimestamp,
  }),
  z.object({ status: z.literal("matched"), match: matchSchema }),
  z.object({ status: z.literal("active"), session: sessionSchema }),
  endedActivitySchema,
]);
export type Activity = z.infer<typeof activitySchema>;

export const stateSchema = z.discriminatedUnion("onboardingRequired", [
  z.object({
    onboardingRequired: z.literal(true),
    profile: z.null(),
    activity: idleActivitySchema,
    serverTime: utcTimestamp,
    gymVisit: z.null(),
    gymCheckInVersion: z.null(),
    queueJoinVersion: z.null(),
    lastSession: z.null(),
    buddyAvailability: z.null(),
  }),
  z.object({
    onboardingRequired: z.literal(false),
    profile: profileSchema,
    activity: activitySchema,
    serverTime: utcTimestamp,
    gymVisit: gymVisitSchema.nullable(),
    gymCheckInVersion: id.nullable(),
    queueJoinVersion: id.nullable(),
    lastSession: endedActivitySchema.nullable(),
    buddyAvailability: z.lazy(() => buddyAvailabilitySchema),
  }),
]);
export type State = z.infer<typeof stateSchema>;

export const acceptSessionInputSchema = z.strictObject({ mode: sessionMode });
export type AcceptSessionInput = z.infer<typeof acceptSessionInputSchema>;

export const audioTokenSchema = z.object({
  url: z.url(),
  roomName: nonEmptyText,
  token: z.string().min(1),
  expiresAt: utcTimestamp,
});
export type AudioToken = z.infer<typeof audioTokenSchema>;

export const feedbackInputSchema = z.strictObject({ runItBack: z.boolean() });
export type FeedbackInput = z.infer<typeof feedbackInputSchema>;

export const buddyAvailabilityInputSchema = z.strictObject({ available: z.boolean() });
export type BuddyAvailabilityInput = z.infer<typeof buddyAvailabilityInputSchema>;

export const buddyAvailabilitySchema = z.object({
  available: z.boolean(),
  until: utcTimestamp.nullable(),
});
export type BuddyAvailability = z.infer<typeof buddyAvailabilitySchema>;

export const buddySchema = z.object({
  id,
  companion: companionSchema.extend({ imageUrl: profileSchema.shape.imageUrl.optional() }),
  connectedAt: utcTimestamp,
  availability: buddyAvailabilitySchema,
});
export type Buddy = z.infer<typeof buddySchema>;

export const scheduledInviteInputSchema = z.strictObject({
  buddyId: id,
  startsAt: utcTimestamp,
  durationMinutes,
  mode: sessionMode,
});
export const immediateInviteInputSchema = z.strictObject({
  buddyId: id,
  immediate: z.literal(true),
  durationMinutes,
  mode: sessionMode,
});
export const inviteInputSchema = z.union([
  scheduledInviteInputSchema,
  immediateInviteInputSchema,
]);
export type InviteInput = z.infer<typeof inviteInputSchema>;

export const invitationSchema = z.object({
  id,
  buddyId: id,
  proposedBy: id,
  kind: z.enum(["scheduled", "immediate"]),
  startsAt: utcTimestamp,
  expiresAt: utcTimestamp,
  durationMinutes,
  mode: sessionMode,
  status: z.enum(["pending", "accepted", "declined", "cancelled", "expired"]),
  createdAt: utcTimestamp,
});
export type Invitation = z.infer<typeof invitationSchema>;

export const respondToInviteInputSchema = z.strictObject({
  response: z.enum(["accept", "decline"]),
});
export type RespondToInviteInput = z.infer<typeof respondToInviteInputSchema>;

export const blockInputSchema = z.strictObject({ userId: id });
export type BlockInput = z.infer<typeof blockInputSchema>;

export const reportInputSchema = z.strictObject({
  userId: id,
  sessionId: id.optional(),
  reason: nonEmptyText.max(500),
});
export type ReportInput = z.infer<typeof reportInputSchema>;
