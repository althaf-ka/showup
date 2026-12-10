# Working on ShowUp

- On a new session, read [HANDOFF.md](docs/HANDOFF.md) first. Before changing anything, also read [PRD.md](docs/PRD.md) and [CONTRACT.md](docs/CONTRACT.md).
- Developer 1 owns `apps/server` and backend tests. Developer 2 owns `apps/web` and frontend tests. Both own the shared package, contract, PRD, root tooling, integration and demo. Coordinate before editing another developer's files and preserve existing work and conventions.
- Stay within the agreed milestone and product scope. Both developers must approve the API contract before feature implementation. Make later contract changes explicit and update the shared schemas and contract document together.
- Keep secrets out of source, the browser bundle and logs. Use server-only local secrets. Pass Clerk session tokens at runtime in the Authorization header of authenticated API requests and keep them out of logs. Keep any future typed mock adapter separate from the real API and label mock mode in the UI.
- Run relevant checks before closing each milestone and update the handoff with commands, actual results, current blockers and the next action. Replace stale status.
- Prepare a shared baseline on `main` before starting parallel branches. Create or switch branches, commit, push or reset only when explicitly requested.
