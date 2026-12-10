import type { OnboardingInput, Profile } from "@showup/shared";
import { DurableObject } from "cloudflare:workers";
import type { ServerBindings } from "./auth";

type ClerkProfile = Pick<Profile, "displayName" | "imageUrl">;

export class ShowUpState extends DurableObject<ServerBindings> {
  constructor(ctx: DurableObjectState, env: ServerBindings) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      ctx.storage.transactionSync(() => {
        ctx.storage.sql.exec(`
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
            gym_id TEXT REFERENCES gyms(id)
          );
        `);
        ctx.storage.sql.exec(
          `INSERT INTO gyms (id, code) VALUES ('pilot', ?)
           ON CONFLICT(id) DO UPDATE SET code = excluded.code
           WHERE gyms.code IS NOT excluded.code`,
          env.PILOT_GYM_CODE?.trim() || null,
        );
      });
    });
  }

  getProfile(clerkUserId: string): Profile | null {
    return this.ctx.storage.sql
      .exec<Profile>(
        `SELECT id, display_name AS displayName, image_url AS imageUrl,
                language, gym_id AS gymId
         FROM users WHERE clerk_user_id = ?`,
        clerkUserId,
      )
      .toArray()[0] ?? null;
  }

  createProfile(
    clerkUserId: string,
    input: OnboardingInput,
    clerkProfile: ClerkProfile,
  ): Profile | null {
    return this.ctx.storage.transactionSync(() => {
      const existing = this.getProfile(clerkUserId);
      if (existing) return existing;

      let gymId: string | null = null;
      if (input.gymCode !== undefined) {
        const gym = this.ctx.storage.sql
          .exec<{ id: string }>("SELECT id FROM gyms WHERE code = ?", input.gymCode)
          .toArray()[0];
        if (!gym) return null;
        gymId = gym.id;
      }

      const profile = {
        id: crypto.randomUUID(),
        ...clerkProfile,
        language: input.language,
        gymId,
      };
      this.ctx.storage.sql.exec(
        `INSERT INTO users (id, clerk_user_id, display_name, image_url, language, is_adult, gym_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        profile.id,
        clerkUserId,
        profile.displayName,
        profile.imageUrl,
        profile.language,
        Number(input.isAdult),
        profile.gymId,
      );
      return profile;
    });
  }
}
