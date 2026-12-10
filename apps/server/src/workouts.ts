import type { Activity, EndedActivity, Match, Profile, QueueInput, QueueJoinInput } from "@showup/shared";
import type { GymVisits } from "./gym-visits";
import { chooseMatch, type MatchCandidate } from "./matchmaking";
import type { Result } from "./policy";

type Mode = NonNullable<Match["yourAcceptedMode"]>;
type Duration = Match["durationMinutes"];
type Reason = EndedActivity["reason"];
type Reservation = {
  search_id: string | null; session_id: string | null;
  duration_minutes: Duration; allow_remote: number; queued_at: number; expires_at: number;
  fallback_languages: string | null;
};

export type WorkoutRow = {
  id: string; a: string; b: string; duration_minutes: Duration;
  shared_language: string | null;
  same_gym: number; shared_visit: number; remote: number;
  matched_at: number; accept_by: number; accepted_a: Mode | null; accepted_b: Mode | null;
  invite_mode: Mode | null; mode: Mode | null; started_at: number | null;
  end_at: number | null; ended_at: number | null; reason: Reason | null;
  room_state: number; provision_until: number | null; cleanup_at: number | null; cleanup_attempts: number;
};

export const timestamp = (time: number) => new Date(time).toISOString();
const feedbackDuration = 24 * 60 * 60 * 1000;

function searchOptions(reservation: Reservation): QueueInput {
  return {
    durationMinutes: reservation.duration_minutes,
    allowRemote: !!reservation.allow_remote,
    fallbackLanguages: reservation.fallback_languages ? JSON.parse(reservation.fallback_languages) : undefined,
  };
}

export class Workouts {
  constructor(
    private readonly sql: SqlStorage,
    private readonly gyms: GymVisits,
    private readonly leaseMs: number,
    private readonly acceptMs: number,
  ) {}

  userProfile(id: string) {
    return this.sql.exec<Profile>(
      "SELECT id,display_name AS displayName,image_url AS imageUrl,language,gym_id AS gymId FROM users WHERE id=?",
      id,
    ).toArray()[0];
  }

  reservation(id: string) {
    return this.sql.exec<Reservation>("SELECT * FROM reservations WHERE user_id=?", id).toArray()[0];
  }

  session(id: string) {
    return this.sql.exec<WorkoutRow>("SELECT * FROM sessions WHERE id=?", id).toArray()[0];
  }

  ownedSession(userId: string, sessionId: string) {
    return this.sql.exec<WorkoutRow>(
      "SELECT * FROM sessions WHERE id=? AND (a=? OR b=?)", sessionId, userId, userId,
    ).toArray()[0];
  }

  blocked(a: string, b: string): boolean {
    return this.sql.exec(
      "SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)",
      a, b, b, a,
    ).toArray().length > 0;
  }

  queueVersion(id: string): string {
    const saved = this.sql.exec<{version: string}>(
      "SELECT version FROM queue_versions WHERE user_id=?", id,
    ).toArray()[0];
    if (saved) return saved.version;
    const version = crypto.randomUUID();
    this.sql.exec("INSERT INTO queue_versions(user_id,version) VALUES (?,?)", id, version);
    return version;
  }

  clearQueueVersion(id: string) {
    this.sql.exec("DELETE FROM queue_versions WHERE user_id=?", id);
  }

  private sameVisit(a: string, b: string, now: number): boolean {
    const first = this.gyms.active(a, now);
    return first !== null && first.gymId === this.gyms.active(b, now)?.gymId;
  }

  private modes(row: WorkoutRow, now: number): Mode[] {
    if (row.started_at !== null || row.ended_at !== null) {
      return row.invite_mode ? [row.invite_mode] : row.shared_visit ? ["audio", "in_person"] : ["audio"];
    }
    const sharedVisit = (!!row.shared_visit || row.invite_mode === "in_person") &&
      this.sameVisit(row.a, row.b, now);
    if (row.invite_mode) {
      return row.invite_mode === "audio" || sharedVisit ? [row.invite_mode] : [];
    }
    if (sharedVisit) return ["audio", "in_person"];
    return row.remote ? ["audio"] : [];
  }

  private match(userId: string, row: WorkoutRow, now: number): Match {
    const first = row.a === userId;
    const { id, displayName, language } = this.userProfile(first ? row.b : row.a);
    return {
      id: row.id,
      companion: { id, displayName, language },
      sharedLanguage: row.shared_language,
      durationMinutes: row.duration_minutes,
      sameGym: !!row.same_gym,
      matchedAt: timestamp(row.matched_at),
      acceptBy: timestamp(row.accept_by),
      availableModes: this.modes(row, now),
      yourAcceptedMode: first ? row.accepted_a : row.accepted_b,
      companionAcceptedMode: first ? row.accepted_b : row.accepted_a,
    };
  }

