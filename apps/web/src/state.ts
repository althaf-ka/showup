import { useCallback, useEffect, useRef, useState } from "react";
import type { State } from "@showup/shared";
import { ApiError, errorMessage } from "./api";
import type { ShowUpClient } from "./api";
import type { ServerClock } from "./clock";

export type Snapshot = { state: State; clock: ServerClock };

export function useShowUpState(client: ShowUpClient) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const reading = useRef<AbortController | undefined>(undefined);
  const mutating = useRef<{ quiet: boolean; done: Promise<void> } | undefined>(undefined);
  const mounted = useRef(false);

  const apply = useCallback((state: State) => {
    if (!mounted.current) return;
    setSnapshot({ state, clock: { serverTime: Date.parse(state.serverTime), receivedAt: performance.now() } });
    setError("");
  }, []);

  const refresh = useCallback(async () => {
    if (!mounted.current || reading.current || mutating.current) return;
    const controller = new AbortController();
    reading.current = controller;
    try {
      const state = await client.state(controller.signal);
      if (!controller.signal.aborted) apply(state);
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (reading.current === controller) reading.current = undefined;
    }
  }, [apply, client]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
      reading.current?.abort();
      reading.current = undefined;
    };
  }, [refresh]);

  const change = useCallback(async (operation: () => Promise<State>, quiet = false) => {
    const current = mutating.current;
    if (current?.quiet && !quiet) await current.done;
    if (mutating.current) throw new ApiError(0, "IN_PROGRESS", "An update is already in progress.");
    let unlock!: () => void;
    const done = new Promise<void>((resolve) => { unlock = resolve; });
    mutating.current = { quiet, done };
    reading.current?.abort();
    reading.current = undefined;
    if (!quiet) setBusy(true);
    try {
      const next = await operation();
      apply(next);
      return next;
    } catch (failure) {
      if (quiet && mounted.current) setError(errorMessage(failure));
      throw failure;
    } finally {
      mutating.current = undefined;
      unlock();
      if (!quiet && mounted.current) setBusy(false);
    }
  }, [apply]);

  const status = snapshot?.state.activity.status;
  const hasSnapshot = Boolean(snapshot);
  useEffect(() => {
    if (!hasSnapshot) return;
    const foreground = () => { if (document.visibilityState === "visible") void refresh(); };
    const connected = () => void refresh();
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("online", connected);
    return () => {
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("online", connected);
    };
  }, [hasSnapshot, refresh]);

  useEffect(() => {
    if (status !== "searching" && status !== "matched" && status !== "active") return;
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(timer);
  }, [status, refresh]);

  function retryProfile() {
    setError("");
    return refresh();
  }

  return { snapshot, error, busy, refresh, retryProfile, change };
}

export type StateChange = ReturnType<typeof useShowUpState>["change"];
