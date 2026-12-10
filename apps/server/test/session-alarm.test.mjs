import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { unstable_startWorker } from "wrangler";

test("the active deadline ends a session without a client request and retries room cleanup across restart", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "showup-alarm-test-"));
  const config = join(scratch, "wrangler.json");
  const source = fileURLToPath(new URL("../src/showup-state.ts", import.meta.url));
  const deletes = [];
  const removals = [];
  let worker;
  writeFileSync(config, JSON.stringify({
    name: "showup-alarm-test",
    main: "fixture.ts",
    compatibility_date: "2026-12-10",
    durable_objects: { bindings: [{ name: "SHOWUP_STATE", class_name: "AlarmFixture" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["AlarmFixture"] }],
    vars: {
      LIVEKIT_URL: "wss://alarm-fixture.invalid",
      LIVEKIT_API_KEY: "alarm-fixture-key",
      LIVEKIT_API_SECRET: "alarm-fixture-only-signing-material",
    },
  }));
  writeFileSync(join(scratch, "fixture.ts"), `
    import { ShowUpState } from ${JSON.stringify(source)};
    export class AlarmFixture extends ShowUpState {
      async setup() {
        const onboarding = { language: "en", isAdult: true };
        const first = await this.createProfile("first", onboarding, { displayName: "First", imageUrl: null });
        const second = await this.createProfile("second", onboarding, { displayName: "Second", imageUrl: null });
        await this.joinQueue("first", { durationMinutes: 10, allowRemote: true, joinVersion: first.queueJoinVersion });
        const match = await this.joinQueue("second", { durationMinutes: 10, allowRemote: true, joinVersion: second.queueJoinVersion });
        const id = match.activity.match.id;
        await this.acceptSession("first", id, "audio");
        const active = await this.acceptSession("second", id, "audio");
        const token = await this.audioToken("first", id);
        if (typeof token === "string") throw new Error("Fixture token issuance failed: " + token);
        return {
          id, deadline: Date.parse(active.activity.session.scheduledEndAt),
          alarm: await this.ctx.storage.getAlarm(),
        };
      }
      async shortenDeadline(id) {
        // Accelerate only the fixture's stored deadline. Production scheduling re-arms on the read.
        const deadline = Date.now() + 400;
        this.ctx.storage.sql.exec("UPDATE sessions SET end_at=? WHERE id=?", deadline, id);
        await this.getState("first");
        return { deadline, alarm: await this.ctx.storage.getAlarm() };
      }
      async inspect() {
        const row = this.ctx.storage.sql.exec("SELECT ended_at,reason,cleanup_at,cleanup_attempts FROM sessions").one();
        return { ...row, alarm: await this.ctx.storage.getAlarm() };
      }
    }
    export default {
      async fetch(request, env) {
        const store = env.SHOWUP_STATE.getByName("showup");
        const [action, id] = new URL(request.url).pathname.split("/").slice(1);
        if (action === "setup") return Response.json(await store.setup());
        if (action === "shorten") return Response.json(await store.shortenDeadline(id));
        if (action === "token") return Response.json(await store.audioToken("second", id));
        return Response.json(await store.inspect());
      }
    };
  `);

  function outboundService(request) {
    return (async () => {
      const url = new URL(request.url);
      assert.equal(url.origin, "https://alarm-fixture.invalid");
      const body = await request.json();
      if (url.pathname.endsWith("/CreateRoom")) return Response.json({ name: body.name });
      if (url.pathname.endsWith("/RemoveParticipant")) {
        removals.push(body);
        return Response.json({});
      }
      assert.ok(url.pathname.endsWith("/DeleteRoom"));
      deletes.push(body.room);
      if (deletes.length === 1) return Response.json({ code: "unavailable", msg: "retry fixture" }, { status: 503 });
      return Response.json({});
    })();
  }

  async function start() {
    worker = await unstable_startWorker({
      config,
      dev: {
        server: { hostname: "127.0.0.1", port: 0 },
        persist: join(scratch, "storage"),
        inspector: false,
        watch: false,
        logLevel: "error",
        outboundService,
      },
    });
    await worker.ready;
  }

  async function call(path) {
    const response = await worker.fetch(`http://127.0.0.1/${path}`);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  }

  async function waitForDeletes(count, timeout) {
    const until = Date.now() + timeout;
    while (deletes.length < count && Date.now() < until) await setTimeout(40);
    assert.equal(deletes.length, count);
  }

  try {
    await start();
    const active = await call("setup");
    assert.ok(active.alarm <= active.deadline);
    const armed = await call(`shorten/${active.id}`);
    assert.equal(armed.alarm, armed.deadline);

    // Observe provider traffic before any read can lazily expire the session.
    await waitForDeletes(1, 5000);
    const ended = await call("inspect");
    assert.equal(ended.reason, "completed");
    assert.equal(ended.ended_at, armed.deadline);
    assert.equal(ended.cleanup_attempts, 1);
    assert.equal(ended.alarm, ended.cleanup_at);
    assert.equal(await call(`token/${active.id}`), "CONFLICT");

    await worker.dispose();
    await start();
    await waitForDeletes(2, 13_000);
    let cleaned = await call("inspect");
    for (let attempt = 0; cleaned.cleanup_at !== null && attempt < 20; attempt++) {
      await setTimeout(25);
      cleaned = await call("inspect");
    }
    assert.equal(cleaned.cleanup_at, null);
    assert.equal(cleaned.cleanup_attempts, 2);
    assert.deepEqual(deletes, [`showup-${active.id}`, `showup-${active.id}`]);
    assert.equal(new Set(removals.map((entry) => entry.identity)).size, 2);
    assert.equal(removals.length, 4);
  } finally {
    await worker?.dispose();
    rmSync(scratch, { recursive: true, force: true });
  }
});
