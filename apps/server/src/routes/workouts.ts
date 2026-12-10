import {
  acceptSessionInputSchema, blockInputSchema, buddyAvailabilityInputSchema, feedbackInputSchema,
  gymCheckInInputSchema, gymCheckoutInputSchema, gymExtendInputSchema, gymJoinInputSchema, gymResolveInputSchema,
  inviteInputSchema, queueJoinInputSchema, reportInputSchema, respondToInviteInputSchema, searchInputSchema,
} from "@showup/shared";
import { Hono, type Context } from "hono";
import { requireSession, type SessionEnv } from "../auth";
import { apiError } from "../error";
import { respond, type Result } from "../policy";
import type { ShowUpState } from "../showup-state";

type ApiContext = Context<SessionEnv>;
type Store = DurableObjectStub<ShowUpState>;
type InputSchema<T> = { safeParse(input: unknown): { success: true; data: T } | { success: false } };

function store(c: ApiContext): Store {
  return c.env.SHOWUP_STATE.getByName("showup");
}

function read<R extends Promise<Result<object>>>(apply: (store: Store, clerkId: string) => R) {
  return async (c: ApiContext) => respond(c, await apply(store(c), c.var.clerkUserId));
}

async function body<T, R extends Promise<Result<object>>>(
  c: ApiContext, schema: InputSchema<T>, apply: (input: T) => R,
) {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) return c.json(apiError("INVALID_INPUT", "Check the request fields and try again"), 400);
  return respond(c, await apply(parsed.data));
}

export const workouts = new Hono<SessionEnv>()
  .post("/api/gyms/resolve", requireSession, (c) =>
    body(c, gymResolveInputSchema, (input) => store(c).resolveGym(input.gymCode)))
  .post("/api/gyms/join", requireSession, (c) =>
    body(c, gymJoinInputSchema, (input) => store(c).joinGym(c.var.clerkUserId, input)))
  .post("/api/gym-visits/check-in", requireSession, (c) =>
    body(c, gymCheckInInputSchema, (input) => store(c).checkIn(c.var.clerkUserId, input)))
  .post("/api/gym-visits/checkout", requireSession, (c) =>
    body(c, gymCheckoutInputSchema, (input) => store(c).checkout(c.var.clerkUserId, input.visitId)))
  .post("/api/gym-visits/extend", requireSession, (c) =>
    body(c, gymExtendInputSchema, (input) => store(c).extendVisit(c.var.clerkUserId, input)))
  .post("/api/queue", requireSession, (c) =>
    body(c, queueJoinInputSchema, (input) => store(c).joinQueue(c.var.clerkUserId, input)))
  .post("/api/queue/renew", requireSession, (c) =>
    body(c, searchInputSchema, (input) => store(c).renewQueue(c.var.clerkUserId, input.searchId)))
  .post("/api/queue/cancel", requireSession, (c) =>
    body(c, searchInputSchema, (input) => store(c).cancelQueue(c.var.clerkUserId, input.searchId)))
  .post("/api/sessions/:id/accept", requireSession, (c) =>
    body(c, acceptSessionInputSchema, (input) => store(c).acceptSession(c.var.clerkUserId, c.req.param("id"), input.mode)))
  .post("/api/sessions/:id/decline", requireSession, async (c) =>
    respond(c, await store(c).finishSession(c.var.clerkUserId, c.req.param("id"), true)))
  .post("/api/sessions/:id/end", requireSession, async (c) =>
    respond(c, await store(c).finishSession(c.var.clerkUserId, c.req.param("id"), false)))
  .post("/api/sessions/:id/audio-token", requireSession, async (c) =>
    respond(c, await store(c).audioToken(c.var.clerkUserId, c.req.param("id"))))
  .post("/api/sessions/:id/feedback", requireSession, (c) =>
    body(c, feedbackInputSchema, (input) => store(c).feedback(c.var.clerkUserId, c.req.param("id"), input.runItBack)))
  .get("/api/buddies", requireSession, read((rpc, actor) => rpc.listBuddies(actor)))
  .post("/api/buddies/availability", requireSession, (c) =>
    body(c, buddyAvailabilityInputSchema, (input) => store(c).setBuddyAvailability(c.var.clerkUserId, input.available)))
  .delete("/api/buddies/:id", requireSession, async (c) =>
    respond(c, await store(c).removeBuddy(c.var.clerkUserId, c.req.param("id"))))
  .get("/api/invites", requireSession, read((rpc, actor) => rpc.listInvites(actor)))
  .post("/api/invites", requireSession, (c) =>
    body(c, inviteInputSchema, (input) => store(c).proposeInvite(c.var.clerkUserId, input)))
  .post("/api/invites/:id/respond", requireSession, (c) =>
    body(c, respondToInviteInputSchema, (input) => store(c).respondInvite(c.var.clerkUserId, c.req.param("id"), input)))
  .post("/api/invites/:id/cancel", requireSession, async (c) =>
    respond(c, await store(c).cancelInvite(c.var.clerkUserId, c.req.param("id"))))
  .post("/api/invites/:id/start", requireSession, async (c) =>
    respond(c, await store(c).startInvite(c.var.clerkUserId, c.req.param("id"))))
  .post("/api/blocks", requireSession, (c) =>
    body(c, blockInputSchema, (input) => store(c).block(c.var.clerkUserId, input.userId)))
  .post("/api/reports", requireSession, (c) =>
    body(c, reportInputSchema, (input) => store(c).report(c.var.clerkUserId, input)));
