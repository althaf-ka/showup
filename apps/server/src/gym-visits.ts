export type GymFailure =
  | "INVALID_GYM_CODE"
  | "GYM_SWITCH_CONFIRMATION_REQUIRED"
  | "GYM_MEMBERSHIP_REQUIRED"
  | "STALE_GYM_VISIT";

type GymVisit = {
  id: string;
  gymId: string;
  checkedInAt: string;
  expiresAt: string;
  version: string;
};

type VisitRow = Omit<GymVisit, "checkedInAt" | "expiresAt"> & {
  checkedInAt: number;
  expiresAt: number;
};

const extensionMs = 30 * 60 * 1000;

// The caller reads the current profile and runs these operations in transactionSync.
export class GymVisits {
  private readonly sql: SqlStorage;
  private readonly durationMs: number;

  constructor(sql: SqlStorage, durationMs: number) {
    this.sql = sql;
    this.durationMs = durationMs;
  }

  resolve(code: string): string | null {
    return this.sql
      .exec<{ id: string }>("SELECT id FROM gyms WHERE code = ?", code)
      .toArray()[0]?.id ?? null;
  }

  active(userId: string, now: number): GymVisit | null {
    const visit = this.sql
      .exec<VisitRow>(
        `SELECT id, gym_id AS gymId, checked_in_at AS checkedInAt, expires_at AS expiresAt, version
         FROM gym_visits WHERE user_id = ? AND expires_at > ?`,
        userId,
        now,
      )
      .toArray()[0];
    if (!visit) return null;
    return {
      ...visit,
      checkedInAt: new Date(visit.checkedInAt).toISOString(),
      expiresAt: new Date(visit.expiresAt).toISOString(),
    };
  }

  checkInVersion(userId: string, gymId: string | null, now: number): string | null {
    if (gymId === null || this.active(userId, now)) return null;
    return this.storedCheckInVersion(userId) ?? this.rotateCheckInVersion(userId);
  }

  join(
    userId: string,
    currentGymId: string | null,
    input: { gymCode: string; switchFromGymId?: string },
  ): GymFailure | null {
    const targetGymId = this.resolve(input.gymCode);
    if (targetGymId === null) return "INVALID_GYM_CODE";
    if (currentGymId === targetGymId) return null;
    if (currentGymId !== (input.switchFromGymId ?? null)) {
      return "GYM_SWITCH_CONFIRMATION_REQUIRED";
    }

    this.sql.exec("UPDATE users SET gym_id = ? WHERE id = ?", targetGymId, userId);
    this.sql.exec("DELETE FROM gym_visits WHERE user_id = ?", userId);
    this.rotateCheckInVersion(userId);
    return null;
  }

  checkIn(
    userId: string,
    gymId: string | null,
    input: { checkInVersion: string; gymCode?: string },
    now: number,
  ): GymFailure | null {
    if (input.gymCode !== undefined) {
      const requestedGymId = this.resolve(input.gymCode);
      if (requestedGymId === null) return "INVALID_GYM_CODE";
      if (requestedGymId !== gymId) return "GYM_MEMBERSHIP_REQUIRED";
    }
    if (gymId === null) return "GYM_MEMBERSHIP_REQUIRED";
    if (this.active(userId, now)) return null;
    if (input.checkInVersion !== this.storedCheckInVersion(userId)) return "STALE_GYM_VISIT";

    this.sql.exec(
      `INSERT INTO gym_visits (user_id, id, gym_id, checked_in_at, expires_at, version)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         id = excluded.id, gym_id = excluded.gym_id, checked_in_at = excluded.checked_in_at,
         expires_at = excluded.expires_at, version = excluded.version`,
      userId,
      crypto.randomUUID(),
      gymId,
      now,
      now + this.durationMs,
      crypto.randomUUID(),
    );
    this.rotateCheckInVersion(userId);
    return null;
  }

  checkout(userId: string, visitId: string): void {
    this.sql.exec("DELETE FROM gym_visits WHERE user_id = ? AND id = ?", userId, visitId);
  }

  extend(
    userId: string,
    input: { visitId: string; visitVersion: string },
    now: number,
  ): GymFailure | null {
    const updated = this.sql
      .exec<{ id: string }>(
        `UPDATE gym_visits SET expires_at = expires_at + ?, version = ?
         WHERE user_id = ? AND id = ? AND version = ? AND expires_at > ?
         RETURNING id`,
        extensionMs,
        crypto.randomUUID(),
        userId,
        input.visitId,
        input.visitVersion,
        now,
      )
      .toArray()[0];
    return updated ? null : "STALE_GYM_VISIT";
  }

  private storedCheckInVersion(userId: string): string | null {
    return this.sql
      .exec<{ version: string }>(
        "SELECT version FROM gym_check_in_versions WHERE user_id = ?",
        userId,
      )
      .toArray()[0]?.version ?? null;
  }

  private rotateCheckInVersion(userId: string): string {
    const version = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO gym_check_in_versions (user_id, version) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET version = excluded.version`,
      userId,
      version,
    );
    return version;
  }
}
