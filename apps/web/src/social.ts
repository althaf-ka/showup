import { useCallback, useEffect, useRef, useState } from "react";
import type { Buddy, Invitation } from "@showup/shared";
import { ApiError, errorMessage } from "./api";
import type { ShowUpClient } from "./api";

export function availableNow(availability: Buddy["availability"], now: number) {
  return availability.available && availability.until !== null && now < Date.parse(availability.until);
}

export function awaitingResponse(invite: Invitation, now: number) {
  return invite.status === "pending" && now < Date.parse(invite.expiresAt);
}

export function canStartPlan(invite: Invitation, now: number) {
  return invite.kind === "scheduled" && invite.status === "accepted" &&
    now >= Date.parse(invite.startsAt) - 5 * 60_000 && now < Date.parse(invite.expiresAt);
}

export function useBuddyPlans(client: ShowUpClient, enabled: boolean, refreshState: () => Promise<void>) {
  const [data, setData] = useState<{ buddies: Buddy[]; invites: Invitation[] }>();
  const [error, setError] = useState("");
  const inFlight = useRef<AbortController | undefined>(undefined);

  const load = useCallback(async (replace = false) => {
    if (!enabled) return;
    if (replace) inFlight.current?.abort();
    else if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      const [buddies, invites] = await Promise.all([client.buddies(controller.signal), client.invites(controller.signal)]);
      if (!controller.signal.aborted) {
        setData({ buddies, invites });
        setError("");
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      controller.abort();
      if (inFlight.current === controller) inFlight.current = undefined;
    }
  }, [client, enabled]);

  useEffect(() => {
    if (!enabled) return;
    void load();
    const foreground = () => { if (!document.hidden) void load(); };
    const timer = window.setInterval(foreground, 5_000);
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("focus", foreground);
    window.addEventListener("online", foreground);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("focus", foreground);
      window.removeEventListener("online", foreground);
      inFlight.current?.abort();
      inFlight.current = undefined;
    };
  }, [enabled, load]);

  async function update<T>(operation: () => Promise<T>, refreshActivity = false) {
    try {
      const result = await operation();
      if (refreshActivity) void refreshState();
      await load(true);
      return result;
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) {
        void refreshState();
        void load(true);
      }
      throw failure;
    }
  }

  return { data, error, load, update };
}

export type BuddyPlans = ReturnType<typeof useBuddyPlans>;
