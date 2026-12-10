import type {
  Acknowledged,
  Buddy,
  Invitation,
  InviteInput,
  RespondToInviteInput,
} from "@showup/shared";

type InvitationRow = Omit<Invitation, "startsAt" | "createdAt"> & {
  startsAt: number;
  createdAt: number;
};
type BuddyRow = {
  id: string;
  companionId: string;
  displayName: string;
  language: string;
  imageUrl: string | null;
  connectedAt: number;
};
type Pair = { a: string; b: string };
type FeedbackSession = Pair & { id: string; feedbackUntil: number | null };
type StartContext = Pick<InviteInput, "mode" | "durationMinutes"> & {
  otherUserId: string;
};
type NotFound = "NOT_FOUND";
type Conflict = "CONFLICT";
type InvitationResult = Invitation | NotFound | Conflict;

const minute = 60_000;
const inviteColumns = `i.id, i.buddy_id AS buddyId, i.proposed_by AS proposedBy,
  i.starts_at AS startsAt, i.duration_minutes AS durationMinutes, i.mode, i.status,
  i.created_at AS createdAt`;
const visiblePair = `NOT EXISTS (
  SELECT 1 FROM blocks
  WHERE (blocker_id = b.a AND blocked_id = b.b)
     OR (blocker_id = b.b AND blocked_id = b.a)
)`;

function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

function invitation(row: InvitationRow): Invitation {
  return {
    id: row.id,
    buddyId: row.buddyId,
    proposedBy: row.proposedBy,
    startsAt: new Date(row.startsAt).toISOString(),
    durationMinutes: row.durationMinutes,
    mode: row.mode,
    status: row.status,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

export class Social {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  buddies(userId: string): Buddy[] {
    return this.sql
      .exec<BuddyRow>(
        `SELECT b.id, u.id AS companionId, u.display_name AS displayName,
                u.language, u.image_url AS imageUrl, b.connected_at AS connectedAt
         FROM buddies b
         JOIN users u ON u.id = CASE WHEN b.a = ? THEN b.b ELSE b.a END
         WHERE ? IN (b.a, b.b) AND ${visiblePair}
         ORDER BY b.connected_at DESC, b.id`,
        userId, userId,
      )
      .toArray()
      .map(({ id, companionId, displayName, language, imageUrl, connectedAt }) => ({
        id,
        companion: { id: companionId, displayName, language, imageUrl },
        connectedAt: new Date(connectedAt).toISOString(),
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

  invites(userId: string): Invitation[] {
    return this.sql
      .exec<InvitationRow>(
        `SELECT ${inviteColumns}
         FROM invitations i JOIN buddies b ON b.id = i.buddy_id
         WHERE ? IN (b.a, b.b) AND ${visiblePair}
         ORDER BY i.starts_at, i.id`,
        userId,
      )
      .toArray()
      .map(invitation);
  }

  propose(userId: string, input: InviteInput, now: number): InvitationResult {
    const pair = this.sql
      .exec<Pair>(
        `SELECT b.a, b.b FROM buddies b
         WHERE b.id = ? AND ? IN (b.a, b.b) AND ${visiblePair}`,
        input.buddyId, userId,
      )
      .toArray()[0];
    if (!pair) return "NOT_FOUND";

    const startsAt = Date.parse(input.startsAt);
    if (!Number.isFinite(startsAt)) return "CONFLICT";

    const existing = this.sql
      .exec<InvitationRow>(
        `SELECT ${inviteColumns} FROM invitations i
         WHERE i.buddy_id = ? AND i.proposed_by = ? AND i.starts_at = ?
           AND i.duration_minutes = ? AND i.mode = ?
         ORDER BY i.created_at, i.id LIMIT 1`,
        input.buddyId, userId, startsAt, input.durationMinutes, input.mode,
      )
      .toArray()[0];
    if (existing) return invitation(existing);
    if (startsAt <= now) return "CONFLICT";
    if (input.mode === "in_person" && !this.hasSharedGym(pair)) return "CONFLICT";

    const id = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO invitations (id, buddy_id, proposed_by, starts_at, duration_minutes, mode, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      id, input.buddyId, userId, startsAt, input.durationMinutes, input.mode, now,
    );
    return invitation({
      id,
      buddyId: input.buddyId,
      proposedBy: userId,
      startsAt,
      durationMinutes: input.durationMinutes,
      mode: input.mode,
      status: "pending",
      createdAt: now,
    });
  }

  respond(
    userId: string,
    id: string,
    response: RespondToInviteInput["response"],
    now: number,
  ): InvitationResult {
    const row = this.findInvitation(userId, id);
    if (!row || row.proposedBy === userId) return "NOT_FOUND";

    const status = response === "accept" ? "accepted" : "declined";
    if (row.status === status) return invitation(row);
    if (row.status !== "pending" || row.startsAt <= now) return "CONFLICT";
    if (status === "accepted" && row.mode === "in_person" && !this.hasSharedGym(row)) {
      return "CONFLICT";
    }
    return this.setStatus(row, status);
  }

  cancel(userId: string, id: string, now: number): InvitationResult {
    const row = this.findInvitation(userId, id);
    if (!row || row.proposedBy !== userId) return "NOT_FOUND";
    if (row.status === "cancelled") return invitation(row);
    if ((row.status !== "pending" && row.status !== "accepted") || row.startsAt <= now) {
      return "CONFLICT";
    }
    return this.setStatus(row, "cancelled");
  }

  startContext(userId: string, id: string, now: number): StartContext | NotFound | Conflict {
    const row = this.findInvitation(userId, id);
    if (!row) return "NOT_FOUND";
    if (
      row.status !== "accepted" ||
      now < row.startsAt - 5 * minute ||
      now > row.startsAt + 15 * minute ||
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
         WHERE actor.id = ? AND companion.id = ?`,
        a, b,
      )
      .toArray().length > 0;
  }

  private setStatus(row: InvitationRow, status: Invitation["status"]): Invitation {
    this.sql.exec("UPDATE invitations SET status = ? WHERE id = ?", status, row.id);
    return invitation({ ...row, status });
  }
}
