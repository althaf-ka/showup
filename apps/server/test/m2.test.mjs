import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  acknowledgedSchema, apiFailureSchema, apiSuccessSchema, audioTokenSchema,
  buddySchema, invitationSchema, stateSchema,
} from "@showup/shared";
import { TokenVerifier } from "livekit-server-sdk";
import { unstable_startWorker } from "wrangler";

const issuer = "https://showup-m2.clerk.accounts.dev";
const origin = "http://127.0.0.1:5173";
const clerkSecret = `sk_test_${"a".repeat(40)}`;
const gymCode = "M2-Fixture-Gym";
const otherGymCode = "M2-Fixture-Other";
const aliceImageUrl = "https://images.example.com/alice.png";
const liveKitHost = "showup-m2-livekit.invalid";
const liveKitKey = "fixture-key";
const liveKitSecret = "fixture-only-signing-material-12345";
const verifier = new TokenVerifier(liveKitKey, liveKitSecret);
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "m2-fixture", alg: "RS256", use: "sig" };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const liveKitCalls = [];
let roomCreateGate;

let scratch;
let worker;

function session(actor, claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: jwk.kid, cat: "cl_B7d4PD111AAA" };
  const payload = {
    azp: origin,
    iss: issuer,
    sub: `user_${actor}`,
    sid: `sess_${actor}`,
    iat: now - 2,
    nbf: now - 2,
    exp: now + 60,
    v: 2,
    ...claims,
  };
  const data = `${encode(header)}.${encode(payload)}`;
  return `${data}.${sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url")}`;
}

async function mockUpstream(request) {
  const url = new URL(request.url);
  if (url.origin === "https://api.clerk.com") {
    assert.equal(request.method, "GET");
    assert.ok(request.headers.get("Authorization") === `Bearer ${clerkSecret}`);
    if (url.pathname === "/v1/jwks") return Response.json({ keys: [jwk] });
    assert.match(url.pathname, /^\/v1\/users\/user_(alice|bob|stranger|visits|search|remote[123]|race[12]|fallback[12]|buddy[123])$/);
    const id = url.pathname.split("/").at(-1);
    return Response.json({
      object: "user", id, first_name: id.slice(5),
      has_image: id === "user_alice", image_url: id === "user_alice" ? aliceImageUrl : "",
    });
  }

  assert.equal(url.origin, `https://${liveKitHost}`);
  assert.equal(request.method, "POST");
  assert.match(url.pathname, /^\/twirp\/livekit\.RoomService\/(CreateRoom|RemoveParticipant|DeleteRoom)$/);
  const method = url.pathname.split("/").at(-1);
  const authorization = request.headers.get("Authorization");
  assert.ok(authorization?.startsWith("Bearer "));
  const { video } = await verifier.verify(authorization.slice(7));
  const body = await request.json();
  liveKitCalls.push({ method, body, video });
  if (method === "CreateRoom" && roomCreateGate) {
    roomCreateGate.started.resolve();
    await roomCreateGate.release.promise;
  }
  return Response.json(method === "CreateRoom" ? { name: body.name } : {});
}

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), "showup-m2-test-"));
  const envFile = join(scratch, "fixture.env");
  const vars = {
    CLERK_SECRET_KEY: clerkSecret,
    CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from("showup-m2.clerk.accounts.dev$").toString("base64")}`,
    CLERK_ISSUER: issuer,
    CLERK_AUTHORIZED_PARTIES: origin,
    PILOT_GYM_CODE: gymCode,
    SECOND_GYM_CODE: otherGymCode,
    LIVEKIT_URL: `wss://${liveKitHost}`,
    LIVEKIT_API_KEY: liveKitKey,
    LIVEKIT_API_SECRET: liveKitSecret,
    SEARCH_LEASE_SECONDS: 3,
    IMMEDIATE_INVITE_SECONDS: 1,
  };
  writeFileSync(envFile, Object.entries(vars).map(([key, value]) => `${key}=${value}`).join("\n"));
  worker = await unstable_startWorker({
    config: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    envFiles: [envFile],
    dev: {
      server: { hostname: "127.0.0.1", port: 0 },
      persist: false,
      inspector: false,
      watch: false,
      logLevel: "error",
      outboundService: mockUpstream,
    },
  });
  await worker.ready;
});

