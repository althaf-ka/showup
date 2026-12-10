import type {
  Acknowledged,
  Buddy,
  BuddyAvailability,
  Invitation,
  InviteInput,
  RespondToInviteInput,
} from "@showup/shared";
import type { Result } from "./policy";

type InvitationRow = Omit<Invitation, "startsAt" | "expiresAt" | "createdAt"> & {
  startsAt: number;
  expiresAt: number;
  createdAt: number;
};
type BuddyRow = {
  id: string;
  companionId: string;
  displayName: string;
  language: string;
  imageUrl: string | null;
  connectedAt: number;
  availableUntil: number | null;
};
type Pair = { a: string; b: string };
type FeedbackSession = Pair & { id: string; feedbackUntil: number | null };
type StartContext = Pick<Invitation, "mode" | "durationMinutes"> & {
  otherUserId: string;
};
type NotFound = "NOT_FOUND";
type Conflict = "CONFLICT";
type InvitationResult = Invitation | NotFound | Conflict;

const minute = 60_000;
const inviteColumns = `i.id, i.buddy_id AS buddyId, i.proposed_by AS proposedBy, i.kind,
  i.starts_at AS startsAt, i.expires_at AS expiresAt, i.duration_minutes AS durationMinutes,
  i.mode, i.status, i.created_at AS createdAt`;
const visiblePair = `NOT EXISTS (
  SELECT 1 FROM blocks
  WHERE (blocker_id = b.a AND blocked_id = b.b)
     OR (blocker_id = b.b AND blocked_id = b.a)
)`;

function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

function toAvailability(availableUntil: number | null, now: number, busy: boolean): BuddyAvailability {
  if (busy || availableUntil === null || availableUntil <= now) {
    return { available: false, until: null };
  }
  return { available: true, until: new Date(availableUntil).toISOString() };
}

function effectiveStatus(row: InvitationRow, now: number): Invitation["status"] {
  if (row.status === "pending" && row.expiresAt <= now) return "expired";
  return row.status;
}

