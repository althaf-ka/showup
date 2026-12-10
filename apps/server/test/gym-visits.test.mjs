import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { GymVisits } from "../src/gym-visits.ts";

const now = Date.parse("2026-12-10T12:00:00.000Z");
const minuteMs = 60 * 1000;
const durationMs = 45 * minuteMs;

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE gyms (id TEXT PRIMARY KEY NOT NULL, code TEXT UNIQUE);
    CREATE TABLE users (id TEXT PRIMARY KEY NOT NULL, gym_id TEXT REFERENCES gyms(id));
    CREATE TABLE gym_check_in_versions (user_id TEXT PRIMARY KEY, version TEXT NOT NULL);
    CREATE TABLE gym_visits (
      user_id TEXT PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      gym_id TEXT NOT NULL,
      checked_in_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      version TEXT NOT NULL
    );
    INSERT INTO gyms VALUES ('a', 'Gym-A'), ('b', 'Gym-B');
    INSERT INTO users VALUES ('member', 'a'), ('other', 'a'), ('new-member', NULL);
  `);
  const sql = {
    exec(query, ...params) {
      const statement = db.prepare(query);
      if (statement.columns().length) return { toArray: () => statement.all(...params) };
      statement.run(...params);
    },
  };
  const visits = new GymVisits(sql, durationMs);

  function transaction(callback) {
    db.exec("BEGIN");
    try {
      const result = callback(visits);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    transaction,
    membership: (userId) => db.prepare("SELECT gym_id FROM users WHERE id = ?").get(userId).gym_id,
  };
}

function startVisit(transaction) {
  const checkInVersion = transaction((visits) => visits.checkInVersion("member", "a", now));
  assert.ok(checkInVersion);
  assert.equal(
    transaction((visits) => visits.checkIn("member", "a", { checkInVersion }, now)),
    null,
  );
  return { checkInVersion, visit: transaction((visits) => visits.active("member", now)) };
}

test("gym codes resolve exactly and first join enables check-in", (t) => {
  const { transaction, membership } = fixture(t);
  transaction((visits) => {
    assert.equal(visits.resolve("Gym-A"), "a");
    assert.equal(visits.resolve("gym-a"), null);
    assert.equal(visits.resolve(" Gym-A "), null);
    assert.equal(visits.checkInVersion("new-member", null, now), null);
    assert.equal(
      visits.checkIn("new-member", null, { checkInVersion: "missing" }, now),
      "GYM_MEMBERSHIP_REQUIRED",
    );
    assert.equal(
      visits.join("new-member", null, { gymCode: "Gym-A", switchFromGymId: "b" }),
      "GYM_SWITCH_CONFIRMATION_REQUIRED",
    );
    assert.equal(visits.join("new-member", null, { gymCode: "unknown" }), "INVALID_GYM_CODE");
    assert.equal(membership("new-member"), null);
    assert.equal(visits.join("new-member", null, { gymCode: "Gym-A" }), null);
  });
  assert.equal(membership("new-member"), "a");
  const version = transaction((visits) => visits.checkInVersion("new-member", "a", now));
  assert.ok(version);
  assert.equal(transaction((visits) => visits.checkInVersion("new-member", "a", now + 1)), version);
  assert.equal(transaction((visits) => visits.active("new-member", now)), null);
});

test("check-in keeps a stable precondition until used and preserves the active visit on retry", (t) => {
  const { transaction } = fixture(t);
  const version = transaction((visits) => visits.checkInVersion("member", "a", now));
  assert.equal(transaction((visits) => visits.checkInVersion("member", "a", now + 1)), version);
  const { checkInVersion, visit } = startVisit(transaction);
  assert.equal(checkInVersion, version);
  assert.deepEqual(visit, {
    id: visit.id,
    gymId: "a",
    checkedInAt: new Date(now).toISOString(),
    expiresAt: new Date(now + durationMs).toISOString(),
    version: visit.version,
  });
  transaction((visits) => {
    assert.equal(visits.checkInVersion("member", "a", now + 1), null);
    assert.equal(
      visits.checkIn("member", "a", { checkInVersion, gymCode: "gym-a" }, now + 1),
      "INVALID_GYM_CODE",
    );
    assert.equal(
      visits.checkIn("member", "a", { checkInVersion, gymCode: "Gym-B" }, now + 1),
      "GYM_MEMBERSHIP_REQUIRED",
    );
    assert.equal(visits.checkIn("member", "a", { checkInVersion, gymCode: "Gym-A" }, now + 1), null);
    assert.deepEqual(visits.active("member", now + 1), visit);
  });
});

test("same-gym join preserves the visit and a confirmed switch invalidates earlier check-ins", (t) => {
  const { transaction, membership } = fixture(t);
  const { checkInVersion, visit } = startVisit(transaction);
  transaction((visits) => {
    assert.equal(visits.join("member", "a", { gymCode: "Gym-A" }), null);
    assert.equal(visits.join("member", "a", { gymCode: "unknown" }), "INVALID_GYM_CODE");
    assert.equal(
      visits.join("member", "a", { gymCode: "Gym-B", switchFromGymId: "b" }),
      "GYM_SWITCH_CONFIRMATION_REQUIRED",
    );
    assert.equal(visits.join("member", "a", { gymCode: "Gym-B" }), "GYM_SWITCH_CONFIRMATION_REQUIRED");
    assert.equal(membership("member"), "a");
    assert.deepEqual(visits.active("member", now), visit);
    assert.equal(visits.join("member", "a", { gymCode: "Gym-B", switchFromGymId: "a" }), null);
  });
  assert.equal(membership("member"), "b");
  transaction((visits) => {
    assert.equal(visits.active("member", now), null);
    assert.equal(visits.checkIn("member", "b", { checkInVersion }, now), "STALE_GYM_VISIT");
    const version = visits.checkInVersion("member", "b", now);
    assert.ok(version);
    assert.equal(visits.join("member", "b", { gymCode: "Gym-B", switchFromGymId: "a" }), null);
    assert.equal(visits.checkInVersion("member", "b", now), version);
    assert.equal(visits.join("member", "b", { gymCode: "Gym-A", switchFromGymId: "b" }), null);
    assert.equal(visits.checkIn("member", "a", { checkInVersion: version }, now), "STALE_GYM_VISIT");
  });
});

test("extension adds thirty minutes to stored expiry and accepts each version only once", (t) => {
  const { transaction } = fixture(t);
  const { visit } = startVisit(transaction);
  const expiresAt = Date.parse(visit.expiresAt);
  const input = { visitId: visit.id, visitVersion: visit.version };
  transaction((visits) => {
    assert.equal(visits.extend("other", input, now), "STALE_GYM_VISIT");
    assert.equal(visits.extend("member", input, now + minuteMs), null);
    const extended = visits.active("member", expiresAt);
    assert.notEqual(extended.version, visit.version);
    assert.deepEqual(extended, {
      ...visit,
      version: extended.version,
      expiresAt: new Date(expiresAt + 30 * minuteMs).toISOString(),
    });
    assert.equal(visits.extend("member", input, now + minuteMs), "STALE_GYM_VISIT");
    assert.deepEqual(visits.active("member", expiresAt), extended);
  });
});

test("checkout and exact expiry reject consumed check-ins and protect newer visits", (t) => {
  const { transaction } = fixture(t);
  const { checkInVersion, visit } = startVisit(transaction);
  transaction((visits) => {
    visits.checkout("other", visit.id);
    assert.deepEqual(visits.active("member", now), visit);
    visits.checkout("member", visit.id);
    visits.checkout("member", visit.id);
    assert.equal(visits.active("member", now), null);
    assert.equal(visits.checkIn("member", "a", { checkInVersion }, now), "STALE_GYM_VISIT");

    const nextVersion = visits.checkInVersion("member", "a", now);
    assert.ok(nextVersion);
    assert.equal(visits.checkIn("member", "a", { checkInVersion: nextVersion }, now), null);
    const next = visits.active("member", now);
    assert.notEqual(next.id, visit.id);
    visits.checkout("member", visit.id);
    assert.equal(
      visits.extend("member", { visitId: visit.id, visitVersion: visit.version }, now),
      "STALE_GYM_VISIT",
    );
    assert.deepEqual(visits.active("member", now), next);

    const expiry = now + durationMs;
    assert.deepEqual(visits.active("member", expiry - 1), next);
    assert.equal(visits.active("member", expiry), null);
    assert.equal(
      visits.extend("member", { visitId: next.id, visitVersion: next.version }, expiry),
      "STALE_GYM_VISIT",
    );
    assert.equal(
      visits.checkIn("member", "a", { checkInVersion: nextVersion }, expiry),
      "STALE_GYM_VISIT",
    );
    const afterExpiry = visits.checkInVersion("member", "a", expiry);
    assert.ok(afterExpiry);
    assert.equal(visits.checkIn("member", "a", { checkInVersion: afterExpiry }, expiry), null);
    const replacement = visits.active("member", expiry);
    assert.notEqual(replacement.id, next.id);
    visits.checkout("member", next.id);
    assert.deepEqual(visits.active("member", expiry), replacement);
  });
});
