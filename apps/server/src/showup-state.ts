import type {
  AcceptSessionInput, Acknowledged, AudioToken, InviteInput, OnboardingInput, Profile,
  QueueJoinInput, ReportInput, RespondToInviteInput, State,
} from "@showup/shared";
import { DurableObject } from "cloudflare:workers";
import type { ServerBindings } from "./auth";
import { GymVisits } from "./gym-visits";
import { getLiveKit } from "./livekit";
import { positiveSetting, type Result } from "./policy";
import { initializeSchema } from "./schema";
import { Social } from "./social";
import { timestamp, Workouts } from "./workouts";

type ClerkProfile = Pick<Profile, "displayName" | "imageUrl">;
const ok: Acknowledged = { ok: true };
const provisioningLeaseMs = 15_000;

export class ShowUpState extends DurableObject<ServerBindings> {
  private readonly sql = this.ctx.storage.sql;
  private readonly gyms: GymVisits;
  private readonly workouts: Workouts;
  private readonly social: Social;
  private readonly liveKit: ReturnType<typeof getLiveKit>;
  private readonly roomCreations = new Map<string, Promise<Result<true>>>();

  constructor(ctx: DurableObjectState, env: ServerBindings) {
    super(ctx, env);
    this.gyms = new GymVisits(this.sql, positiveSetting(env.GYM_VISIT_DURATION_MINUTES, 90) * 60_000);
    this.workouts = new Workouts(this.sql, this.gyms,
      positiveSetting(env.SEARCH_LEASE_SECONDS, 60) * 1000,
      positiveSetting(env.MATCH_ACCEPT_SECONDS, 30) * 1000,
    );
    this.social = new Social(
      this.sql,
      positiveSetting(env.BUDDY_AVAILABILITY_MINUTES, 30) * 60_000,
      positiveSetting(env.IMMEDIATE_INVITE_SECONDS, 120) * 1000,
    );
    this.liveKit = getLiveKit(env);
    void ctx.blockConcurrencyWhile(async () => {
      const pilotCode = env.PILOT_GYM_CODE?.trim() || null;
      const secondCode = env.SECOND_GYM_CODE?.trim() || null;
      ctx.storage.transactionSync(() => initializeSchema(this.sql, pilotCode, secondCode === pilotCode ? null : secondCode));
      await this.run(() => undefined);
    });
  }

  getProfile(clerkUserId: string): Profile | null {
    return this.sql.exec<Profile>(
      `SELECT id,display_name AS displayName,image_url AS imageUrl,language,gym_id AS gymId
       FROM users WHERE clerk_user_id=?`, clerkUserId,
    ).toArray()[0] ?? null;
  }

  createProfile(clerkUserId: string, input: OnboardingInput, clerkProfile: ClerkProfile): Promise<Result<State>> {
    return this.run((now) => {
      const existing = this.getProfile(clerkUserId);
      if (existing) return this.state(existing, now);
      const gymId = input.gymCode === undefined ? null : this.gyms.resolve(input.gymCode);
      if (input.gymCode !== undefined && gymId === null) return "INVALID_GYM_CODE";
      const profile = { id: crypto.randomUUID(), ...clerkProfile, language: input.language, gymId };
      this.sql.exec(
        `INSERT INTO users(id,clerk_user_id,display_name,image_url,language,is_adult,gym_id)
         VALUES (?,?,?,?,?,1,?)`,
        profile.id, clerkUserId, profile.displayName, profile.imageUrl, profile.language, gymId,
      );
      return this.state(profile, now);
    });
  }

  getState(clerkUserId: string): Promise<State> {
    return this.run((now) => this.state(this.getProfile(clerkUserId), now));
  }

  resolveGym(gymCode: string): Result<{ gymId: string }> {
    const gymId = this.gyms.resolve(gymCode);
    return gymId ? { gymId } : "INVALID_GYM_CODE";
  }

