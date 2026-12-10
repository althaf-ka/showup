import type { ApiFailure } from "@showup/shared";

export function apiError(code: string, message: string): ApiFailure {
  return { error: { code, message } };
}
