import type { AcceptSessionInput, Invitation, QueueInput } from "@showup/shared";

export type Duration = QueueInput["durationMinutes"];
export type Mode = AcceptSessionInput["mode"];
import type { GymId } from "./gym";

export type Profile = { language: string; gymId?: GymId };
export type Person = { name: string; sameGym: boolean };
type Match = { person: Person; duration: Duration };
export type Activity =
  | { kind: "idle" }
  | { kind: "searching"; queue: QueueInput; person?: Person; matchAt: number }
  | ({ kind: "matched"; mode?: Mode; peerMode?: Mode; responseAt?: number } & Match)
  | ({ kind: "active"; mode: Mode; startedAt: number; deadline: number } & Match)
  | ({ kind: "ended"; scheduled: boolean } & Match);

export type Plan = Pick<Invitation, "id" | "startsAt" | "durationMinutes" | "mode" | "status"> & {
  direction: "sent" | "received";
};

export const durations = [10, 15, 20] as const;
export const modeLabel = { audio: "Audio", in_person: "In person" };
export const previewName = "Jordan Lee";
export const previewScenario = new URLSearchParams(window.location.search).get("scenario");

export function previewEnd(deadline: number, startedAt: number) {
  return previewScenario === "peer-leave" ? Math.min(deadline, startedAt + 12_000) : deadline;
}

export async function mockRequest<T>(operation: () => T): Promise<T> {
  await new Promise<void>((resolve) => window.setTimeout(resolve, 280));
  if (!navigator.onLine) throw new Error("You’re offline. Check your connection and try again.");
  return operation();
}

export function firstMatch(profile: Profile, queue: QueueInput) {
  if (profile.gymId) return { name: "Alex Morgan", sameGym: true };
  if (queue.allowRemote) return { name: "Sam Rivera", sameGym: false };
}

export function refreshActivity(activity: Activity, now: number): Activity {
  switch (activity.kind) {
    case "searching":
      if (activity.person && now >= activity.matchAt) {
        return { kind: "matched", person: activity.person, duration: activity.queue.durationMinutes };
      }
      break;
    case "matched":
      if (activity.mode && activity.responseAt && now >= activity.responseAt) {
        if (activity.peerMode && activity.peerMode !== activity.mode) {
          return { ...activity, responseAt: undefined };
        }
        return {
          kind: "active", person: activity.person, duration: activity.duration, mode: activity.mode,
          startedAt: now,
          deadline: now + (previewScenario === "scheduled-end" ? 8_000 : activity.duration * 60_000),
        };
      }
      break;
    case "active":
      if (now >= previewEnd(activity.deadline, activity.startedAt)) {
        return { ...activity, kind: "ended", scheduled: now >= activity.deadline };
      }
      break;
  }
  return activity;
}

export function createPlan(
  startsAt: string,
  durationMinutes: Duration,
  mode: Mode,
  direction: Plan["direction"],
): Plan {
  return {
    id: crypto.randomUUID(), startsAt, durationMinutes, mode, direction, status: "pending",
  };
}
