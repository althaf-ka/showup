import assert from "node:assert/strict";
import test from "node:test";
import { createShowUpClient } from "../src/api.ts";

const newProfile = {
  onboardingRequired: true,
  profile: null,
  serverTime: "2026-12-11T12:00:00.000Z",
  activity: { status: "idle" },
  gymVisit: null,
  gymCheckInVersion: null,
  queueJoinVersion: null,
  lastSession: null,
};
const existingProfile = {
  ...newProfile,
  onboardingRequired: false,
  profile: { id: "fixture", displayName: "Member", language: "English", imageUrl: null, gymId: null },
  gymCheckInVersion: "check-in",
  queueJoinVersion: "join",
};

function client() {
  return createShowUpClient(async () => "fixture-token", () => assert.fail("Unexpected sign-out"));
}

test("loads profiles when an older Worker response omits buddy availability", async (t) => {
  const replies = [newProfile, existingProfile];
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ data: replies.shift() }));
  const api = client();

  assert.equal((await api.state()).buddyAvailability, null);
  assert.deepEqual((await api.state()).buddyAvailability, { available: false, until: null });
  assert.equal(fetch.mock.callCount(), 2);
});

test("retries a malformed profile response once and restores the current state", async (t) => {
  const current = { ...existingProfile, buddyAvailability: { available: true, until: newProfile.serverTime } };
  const replies = [() => new Response("<html></html>"), () => Response.json({ data: current })];
  const fetch = t.mock.method(globalThis, "fetch", async () => replies.shift()());

  assert.deepEqual(await client().state(), current);
  assert.equal(fetch.mock.callCount(), 2);
});

test("rejects an invalid availability value and limits profile retries", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({
    data: { ...existingProfile, buddyAvailability: { available: "yes", until: null } },
  }));

  await assert.rejects(client().state(), { code: "INVALID_RESPONSE" });
  assert.equal(fetch.mock.callCount(), 2);
});

test("does not replay a mutation after an invalid response", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("<html></html>"));

  await assert.rejects(client().onboard({ language: "English", isAdult: true }), { code: "INVALID_RESPONSE" });
  assert.equal(fetch.mock.callCount(), 1);
});
