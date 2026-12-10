import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { initializeSchema } from "../src/schema.ts";
import { Social } from "../src/social.ts";

const minute = 60_000;
const now = Date.parse("2026-12-11T12:00:00Z");
const startsAt = now + 60 * minute;
const iso = (time) => new Date(time).toISOString();
const unavailable = { available: false, until: null };
const session = { id: "completed", a: "zoe", b: "amy", feedbackUntil: now + 24 * 60 * minute };
const acknowledged = { ok: true };

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT, language TEXT, gym_id TEXT, image_url TEXT, available_until INTEGER);
    CREATE TABLE blocks (
      blocker_id TEXT, blocked_id TEXT, PRIMARY KEY (blocker_id, blocked_id)
    );
    CREATE TABLE reports (reporter_id TEXT, reported_id TEXT, session_id TEXT);
    CREATE TABLE buddies (
      id TEXT PRIMARY KEY, a TEXT, b TEXT, connected_at INTEGER, UNIQUE (a, b)
    );
    CREATE TABLE feedback (
      session_id TEXT, user_id TEXT, run_it_back INTEGER, PRIMARY KEY (session_id, user_id)
    );
    CREATE TABLE invitations (
      id TEXT PRIMARY KEY, buddy_id TEXT REFERENCES buddies(id) ON DELETE CASCADE,
      proposed_by TEXT, kind TEXT NOT NULL DEFAULT 'scheduled',
      starts_at INTEGER, expires_at INTEGER NOT NULL, duration_minutes INTEGER, mode TEXT,
      status TEXT, created_at INTEGER
    );
    INSERT INTO users VALUES
      ('amy', 'Amy', 'en', 'pilot', NULL, NULL), ('zoe', 'Zoe', 'en', 'pilot', 'https://images.example.com/zoe.png', NULL),
      ('lee', 'Lee', 'fr', NULL, NULL, NULL), ('sam', 'Sam', 'en', NULL, NULL, NULL);
  `);
  const sql = {
    exec(query, ...params) {
      if (params.length === 0 && query.includes(";")) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows };
    },
  };
  return { social: new Social(sql), db };
}

function connect(social, workout = session, time = now) {
  assert.deepEqual(social.feedback(workout.a, workout, true, time - 1), acknowledged);
  assert.deepEqual(social.feedback(workout.b, workout, true, time), acknowledged);
  const buddy = social.buddies(workout.a).find(({ companion }) => companion.id === workout.b);
  assert.ok(buddy);
  return buddy.id;
}

function plan(buddyId, mode = "audio", time = startsAt) {
  return { buddyId, startsAt: iso(time), mode, durationMinutes: 15 };
}

test("feedback is private, scoped to participants and keeps the first choice", (t) => {
  const { social } = fixture(t);
  assert.equal(social.feedback("lee", session, true, now), "NOT_FOUND");
  assert.equal(social.feedback("amy", { ...session, feedbackUntil: null }, true, now), "CONFLICT");
  assert.equal(social.feedback("amy", session, true, session.feedbackUntil), "CONFLICT");

  assert.deepEqual(social.feedback("amy", session, true, now), acknowledged);
  assert.deepEqual(social.buddies("amy"), []);
  assert.deepEqual(social.buddies("zoe"), []);
  assert.deepEqual(social.feedback("zoe", session, false, now), acknowledged);
  assert.deepEqual(social.feedback("zoe", session, true, session.feedbackUntil + 1), acknowledged);
  assert.deepEqual(social.buddies("zoe"), []);
});

test("mutual yes creates one canonical buddy and old feedback cannot restore it", (t) => {
  const { social, db } = fixture(t);
  const id = connect(social);
  assert.deepEqual(social.buddies("amy"), [{
    id,
    companion: { id: "zoe", displayName: "Zoe", language: "en", imageUrl: "https://images.example.com/zoe.png" },
    connectedAt: iso(now),
    availability: unavailable,
  }]);
  assert.deepEqual(social.buddies("zoe")[0].companion, {
    id: "amy", displayName: "Amy", language: "en", imageUrl: null,
  });
  assert.deepEqual(social.buddies("lee"), []);
  const otherSession = { ...session, id: "another", a: "amy", b: "zoe" };
  assert.equal(connect(social, otherSession, now + 1), id);
  const pair = db.prepare("SELECT a, b FROM buddies WHERE id = ?").get(id);
  assert.deepEqual({ ...pair }, { a: "amy", b: "zoe" });
  assert.equal(social.buddies("amy")[0].connectedAt, iso(now));

  assert.equal(social.disconnect("lee", id), "NOT_FOUND");
  assert.deepEqual(social.disconnect("zoe", id), acknowledged);
  assert.equal(social.disconnect("amy", id), "NOT_FOUND");
  assert.deepEqual(social.feedback("amy", session, true, now + 2), acknowledged);
  assert.deepEqual(social.feedback("zoe", otherSession, true, now + 2), acknowledged);
  assert.deepEqual(social.buddies("amy"), []);
});

test("a block or relevant report in either direction suppresses mutual feedback privately", (t) => {
  const suppressedBy = [
    "INSERT INTO blocks VALUES ('amy', 'zoe')",
    "INSERT INTO blocks VALUES ('zoe', 'amy')",
    "INSERT INTO reports VALUES ('amy', 'zoe', 'completed')",
    "INSERT INTO reports VALUES ('zoe', 'amy', 'completed')",
    "INSERT INTO reports VALUES ('zoe', 'amy', NULL)",
  ];
  for (const statement of suppressedBy) {
    const { social, db } = fixture(t);
    assert.deepEqual(social.feedback("zoe", session, true, now), acknowledged);
    db.exec(statement);
    assert.deepEqual(social.feedback("amy", session, true, now), acknowledged);
    assert.deepEqual(social.buddies("zoe"), []);
    assert.deepEqual(social.buddies("amy"), []);
  }

  const { social, db } = fixture(t);
  db.exec("INSERT INTO reports VALUES ('amy', 'zoe', 'old'), ('amy', 'lee', 'completed')");
  connect(social);
});

test("proposals require visible buddies and a future time and replay outstanding IDs", (t) => {
  const { social } = fixture(t);
  const buddyId = connect(social);
  const input = plan(buddyId);
  assert.equal(social.propose("lee", input, now), "NOT_FOUND");
  assert.equal(social.propose("amy", plan("missing"), now), "NOT_FOUND");
  assert.equal(social.propose("amy", plan(buddyId, "audio", now), now), "CONFLICT");
  assert.equal(social.propose("amy", { ...input, startsAt: "invalid" }, now), "CONFLICT");
  const pending = social.propose("amy", input, now);
  assert.deepEqual(pending, {
    ...input,
    id: pending.id,
    proposedBy: "amy",
    kind: "scheduled",
    expiresAt: input.startsAt,
    status: "pending",
    createdAt: iso(now),
  });
  assert.deepEqual(social.propose("amy", input, now + 1), pending);
  assert.deepEqual(social.invites("amy"), [pending]);
  assert.deepEqual(social.invites("zoe"), [pending]);
  assert.deepEqual(social.invites("lee"), []);
  const accepted = social.respond("zoe", pending.id, "accept", now + 1);
  assert.deepEqual(social.propose("amy", input, now + 2), accepted);
});

test("invitees respond and proposers cancel, with stable retries for terminal results", (t) => {
  const { social } = fixture(t);
  const input = plan(connect(social));
  const pending = social.propose("amy", input, now);

  assert.equal(social.respond("amy", pending.id, "accept", now), "NOT_FOUND");
  assert.equal(social.respond("lee", pending.id, "decline", now), "NOT_FOUND");
  assert.equal(social.cancel("zoe", pending.id, now), "NOT_FOUND");
  assert.equal(social.cancel("lee", pending.id, now), "NOT_FOUND");
  assert.equal(social.cancel("amy", pending.id, startsAt), "CONFLICT");
  assert.equal(social.respond("zoe", pending.id, "accept", startsAt), "CONFLICT");

  const declined = { ...pending, status: "declined" };
  assert.deepEqual(social.respond("zoe", pending.id, "decline", now), declined);
  assert.deepEqual(social.respond("zoe", pending.id, "decline", startsAt + 1), declined);
  assert.equal(social.respond("zoe", pending.id, "accept", now), "CONFLICT");
  assert.equal(social.cancel("amy", pending.id, now), "CONFLICT");

  assert.deepEqual(social.propose("amy", input, now), declined);
  const rescheduledAt = startsAt + 60_000;
  const rescheduled = { ...input, startsAt: new Date(rescheduledAt).toISOString() };
  const reproposed = social.propose("amy", rescheduled, now);
  assert.notEqual(reproposed.id, pending.id);
  const accepted = { ...reproposed, status: "accepted", expiresAt: iso(rescheduledAt + 15 * minute) };
  assert.deepEqual(social.respond("zoe", reproposed.id, "accept", now), accepted);
  assert.deepEqual(social.respond("zoe", reproposed.id, "accept", rescheduledAt + 1), accepted);
  assert.equal(social.respond("zoe", reproposed.id, "decline", now), "CONFLICT");
  const cancelled = { ...accepted, status: "cancelled" };
  assert.deepEqual(social.cancel("amy", reproposed.id, now), cancelled);
  assert.deepEqual(social.cancel("amy", reproposed.id, rescheduledAt + 1), cancelled);
  assert.equal(social.respond("zoe", reproposed.id, "accept", now), "CONFLICT");

  assert.deepEqual(social.propose("amy", rescheduled, now), cancelled);
  const another = social.propose("amy", { ...rescheduled, durationMinutes: 20 }, now);
  assert.deepEqual(social.cancel("amy", another.id, now), { ...another, status: "cancelled" });
});

test("an accepted plan can start for either buddy only inside the start window", (t) => {
  const { social } = fixture(t);
  const pending = social.propose("amy", plan(connect(social)), now);
  assert.equal(social.startContext("amy", pending.id, startsAt), "CONFLICT");
  social.respond("zoe", pending.id, "accept", now);
  assert.equal(social.startContext("lee", pending.id, startsAt), "NOT_FOUND");
  assert.equal(social.startContext("amy", pending.id, startsAt - 5 * minute - 1), "CONFLICT");
  assert.deepEqual(social.startContext("amy", pending.id, startsAt - 5 * minute), {
    otherUserId: "zoe", mode: "audio", durationMinutes: 15,
  });
  assert.deepEqual(social.startContext("zoe", pending.id, startsAt + 15 * minute), {
    otherUserId: "amy", mode: "audio", durationMinutes: 15,
  });
  assert.equal(social.startContext("amy", pending.id, startsAt + 15 * minute + 1), "CONFLICT");
  social.cancel("amy", pending.id, now);
  assert.equal(social.startContext("amy", pending.id, startsAt), "CONFLICT");
});

test("in-person invites recheck current shared membership at each transition", (t) => {
  const { social, db } = fixture(t);
  const noGymBuddy = connect(social, { ...session, id: "no-gym", a: "lee", b: "sam" });
  assert.equal(social.propose("lee", plan(noGymBuddy, "in_person"), now), "CONFLICT");
  const input = plan(connect(social), "in_person");
  const pending = social.propose("amy", input, now);
  db.exec("UPDATE users SET gym_id = 'second' WHERE id = 'zoe'");
  assert.equal(social.respond("zoe", pending.id, "accept", now), "CONFLICT");
  db.exec("UPDATE users SET gym_id = 'pilot' WHERE id = 'zoe'");
  const accepted = { ...pending, status: "accepted", expiresAt: iso(startsAt + 15 * minute) };
  assert.deepEqual(social.respond("zoe", pending.id, "accept", now), accepted);
  db.exec("UPDATE users SET gym_id = NULL WHERE id = 'amy'");
  assert.deepEqual(social.respond("zoe", pending.id, "accept", now), accepted);
  assert.equal(social.startContext("amy", pending.id, startsAt), "CONFLICT");
  db.exec("UPDATE users SET gym_id = 'pilot' WHERE id = 'amy'");
  assert.deepEqual(social.startContext("amy", pending.id, startsAt), {
    otherUserId: "zoe", mode: "in_person", durationMinutes: 15,
  });
});

test("blocks hide both sides of a relationship and removing a pair cascades its plans", (t) => {
  const { social, db } = fixture(t);
  const buddyId = connect(social);
  const otherBuddyId = connect(social, { ...session, id: "other", a: "amy", b: "lee" });
  const pending = social.propose("amy", plan(buddyId), now);
  const other = social.propose("lee", plan(otherBuddyId), now);
  db.exec("INSERT INTO blocks VALUES ('zoe', 'amy')");

  assert.deepEqual(social.buddies("zoe"), []);
  assert.deepEqual(social.buddies("amy").map(({ id }) => id), [otherBuddyId]);
  assert.deepEqual(social.invites("zoe"), []);
  assert.deepEqual(social.invites("amy"), [other]);
  assert.equal(social.propose("amy", plan(buddyId), now), "NOT_FOUND");
  assert.equal(social.respond("zoe", pending.id, "accept", now), "NOT_FOUND");
  assert.equal(social.cancel("amy", pending.id, now), "NOT_FOUND");
  assert.equal(social.startContext("zoe", pending.id, startsAt), "NOT_FOUND");

  social.removePair("zoe", "amy");
  assert.equal(db.prepare("SELECT id FROM invitations WHERE id = ?").get(pending.id), undefined);
  assert.deepEqual(social.disconnect("lee", otherBuddyId), acknowledged);
  assert.equal(db.prepare("SELECT id FROM invitations WHERE id = ?").get(other.id), undefined);
  assert.deepEqual(social.invites("amy"), []);
});

test("explicit availability expires, hides when busy and gates immediate invites", (t) => {
  const { social } = fixture(t);
  const buddyId = connect(social);
  const immediateInput = { buddyId, immediate: true, durationMinutes: 15, mode: "audio" };

  assert.equal(social.setAvailability("zoe", true, true, now), "CONFLICT");
  assert.equal(social.propose("amy", immediateInput, now), "CONFLICT");
  assert.equal(social.setAvailability("zoe", true, false, now), true);

  const zoeAvailableUntil = iso(now + 30 * minute);
  assert.deepEqual(social.availability("zoe", now, false), { available: true, until: zoeAvailableUntil });
  assert.deepEqual(social.availability("zoe", now, true), unavailable);
  assert.deepEqual(social.buddies("amy", now)[0].availability, { available: true, until: zoeAvailableUntil });
  assert.deepEqual(social.buddies("amy", now, new Set(["zoe"]))[0].availability, unavailable);
  assert.deepEqual(social.buddies("amy", now + 30 * minute)[0].availability, unavailable);

  assert.equal(social.propose("amy", immediateInput, now, { callerBusy: true }), "CONFLICT");
  assert.equal(social.propose("amy", immediateInput, now, { companionBusy: true }), "CONFLICT");

  const invite = social.propose("amy", immediateInput, now);
  assert.equal(invite.kind, "immediate");
  assert.equal(invite.status, "pending");
  assert.equal(invite.startsAt, iso(now));
  assert.equal(invite.expiresAt, iso(now + 2 * minute));

  assert.deepEqual(social.propose("amy", immediateInput, now + 1000), invite);
  assert.equal(social.propose("amy", { ...immediateInput, durationMinutes: 20 }, now + 1000), "CONFLICT");
  assert.equal(social.propose("zoe", immediateInput, now + 1000), "CONFLICT");

  assert.equal(social.respond("zoe", invite.id, "accept", now + 1000, () => false), "CONFLICT");
  assert.equal(social.respond("zoe", invite.id, "accept", now + 2 * minute), "CONFLICT");
  assert.equal(social.invites("amy", now + 2 * minute)[0].status, "expired");
  assert.equal(social.cancel("amy", invite.id, now + 2 * minute), "CONFLICT");

  const fresh = social.propose("amy", immediateInput, now + 2 * minute);
  assert.notEqual(fresh.id, invite.id);
  assert.equal(fresh.status, "pending");

  const accepted = social.respond("zoe", fresh.id, "accept", now + 2 * minute + 1000, () => true);
  assert.equal(accepted.status, "accepted");
  assert.equal(social.cancel("amy", fresh.id, now + 2 * minute + 2000, true), "CONFLICT");
  assert.equal(social.cancel("amy", fresh.id, now + 2 * minute + 2000, false).status, "cancelled");

  assert.equal(social.setAvailability("zoe", true, false, now + 3 * minute), true);
  const gated = social.propose("amy", immediateInput, now + 3 * minute);
  assert.equal(social.setAvailability("zoe", false, false, now + 3 * minute + 500), true);
  assert.equal(social.respond("zoe", gated.id, "accept", now + 3 * minute + 1000, () => true), "CONFLICT");
  assert.equal(social.respond("zoe", gated.id, "decline", now + 3 * minute + 1500).status, "declined");
});

test("initializeSchema upgrades M2 users and invitations tables without losing data", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE gyms (id TEXT PRIMARY KEY NOT NULL, code TEXT UNIQUE);
    CREATE TABLE users (
      id TEXT PRIMARY KEY NOT NULL, clerk_user_id TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL, image_url TEXT, language TEXT NOT NULL,
      is_adult INTEGER NOT NULL CHECK (is_adult = 1), gym_id TEXT REFERENCES gyms(id)
    );
    CREATE TABLE buddies (
      id TEXT PRIMARY KEY NOT NULL, a TEXT NOT NULL REFERENCES users(id),
      b TEXT NOT NULL REFERENCES users(id), connected_at INTEGER NOT NULL,
      UNIQUE(a,b), CHECK(a < b)
    );
    CREATE TABLE invitations (
      id TEXT PRIMARY KEY NOT NULL,
      buddy_id TEXT NOT NULL REFERENCES buddies(id) ON DELETE CASCADE,
      proposed_by TEXT NOT NULL REFERENCES users(id), starts_at INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL CHECK(duration_minutes IN (10,15,20)),
      mode TEXT NOT NULL CHECK(mode IN ('audio','in_person')),
      status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','cancelled')),
      created_at INTEGER NOT NULL
    );
    INSERT INTO users VALUES ('a', 'ck_a', 'Amy', NULL, 'en', 1, NULL);
    INSERT INTO users VALUES ('b', 'ck_b', 'Bob', NULL, 'en', 1, NULL);
    INSERT INTO buddies VALUES ('bud1', 'a', 'b', 1000);
    INSERT INTO invitations VALUES ('inv1', 'bud1', 'a', 5000000, 15, 'audio', 'accepted', 2000);
  `);
  const sql = {
    exec(query, ...params) {
      if (params.length === 0 && query.includes(";")) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows };
    },
  };
  initializeSchema(sql, "CODE-A", "CODE-B");
  const row = db.prepare("SELECT kind, expires_at, status FROM invitations WHERE id = 'inv1'").get();
  assert.deepEqual({ ...row }, { kind: "scheduled", expires_at: 5900000, status: "accepted" });
  const users = db.prepare("SELECT id, display_name, language, gym_id, available_until FROM users ORDER BY id").all();
  assert.deepEqual(users.map((user) => ({ ...user })), [
    { id: "a", display_name: "Amy", language: "en", gym_id: null, available_until: null },
    { id: "b", display_name: "Bob", language: "en", gym_id: null, available_until: null },
  ]);
});
