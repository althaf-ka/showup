import type { ApiSuccess } from "@showup/shared";
import type { Context } from "hono";
import { apiError } from "./error";

const errors = {
  INVALID_GYM_CODE: [400, "Gym code not found"],
  ONBOARDING_REQUIRED: [409, "Complete onboarding first"],
  GYM_SWITCH_CONFIRMATION_REQUIRED: [409, "Confirm the gym switch with your current membership"],
  GYM_MEMBERSHIP_REQUIRED: [409, "Join the gym before checking in"],
  STALE_GYM_VISIT: [409, "Refresh your gym visit and try again"],
  NOT_FOUND: [404, "Resource not found"],
  CONFLICT: [409, "Refresh your state and try again"],
  RATE_LIMITED: [429, "Try again later"],
  SERVICE_UNAVAILABLE: [503, "Service temporarily unavailable"],
} as const;

export type Failure = keyof typeof errors;
export type Result<T> = T | Failure;

export function respond<T extends object>(c: Context, result: Result<T>) {
  if (typeof result !== "string") return c.json({ data: result } satisfies ApiSuccess<T>, 200);
  const [status, message] = errors[result as Failure];
  return c.json(apiError(result, message), status);
}

export function positiveSetting(value: string | undefined, fallback: number): number {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && number <= 1440 ? number : fallback;
}
