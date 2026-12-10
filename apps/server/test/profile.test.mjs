import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { apiFailureSchema, apiSuccessSchema, stateSchema } from "@showup/shared";
import { unstable_startWorker } from "wrangler";

const issuer = "https://showup.clerk.accounts.dev";
const origin = "http://127.0.0.1:5173";
const secretKey = `sk_test_${"a".repeat(40)}`;
const gymCode = "Fixture-Pilot";
const input = { language: "en", isAdult: true };
const imageUrl = "https://img.clerk.com/example";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
const otherKey = generateKeyPairSync("rsa", { modulusLength: 3072 }).privateKey;
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "fixture", alg: "RS256", use: "sig" };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

let scratch;
let worker;
let profileLookups = 0;
let jwksUnavailable = false;

function session(claims = {}, key = privateKey, category = "cl_B7d4PD111AAA") {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: jwk.kid, cat: category };
  const payload = {
    azp: origin,
    iss: issuer,
    sub: "user_fixture",
    sid: "sess_fixture",
    iat: now - 2,
    nbf: now - 2,
    exp: now + 60,
    v: 2,
    ...claims,
  };
  const data = `${encode(header)}.${encode(payload)}`;
  return `${data}.${sign("RSA-SHA256", Buffer.from(data), key).toString("base64url")}`;
}

async function startWorker(bindingOverrides = {}) {
  const vars = {
    CLERK_SECRET_KEY: secretKey,
    CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from("showup.clerk.accounts.dev$").toString("base64")}`,
    CLERK_ISSUER: issuer,
    CLERK_AUTHORIZED_PARTIES: origin,
    PILOT_GYM_CODE: gymCode,
    ...bindingOverrides,
  };
  const envFile = join(scratch, "fixture.env");
  writeFileSync(envFile, Object.entries(vars).map(([name, value]) => `${name}=${value}`).join("\n"));
  const instance = await unstable_startWorker({
    config: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)),
    envFiles: [envFile],
    dev: {
      server: { hostname: "127.0.0.1", port: 0 },
      persist: join(scratch, "storage"),
      inspector: false,
      watch: false,
      logLevel: "error",
      outboundService: mockClerk,
    },
  });
  await instance.ready;
  return instance;
}

function mockClerk(request) {
  const url = new URL(request.url);
  assert.equal(url.origin, "https://api.clerk.com");
  assert.equal(request.headers.get("Authorization"), `Bearer ${secretKey}`);
  assert.equal(request.method, "GET");
  if (url.pathname === "/v1/jwks") {
    return jwksUnavailable
      ? Response.json({ errors: [{ message: "private key-service error" }] }, { status: 503 })
      : Response.json({ keys: [jwk] });
  }

  profileLookups++;
  const id = url.pathname.replace(/^\/v1\/users\//, "");
  if (id === "user_unavailable") {
    return Response.json({ errors: [{ code: "fixture_failure", message: "private upstream error" }] }, { status: 503 });
  }

  assert.match(id, /^user_(fixture|concurrent|unnamed)$/);
  const hasProfile = id !== "user_unnamed";
  return Response.json({
    object: "user",
    id,
    first_name: hasProfile ? "Sam" : null,
    last_name: hasProfile ? "Lee" : null,
    has_image: hasProfile,
    image_url: imageUrl,
    email_addresses: [{ id: "email_fixture", email_address: "private@example.test", linked_to: [] }],
  });
}

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), "showup-worker-test-"));
  worker = await startWorker();
});

after(async () => {
  await worker?.dispose();
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

function api(path, options) {
  return worker.fetch(`http://127.0.0.1:8787/api/${path}`, options);
}

function auth(token = session()) {
  return { Authorization: `Bearer ${token}` };
}

