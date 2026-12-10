import { onboardingInputSchema } from "@showup/shared";
import { Hono } from "hono";
import { requireSession, type SessionEnv } from "../auth";
import { apiError } from "../error";
import { respond } from "../policy";

export const profile = new Hono<SessionEnv>()
  .get("/api/state", requireSession, async (c) => {
    const store = c.env.SHOWUP_STATE.getByName("showup");
    return c.json({ data: await store.getState(c.var.clerkUserId) });
  })
  .post("/api/onboarding", requireSession, async (c) => {
    const input = onboardingInputSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!input.success) {
      return c.json(
        apiError("INVALID_INPUT", "Check the onboarding fields and try again"),
        400,
      );
    }

    const { clerk, clerkUserId } = c.var;
    const store = c.env.SHOWUP_STATE.getByName("showup");
    const existing = await store.getProfile(clerkUserId);
    if (existing) return c.json({ data: await store.getState(clerkUserId) });

    const user = await clerk.users.getUser(clerkUserId).catch(() => null);
    if (!user) {
      return c.json(
        apiError("SERVICE_UNAVAILABLE", "Your sign-in profile is unavailable. Try again."),
        503,
      );
    }

    const created = await store.createProfile(clerkUserId, input.data, {
      displayName: user.fullName?.trim() || "ShowUp member",
      imageUrl: user.hasImage ? user.imageUrl : null,
    });
    return respond(c, created);
  });
