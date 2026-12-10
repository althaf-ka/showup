import { createClerkClient, type ClerkClient } from "@clerk/backend";
import { TokenVerificationErrorReason } from "@clerk/backend/errors";
import { createMiddleware } from "hono/factory";
import { apiError } from "./error";
import type { LiveKitEnv } from "./livekit";

export type ServerBindings = Env & LiveKitEnv & {
  CLERK_SECRET_KEY?: string;
  CLERK_PUBLISHABLE_KEY?: string;
  CLERK_ISSUER?: string;
  CLERK_AUTHORIZED_PARTIES?: string;
  PILOT_GYM_CODE?: string;
  SECOND_GYM_CODE?: string;
  GYM_VISIT_DURATION_MINUTES?: string;
  SEARCH_LEASE_SECONDS?: string;
  MATCH_ACCEPT_SECONDS?: string;
  BUDDY_AVAILABILITY_MINUTES?: string;
  IMMEDIATE_INVITE_SECONDS?: string;
};

export type SessionEnv = {
  Bindings: ServerBindings;
  Variables: { clerkUserId: string; clerk: ClerkClient };
};

export const requireSession = createMiddleware<SessionEnv>(async (c, next) => {
  c.header("Cache-Control", "no-store");

  const token = c.req
    .header("Authorization")
    ?.match(/^Bearer +([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i)?.[1];
  if (!token) {
    return c.json(apiError("UNAUTHORIZED", "Sign in to continue"), 401);
  }

  const { CLERK_SECRET_KEY, CLERK_PUBLISHABLE_KEY, CLERK_ISSUER } = c.env;
  const authorizedParties = (c.env.CLERK_AUTHORIZED_PARTIES ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const issuer = CLERK_ISSUER?.trim();
  if (!CLERK_SECRET_KEY || !CLERK_PUBLISHABLE_KEY || !issuer || authorizedParties.length === 0) {
    return c.json(apiError("SERVICE_UNAVAILABLE", "Sign-in verification is unavailable"), 503);
  }

  const clerk = createClerkClient({
    secretKey: CLERK_SECRET_KEY,
    publishableKey: CLERK_PUBLISHABLE_KEY,
  });
  // Give Clerk only the Bearer header so cookies and handshake parameters cannot authenticate API calls.
  const request = new Request(new URL("/", c.req.url), {
    headers: { Authorization: `Bearer ${token}` },
  });
  const result = await clerk.authenticateRequest(request, {
    acceptsToken: "session_token",
    authorizedParties,
    issuer,
    clockSkewInMs: 0,
  });
  if (!result.isAuthenticated &&
      (result.reason === TokenVerificationErrorReason.RemoteJWKFailedToLoad ||
        result.reason === TokenVerificationErrorReason.InvalidSecretKey)) {
    return c.json(apiError("SERVICE_UNAVAILABLE", "Sign-in verification is unavailable"), 503);
  }
  const auth = result.toAuth();
  if (!auth?.isAuthenticated || !auth.userId || !auth.sessionId) {
    return c.json(apiError("UNAUTHORIZED", "Sign in to continue"), 401);
  }

  c.set("clerkUserId", auth.userId);
  c.set("clerk", clerk);
  await next();
});
