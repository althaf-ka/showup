import {
  acceptSessionInputSchema, acknowledgedSchema, apiFailureSchema, audioTokenSchema, blockInputSchema,
  buddyAvailabilityInputSchema, buddySchema, feedbackInputSchema, gymCheckInInputSchema, gymCheckoutInputSchema, gymExtendInputSchema,
  gymJoinInputSchema, gymResolveInputSchema, gymVisitSchema, invitationSchema, inviteInputSchema, onboardingInputSchema,
  queueJoinInputSchema, reportInputSchema, respondToInviteInputSchema, searchInputSchema, stateSchema,
} from "@showup/shared";
import type { State } from "@showup/shared";

type GetToken = (options?: { skipCache?: boolean }) => Promise<string | null>;
type Codec<T> = { safeParse: (value: unknown) => { success: true; data: T } | { success: false } };
type Method = "GET" | "POST" | "DELETE";
type RequestOptions = { method?: Method; body?: object; signal?: AbortSignal };

// The Worker always sends availability. Older Worker versions omit it.
const profileStateCodec: Codec<State> = {
  safeParse(value) {
    if (value && typeof value === "object" && "onboardingRequired" in value && !("buddyAvailability" in value)) {
      return stateSchema.safeParse({
        ...value,
        buddyAvailability: value.onboardingRequired === true ? null : { available: false, until: null },
      });
    }
    return stateSchema.safeParse(value);
  },
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function send(path: string, token: string, { method = "GET", body, signal }: RequestOptions) {
  const headers = new Headers({ Accept: "application/json", Authorization: `Bearer ${token}` });
  if (body) headers.set("Content-Type", "application/json");
  const timeout = AbortSignal.timeout(12_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    return await fetch(`/api${path}`, {
      method, headers, body: body && JSON.stringify(body), signal: requestSignal, cache: "no-store",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(0, "NETWORK_ERROR", "Couldn’t reach ShowUp. Check your connection and try again.");
  }
}

export function errorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : "Something went wrong. Try again.";
}

export function createShowUpClient(getToken: GetToken, onUnauthorized: () => void) {
  async function request<T>(path: string, schema: Codec<T>, options: RequestOptions = {}): Promise<T> {
    let response: Response | undefined;
    try {
      const token = await getToken();
      if (token) response = await send(path, token, options);

      if (!response || response.status === 401) {
        const freshToken = await getToken({ skipCache: true });
        response = freshToken ? await send(path, freshToken, options) : undefined;
      }
    } catch (error) {
      if (options.signal?.aborted || error instanceof ApiError) throw error;
      throw new ApiError(0, "AUTH_UNAVAILABLE", "Couldn’t check your sign-in. Check your connection and try again.");
    }

    if (!response || response.status === 401) {
      if (!options.signal?.aborted) onUnauthorized();
      throw new ApiError(401, "UNAUTHORIZED", "Your sign-in expired. Sign in again to continue.");
    }

    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const result = apiFailureSchema.safeParse(payload);
      throw new ApiError(
        response.status, result.success ? result.data.error.code : "REQUEST_FAILED",
        result.success ? result.data.error.message : "ShowUp couldn’t complete that request. Try again.",
      );
    }

    const data = payload && typeof payload === "object" && "data" in payload ? payload.data : undefined;
    const result = schema.safeParse(data);
    if (!result.success) {
      throw new ApiError(response.status, "INVALID_RESPONSE", "ShowUp returned an unexpected response. Try again.");
    }
    return result.data;
  }

  async function state(signal?: AbortSignal): Promise<State> {
    try {
      return await request("/state", profileStateCodec, { signal });
    } catch (error) {
      if (signal?.aborted || !(error instanceof ApiError) ||
        (error.code !== "INVALID_RESPONSE" && ![502, 503, 504].includes(error.status))) throw error;
      return request("/state", profileStateCodec, { signal });
    }
  }

  function post<T, Input extends object>(path: string, schema: Codec<T>, input: { parse: (value: unknown) => Input }) {
    return (body: Input, signal?: AbortSignal) =>
      request(path, schema, { method: "POST", body: input.parse(body), signal });
  }

  const sessionPath = (id: string, action: string) => `/sessions/${encodeURIComponent(id)}/${action}`;
  const invitePath = (id: string, action: string) => `/invites/${encodeURIComponent(id)}/${action}`;
  return {
    state,
    onboard: post("/onboarding", profileStateCodec, onboardingInputSchema),
    resolveGym: post("/gyms/resolve", gymVisitSchema.pick({ gymId: true }), gymResolveInputSchema),
    joinGym: post("/gyms/join", profileStateCodec, gymJoinInputSchema),
    checkIn: post("/gym-visits/check-in", profileStateCodec, gymCheckInInputSchema),
    checkout: post("/gym-visits/checkout", profileStateCodec, gymCheckoutInputSchema),
    extendVisit: post("/gym-visits/extend", profileStateCodec, gymExtendInputSchema),
    joinQueue: post("/queue", profileStateCodec, queueJoinInputSchema),
    renew: post("/queue/renew", profileStateCodec, searchInputSchema),
    cancel: post("/queue/cancel", profileStateCodec, searchInputSchema),
    accept: (id: string, input: ReturnType<typeof acceptSessionInputSchema.parse>) =>
      post(sessionPath(id, "accept"), profileStateCodec, acceptSessionInputSchema)(input),
    decline: (id: string) => request(sessionPath(id, "decline"), profileStateCodec, { method: "POST" }),
    end: (id: string) => request(sessionPath(id, "end"), profileStateCodec, { method: "POST" }),
    audioToken: (id: string, signal?: AbortSignal) =>
      request(sessionPath(id, "audio-token"), audioTokenSchema, { method: "POST", signal }),
    feedback: (id: string, input: ReturnType<typeof feedbackInputSchema.parse>) =>
      post(sessionPath(id, "feedback"), acknowledgedSchema, feedbackInputSchema)(input),
    buddies: (signal?: AbortSignal) => request("/buddies", buddySchema.array(), { signal }),
    setBuddyAvailability: post("/buddies/availability", profileStateCodec, buddyAvailabilityInputSchema),
    removeBuddy: (id: string) => request(`/buddies/${encodeURIComponent(id)}`, acknowledgedSchema, { method: "DELETE" }),
    invites: (signal?: AbortSignal) => request("/invites", invitationSchema.array(), { signal }),
    propose: post("/invites", invitationSchema, inviteInputSchema),
    respond: (id: string, input: ReturnType<typeof respondToInviteInputSchema.parse>) =>
      post(invitePath(id, "respond"), invitationSchema, respondToInviteInputSchema)(input),
    cancelInvite: (id: string) => request(invitePath(id, "cancel"), invitationSchema, { method: "POST" }),
    startInvite: (id: string) => request(invitePath(id, "start"), profileStateCodec, { method: "POST" }),
    block: post("/blocks", acknowledgedSchema, blockInputSchema),
    report: post("/reports", acknowledgedSchema, reportInputSchema),
  };
}

export type ShowUpClient = ReturnType<typeof createShowUpClient>;