after(async () => {
  try {
    await worker?.dispose();
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
});

function api(actor, path, { method = "GET", body, raw, claims } = {}) {
  const headers = {};
  if (actor) headers.Authorization = `Bearer ${session(actor, claims)}`;
  if (body !== undefined || raw !== undefined) headers["Content-Type"] = "application/json";
  return worker.fetch(`http://127.0.0.1/api/${path}`, {
    method, headers, body: raw ?? JSON.stringify(body),
  });
}

function post(actor, path, body) {
  return api(actor, path, { method: "POST", body });
}

async function success(response, schema) {
  const result = await response;
  const body = await result.json();
  assert.equal(result.status, 200, body.error?.code);
  assert.equal(result.headers.get("Cache-Control"), "no-store");
  const parsed = apiSuccessSchema(schema).parse(body);
  // Schema parsing discards extra fields. Check the original payload for leaks.
  assert.deepEqual(body, parsed);
  return parsed.data;
}

const state = (response) => success(response, stateSchema);

async function failure(response, status, code) {
  const result = await response;
  const body = await result.json();
  assert.equal(result.status, status, body.error?.code);
  assert.equal(result.headers.get("Cache-Control"), "no-store");
  assert.equal(apiFailureSchema.parse(body).error.code, code);
}

function onboard(actor, language = "en") {
  return state(post(actor, "onboarding", { isAdult: true, language, gymCode }));
}

function checkIn(actor, checkInVersion) {
  return state(post(actor, "gym-visits/check-in", { checkInVersion, gymCode }));
}

const queueInput = (joinVersion) => ({ joinVersion, durationMinutes: 10, allowRemote: false });
const buddies = (actor) => success(api(actor, "buddies"), buddySchema.array());
const invites = (actor) => success(api(actor, "invites"), invitationSchema.array());

test("M2 routes require signed Clerk sessions and strict input", async () => {
  const input = queueInput("unused");
  await failure(post(null, "queue", input), 401, "UNAUTHORIZED");
  await failure(api("stranger", "queue", {
    method: "POST", body: input, claims: { sts: "pending" },
  }), 401, "UNAUTHORIZED");
  await failure(api("stranger", "queue", { method: "POST", raw: "{" }), 400, "INVALID_INPUT");
  await failure(post("stranger", "queue", { ...input, userId: "spoofed" }), 400, "INVALID_INPUT");
  await failure(post("stranger", "queue", { ...input, durationMinutes: 5 }), 400, "INVALID_INPUT");
  await failure(post("stranger", "queue", input), 409, "ONBOARDING_REQUIRED");
  const newcomer = await state(api("stranger", "state"));
  assert.equal(newcomer.gymVisit, null);
  assert.equal(newcomer.gymCheckInVersion, null);
  assert.equal(newcomer.queueJoinVersion, null);
  assert.equal(newcomer.lastSession, null);
});

test("gym check-in, extension, checkout and switch respect visit preconditions", async () => {
  const member = await onboard("visits", "de");
  assert.equal(member.gymVisit, null);
  assert.equal(member.activity.status, "idle");
  const version = member.gymCheckInVersion;
  assert.ok(version);
  await failure(post("visits", "gym-visits/check-in", {
    checkInVersion: version, gymCode: otherGymCode,
  }), 409, "GYM_MEMBERSHIP_REQUIRED");

  const [first, duplicate] = await Promise.all([checkIn("visits", version), checkIn("visits", version)]);
  assert.ok(first.gymVisit);
  assert.equal(first.gymVisit.gymId, member.profile.gymId);
  assert.deepEqual(first.gymVisit, duplicate.gymVisit);
  assert.equal(first.gymCheckInVersion, null);
  const visit = first.gymVisit;
  const extend = { visitId: visit.id, visitVersion: visit.version };
  const extended = await state(post("visits", "gym-visits/extend", extend));
  assert.equal(extended.gymVisit.id, visit.id);
  assert.notEqual(extended.gymVisit.version, visit.version);
  assert.equal(Date.parse(extended.gymVisit.expiresAt) - Date.parse(visit.expiresAt), 30 * 60_000);
  await failure(post("visits", "gym-visits/extend", extend), 409, "STALE_GYM_VISIT");

  const checkedOut = await state(post("visits", "gym-visits/checkout", { visitId: visit.id }));
  assert.equal(checkedOut.gymVisit, null);
  await failure(post("visits", "gym-visits/check-in", { checkInVersion: version }), 409, "STALE_GYM_VISIT");
  const newer = await checkIn("visits", checkedOut.gymCheckInVersion);
  assert.notEqual(newer.gymVisit.id, visit.id);
  const staleCheckout = await state(post("visits", "gym-visits/checkout", { visitId: visit.id }));
  assert.deepEqual(staleCheckout.gymVisit, newer.gymVisit);

  await failure(post("visits", "gyms/join", { gymCode: otherGymCode }), 409, "GYM_SWITCH_CONFIRMATION_REQUIRED");
  const switched = await state(post("visits", "gyms/join", {
    gymCode: otherGymCode, switchFromGymId: member.profile.gymId,
  }));
  assert.equal(switched.profile.id, member.profile.id);
  assert.notEqual(switched.profile.gymId, member.profile.gymId);
  assert.equal(switched.gymVisit, null);
});

test("queue retries preserve a live lease and stale search mutations cannot replace it", async () => {
  const member = await onboard("search", "fr");
  const input = queueInput(member.queueJoinVersion);
  const [first, duplicate] = await Promise.all([
    state(post("search", "queue", input)), state(post("search", "queue", input)),
  ]);
  const search = first.activity;
  assert.equal(search.status, "searching");
  assert.deepEqual(duplicate.activity, search);
  assert.equal(first.queueJoinVersion, null);
  assert.deepEqual((await state(api("search", "state"))).activity, search);

  const cancelled = await state(post("search", "queue/cancel", { searchId: search.searchId }));
  assert.equal(cancelled.activity.status, "idle");
  await failure(post("search", "queue", input), 409, "CONFLICT");
  const replacementInput = queueInput(cancelled.queueJoinVersion);
  const replacement = (await state(post("search", "queue", replacementInput))).activity;
  assert.equal(replacement.status, "searching");
  assert.notEqual(replacement.searchId, search.searchId);
  const stale = { searchId: search.searchId };
  assert.deepEqual((await state(post("search", "queue/cancel", stale))).activity, replacement);
  await failure(post("search", "queue/renew", stale), 409, "CONFLICT");

  const current = { searchId: replacement.searchId };
  await setTimeout(Math.max(0, Date.parse(replacement.queuedAt) - Date.now() + 25));
  const renewed = (await state(post("search", "queue/renew", current))).activity;
  assert.equal(renewed.searchId, replacement.searchId);
  assert.equal(renewed.queuedAt, replacement.queuedAt);
  assert.ok(Date.parse(renewed.expiresAt) > Date.parse(replacement.expiresAt));
  await setTimeout(Math.max(0, Date.parse(renewed.expiresAt) - Date.now() + 25));
  await failure(post("search", "queue/renew", current), 409, "CONFLICT");
  await failure(post("search", "queue", replacementInput), 409, "CONFLICT");
  const expired = await state(api("search", "state"));
  assert.equal(expired.activity.status, "idle");
  assert.notEqual(expired.queueJoinVersion, replacementInput.joinVersion);
});

test("two gym members complete an audio workout, connect, start an invite and block rematching", async () => {
  await failure(post("alice", "gyms/resolve", { gymCode: gymCode.toLowerCase() }), 400, "INVALID_GYM_CODE");
  const resolved = await post("alice", "gyms/resolve", { gymCode: ` ${gymCode} ` });
  assert.equal(resolved.status, 200);
  assert.equal(resolved.headers.get("Cache-Control"), "no-store");
  const [alice, bob, stranger] = await Promise.all([
    onboard("alice"), onboard("bob"), onboard("stranger"),
  ]);
  assert.ok(alice.profile.gymId);
  assert.deepEqual(await resolved.json(), { data: { gymId: alice.profile.gymId } });
  assert.equal(alice.profile.gymId, bob.profile.gymId);
  assert.equal(new Set([alice.profile.id, bob.profile.id, stranger.profile.id]).size, 3);
  const [checkedAlice, checkedBob] = await Promise.all([
    checkIn("alice", alice.gymCheckInVersion), checkIn("bob", bob.gymCheckInVersion),
  ]);
  assert.equal(checkedAlice.gymVisit.gymId, alice.profile.gymId);
  assert.equal(checkedBob.gymVisit.gymId, bob.profile.gymId);

  const actors = ["alice", "bob"];
  await Promise.all([
    state(post("alice", "queue", queueInput(checkedAlice.queueJoinVersion))),
    state(post("bob", "queue", queueInput(checkedBob.queueJoinVersion))),
  ]);
  const [forAlice, forBob] = await Promise.all(actors.map((actor) => state(api(actor, "state"))));
  assert.equal(forAlice.activity.status, "matched");
  assert.equal(forBob.activity.status, "matched");
  const { match } = forAlice.activity;
  assert.equal(forBob.activity.match.id, match.id);
  assert.equal(match.companion.id, bob.profile.id);
  assert.equal(forBob.activity.match.companion.id, alice.profile.id);
  assert.equal(Object.hasOwn(forBob.activity.match.companion, "imageUrl"), false);
  assert.equal(match.sameGym, true);
  assert.deepEqual([...match.availableModes].sort(), ["audio", "in_person"]);
  const workout = `sessions/${match.id}`;
  const acceptInPerson = { mode: "in_person" };
  await failure(post("stranger", `${workout}/audio-token`), 404, "NOT_FOUND");
  await failure(post("alice", `${workout}/audio-token`), 409, "CONFLICT");

  const acceptAudio = { mode: "audio" };
  const first = await state(post("alice", `${workout}/accept`, acceptAudio));
  assert.equal(first.activity.status, "matched");
  assert.equal(first.activity.match.yourAcceptedMode, "audio");
  assert.equal(first.activity.match.companionAcceptedMode, null);
  const mismatch = await state(post("bob", `${workout}/accept`, acceptInPerson));
  assert.equal(mismatch.activity.status, "matched");
  await failure(post("alice", `${workout}/audio-token`), 409, "CONFLICT");
  assert.equal(liveKitCalls.length, 0);
  const active = await state(post("bob", `${workout}/accept`, acceptAudio));
  assert.equal(active.activity.status, "active");
  assert.equal(active.activity.session.mode, "audio");
  const { startedAt, scheduledEndAt } = active.activity.session;
  assert.equal(Date.parse(scheduledEndAt) - Date.parse(startedAt), 10 * 60_000);
  await failure(post("stranger", `${workout}/audio-token`), 404, "NOT_FOUND");
  await failure(post("bob", `${workout}/feedback`, { runItBack: true }), 409, "CONFLICT");

  const gate = { started: Promise.withResolvers(), release: Promise.withResolvers() };
  roomCreateGate = gate;
  const joins = [post("alice", `${workout}/audio-token`)];
  try {
    await Promise.race([
      gate.started.promise,
      joins[0].then((response) => assert.fail(`First join completed before CreateRoom (${response.status})`)),
    ]);
    const secondJoin = post("bob", `${workout}/audio-token`);
    joins.push(secondJoin);
    await Promise.race([
      setTimeout(150),
      secondJoin.then((response) => assert.fail(`Second join completed before CreateRoom (${response.status})`)),
    ]);
  } finally {
    gate.release.resolve();
    roomCreateGate = undefined;
  }
  const [room, secondParticipant] = await Promise.all(joins.map((join) => success(join, audioTokenSchema)));
  const reconnect = await success(post("alice", `${workout}/audio-token`), audioTokenSchema);
  assert.equal(room.url, `wss://${liveKitHost}`);
  for (const [ticket, member] of [[room, alice], [secondParticipant, bob], [reconnect, alice]]) {
    assert.equal(ticket.roomName, room.roomName);
    const claims = await verifier.verify(ticket.token);
    assert.equal(claims.sub, member.profile.id);
    assert.equal(claims.exp * 1000, Date.parse(ticket.expiresAt));
    assert.ok(claims.exp - claims.nbf <= 60);
    assert.ok(claims.exp * 1000 <= Date.parse(scheduledEndAt));
    assert.deepEqual(claims.video, {
      room: room.roomName, roomJoin: true, canPublish: true,
      canPublishSources: ["microphone"], canSubscribe: true, canPublishData: false,
    });
  }
  assert.deepEqual(liveKitCalls.map(({ method }) => method), ["CreateRoom"]);
  assert.equal(liveKitCalls[0].body.name, room.roomName);
  assert.equal(liveKitCalls[0].body.maxParticipants, 2);

  const ended = await state(post("alice", `${workout}/end`));
  assert.equal(ended.activity.status, "ended");
  assert.equal(ended.lastSession.reason, "left");
  assert.equal(ended.lastSession.match.id, match.id);
  assert.ok(ended.lastSession.feedbackUntil);
  await failure(post("bob", `${workout}/audio-token`), 409, "CONFLICT");
  const cleanupDeadline = Date.now() + 5000;
  while (!liveKitCalls.some(({ method }) => method === "DeleteRoom") && Date.now() < cleanupDeadline) {
    await setTimeout(25);
  }
  const [, ...cleanup] = liveKitCalls;
  assert.deepEqual(cleanup.map(({ method }) => method), ["RemoveParticipant", "RemoveParticipant", "DeleteRoom"]);
  const [firstRemoval, secondRemoval, deletion] = cleanup;
  assert.deepEqual([firstRemoval.body.identity, secondRemoval.body.identity].sort(), [alice.profile.id, bob.profile.id].sort());
  for (const removal of [firstRemoval, secondRemoval]) {
    assert.equal(removal.body.room, room.roomName);
    assert.ok(Number(removal.body.revokeTokenTs) >= Date.parse(ended.lastSession.endedAt) / 1000);
    assert.deepEqual(removal.video, { roomAdmin: true, room: room.roomName });
  }
  assert.deepEqual(deletion.body, { room: room.roomName });

  const feedback = (actor, runItBack) => success(
    post(actor, `${workout}/feedback`, { runItBack }), acknowledgedSchema,
  );
  await failure(post("stranger", `${workout}/feedback`, { runItBack: true }), 404, "NOT_FOUND");
  const bobBeforeFeedback = await state(api("bob", "state"));
  assert.deepEqual(await feedback("alice", true), { ok: true });
  assert.deepEqual(await Promise.all(actors.map(buddies)), [[], []]);
  const bobAfterFeedback = await state(api("bob", "state"));
  assert.deepEqual(bobAfterFeedback, { ...bobBeforeFeedback, serverTime: bobAfterFeedback.serverTime });
  assert.deepEqual(await feedback("alice", false), { ok: true });
  assert.deepEqual(await feedback("bob", true), { ok: true });
  const [[aliceBuddy, ...aliceExtra], [bobBuddy, ...bobExtra]] = await Promise.all(actors.map(buddies));
  assert.ok(aliceBuddy && bobBuddy);
  assert.deepEqual([aliceExtra, bobExtra], [[], []]);
  assert.equal(aliceBuddy.id, bobBuddy.id);
  assert.equal(aliceBuddy.companion.id, bob.profile.id);
  assert.equal(bobBuddy.companion.id, alice.profile.id);
  assert.equal(aliceBuddy.companion.imageUrl, null);
  assert.equal(bobBuddy.companion.imageUrl, aliceImageUrl);
  assert.deepEqual(await buddies("stranger"), []);

  const toCancel = await success(post("alice", "invites", {
    buddyId: aliceBuddy.id,
    startsAt: new Date(Date.parse(ended.serverTime) + 180_000).toISOString(),
    durationMinutes: 10,
    mode: "audio",
  }), invitationSchema);
  const cancelledPlan = `invites/${toCancel.id}`;
  await success(post("bob", `${cancelledPlan}/respond`, { response: "accept" }), invitationSchema);
  const pending = await state(post("alice", `${cancelledPlan}/start`));
  const pendingWorkout = `sessions/${pending.activity.match.id}`;
  await state(post("alice", `${pendingWorkout}/accept`, acceptAudio));
  const cancelled = await success(post("alice", `${cancelledPlan}/cancel`), invitationSchema);
  assert.equal(cancelled.status, "cancelled");
  assert.deepEqual(await success(post("alice", "invites", {
    buddyId: cancelled.buddyId, startsAt: cancelled.startsAt,
    durationMinutes: cancelled.durationMinutes, mode: cancelled.mode,
  }), invitationSchema), cancelled);
  await failure(post("bob", `${pendingWorkout}/accept`, acceptAudio), 409, "CONFLICT");
  await failure(post("bob", `${cancelledPlan}/start`), 409, "CONFLICT");
  assert.equal((await state(api("bob", "state"))).activity.reason, "declined");

  const invitation = await success(post("alice", "invites", {
    buddyId: aliceBuddy.id,
    startsAt: new Date(Date.parse(ended.serverTime) + 120_000).toISOString(),
    durationMinutes: 15,
    mode: "in_person",
  }), invitationSchema);
  assert.equal(invitation.status, "pending");
  assert.equal(invitation.proposedBy, alice.profile.id);
  assert.deepEqual(await invites("bob"), [invitation, cancelled]);
  assert.deepEqual(await invites("stranger"), []);
  const plan = `invites/${invitation.id}`;
  await failure(post("stranger", `${plan}/respond`, { response: "accept" }), 404, "NOT_FOUND");
  await failure(post("stranger", `${plan}/cancel`), 404, "NOT_FOUND");
  await failure(post("stranger", `${plan}/start`), 404, "NOT_FOUND");
  await failure(post("bob", `${plan}/start`), 409, "CONFLICT");
  await failure(post("alice", `${plan}/respond`, { response: "accept" }), 404, "NOT_FOUND");
  const confirmed = await success(post("bob", `${plan}/respond`, { response: "accept" }), invitationSchema);
  assert.equal(confirmed.status, "accepted");
  for (const actor of actors) assert.equal((await state(api(actor, "state"))).activity.status, "ended");
  const [opened, replayed] = await Promise.all(
    actors.map((actor) => state(post(actor, `${plan}/start`))),
  );
  assert.equal(opened.activity.status, "matched");
  assert.equal(replayed.activity.status, "matched");
  const invited = opened.activity.match;
  assert.notEqual(invited.id, match.id);
  assert.equal(invited.durationMinutes, 15);
  assert.deepEqual(invited.availableModes, ["in_person"]);
  assert.equal(invited.yourAcceptedMode, null);
  assert.equal(invited.companionAcceptedMode, null);
  assert.equal(replayed.activity.match.id, invited.id);
  const invitedWorkout = `sessions/${invited.id}`;
  assert.equal((await state(post("alice", `${invitedWorkout}/accept`, acceptInPerson))).activity.status, "matched");
  const invitedActive = await state(post("bob", `${invitedWorkout}/accept`, acceptInPerson));
  assert.equal(invitedActive.activity.status, "active");
  assert.equal(invitedActive.activity.session.mode, "in_person");
  await failure(post("alice", `${invitedWorkout}/audio-token`), 409, "CONFLICT");
  const oldEnd = await state(post("alice", `${workout}/end`));
  assert.equal(oldEnd.activity.session.id, invited.id);

  assert.deepEqual(await success(post("alice", "blocks", { userId: bob.profile.id }), acknowledgedSchema), { ok: true });
  assert.deepEqual(await Promise.all(actors.map(buddies)), [[], []]);
  assert.deepEqual(await Promise.all(actors.map(invites)), [[], []]);
  await failure(post("bob", `${plan}/start`), 404, "NOT_FOUND");
  await failure(post("stranger", "reports", {
    userId: bob.profile.id, sessionId: match.id, reason: "Unauthorized target",
  }), 404, "NOT_FOUND");
  assert.deepEqual(await success(post("bob", "reports", {
    userId: alice.profile.id, sessionId: match.id, reason: "Fixture report",
  }), acknowledgedSchema), { ok: true });
  const afterBlock = await Promise.all(actors.map((actor) => state(api(actor, "state"))));
  for (const current of afterBlock) {
    assert.equal(current.activity.status, "ended");
    assert.equal(current.lastSession.reason, "left");
    assert.equal(current.lastSession.match.id, invited.id);
  }
  await Promise.all(actors.map((actor, index) =>
    state(post(actor, "queue", queueInput(afterBlock[index].queueJoinVersion))),
  ));
  for (const actor of actors) {
    const stillSearching = await state(api(actor, "state"));
    assert.equal(stillSearching.activity.status, "searching");
  }
});

test("three concurrent remote searches reserve only one eligible pair", async () => {
  const actors = ["remote1", "remote2", "remote3"];
  const profiles = await Promise.all(actors.map((actor) => state(post(actor, "onboarding", {
    isAdult: true, language: "es",
  }))));
  await Promise.all(actors.map((actor, index) => state(post(actor, "queue", {
    ...queueInput(profiles[index].queueJoinVersion),
    allowRemote: index !== 0,
  }))));
  const [searching, first, second] = await Promise.all(actors.map((actor) => state(api(actor, "state"))));
  assert.equal(searching.activity.status, "searching");
  assert.equal(first.activity.status, "matched");
  assert.equal(second.activity.status, "matched");
  assert.equal(first.activity.match.id, second.activity.match.id);
  assert.equal(first.activity.match.sameGym, false);
  assert.deepEqual(first.activity.match.availableModes, ["audio"]);
  const declined = await state(post("remote2", `sessions/${first.activity.match.id}/decline`));
  assert.equal(declined.activity.reason, "declined");
  assert.equal((await state(api("remote3", "state"))).activity.reason, "declined");
});

test("different language preferences pair immediately when the second search joins", async () => {
  const actors = ["fallback1", "fallback2"];
  const profiles = await Promise.all([onboard(actors[0], "Hindi"), onboard(actors[1], "English")]);
  const firstSearch = await state(post(actors[0], "queue", { ...queueInput(profiles[0].queueJoinVersion), allowRemote: true }));
  assert.equal(firstSearch.activity.status, "searching");
  const other = await state(post(actors[1], "queue", {
    joinVersion: profiles[1].queueJoinVersion, allowRemote: true, durationMinutes: 20,
  }));
  const current = await state(api(actors[0], "state"));
  assert.deepEqual([current.activity.status, other.activity.status], ["matched", "matched"]);
  assert.equal(current.activity.match.id, other.activity.match.id);
  for (const { activity: { match } } of [current, other]) {
    assert.equal(match.sharedLanguage, null);
    assert.equal(match.durationMinutes, 10);
  }
  assert.equal(current.activity.match.companion.language, "English");
  assert.equal(other.activity.match.companion.language, "Hindi");
  const session = `sessions/${current.activity.match.id}`;
  await state(post(actors[0], `${session}/accept`, { mode: "audio" }));
  const started = await state(post(actors[1], `${session}/accept`, { mode: "audio" }));
  assert.equal(started.activity.status, "active");
  assert.equal(Date.parse(started.activity.session.scheduledEndAt) - Date.parse(started.activity.session.startedAt), 600_000);
  await state(post(actors[0], `${session}/end`));
});

test("blocking during room provisioning prevents token issuance and still deletes the room", async () => {
  const actors = ["race1", "race2"];
  const profiles = await Promise.all(actors.map((actor) => onboard(actor, "hi")));
  await Promise.all(actors.map((actor, index) => state(post(actor, "queue", {
    ...queueInput(profiles[index].queueJoinVersion), allowRemote: true,
  }))));
  const match = (await state(api(actors[0], "state"))).activity.match;
  const path = `sessions/${match.id}`;
  await Promise.all(actors.map((actor) => state(post(actor, `${path}/accept`, { mode: "audio" }))));
  const gate = { started: Promise.withResolvers(), release: Promise.withResolvers() };
  roomCreateGate = gate;
  const pendingToken = post(actors[0], `${path}/audio-token`);
  try {
    await Promise.race([
      gate.started.promise,
      pendingToken.then((response) => assert.fail(`Token returned before room provisioning (${response.status})`)),
    ]);
    await success(post(actors[1], "blocks", { userId: profiles[0].profile.id }), acknowledgedSchema);
  } finally {
    gate.release.resolve();
    roomCreateGate = undefined;
  }
  await failure(pendingToken, 409, "CONFLICT");
  const room = `showup-${match.id}`;
  const deleted = () => liveKitCalls.some(({ method, body }) => method === "DeleteRoom" && body.room === room);
  const timeout = Date.now() + 5000;
  while (!deleted() && Date.now() < timeout) await setTimeout(25);
  assert.ok(deleted());
});

test("buddies share availability, expire and accept immediate invites concurrently into LiveKit audio", async () => {
  const [b1, b2] = await Promise.all([onboard("buddy1"), onboard("buddy2")]);
  assert.deepEqual(b1.buddyAvailability, { available: false, until: null });

  await Promise.all([
    state(post("buddy1", "queue", { ...queueInput(b1.queueJoinVersion), allowRemote: true })),
    state(post("buddy2", "queue", { ...queueInput(b2.queueJoinVersion), allowRemote: true })),
  ]);
  const initialMatch = (await state(api("buddy1", "state"))).activity.match;
  const initialPath = `sessions/${initialMatch.id}`;
  await Promise.all([
    state(post("buddy1", `${initialPath}/accept`, { mode: "audio" })),
    state(post("buddy2", `${initialPath}/accept`, { mode: "audio" })),
  ]);
  await state(post("buddy1", `${initialPath}/end`));

  await success(post("buddy1", `${initialPath}/feedback`, { runItBack: true }), acknowledgedSchema);
  assert.deepEqual(await buddies("buddy2"), []);
  await success(post("buddy2", `${initialPath}/feedback`, { runItBack: true }), acknowledgedSchema);

  const [b1Buddy] = await buddies("buddy1");
  assert.ok(b1Buddy);
  assert.deepEqual(b1Buddy.availability, { available: false, until: null });

  await failure(post("buddy1", "invites", {
    buddyId: b1Buddy.id, immediate: true, durationMinutes: 10, mode: "audio",
  }), 409, "CONFLICT");

  const availableState = await state(post("buddy2", "buddies/availability", { available: true }));
  assert.equal(availableState.buddyAvailability.available, true);
  assert.ok(availableState.buddyAvailability.until);

  const visibleBuddy = (await buddies("buddy1"))[0];
  assert.equal(visibleBuddy.availability.available, true);
  assert.equal(visibleBuddy.availability.until, availableState.buddyAvailability.until);

  const expiring = await success(post("buddy1", "invites", {
    buddyId: b1Buddy.id, immediate: true, durationMinutes: 10, mode: "audio",
  }), invitationSchema);
  assert.equal(expiring.kind, "immediate");
  assert.equal(expiring.status, "pending");

  await setTimeout(1050);
  await failure(post("buddy2", `invites/${expiring.id}/respond`, { response: "accept" }), 409, "CONFLICT");
  await failure(post("buddy1", `invites/${expiring.id}/cancel`), 409, "CONFLICT");
  const listedAfterExpiry = await invites("buddy1");
  assert.equal(listedAfterExpiry.find(({ id }) => id === expiring.id)?.status, "expired");

  const immediate = await success(post("buddy1", "invites", {
    buddyId: b1Buddy.id, immediate: true, durationMinutes: 10, mode: "audio",
  }), invitationSchema);
  assert.notEqual(immediate.id, expiring.id);
  assert.equal(immediate.status, "pending");
  await failure(post("stranger", `invites/${immediate.id}/respond`, { response: "accept" }), 404, "NOT_FOUND");

  const [accept1, accept2] = await Promise.all([
    success(post("buddy2", `invites/${immediate.id}/respond`, { response: "accept" }), invitationSchema),
    success(post("buddy2", `invites/${immediate.id}/respond`, { response: "accept" }), invitationSchema),
  ]);
  assert.equal(accept1.status, "accepted");
  assert.deepEqual(accept1, accept2);
  await failure(post("buddy2", `invites/${immediate.id}/respond`, { response: "decline" }), 409, "CONFLICT");

  const [s1, s2] = await Promise.all([state(api("buddy1", "state")), state(api("buddy2", "state"))]);
  assert.equal(s1.activity.status, "matched");
  assert.equal(s2.activity.status, "matched");
  assert.equal(s1.activity.match.id, s2.activity.match.id);
  assert.deepEqual(s1.activity.match.availableModes, ["audio"]);
  assert.deepEqual(s2.buddyAvailability, { available: false, until: null });
  assert.deepEqual((await buddies("buddy1"))[0].availability, { available: false, until: null });
  await failure(post("buddy2", "buddies/availability", { available: true }), 409, "CONFLICT");

  const matchPath = `sessions/${s1.activity.match.id}`;
  await state(post("buddy1", `${matchPath}/accept`, { mode: "audio" }));
  const active = await state(post("buddy2", `${matchPath}/accept`, { mode: "audio" }));
  assert.equal(active.activity.status, "active");
  assert.equal(active.activity.session.mode, "audio");

  const token = await success(post("buddy1", `${matchPath}/audio-token`), audioTokenSchema);
  const claims = await verifier.verify(token.token);
  assert.equal(claims.sub, b1.profile.id);
  assert.equal(claims.video.room, token.roomName);

  await state(post("buddy1", `${matchPath}/end`));
  await failure(post("buddy1", `invites/${immediate.id}/start`), 409, "CONFLICT");
});

test("multi-buddy concurrency, scheduled remote/in-person flows and disconnect cleanup", async () => {
  const b3 = await onboard("buddy3");
  const b2Now = await state(api("buddy2", "state"));
  await Promise.all([
    state(post("buddy2", "queue", { ...queueInput(b2Now.queueJoinVersion), allowRemote: true })),
    state(post("buddy3", "queue", { ...queueInput(b3.queueJoinVersion), allowRemote: true })),
  ]);
  const pair23Match = (await state(api("buddy2", "state"))).activity.match;
  await Promise.all([
    state(post("buddy2", `sessions/${pair23Match.id}/accept`, { mode: "audio" })),
    state(post("buddy3", `sessions/${pair23Match.id}/accept`, { mode: "audio" })),
  ]);
  await state(post("buddy2", `sessions/${pair23Match.id}/end`));
  await Promise.all([
    success(post("buddy2", `sessions/${pair23Match.id}/feedback`, { runItBack: true }), acknowledgedSchema),
    success(post("buddy3", `sessions/${pair23Match.id}/feedback`, { runItBack: true }), acknowledgedSchema),
  ]);

  const b1Buddy = (await buddies("buddy1"))[0];
  const b3Buddy = (await buddies("buddy3"))[0];
  assert.ok(b1Buddy && b3Buddy);

  await state(post("buddy2", "buddies/availability", { available: true }));
  const [from1, from3] = await Promise.all([
    success(post("buddy1", "invites", {
      buddyId: b1Buddy.id, immediate: true, durationMinutes: 10, mode: "audio",
    }), invitationSchema),
    success(post("buddy3", "invites", {
      buddyId: b3Buddy.id, immediate: true, durationMinutes: 10, mode: "audio",
    }), invitationSchema),
  ]);

  await state(post("buddy2", "buddies/availability", { available: false }));
  await failure(post("buddy2", `invites/${from1.id}/respond`, { response: "accept" }), 409, "CONFLICT");
  await state(post("buddy2", "buddies/availability", { available: true }));

  const responses = await Promise.all([
    post("buddy2", `invites/${from1.id}/respond`, { response: "accept" }),
    post("buddy2", `invites/${from3.id}/respond`, { response: "accept" }),
  ]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 409]);
  const acceptedInvite = (await responses.find(({ status }) => status === 200).json()).data;
  const rejectedInvite = acceptedInvite.id === from1.id ? from3 : from1;
  assert.equal((await invites("buddy2")).find(({ id }) => id === rejectedInvite.id)?.status, "pending");

  const activeMatch = (await state(api("buddy2", "state"))).activity.match;
  await state(post("buddy2", `sessions/${activeMatch.id}/decline`));

  const futureStart = new Date(Date.now() + 120_000).toISOString();
  const scheduledRemote = await success(post("buddy1", "invites", {
    buddyId: b1Buddy.id, startsAt: futureStart, durationMinutes: 15, mode: "audio",
  }), invitationSchema);
  await success(post("buddy2", `invites/${scheduledRemote.id}/respond`, { response: "accept" }), invitationSchema);
  const remoteMatch = (await state(post("buddy1", `invites/${scheduledRemote.id}/start`))).activity.match;
  await Promise.all([
    state(post("buddy1", `sessions/${remoteMatch.id}/accept`, { mode: "audio" })),
    state(post("buddy2", `sessions/${remoteMatch.id}/accept`, { mode: "audio" })),
  ]);
  const remoteToken = await success(post("buddy2", `sessions/${remoteMatch.id}/audio-token`), audioTokenSchema);
  assert.equal((await verifier.verify(remoteToken.token)).video.room, remoteToken.roomName);
  await state(post("buddy1", `sessions/${remoteMatch.id}/end`));
  const remoteRoom = `showup-${remoteMatch.id}`;
  const remoteDeleted = () => liveKitCalls.some(({ method, body }) => method === "DeleteRoom" && body.room === remoteRoom);
  const cleanupWait = Date.now() + 5000;
  while (!remoteDeleted() && Date.now() < cleanupWait) await setTimeout(25);
  assert.ok(remoteDeleted());

  const liveKitBeforeInPerson = liveKitCalls.length;
  assert.equal((await state(api("buddy1", "state"))).gymVisit, null);
  assert.equal((await state(api("buddy2", "state"))).gymVisit, null);
  const scheduledInPerson = await success(post("buddy1", "invites", {
    buddyId: b1Buddy.id, startsAt: new Date(Date.now() + 180_000).toISOString(), durationMinutes: 10, mode: "in_person",
  }), invitationSchema);
  assert.equal((await success(post("buddy2", `invites/${scheduledInPerson.id}/respond`, { response: "accept" }), invitationSchema)).status, "accepted");
  assert.equal(liveKitCalls.length, liveKitBeforeInPerson);

  const cancelled = await success(post("buddy1", `invites/${scheduledInPerson.id}/cancel`), invitationSchema);
  assert.equal(cancelled.status, "cancelled");
  await failure(post("buddy2", `invites/${scheduledInPerson.id}/start`), 409, "CONFLICT");

  const pendingToDisconnect = await success(post("buddy3", "invites", {
    buddyId: b3Buddy.id, startsAt: new Date(Date.now() + 240_000).toISOString(), durationMinutes: 10, mode: "audio",
  }), invitationSchema);
  await success(api("buddy2", `buddies/${b3Buddy.id}`, { method: "DELETE" }), acknowledgedSchema);
  assert.equal((await invites("buddy3")).some(({ id }) => id === pendingToDisconnect.id), false);
  await failure(post("buddy2", `invites/${pendingToDisconnect.id}/respond`, { response: "accept" }), 404, "NOT_FOUND");
  await failure(post("buddy3", `invites/${pendingToDisconnect.id}/start`), 404, "NOT_FOUND");
});