  joinGym(clerkUserId: string, input: { gymCode: string; switchFromGymId?: string }): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      const target = this.gyms.resolve(input.gymCode);
      if (!target) return "INVALID_GYM_CODE";
      const reservation = this.workouts.reservation(profile.id);
      if (target !== profile.gymId && reservation?.session_id) return "CONFLICT";
      const failure = this.gyms.join(profile.id, profile.gymId, input);
      if (failure) return failure;
      if (target !== profile.gymId) {
        if (reservation?.search_id) this.workouts.cancel(profile.id, reservation.search_id);
        this.workouts.clearQueueVersion(profile.id);
      }
      return this.state({ ...profile, gymId: target }, now);
    });
  }

  checkIn(clerkUserId: string, input: { checkInVersion: string; gymCode?: string }): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) =>
      this.gyms.checkIn(profile.id, profile.gymId, input, now) ?? this.state(profile, now),
    );
  }

  checkout(clerkUserId: string, visitId: string): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      this.gyms.checkout(profile.id, visitId);
      return this.state(profile, now);
    });
  }

  extendVisit(clerkUserId: string, input: { visitId: string; visitVersion: string }): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) =>
      this.gyms.extend(profile.id, input, now) ?? this.state(profile, now),
    );
  }

  joinQueue(clerkUserId: string, input: QueueJoinInput): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      if (!this.takeLimit(profile.id, "queue", 30, 60_000, now)) return "RATE_LIMITED";
      const result = this.workouts.join(profile, input, now);
      return result === true ? this.state(profile, now) : result;
    });
  }

  renewQueue(clerkUserId: string, searchId: string): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      if (!this.takeLimit(profile.id, "queue", 30, 60_000, now)) return "RATE_LIMITED";
      const result = this.workouts.renew(profile, searchId, now);
      return result === true ? this.state(profile, now) : result;
    });
  }

  cancelQueue(clerkUserId: string, searchId: string): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      this.workouts.cancel(profile.id, searchId);
      return this.state(profile, now);
    });
  }

  acceptSession(clerkUserId: string, id: string, mode: AcceptSessionInput["mode"]): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      const result = this.workouts.accept(profile.id, id, mode, now);
      return result === true ? this.state(profile, now) : result;
    });
  }

  finishSession(clerkUserId: string, id: string, decline: boolean): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      const result = this.workouts.finish(profile.id, id, decline, now);
      return result === true ? this.state(profile, now) : result;
    });
  }

  async audioToken(clerkUserId: string, id: string): Promise<Result<AudioToken>> {
    const liveKit = this.liveKit;
    const authorized = await this.withProfile(clerkUserId, (profile, now) => {
      const row = this.workouts.ownedSession(profile.id, id);
      if (!row) return "NOT_FOUND";
      if (row.mode !== "audio" || row.ended_at !== null || row.end_at === null ||
          row.end_at - now < 1000 || this.workouts.blocked(row.a, row.b)) return "CONFLICT";
      if (!liveKit) return "SERVICE_UNAVAILABLE";
      if (!this.takeLimit(profile.id, "audio", 15, 60_000, now)) return "RATE_LIMITED";
      return { userId: profile.id, needsRoom: row.room_state !== 2, deadline: row.end_at };
    });
    if (typeof authorized === "string") return authorized;
    if (!liveKit) return "SERVICE_UNAVAILABLE";

    const roomName = `showup-${id}`;
    if (authorized.needsRoom) {
      let creation = this.roomCreations.get(id);
      if (!creation) {
        creation = this.createAudioRoom(liveKit, id, roomName).finally(() => this.roomCreations.delete(id));
        this.roomCreations.set(id, creation);
      }
      const created = await creation;
      if (created !== true) return created;
    }

    let token: AudioToken;
    try {
      token = await liveKit.issueToken(roomName, authorized.userId, authorized.deadline);
    } catch {
      return authorized.deadline - Date.now() < 1000 ? "CONFLICT" : "SERVICE_UNAVAILABLE";
    }
    return this.run((now) => {
      const row = this.workouts.ownedSession(authorized.userId, id);
      return row && row.ended_at === null && row.end_at !== null && row.end_at > now &&
        !this.workouts.blocked(row.a, row.b) ? token : "CONFLICT";
    });
  }

  private async createAudioRoom(
    liveKit: NonNullable<ReturnType<typeof getLiveKit>>, id: string, roomName: string,
  ): Promise<Result<true>> {
    const reservation = await this.run((now) => {
      const row = this.workouts.session(id);
      if (row.ended_at !== null || row.end_at === null || row.end_at - now < 1000) return "CONFLICT";
      if (row.room_state === 2) return true;
      if ((row.provision_until ?? 0) > now) return "SERVICE_UNAVAILABLE";
      const lease = now + provisioningLeaseMs;
      this.sql.exec("UPDATE sessions SET room_state=1,provision_until=? WHERE id=?", lease, id);
      return { lease, durationSeconds: Math.ceil((row.end_at - now) / 1000) };
    });
    if (typeof reservation !== "object") return reservation;

    try {
      await liveKit.createRoom(roomName, reservation.durationSeconds);
    } catch {
      // The provider may have processed a timed-out request. Keep the lease and clean up at termination.
      return "SERVICE_UNAVAILABLE";
    }
    return this.run((now) => {
      const row = this.workouts.session(id);
      if (row.provision_until !== reservation.lease) return "CONFLICT";
      if (row.ended_at !== null) {
        this.sql.exec("UPDATE sessions SET room_state=2,provision_until=NULL,cleanup_at=? WHERE id=?", now, id);
        return "CONFLICT";
      }
      this.sql.exec("UPDATE sessions SET room_state=2,provision_until=NULL WHERE id=?", id);
      return true;
    });
  }

  feedback(clerkUserId: string, id: string, runItBack: boolean) {
    return this.withProfile(clerkUserId, (profile, now) => {
      const row = this.workouts.ownedSession(profile.id, id);
      if (!row) return "NOT_FOUND";
      return this.social.feedback(profile.id, { ...row, feedbackUntil: this.workouts.feedbackUntil(row) }, runItBack, now);
    });
  }

  listBuddies(clerkUserId: string) {
    return this.withProfile(clerkUserId, (profile, now) => {
      const busy = new Set(
        this.sql.exec<{ user_id: string }>("SELECT user_id FROM reservations").toArray().map(({ user_id }) => user_id),
      );
      return this.social.buddies(profile.id, now, busy);
    });
  }

  setBuddyAvailability(clerkUserId: string, available: boolean): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      const result = this.social.setAvailability(profile.id, available, !!this.workouts.reservation(profile.id), now);
      return result === true ? this.state(profile, now) : result;
    });
  }

  removeBuddy(clerkUserId: string, id: string) {
    return this.withProfile(clerkUserId, (profile, now) => {
      const pending = this.sql.exec<{ id: string }>(
        `SELECT s.id FROM sessions s JOIN invitations i ON i.id=s.invite_id
         WHERE i.buddy_id=? AND (s.a=? OR s.b=?) AND s.started_at IS NULL AND s.ended_at IS NULL`,
        id, profile.id, profile.id,
      ).toArray();
      const result = this.social.disconnect(profile.id, id);
      if (typeof result !== "string") {
        for (const { id: sessionId } of pending) {
          this.workouts.terminate(this.workouts.session(sessionId), "declined", now, now);
        }
      }
      return result;
    });
  }

  listInvites(clerkUserId: string) {
    return this.withProfile(clerkUserId, (profile, now) => this.social.invites(profile.id, now));
  }

  proposeInvite(clerkUserId: string, input: InviteInput) {
    return this.withProfile(clerkUserId, (profile, now) => {
      if (!this.takeLimit(profile.id, "invite", 20, 3_600_000, now)) return "RATE_LIMITED";
      const busy = new Set(
        this.sql.exec<{ user_id: string }>("SELECT user_id FROM reservations").toArray().map(({ user_id }) => user_id),
      );
      const companionId = this.sql.exec<{ companionId: string }>(
        "SELECT CASE WHEN a = ? THEN b ELSE a END AS companionId FROM buddies WHERE id = ? AND ? IN (a, b)",
        profile.id, input.buddyId, profile.id,
      ).toArray()[0]?.companionId;
      return this.social.propose(profile.id, input, now, {
        callerBusy: busy.has(profile.id),
        companionBusy: companionId ? busy.has(companionId) : false,
        isInviteSessionOpen: (inviteId) => this.hasInviteSession(inviteId, true),
      });
    });
  }

  respondInvite(clerkUserId: string, id: string, input: RespondToInviteInput) {
    return this.withProfile(clerkUserId, (profile, now) => {
      const existing = this.social.invites(profile.id, now).find((invite) => invite.id === id);
      const result = this.social.respond(profile.id, id, input.response, now, (otherUserId) =>
        !this.workouts.reservation(profile.id) &&
        !this.workouts.reservation(otherUserId) &&
        !this.hasInviteSession(id, false),
      );
      if (
        typeof result !== "string" &&
        result.kind === "immediate" &&
        result.status === "accepted" &&
        existing?.status === "pending"
      ) {
        const context = this.social.startContext(profile.id, id, now);
        if (typeof context === "string") return context;
        const started = this.workouts.startInvite(
          profile.id, id, context.otherUserId, context.mode, context.durationMinutes, now,
        );
        if (started !== true) return started;
      }
      return result;
    });
  }

  cancelInvite(clerkUserId: string, id: string) {
    return this.withProfile(clerkUserId, (profile, now) => {
      const hasStarted = this.sql.exec<{ id: string }>(
        "SELECT id FROM sessions WHERE invite_id=? AND started_at IS NOT NULL", id,
      ).toArray().length > 0;
      const result = this.social.cancel(profile.id, id, now, hasStarted);
      if (typeof result !== "string") {
        const pending = this.sql.exec<{ id: string }>(
          "SELECT id FROM sessions WHERE invite_id=? AND started_at IS NULL AND ended_at IS NULL", id,
        ).toArray()[0];
        if (pending) this.workouts.terminate(this.workouts.session(pending.id), "declined", now, now);
      }
      return result;
    });
  }

  startInvite(clerkUserId: string, id: string): Promise<Result<State>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      const context = this.social.startContext(profile.id, id, now, this.hasInviteSession(id, true));
      if (typeof context === "string") return context;
      const result = this.workouts.startInvite(profile.id, id, context.otherUserId, context.mode, context.durationMinutes, now);
      return result === true ? this.state(profile, now) : result;
    });
  }

  private hasInviteSession(inviteId: string, openOnly: boolean): boolean {
    const query = openOnly
      ? "SELECT id FROM sessions WHERE invite_id=? AND ended_at IS NULL"
      : "SELECT id FROM sessions WHERE invite_id=?";
    return this.sql.exec<{ id: string }>(query, inviteId).toArray().length > 0;
  }

  block(clerkUserId: string, target: string): Promise<Result<Acknowledged>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      if (profile.id === target || !this.workouts.userProfile(target)) return "NOT_FOUND";
      this.sql.exec("INSERT INTO blocks(blocker_id,blocked_id) VALUES (?,?) ON CONFLICT DO NOTHING", profile.id, target);
      this.social.removePair(profile.id, target);
      const current = this.workouts.reservation(profile.id)?.session_id;
      if (current) {
        const row = this.workouts.session(current);
        if (row.a === target || row.b === target) {
          this.workouts.terminate(row, row.started_at === null ? "declined" : "left", now, now);
        }
      }
      return ok;
    });
  }

  report(clerkUserId: string, input: ReportInput): Promise<Result<Acknowledged>> {
    return this.withProfile(clerkUserId, (profile, now) => {
      if (profile.id === input.userId) return "NOT_FOUND";
      const row = input.sessionId && this.workouts.ownedSession(profile.id, input.sessionId);
      const relevant = input.sessionId
        ? !!row && (row.a === input.userId || row.b === input.userId)
        : this.social.buddies(profile.id).some((buddy) => buddy.companion.id === input.userId);
      if (!relevant) return "NOT_FOUND";
      if (!this.takeLimit(profile.id, "report", 10, 3_600_000, now)) return "RATE_LIMITED";
      this.sql.exec(
        "INSERT INTO reports (id,reporter_id,reported_id,session_id,reason,created_at) VALUES (?,?,?,?,?,?)",
        crypto.randomUUID(), profile.id, input.userId, input.sessionId ?? null, input.reason, now,
      );
      return ok;
    });
  }

  async alarm() {
    const due = await this.run((now) => {
      const jobs = this.sql.exec<{id: string; a: string; b: string; cleanup_attempts: number}>(
        "SELECT id,a,b,cleanup_attempts FROM sessions WHERE cleanup_at<=? ORDER BY cleanup_at LIMIT 10", now,
      ).toArray();
      for (const job of jobs) {
        const retryMs = Math.min(300_000, 10_000 * 2 ** Math.min(job.cleanup_attempts, 5));
        this.sql.exec(
          "UPDATE sessions SET cleanup_at=?,cleanup_attempts=cleanup_attempts+1 WHERE id=?",
          now + retryMs, job.id,
        );
      }
      return jobs;
    });
    await Promise.all(due.map(async (job) => {
      try {
        if (!this.liveKit) return;
        await this.liveKit.closeRoom(`showup-${job.id}`, [job.a, job.b]);
        await this.run(() => {
          this.sql.exec("UPDATE sessions SET cleanup_at=NULL WHERE id=? AND cleanup_attempts=?", job.id, job.cleanup_attempts + 1);
        });
      } catch {
        // The persisted retry stays scheduled if the provider or storage is unavailable.
      }
    }));
  }

  private state(profile: Profile | null, now: number): State {
    const serverTime = timestamp(now);
    if (!profile) return {
      onboardingRequired: true, profile: null, serverTime, activity: { status: "idle" },
      gymVisit: null, gymCheckInVersion: null, queueJoinVersion: null, lastSession: null, buddyAvailability: null,
    };
    const reservation = this.workouts.reservation(profile.id);
    const lastSession = this.workouts.lastSession(profile.id, now);
    return {
      onboardingRequired: false, profile, serverTime, lastSession,
      activity: this.workouts.activity(profile.id, reservation, lastSession, now),
      gymVisit: this.gyms.active(profile.id, now),
      gymCheckInVersion: this.gyms.checkInVersion(profile.id, profile.gymId, now),
      queueJoinVersion: reservation ? null : this.workouts.queueVersion(profile.id),
      buddyAvailability: this.social.availability(profile.id, now, !!reservation),
    };
  }

  private takeLimit(userId: string, action: string, max: number, windowMs: number, now: number): boolean {
    const start = now - now % windowMs;
    return !!this.sql.exec<{count: number}>(
      `INSERT INTO limits(user_id,action,window_start,count) VALUES (?,?,?,1)
       ON CONFLICT(user_id,action) DO UPDATE SET window_start=excluded.window_start,
       count=CASE WHEN limits.window_start=excluded.window_start THEN limits.count+1 ELSE 1 END
       WHERE limits.window_start<>excluded.window_start OR limits.count<?
       RETURNING count`, userId, action, start, max,
    ).toArray()[0];
  }

  private withProfile<T>(clerkUserId: string, apply: (profile: Profile, now: number) => Result<T>): Promise<Result<T>> {
    return this.run((now) => {
      const profile = this.getProfile(clerkUserId);
      return profile ? apply(profile, now) : "ONBOARDING_REQUIRED";
    });
  }

  private run<T>(apply: (now: number) => T): Promise<T> {
    return this.ctx.storage.transaction(async (transaction) => {
      const now = Date.now();
      this.workouts.expire(now);
      this.social.expire(now);
      this.sql.exec(
        `UPDATE invitations SET status='expired'
         WHERE status='accepted' AND expires_at<=?
           AND NOT EXISTS (
             SELECT 1 FROM sessions s WHERE s.invite_id=invitations.id AND (s.started_at IS NOT NULL OR s.ended_at IS NULL)
           )`,
        now,
      );
      const result = apply(now);
      const { next } = this.sql.exec<{next: number | null}>(
        `SELECT MIN(at) AS next FROM (
           SELECT COALESCE(end_at,accept_by) AS at FROM sessions WHERE ended_at IS NULL
           UNION ALL SELECT cleanup_at AS at FROM sessions WHERE cleanup_at IS NOT NULL
         )`,
      ).one();
      if (next !== null) {
        const current = await transaction.getAlarm();
        if (current === null || next < current) await transaction.setAlarm(next);
      }
      return result;
    });
  }
}
