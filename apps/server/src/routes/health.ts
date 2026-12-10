import type { ApiSuccess, Health } from "@showup/shared";
import { HEALTH_PATH } from "@showup/shared/health";
import { Hono } from "hono";

export const health = new Hono().get(HEALTH_PATH, (c) =>
  c.json({ data: { ok: true } } satisfies ApiSuccess<Health>),
);
