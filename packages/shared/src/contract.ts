import type { ZodType } from "zod";
import { z } from "zod";

const id = z.string().min(1);
const utcTimestamp = z.iso.datetime();
const nonEmptyText = z.string().trim().min(1);
const durationMinutes = z.literal([10, 15, 20]);
const sessionMode = z.enum(["audio", "in_person"]);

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

export const queueInputSchema = z.strictObject({
  durationMinutes,
  allowRemote: z.boolean(),
});
export type QueueInput = z.infer<typeof queueInputSchema>;

export const matchSchema = z.object({
  id,
  companion: companionSchema,
  durationMinutes,
  sameGym: z.boolean(),
  matchedAt: utcTimestamp,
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

export const activitySchema = z.discriminatedUnion("status", [
  idleActivitySchema,
  z.object({
    status: z.literal("searching"),
    queue: queueInputSchema,
    queuedAt: utcTimestamp,
  }),
  z.object({ status: z.literal("matched"), match: matchSchema }),
  z.object({ status: z.literal("active"), session: sessionSchema }),
  z.object({
    status: z.literal("ended"),
    match: matchSchema,
    startedAt: utcTimestamp.nullable(),
    endedAt: utcTimestamp,
  }),
]);
export type Activity = z.infer<typeof activitySchema>;

export const stateSchema = z.discriminatedUnion("onboardingRequired", [
  z.object({
    onboardingRequired: z.literal(true),
    profile: z.null(),
    activity: idleActivitySchema,
    serverTime: utcTimestamp,
  }),
  z.object({
    onboardingRequired: z.literal(false),
    profile: profileSchema,
    activity: activitySchema,
    serverTime: utcTimestamp,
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

export const buddySchema = z.object({
  id,
  companion: companionSchema,
  connectedAt: utcTimestamp,
});
export type Buddy = z.infer<typeof buddySchema>;

export const inviteInputSchema = z.strictObject({
  buddyId: id,
  startsAt: utcTimestamp,
  durationMinutes,
  mode: sessionMode,
});
export type InviteInput = z.infer<typeof inviteInputSchema>;

export const invitationSchema = inviteInputSchema.extend({
  id,
  proposedBy: id,
  status: z.enum(["pending", "accepted", "declined"]),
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
  reason: nonEmptyText,
});
export type ReportInput = z.infer<typeof reportInputSchema>;