function invitation(row: InvitationRow, now = Date.now()): Invitation {
  return {
    id: row.id,
    buddyId: row.buddyId,
    proposedBy: row.proposedBy,
    kind: row.kind,
    startsAt: new Date(row.startsAt).toISOString(),
    expiresAt: new Date(row.expiresAt).toISOString(),
    durationMinutes: row.durationMinutes,
    mode: row.mode,
    status: effectiveStatus(row, now),
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

export class Social {
  private readonly sql: SqlStorage;
  private readonly availabilityMs: number;
  private readonly immediateInviteMs: number;

  constructor(sql: SqlStorage, availabilityMs = 30 * minute, immediateInviteMs = 2 * minute) {
    this.sql = sql;
    this.availabilityMs = availabilityMs;
    this.immediateInviteMs = immediateInviteMs;
  }

  expire(now: number): void {
    this.sql.exec(
      "UPDATE invitations SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?",
      now,
    );
  }

  availability(userId: string, now: number, busy: boolean): BuddyAvailability {
    if (busy) return { available: false, until: null };
    const row = this.sql
      .exec<{ availableUntil: number | null }>(
        "SELECT available_until AS availableUntil FROM users WHERE id = ?",
        userId,
      )
      .toArray()[0];
    return toAvailability(row?.availableUntil ?? null, now, false);
  }

  setAvailability(userId: string, available: boolean, busy: boolean, now: number): Result<true> {
    if (available && busy) return "CONFLICT";
    const until = available ? now + this.availabilityMs : null;
    this.sql.exec("UPDATE users SET available_until = ? WHERE id = ?", until, userId);
    return true;
  }

  buddies(userId: string, now = Date.now(), busyUserIds?: ReadonlySet<string>): Buddy[] {
    return this.sql
      .exec<BuddyRow>(
        `SELECT b.id, u.id AS companionId, u.display_name AS displayName,
                u.language, u.image_url AS imageUrl, b.connected_at AS connectedAt, u.available_until AS availableUntil
         FROM buddies b
         JOIN users u ON u.id = CASE WHEN b.a = ? THEN b.b ELSE b.a END
         WHERE ? IN (b.a, b.b) AND ${visiblePair}
         ORDER BY b.connected_at DESC, b.id`,
        userId, userId,
      )
      .toArray()
      .map(({ id, companionId, displayName, language, imageUrl, connectedAt, availableUntil }) => ({
        id,
        companion: { id: companionId, displayName, language, imageUrl },
        connectedAt: new Date(connectedAt).toISOString(),
        availability: toAvailability(availableUntil, now, busyUserIds?.has(companionId) ?? false),
      }));
  }

  disconnect(userId: string, buddyId: string): Acknowledged | NotFound {
    const deleted = this.sql
      .exec<{ id: string }>(
        `DELETE FROM buddies AS b
         WHERE b.id = ? AND ? IN (b.a, b.b) AND ${visiblePair}
         RETURNING id`,
        buddyId, userId,
      )
      .toArray();
    return deleted.length ? { ok: true } : "NOT_FOUND";
  }

  removePair(a: string, b: string): void {
    this.sql.exec("DELETE FROM buddies WHERE a = ? AND b = ?", ...canonicalPair(a, b));
  }

  feedback(
    userId: string,
    session: FeedbackSession,
    runItBack: boolean,
    now: number,
  ): Acknowledged | NotFound | Conflict {
    if (userId !== session.a && userId !== session.b) return "NOT_FOUND";

    const existing = this.sql
      .exec<{ run_it_back: number }>(
        "SELECT run_it_back FROM feedback WHERE session_id = ? AND user_id = ?",
        session.id, userId,
      )
      .toArray()[0];
    if (existing) return { ok: true };
    if (session.feedbackUntil === null || now >= session.feedbackUntil) return "CONFLICT";

    this.sql.exec(
      "INSERT INTO feedback (session_id, user_id, run_it_back) VALUES (?, ?, ?)",
      session.id, userId, Number(runItBack),
    );
    if (runItBack) {
      const [a, b] = canonicalPair(session.a, session.b);
      const otherUserId = userId === a ? b : a;
      this.sql.exec(
        `INSERT INTO buddies (id, a, b, connected_at)
         SELECT ?, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM feedback WHERE session_id = ? AND user_id = ? AND run_it_back = 1
         )
         AND NOT EXISTS (
           SELECT 1 FROM blocks
           WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
         )
         AND NOT EXISTS (
           SELECT 1 FROM reports
           WHERE (session_id = ? OR session_id IS NULL)
             AND ((reporter_id = ? AND reported_id = ?) OR (reporter_id = ? AND reported_id = ?))
         )
         ON CONFLICT(a, b) DO NOTHING`,
        crypto.randomUUID(), a, b, now,
        session.id, otherUserId,
        a, b, b, a,
        session.id, a, b, b, a,
      );
    }
    return { ok: true };
  }

  invites(userId: string, now = Date.now()): Invitation[] {
    return this.sql
      .exec<InvitationRow>(
        `SELECT ${inviteColumns}
         FROM invitations i JOIN buddies b ON b.id = i.buddy_id
         WHERE ? IN (b.a, b.b) AND ${visiblePair}
         ORDER BY i.starts_at, i.id`,
        userId,
      )
      .toArray()
      .map((row) => invitation(row, now));
  }

  propose(
    userId: string,
    input: InviteInput,
    now: number,
    context: {
      callerBusy?: boolean;
      companionBusy?: boolean;
      isInviteSessionOpen?: (inviteId: string) => boolean;
    } = {},
  ): InvitationResult {
    const pair = this.sql
      .exec<Pair>(
        `SELECT b.a, b.b FROM buddies b
         WHERE b.id = ? AND ? IN (b.a, b.b) AND ${visiblePair}`,
        input.buddyId, userId,
      )
      .toArray()[0];
    if (!pair) return "NOT_FOUND";

    if ("immediate" in input) {
      return this.proposeImmediate(userId, pair, input, now, context);
    }

    const startsAt = Date.parse(input.startsAt);
    if (!Number.isFinite(startsAt)) return "CONFLICT";

    const existing = this.sql
      .exec<InvitationRow>(
        `SELECT ${inviteColumns} FROM invitations i
         WHERE i.buddy_id = ? AND i.proposed_by = ? AND i.kind = 'scheduled'
           AND i.starts_at = ? AND i.duration_minutes = ? AND i.mode = ?
         ORDER BY i.created_at, i.id LIMIT 1`,
        input.buddyId, userId, startsAt, input.durationMinutes, input.mode,
      )
      .toArray()[0];
    if (existing) return invitation(existing, now);
    if (startsAt <= now) return "CONFLICT";
    if (input.mode === "in_person" && !this.hasSharedGym(pair)) return "CONFLICT";

    return this.insertInvitation(input.buddyId, userId, "scheduled", startsAt, startsAt, input.durationMinutes, input.mode, now);
  }

  private proposeImmediate(
    userId: string,
    pair: Pair,
    input: Extract<InviteInput, { immediate: true }>,
    now: number,
    context: {
      callerBusy?: boolean;
      companionBusy?: boolean;
      isInviteSessionOpen?: (inviteId: string) => boolean;
    },
  ): InvitationResult {
    const active = this.sql
      .exec<InvitationRow>(
        `SELECT ${inviteColumns} FROM invitations i
         WHERE i.buddy_id = ? AND i.kind = 'immediate'
           AND (i.status = 'pending' OR i.status = 'accepted') AND i.expires_at > ?
         ORDER BY i.created_at DESC, i.id DESC`,
        input.buddyId, now,
      )
      .toArray()
      .find((row) => row.status === "pending" || (context.isInviteSessionOpen?.(row.id) ?? true));
    if (active) {
      if (
        active.proposedBy === userId &&
        active.durationMinutes === input.durationMinutes &&
        active.mode === input.mode
      ) {
        return invitation(active, now);
      }
      return "CONFLICT";
    }
    if (context.callerBusy) return "CONFLICT";

    const otherUserId = userId === pair.a ? pair.b : pair.a;
    if (!this.availability(otherUserId, now, context.companionBusy ?? false).available) {
      return "CONFLICT";
    }
    if (input.mode === "in_person" && !this.hasSharedGym(pair)) return "CONFLICT";

    return this.insertInvitation(
      input.buddyId,
      userId,
      "immediate",
      now,
      now + this.immediateInviteMs,
      input.durationMinutes,
      input.mode,
      now,
    );
  }

  private insertInvitation(
    buddyId: string,
    proposedBy: string,
    kind: Invitation["kind"],
    startsAt: number,
    expiresAt: number,
    durationMinutes: Invitation["durationMinutes"],
    mode: Invitation["mode"],
    now: number,
  ): Invitation {
    const id = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO invitations (id, buddy_id, proposed_by, kind, starts_at, expires_at, duration_minutes, mode, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      id, buddyId, proposedBy, kind, startsAt, expiresAt, durationMinutes, mode, now,
    );
    return invitation({
      id,
      buddyId,
      proposedBy,
      kind,
      startsAt,
      expiresAt,
      durationMinutes,
      mode,
      status: "pending",
      createdAt: now,
    });
  }

  respond(
    userId: string,
    id: string,
    response: RespondToInviteInput["response"],
    now: number,
    canStartImmediate?: (otherUserId: string) => boolean,
  ): InvitationResult {
    const row = this.findInvitation(userId, id);
    if (!row || row.proposedBy === userId) return "NOT_FOUND";

    const status = response === "accept" ? "accepted" : "declined";
    if (row.status === status) return invitation(row, now);
    if (row.status !== "pending" || row.expiresAt <= now) return "CONFLICT";
    if (status === "accepted" && row.mode === "in_person" && !this.hasSharedGym(row)) {
      return "CONFLICT";
    }
    if (status === "accepted" && row.kind === "immediate") {
      if (!this.availability(userId, now, false).available) return "CONFLICT";
      const otherUserId = userId === row.a ? row.b : row.a;
      if (canStartImmediate && !canStartImmediate(otherUserId)) return "CONFLICT";
    }
    const expiresAt = row.kind === "scheduled" && status === "accepted"
      ? row.startsAt + 15 * minute
      : row.expiresAt;
    return this.setStatus(row, status, expiresAt);
  }

  cancel(userId: string, id: string, now: number, hasStartedSession = false): InvitationResult {
    const row = this.findInvitation(userId, id);
    if (!row || row.proposedBy !== userId) return "NOT_FOUND";
    if (row.status === "cancelled") return invitation(row, now);
    if (row.status !== "pending" && row.status !== "accepted") return "CONFLICT";
    if (row.kind === "scheduled") {
      if (row.startsAt <= now) return "CONFLICT";
    } else {
      if (row.status === "pending" && row.expiresAt <= now) return "CONFLICT";
      if (hasStartedSession) return "CONFLICT";
    }
    return this.setStatus(row, "cancelled");
  }

  startContext(
    userId: string,
    id: string,
    now: number,
    hasOpenSession = false,
  ): StartContext | NotFound | Conflict {
    const row = this.findInvitation(userId, id);
    if (!row) return "NOT_FOUND";
    const inWindow = row.kind === "scheduled"
      ? now >= row.startsAt - 5 * minute && now <= row.expiresAt
      : now <= row.expiresAt || hasOpenSession;
    if (
      row.status !== "accepted" ||
      !inWindow ||
      (row.mode === "in_person" && !this.hasSharedGym(row))
    ) {
      return "CONFLICT";
    }
    return {
      otherUserId: userId === row.a ? row.b : row.a,
      mode: row.mode,
      durationMinutes: row.durationMinutes,
    };
  }

  private findInvitation(userId: string, id: string): (InvitationRow & Pair) | undefined {
    return this.sql
      .exec<InvitationRow & Pair>(
        `SELECT ${inviteColumns}, b.a, b.b
         FROM invitations i JOIN buddies b ON b.id = i.buddy_id
         WHERE i.id = ? AND ? IN (b.a, b.b) AND ${visiblePair}`,
        id, userId,
      )
      .toArray()[0];
  }

  private hasSharedGym({ a, b }: Pair): boolean {
    return this.sql
      .exec<{ shared: number }>(
        `SELECT 1 AS shared FROM users actor JOIN users companion ON actor.gym_id = companion.gym_id
         WHERE actor.id = ? AND companion.id = ? AND actor.gym_id IS NOT NULL`,
        a, b,
      )
      .toArray().length > 0;
  }

  private setStatus(
    row: InvitationRow,
    status: Invitation["status"],
    expiresAt = row.expiresAt,
  ): Invitation {
    this.sql.exec("UPDATE invitations SET status = ?, expires_at = ? WHERE id = ?", status, expiresAt, row.id);
    return invitation({ ...row, status, expiresAt });
  }
}