  feedbackUntil(row: WorkoutRow): number | null {
    return row.started_at !== null && row.ended_at !== null && (row.reason === "completed" || row.reason === "left")
      ? row.ended_at + feedbackDuration : null;
  }

  lastSession(id: string, now: number): EndedActivity | null {
    const row = this.sql.exec<WorkoutRow>(
      "SELECT * FROM sessions WHERE (a=? OR b=?) AND ended_at IS NOT NULL ORDER BY ended_at DESC,rowid DESC LIMIT 1",
      id, id,
    ).toArray()[0];
    if (!row || row.ended_at === null || !row.reason) return null;
    const feedbackUntil = this.feedbackUntil(row);
    return {
      status: "ended", match: this.match(id, row, now), reason: row.reason,
      startedAt: row.started_at === null ? null : timestamp(row.started_at),
      endedAt: timestamp(row.ended_at),
      feedbackUntil: feedbackUntil === null ? null : timestamp(feedbackUntil),
    };
  }

  activity(id: string, reservation: Reservation | undefined, lastSession: EndedActivity | null, now: number): Activity {
    if (!reservation) return lastSession ?? { status: "idle" };
    if (reservation.search_id) {
      return {
        status: "searching", searchId: reservation.search_id,
        queue: searchOptions(reservation),
        queuedAt: timestamp(reservation.queued_at), expiresAt: timestamp(reservation.expires_at),
      };
    }
    const row = this.session(reservation.session_id!);
    const match = this.match(id, row, now);
    if (row.mode === null || row.started_at === null || row.end_at === null) return { status: "matched", match };
    return {
      status: "active",
      session: { ...match, mode: row.mode, startedAt: timestamp(row.started_at), scheduledEndAt: timestamp(row.end_at) },
    };
  }

  join(profile: Profile, input: QueueJoinInput, now: number): Result<true> {
    const fallbackLanguages = [...new Set(input.fallbackLanguages)];
    const savedLanguages = fallbackLanguages.length ? JSON.stringify(fallbackLanguages) : null;
    const existing = this.reservation(profile.id);
    if (existing) {
      return existing.search_id === input.joinVersion &&
        existing.duration_minutes === input.durationMinutes &&
        existing.fallback_languages === savedLanguages &&
        !!existing.allow_remote === input.allowRemote ? true : "CONFLICT";
    }
    if (this.queueVersion(profile.id) !== input.joinVersion) return "CONFLICT";
    this.clearQueueVersion(profile.id);
    this.sql.exec(
      `INSERT INTO reservations(user_id,search_id,duration_minutes,allow_remote,queued_at,expires_at,fallback_languages)
       VALUES (?,?,?,?,?,?,?)`,
      profile.id, input.joinVersion, input.durationMinutes, Number(input.allowRemote), now, now + this.leaseMs, savedLanguages,
    );
    this.tryPair(profile, { ...input, fallbackLanguages }, now, now);
    return true;
  }

  renew(profile: Profile, searchId: string, now: number): Result<true> {
    const row = this.reservation(profile.id);
    if (!row || row.search_id !== searchId) return "CONFLICT";
    this.sql.exec("UPDATE reservations SET expires_at=? WHERE user_id=? AND search_id=?", now + this.leaseMs, profile.id, searchId);
    this.tryPair(profile, searchOptions(row), row.queued_at, now);
    return true;
  }

  cancel(id: string, searchId: string) {
    this.sql.exec("DELETE FROM reservations WHERE user_id=? AND search_id=?", id, searchId);
  }

  private tryPair(profile: Profile, queue: QueueInput, queuedAt: number, now: number) {
    const visit = this.gyms.active(profile.id, now);
    const candidates = this.sql.exec<Omit<MatchCandidate, "allowRemote" | "fallbackLanguages"> & {
      allowRemote: number; fallbackLanguages: string | null;
    }>(
      `SELECT u.id,u.language,u.gym_id AS gymId,v.gym_id AS visitGymId,v.expires_at AS visitExpiresAt,
              r.duration_minutes AS durationMinutes,r.allow_remote AS allowRemote,r.queued_at AS queuedAt,
              r.fallback_languages AS fallbackLanguages
       FROM reservations r JOIN users u ON u.id=r.user_id LEFT JOIN gym_visits v ON v.user_id=u.id
       WHERE r.expires_at>? AND r.search_id IS NOT NULL AND u.id<>?
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id=? AND blocked_id=u.id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id=u.id AND blocked_id=?)`,
      now, profile.id, profile.id, profile.id,
    ).toArray();
    const selection = chooseMatch(
      { ...profile, ...queue, queuedAt, visitGymId: visit?.gymId ?? null,
        visitExpiresAt: visit ? Date.parse(visit.expiresAt) : null },
      candidates.map((candidate) => ({ ...candidate, allowRemote: !!candidate.allowRemote,
        fallbackLanguages: candidate.fallbackLanguages ? JSON.parse(candidate.fallbackLanguages) : undefined })), now,
    );
    if (!selection) return;
    this.createSession(profile.id, selection.candidate.id, selection.durationMinutes, selection.sameGym,
      selection.availableModes.includes("in_person"), queue.allowRemote && selection.candidate.allowRemote, now,
      { sharedLanguage: selection.sharedLanguage });
  }

