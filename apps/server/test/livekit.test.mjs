import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { TokenVerifier } from "livekit-server-sdk";
import { unstable_startWorker } from "wrangler";

const host = "https://showup-livekit.invalid";
const publicUrl = "wss://showup-livekit.invalid";
const apiKey = "fixture-key";
const apiSecret = "fixture-only-signing-material-12345";
const identities = ["fixture-first", "fixture-second"];
const verifier = new TokenVerifier(apiKey, apiSecret);
const calls = [];

let scratch;
let worker;

async function mockLiveKit(request) {
  const url = new URL(request.url);
  assert.equal(url.origin, host);
  assert.equal(request.method, "POST");
  assert.match(url.pathname, /^\/twirp\/livekit\.RoomService\//);
  assert.ok(request.headers.get("x-livekit-request-id"));
  const method = url.pathname.split("/").at(-1);
  const authorization = request.headers.get("authorization");
  assert.ok(authorization?.startsWith("Bearer "));
  const { video } = await verifier.verify(authorization.slice(7));
  const body = await request.json();
  calls.push({ method, body, video });

  if (method === "CreateRoom") {
    if (body.name === "timeout-room") {
      await setTimeout(6500, undefined, { ref: false });
    }
    return Response.json({ name: body.name });
  }
  if (method === "RemoveParticipant") {
    if (body.room === "absent-room") {
      return Response.json({ code: "not_found", msg: "fixture room absent" }, { status: 404 });
    }
    if (body.room !== "closed-room" || body.identity === identities[0]) {
      return Response.json({ code: "unavailable", msg: "fixture RPC error" }, { status: 503 });
    }
    return Response.json({});
  }
  assert.equal(method, "DeleteRoom");
  if (body.room === "absent-room") {
    return Response.json({ code: "not_found", msg: "fixture room absent" }, { status: 404 });
  }
  if (body.room === "unconfirmed-room") return new Response(null, { status: 404 });
  if (body.room === "retry-room") {
    return Response.json({ code: "unavailable", msg: "fixture RPC error" }, { status: 503 });
  }
  return Response.json({});
}

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), "showup-livekit-test-"));
  const config = join(scratch, "wrangler.json");
  writeFileSync(config, JSON.stringify({
    name: "showup-livekit-test",
    main: "probe.ts",
    compatibility_date: "2026-12-10",
  }));
  const adapterPath = fileURLToPath(new URL("../src/livekit.ts", import.meta.url));
  const sdkPath = fileURLToPath(import.meta.resolve("livekit-server-sdk"));
  writeFileSync(join(scratch, "probe.ts"), `
    import { getLiveKit } from ${JSON.stringify(adapterPath)};
    import { ServerError, TokenVerifier } from ${JSON.stringify(sdkPath)};

    const config = {
      LIVEKIT_URL: ${JSON.stringify(publicUrl)},
      LIVEKIT_API_KEY: ${JSON.stringify(apiKey)},
      LIVEKIT_API_SECRET: ${JSON.stringify(apiSecret)},
    };
    const verifier = new TokenVerifier(config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET);
    const adapter = getLiveKit(config);
    const identities = ${JSON.stringify(identities)};

    export default {
      async fetch(request) {
        const [action, value] = new URL(request.url).pathname.slice(1).split("/");
        try {
          if (action === "config") {
            const overrides = await request.json();
            return Response.json({ valid: getLiveKit({ ...config, ...overrides }) !== null });
          }
          if (action === "token") {
            const deadlineMs = Date.now() + Number(value);
            const { token, ...result } = await adapter.issueToken("token-room", identities[0], deadlineMs);
            const claims = await verifier.verify(token);
            return Response.json({ ...result, claims, deadlineMs });
          }
          if (action === "create") await adapter.createRoom(value, 1200);
          if (action === "close") await adapter.closeRoom(value, identities);
          return Response.json({ ok: true });
        } catch (error) {
          return Response.json({
            status: error instanceof ServerError ? error.status : null,
            code: error instanceof ServerError ? error.code : undefined,
            expired: error.message === "Audio token deadline elapsed",
            timeout: error.name === "TimeoutError",
          }, { status: 500 });
        }
      },
    };
  `);
  worker = await unstable_startWorker({
    config,
    dev: {
      server: { hostname: "127.0.0.1", port: 0 },
      persist: false,
      inspector: false,
      watch: false,
      logLevel: "error",
      outboundService: mockLiveKit,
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

async function probe(path, options) {
  const response = await worker.fetch(`http://127.0.0.1/${path}`, options);
  return { status: response.status, body: await response.json() };
}

test("validates the secure LiveKit endpoint and required credentials", async () => {
  const includesValidConfig = [
    [{}, true],
    [{ LIVEKIT_URL: host }, true],
    [{ LIVEKIT_URL: "" }, false],
    [{ LIVEKIT_URL: "not a URL" }, false],
    [{ LIVEKIT_URL: "ws://showup-livekit.invalid" }, false],
    [{ LIVEKIT_URL: `${publicUrl}/path` }, false],
    [{ LIVEKIT_URL: `${publicUrl}?query=yes` }, false],
    [{ LIVEKIT_URL: `${publicUrl}#fragment` }, false],
    [{ LIVEKIT_URL: "wss://fixture@showup-livekit.invalid" }, false],
    [{ LIVEKIT_API_KEY: "" }, false],
    [{ LIVEKIT_API_SECRET: " " }, false],
  ];
  for (const [overrides, valid] of includesValidConfig) {
    assert.deepEqual(await probe("config", {
      method: "POST",
      body: JSON.stringify(overrides),
    }), { status: 200, body: { valid } });
  }
  assert.equal(calls.length, 0);
});

test("signs only the microphone join grant and returns the signed expiry", async () => {
  for (const [remainingMs, ttl] of [[120_000, 60], [12_500, 12]]) {
    const { status, body } = await probe(`token/${remainingMs}`);
    assert.equal(status, 200);
    const { claims, deadlineMs, expiresAt, roomName, url } = body;
    assert.equal(url, publicUrl);
    assert.equal(roomName, "token-room");
    assert.equal(claims.exp - claims.nbf, ttl);
    assert.equal(claims.exp * 1000, Date.parse(expiresAt));
    assert.ok(claims.exp * 1000 <= deadlineMs);
    assert.deepEqual(claims, {
      exp: claims.exp,
      nbf: claims.nbf,
      iss: apiKey,
      sub: identities[0],
      video: {
        room: roomName,
        roomJoin: true,
        canPublish: true,
        canPublishSources: ["microphone"],
        canSubscribe: true,
        canPublishData: false,
      },
    });
  }
  assert.equal(calls.length, 0);
});

test("rejects expired, subsecond and invalid deadlines before signing", async () => {
  for (const remainingMs of [-1, 999, "Infinity", "NaN"]) {
    const { status, body } = await probe(`token/${remainingMs}`);
    assert.equal(status, 500);
    assert.equal(body.expired, true);
  }
});

test("explicit room creation has two seats and session-length timeouts with no egress", async () => {
  const start = calls.length;
  assert.deepEqual(await probe("create/created-room"), { status: 200, body: { ok: true } });
  assert.deepEqual(calls.slice(start), [{
    method: "CreateRoom",
    body: { name: "created-room", maxParticipants: 2, emptyTimeout: 1200, departureTimeout: 1200 },
    video: { roomCreate: true },
  }]);
});

test("attempts both revocations and deletion, then requests retry for a transient revoke failure", async () => {
  const start = calls.length;
  const beforeClose = Math.floor(Date.now() / 1000);
  const response = await probe("close/closed-room");
  assert.equal(response.status, 500);
  assert.equal(response.body.code, "unavailable");
  const afterClose = Math.floor(Date.now() / 1000);
  const [first, second, deletion, ...extra] = calls.slice(start);
  assert.deepEqual(extra, []);
  const cutoff = first.body.revokeTokenTs;
  assert.match(cutoff, /^\d+$/);
  assert.ok(Number(cutoff) > afterClose);
  assert.ok(Number(cutoff) <= beforeClose + 10);
  for (const { method, body, video } of [first, second]) {
    assert.equal(method, "RemoveParticipant");
    assert.deepEqual(body, { room: "closed-room", identity: body.identity, revokeTokenTs: cutoff });
    assert.deepEqual(video, { roomAdmin: true, room: "closed-room" });
  }
  assert.deepEqual([first.body.identity, second.body.identity].sort(), identities);
  assert.deepEqual(deletion, {
    method: "DeleteRoom",
    body: { room: "closed-room" },
    video: { roomCreate: true },
  });
});

test("structured room absence is terminal and unconfirmed absence requires retry", async () => {
  for (const [roomName, status, deleteStatus, code] of [
    ["absent-room", 200],
    ["unconfirmed-room", 500, 404],
    ["retry-room", 500, 503, "unavailable"],
  ]) {
    const start = calls.length;
    const response = await probe(`close/${roomName}`);
    assert.equal(response.status, status);
    if (status === 200) {
      assert.deepEqual(response.body, { ok: true });
    } else {
      assert.equal(response.body.status, deleteStatus);
      assert.equal(response.body.code, code);
    }
    assert.deepEqual(calls.slice(start).map(({ method }) => method), [
      "RemoveParticipant", "RemoveParticipant", "DeleteRoom",
    ]);
  }
});

test("a stalled provider request times out without SDK retries", async () => {
  const start = calls.length;
  const { status, body } = await probe("create/timeout-room");
  assert.equal(status, 500);
  assert.equal(body.timeout, true);
  assert.deepEqual(calls.slice(start).map(({ method }) => method), ["CreateRoom"]);
});