function onboard(body, token = session()) {
  return api("onboarding", {
    method: "POST",
    headers: { ...auth(token), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function assertError(response, status, code) {
  assert.equal(response.status, status);
  const failure = apiFailureSchema.parse(await response.json());
  assert.equal(failure.error.code, code);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  return failure.error.message;
}

async function readState(response) {
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const parsed = apiSuccessSchema(stateSchema).parse(body);
  assert.deepEqual(body, parsed);
  assert.deepEqual(parsed.data.activity, { status: "idle" });
  return parsed.data;
}

test("health is public and the former guest route is absent", async () => {
  const health = await api("health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { data: { ok: true } });
  const guest = await api("guest", { method: "POST" });
  assert.equal(guest.status, 404);
  assert.equal((await guest.json()).error.code, "NOT_FOUND");
});

test("both routes require a Bearer header even when a Clerk cookie is present", async () => {
  await assertError(await api("state"), 401, "UNAUTHORIZED");
  await assertError(await api("onboarding", { method: "POST" }), 401, "UNAUTHORIZED");
  await assertError(await api("state", { headers: { Cookie: `__session=${session()}` } }), 401, "UNAUTHORIZED");
});

test("Clerk key-service failures return a retryable error and verification recovers", async () => {
  await worker.dispose();
  worker = await startWorker();
  const headers = auth();
  jwksUnavailable = true;
  try {
    const message = await assertError(await api("state", { headers }), 503, "SERVICE_UNAVAILABLE");
    assert.doesNotMatch(message, /private key-service error|clerk\.com/);
  } finally {
    jwksUnavailable = false;
  }
  await readState(await api("state", { headers }));
});

test("malformed, invalid and incomplete Clerk sessions are rejected", async (t) => {
  const cases = [
    ["wrong scheme", { Authorization: "Basic e30.e30.abc" }],
    ["malformed token", auth("not-a-jwt")],
    ["malformed JWT claims", auth("a.b.c")],
    ["invalid signature", auth(session({}, otherKey))],
    ["JWT template token", auth(session({}, privateKey, "cl_B7d4PD222AAA"))],
    ["expired", auth(session({ exp: Math.floor(Date.now() / 1000) - 1 }))],
    ["wrong issuer", auth(session({ iss: "https://other.clerk.accounts.dev" }))],
    ["wrong authorized party", auth(session({ azp: "https://other.example.test" }))],
    ["missing authorized party", auth(session({ azp: undefined }))],
    ["pending Clerk session", auth(session({ sts: "pending" }))],
    ["missing session ID", auth(session({ sid: undefined }))],
  ];
  for (const [name, headers] of cases) {
    await t.test(name, async () => {
      await assertError(await api("state", { headers }), 401, "UNAUTHORIZED");
    });
  }
});

test("first-time state, invalid input, onboarding, retry and returning state", async () => {
  const first = await readState(await api("state", {
    headers: { Authorization: `bearer ${session()}` },
  }));
  assert.equal(first.onboardingRequired, true);
  assert.equal(first.profile, null);
  assert.equal(profileLookups, 0);

  await assertError(await onboard({ language: "en" }), 400, "INVALID_INPUT");
  await assertError(await onboard({ ...input, isAdult: false }), 400, "INVALID_INPUT");
  await assertError(await onboard({ ...input, userId: "user_spoofed" }), 400, "INVALID_INPUT");
  await assertError(await onboard({ ...input, displayName: "Spoofed" }), 400, "INVALID_INPUT");
  await assertError(await api("onboarding", { method: "POST", headers: auth(), body: "{" }), 400, "INVALID_INPUT");
  await assertError(await onboard({ ...input, gymCode: gymCode.toLowerCase() }), 400, "INVALID_GYM_CODE");
  assert.equal((await readState(await api("state", { headers: auth() }))).profile, null);

  const created = await readState(await onboard({ ...input, language: " en ", gymCode: ` ${gymCode} ` }));
  assert.equal(created.onboardingRequired, false);
  assert.ok(created.profile.gymId);
  assert.deepEqual(created.profile, {
    id: created.profile.id,
    displayName: "Sam Lee",
    imageUrl,
    language: "en",
    gymId: created.profile.gymId,
  });
  assert.notEqual(created.profile.id, "user_fixture");
  const lookupsAfterCreate = profileLookups;

  const repeated = await readState(await onboard({ ...input, language: "es", gymCode: "not-a-gym" }));
  const returning = await readState(await api("state", { headers: auth() }));
  assert.deepEqual(repeated.profile, created.profile);
  assert.deepEqual(returning.profile, created.profile);
  assert.equal(profileLookups, lookupsAfterCreate);
});

test("concurrent onboarding creates one profile and persists it across Worker restarts", async () => {
  const token = session({ sub: "user_concurrent" });
  const responses = await Promise.all([
    onboard(input, token),
    onboard({ ...input, language: "es" }, token),
  ]);
  const [first, second] = await Promise.all(responses.map(readState));
  assert.deepEqual(first.profile, second.profile);
  assert.equal(first.profile.gymId, null);

  await worker.dispose();
  worker = await startWorker();
  const returning = await readState(await api("state", { headers: auth(token) }));
  const other = await readState(await api("state", { headers: auth() }));
  assert.deepEqual(returning.profile, first.profile);
  assert.notEqual(returning.profile.id, other.profile.id);
});

test("private upstream failures are redacted and optional Clerk fields have fallbacks", async () => {
  const token = session({ sub: "user_unavailable" });
  const message = await assertError(await onboard(input, token), 503, "SERVICE_UNAVAILABLE");
  assert.doesNotMatch(message, /private upstream error/);
  assert.equal((await readState(await api("state", { headers: auth(token) }))).profile, null);

  const { profile } = await readState(await onboard(input, session({ sub: "user_unnamed" })));
  assert.equal(profile.displayName, "ShowUp member");
  assert.equal(profile.imageUrl, null);
});

test("verification fails closed with no configured authorized party", async () => {
  await worker.dispose();
  worker = await startWorker({ CLERK_AUTHORIZED_PARTIES: "" });
  await assertError(await api("state", { headers: auth() }), 503, "SERVICE_UNAVAILABLE");
});
