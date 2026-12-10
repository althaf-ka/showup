export function initializeSchema(sql: SqlStorage, pilotCode: string | null, secondCode: string | null) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS gyms (
      id TEXT PRIMARY KEY NOT NULL,
      code TEXT UNIQUE
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY NOT NULL,
      clerk_user_id TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      image_url TEXT,
      language TEXT NOT NULL,
      is_adult INTEGER NOT NULL CHECK (is_adult = 1),
      gym_id TEXT REFERENCES gyms(id),
      available_until INTEGER
    );
    CREATE TABLE IF NOT EXISTS gym_check_in_versions (
      user_id TEXT PRIMARY KEY REFERENCES users(id), version TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gym_visits (
      user_id TEXT PRIMARY KEY REFERENCES users(id),
      id TEXT NOT NULL UNIQUE, gym_id TEXT NOT NULL REFERENCES gyms(id),
      checked_in_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, version TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS queue_versions (
      user_id TEXT PRIMARY KEY REFERENCES users(id), version TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS buddies (
      id TEXT PRIMARY KEY NOT NULL,
      a TEXT NOT NULL REFERENCES users(id), b TEXT NOT NULL REFERENCES users(id),
      connected_at INTEGER NOT NULL, UNIQUE(a,b), CHECK(a < b)
    );
    CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY NOT NULL,
      buddy_id TEXT NOT NULL REFERENCES buddies(id) ON DELETE CASCADE,
      proposed_by TEXT NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL DEFAULT 'scheduled' CHECK(kind IN ('scheduled','immediate')),
      starts_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL CHECK(duration_minutes IN (10,15,20)),
      mode TEXT NOT NULL CHECK(mode IN ('audio','in_person')),
      status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','cancelled','expired')),
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS invitations_buddy ON invitations(buddy_id);
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY NOT NULL, invite_id TEXT UNIQUE,
      a TEXT NOT NULL REFERENCES users(id), b TEXT NOT NULL REFERENCES users(id),
      duration_minutes INTEGER NOT NULL CHECK(duration_minutes IN (10,15,20)),
      same_gym INTEGER NOT NULL, shared_visit INTEGER NOT NULL, remote INTEGER NOT NULL,
      matched_at INTEGER NOT NULL, accept_by INTEGER NOT NULL,
      accepted_a TEXT, accepted_b TEXT, invite_mode TEXT, mode TEXT,
      started_at INTEGER, end_at INTEGER, ended_at INTEGER, reason TEXT,
      room_state INTEGER NOT NULL DEFAULT 0, provision_until INTEGER,
      cleanup_at INTEGER, cleanup_attempts INTEGER NOT NULL DEFAULT 0,
      CHECK(a <> b)
    );
    CREATE INDEX IF NOT EXISTS sessions_a ON sessions(a, ended_at DESC);
    CREATE INDEX IF NOT EXISTS sessions_b ON sessions(b, ended_at DESC);
    CREATE INDEX IF NOT EXISTS sessions_cleanup ON sessions(cleanup_at) WHERE cleanup_at IS NOT NULL;
    CREATE TABLE IF NOT EXISTS reservations (
      user_id TEXT PRIMARY KEY REFERENCES users(id),
      search_id TEXT UNIQUE, session_id TEXT REFERENCES sessions(id),
      duration_minutes INTEGER, allow_remote INTEGER, queued_at INTEGER, expires_at INTEGER,
      CHECK((search_id IS NULL) <> (session_id IS NULL))
    );
    CREATE INDEX IF NOT EXISTS reservations_session ON reservations(session_id);
    CREATE TABLE IF NOT EXISTS feedback (
      session_id TEXT REFERENCES sessions(id), user_id TEXT REFERENCES users(id),
      run_it_back INTEGER NOT NULL,
      PRIMARY KEY(session_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS blocks (
      blocker_id TEXT REFERENCES users(id), blocked_id TEXT REFERENCES users(id),
      PRIMARY KEY(blocker_id,blocked_id), CHECK(blocker_id <> blocked_id)
    );
    CREATE INDEX IF NOT EXISTS blocks_reverse ON blocks(blocked_id,blocker_id);
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY NOT NULL,
      reporter_id TEXT NOT NULL REFERENCES users(id), reported_id TEXT NOT NULL REFERENCES users(id),
      session_id TEXT REFERENCES sessions(id), reason TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS reports_session ON reports(session_id,reporter_id,reported_id);
    CREATE TABLE IF NOT EXISTS limits (
      user_id TEXT REFERENCES users(id), action TEXT, window_start INTEGER NOT NULL,
      count INTEGER NOT NULL, PRIMARY KEY(user_id,action)
    );
  `);
  if (!sql.exec<{ name: string }>("PRAGMA table_info(users)").toArray().some(({ name }) => name === "available_until")) {
    sql.exec("ALTER TABLE users ADD COLUMN available_until INTEGER");
  }
  if (!sql.exec<{ name: string }>("PRAGMA table_info(invitations)").toArray().some(({ name }) => name === "expires_at")) {
    sql.exec(`
      CREATE TABLE invitations_migrated (
        id TEXT PRIMARY KEY NOT NULL,
        buddy_id TEXT NOT NULL REFERENCES buddies(id) ON DELETE CASCADE,
        proposed_by TEXT NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL DEFAULT 'scheduled' CHECK(kind IN ('scheduled','immediate')),
        starts_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        duration_minutes INTEGER NOT NULL CHECK(duration_minutes IN (10,15,20)),
        mode TEXT NOT NULL CHECK(mode IN ('audio','in_person')),
        status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','cancelled','expired')),
        created_at INTEGER NOT NULL
      );
      INSERT INTO invitations_migrated (
        id, buddy_id, proposed_by, kind, starts_at, expires_at, duration_minutes, mode, status, created_at
      )
      SELECT
        id, buddy_id, proposed_by, 'scheduled', starts_at,
        CASE WHEN status = 'accepted' THEN starts_at + 900000 ELSE starts_at END,
        duration_minutes, mode, status, created_at
      FROM invitations;
      DROP TABLE invitations;
      ALTER TABLE invitations_migrated RENAME TO invitations;
      CREATE INDEX IF NOT EXISTS invitations_buddy ON invitations(buddy_id);
    `);
  }
  if (!sql.exec<{ name: string }>("PRAGMA table_info(reservations)").toArray().some(({ name }) => name === "fallback_languages")) {
    sql.exec("ALTER TABLE reservations ADD COLUMN fallback_languages TEXT");
  }
  if (!sql.exec<{ name: string }>("PRAGMA table_info(sessions)").toArray().some(({ name }) => name === "shared_language")) {
    sql.exec("ALTER TABLE sessions ADD COLUMN shared_language TEXT");
  }
  const codes = sql.exec<{ id: string; code: string | null }>(
    "SELECT id,code FROM gyms WHERE id IN ('pilot','second')",
  ).toArray();
  if (codes.find((gym) => gym.id === "pilot")?.code === pilotCode &&
      codes.find((gym) => gym.id === "second")?.code === secondCode) return;
  // Clear both codes first so swapping the configured QR codes preserves the gym IDs.
  sql.exec("UPDATE gyms SET code=NULL WHERE id IN ('pilot','second')");
  for (const [id, code] of [["pilot", pilotCode], ["second", secondCode]]) {
    sql.exec("INSERT INTO gyms(id,code) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET code=excluded.code", id, code);
  }
}