  startInvite(userId: string, inviteId: string, otherId: string, mode: Mode, duration: Duration, now: number): Result<true> {
    const existing = this.sql.exec<{ id: string; ended_at: number | null }>(
      "SELECT id,ended_at FROM sessions WHERE invite_id=?", inviteId,
    ).toArray()[0];
    if (existing) return existing.ended_at === null ? true : "CONFLICT";
    if (this.reservation(userId) || this.reservation(otherId)) return "CONFLICT";
    const gym = this.userProfile(userId).gymId;
    const sameGym = gym !== null && this.userProfile(otherId).gymId === gym;
    const sharedVisit = sameGym && this.sameVisit(userId, otherId, now);
    this.createSession(userId, otherId, duration, sameGym, sharedVisit, mode === "audio", now, { inviteId, mode });
    return true;
  }

  private createSession(a: string, b: string, duration: Duration, sameGym: boolean, shared: boolean,
    remote: boolean, now: number, details: { inviteId: string; mode: Mode } | { sharedLanguage: string | null }) {
    const id = crypto.randomUUID();
    const invite = "inviteId" in details ? details : null;
    this.sql.exec(
      `INSERT INTO sessions(id,invite_id,a,b,duration_minutes,same_gym,shared_visit,remote,matched_at,accept_by,invite_mode,shared_language)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, invite?.inviteId ?? null, a, b, duration, Number(sameGym), Number(shared), Number(remote), now,
      now + this.acceptMs, invite?.mode ?? null, "sharedLanguage" in details ? details.sharedLanguage : null,
    );
    this.sql.exec("DELETE FROM reservations WHERE user_id IN (?,?)", a, b);
    this.sql.exec("INSERT INTO reservations(user_id,session_id) VALUES (?,?),(?,?)", a, id, b, id);
    this.sql.exec("UPDATE users SET available_until=NULL WHERE id IN (?,?)", a, b);
    this.clearQueueVersion(a);
    this.clearQueueVersion(b);
  }

  accept(userId: string, id: string, mode: Mode, now: number): Result<true> {
    const row = this.ownedSession(userId, id);
    if (!row) return "NOT_FOUND";
    if (row.ended_at !== null || this.blocked(row.a, row.b)) return "CONFLICT";
    if (row.mode !== null) return row.mode === mode ? true : "CONFLICT";
    if (!this.modes(row, now).includes(mode)) return "CONFLICT";
    const first = row.a === userId;
    const a = first ? mode : row.accepted_a;
    const b = first ? row.accepted_b : mode;
    if (a === b) {
      this.sql.exec(
        "UPDATE sessions SET accepted_a=?,accepted_b=?,mode=?,started_at=?,end_at=? WHERE id=?",
        a, b, mode, now, now + row.duration_minutes * 60_000, id,
      );
    } else {
      this.sql.exec("UPDATE sessions SET accepted_a=?,accepted_b=? WHERE id=?", a, b, id);
    }
    return true;
  }

  finish(userId: string, id: string, decline: boolean, now: number): Result<true> {
    const row = this.ownedSession(userId, id);
    if (!row) return "NOT_FOUND";
    if (row.ended_at !== null) return true;
    if (decline && row.started_at !== null) return "CONFLICT";
    this.terminate(row, row.started_at === null ? "declined" : "left", now, now);
    return true;
  }

  terminate(row: WorkoutRow, reason: Reason, endedAt: number, now: number) {
    this.sql.exec(
      "UPDATE sessions SET ended_at=?,reason=?,cleanup_at=? WHERE id=? AND ended_at IS NULL",
      endedAt, reason, row.room_state ? Math.max(now, row.provision_until ?? 0) : null, row.id,
    );
    this.sql.exec("DELETE FROM reservations WHERE session_id=?", row.id);
  }

  expire(now: number) {
    this.sql.exec("DELETE FROM reservations WHERE expires_at<=?", now);
    const due = this.sql.exec<WorkoutRow>(
      `SELECT * FROM sessions WHERE ended_at IS NULL AND
       ((end_at IS NOT NULL AND end_at<=?) OR (end_at IS NULL AND accept_by<=?))`, now, now,
    ).toArray();
    for (const row of due) {
      this.terminate(row, row.end_at === null ? "expired" : "completed", row.end_at ?? row.accept_by, now);
    }
  }
}
