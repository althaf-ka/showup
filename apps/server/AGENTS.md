# Working on the ShowUp backend

Use the repository's [official Hono skill](../../.agents/skills/hono/SKILL.md) when working on routing, middleware or APIs. For current documentation, start with the [Hono documentation index](https://hono.dev/llms.txt) or the [Hono CLI guide](https://hono.dev/docs/agents/cli).

<!-- hono-cli:start -->
## Hono CLI

- Run `pnpm exec hono --help` from `apps/server`. Use `pnpm exec hono routes` to inspect the API.
- Use `pnpm exec hono request /api/health --runtime workerd` for a quick request and `pnpm exec hono batch --runtime workerd -` for JSONL expectations. Wrangler supplies the Worker entry point and local bindings in this mode.
<!-- hono-cli:end -->

The Worker imports `cloudflare:workers`. Use `--runtime workerd` for CLI requests, batches and snapshots. Use credential-free CLI checks for health and unauthenticated responses. Keep session tokens and real user data out of CLI arguments, output, snapshots and fixtures.

Run `pnpm test` in this workspace for Clerk authentication, onboarding and Durable Object persistence. See the [backend handoff](../../docs/BACKEND-HANDOFF.md#milestone-11-hono-and-agent-tooling) for the verified CLI workflow.
