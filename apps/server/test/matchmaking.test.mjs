import assert from "node:assert/strict";
import test from "node:test";
import { chooseMatch } from "../src/matchmaking.ts";

const now = 1000;

function member(id, overrides = {}) {
  return {
    id,
    language: "en",
    gymId: "gym-a",
    visitGymId: null,
    visitExpiresAt: null,
    durationMinutes: 15,
    allowRemote: true,
    queuedAt: now - 10,
    ...overrides,
  };
}

function checkedIn(id, overrides = {}) {
  return member(id, {
    visitGymId: "gym-a",
    visitExpiresAt: now + 1,
    ...overrides,
  });
}

test("requires another user with the exact language and duration", () => {
  const caller = checkedIn("caller");
  const incompatible = [
    checkedIn("caller"),
    checkedIn("other-language", { language: "EN" }),
    checkedIn("shorter", { durationMinutes: 10 }),
    checkedIn("longer", { durationMinutes: 20 }),
  ];

  assert.equal(chooseMatch(caller, [], now), null);
  assert.equal(chooseMatch(caller, incompatible, now), null);
});

test("prefers a shared active visit, then shared membership, then remote", () => {
  const caller = checkedIn("caller");
  const remote = member("remote", { gymId: "gym-b", queuedAt: now - 30 });
  const sameGym = member("same-gym", { queuedAt: now - 20 });
  const sharedVisit = checkedIn("shared-visit", { queuedAt: now - 10 });

  assert.deepEqual(chooseMatch(caller, [remote, sameGym, sharedVisit], now), {
    candidate: sharedVisit,
    sameGym: true,
    availableModes: ["audio", "in_person"],
  });
  assert.deepEqual(chooseMatch(caller, [remote, sameGym], now), {
    candidate: sameGym,
    sameGym: true,
    availableModes: ["audio"],
  });
  assert.deepEqual(chooseMatch(caller, [remote], now), {
    candidate: remote,
    sameGym: false,
    availableModes: ["audio"],
  });
});

test("offers both modes for a shared active visit without remote consent", () => {
  const caller = checkedIn("caller", { allowRemote: false });
  const companion = checkedIn("companion", { allowRemote: false });

  assert.deepEqual(chooseMatch(caller, [companion], now), {
    candidate: companion,
    sameGym: true,
    availableModes: ["audio", "in_person"],
  });
});

test("requires bilateral remote consent outside a shared active visit", () => {
  const caller = checkedIn("caller");
  const sameGym = member("same-gym");
  const remote = member("remote", { gymId: "gym-b" });

  for (const candidate of [sameGym, remote]) {
    assert.equal(chooseMatch({ ...caller, allowRemote: false }, [candidate], now), null);
    assert.equal(chooseMatch(caller, [{ ...candidate, allowRemote: false }], now), null);
  }

  assert.equal(chooseMatch(caller, [{ ...sameGym, allowRemote: false }, remote], now)?.candidate, remote);
});

test("treats null gym IDs as remote even when visit fields are populated", () => {
  const caller = checkedIn("caller", { gymId: null, visitGymId: null });
  const companion = checkedIn("companion", { gymId: null, visitGymId: null });

  assert.deepEqual(chooseMatch(caller, [companion], now), {
    candidate: companion,
    sameGym: false,
    availableModes: ["audio"],
  });
  assert.equal(chooseMatch({ ...caller, allowRemote: false }, [companion], now), null);
});

test("requires both visits to belong to current membership and expire after now", () => {
  const caller = checkedIn("caller");
  const companion = checkedIn("companion");
  const invalidVisits = [
    { visitGymId: null },
    { visitGymId: "gym-b" },
    { visitExpiresAt: null },
    { visitExpiresAt: now - 1 },
    { visitExpiresAt: now },
  ];

  for (const invalidVisit of invalidVisits) {
    assert.deepEqual(chooseMatch({ ...caller, ...invalidVisit }, [companion], now), {
      candidate: companion,
      sameGym: true,
      availableModes: ["audio"],
    });
    const invalidCompanion = { ...companion, ...invalidVisit };
    assert.deepEqual(chooseMatch(caller, [invalidCompanion], now), {
      candidate: invalidCompanion,
      sameGym: true,
      availableModes: ["audio"],
    });
  }

  const differentGym = checkedIn("different-gym", { gymId: "gym-b", visitGymId: "gym-b" });
  assert.deepEqual(chooseMatch(caller, [differentGym], now), {
    candidate: differentGym,
    sameGym: false,
    availableModes: ["audio"],
  });
});

test("breaks ties by FIFO then ascending ID independent of input order", () => {
  const caller = member("caller");
  const later = member("a-later", { queuedAt: now - 10 });
  const earliest = member("b-earliest", { queuedAt: now - 20 });
  const tied = member("c-tied", { queuedAt: now - 20 });

  assert.equal(chooseMatch(caller, [later, tied, earliest], now)?.candidate, earliest);
  assert.equal(chooseMatch(caller, [earliest, tied, later], now)?.candidate, earliest);
});
