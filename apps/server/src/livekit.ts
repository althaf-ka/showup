import { AccessToken, RoomServiceClient, ServerError, TrackSource } from "livekit-server-sdk";

export type LiveKitEnv = {
  LIVEKIT_URL?: string;
  LIVEKIT_API_KEY?: string;
  LIVEKIT_API_SECRET?: string;
};

const maxTokenTtlSeconds = 60;
const requestTimeoutSeconds = 3;
const revokeMarginSeconds = 5;

function notFound(error: unknown): boolean {
  return error instanceof ServerError && error.status === 404 && error.code === "not_found";
}

export function getLiveKit(env: LiveKitEnv) {
  const apiKey = env.LIVEKIT_API_KEY?.trim();
  const apiSecret = env.LIVEKIT_API_SECRET?.trim();
  const endpoint = URL.parse(env.LIVEKIT_URL?.trim() ?? "");
  if (
    !apiKey ||
    !apiSecret ||
    !endpoint ||
    (endpoint.protocol !== "wss:" && endpoint.protocol !== "https:") ||
    endpoint.href !== `${endpoint.origin}/`
  ) {
    return null;
  }

  endpoint.protocol = "wss:";
  const url = endpoint.origin;
  const rooms = new RoomServiceClient(url, apiKey, apiSecret, {
    requestTimeout: requestTimeoutSeconds,
    failover: false,
  });

  return {
    async createRoom(roomName: string, sessionDurationSeconds: number): Promise<void> {
      await rooms.createRoom({
        name: roomName,
        maxParticipants: 2,
        emptyTimeout: sessionDurationSeconds,
        departureTimeout: sessionDurationSeconds,
      });
    },

    async issueToken(
      roomName: string,
      identity: string,
      deadlineMs: number,
    ): Promise<{ url: string; roomName: string; token: string; expiresAt: string }> {
      const ttl = Math.min(maxTokenTtlSeconds, Math.floor((deadlineMs - Date.now()) / 1000));
      if (!Number.isFinite(deadlineMs) || ttl <= 0) throw new Error("Audio token deadline elapsed");

      const access = new AccessToken(apiKey, apiSecret, { identity, ttl });
      access.addGrant({
        room: roomName,
        roomJoin: true,
        canPublish: true,
        canPublishSources: [TrackSource.MICROPHONE],
        canSubscribe: true,
        canPublishData: false,
      });
      const token = await access.toJwt();
      // The SDK computes exp when it signs. Use that claim for the public expiry.
      const payload = token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
      const { exp } = JSON.parse(atob(payload)) as { exp: number };
      const expiresAtMs = exp * 1000;
      if (expiresAtMs > deadlineMs || expiresAtMs <= Date.now()) {
        throw new Error("Audio token deadline elapsed");
      }
      return { url, roomName, token, expiresAt: new Date(expiresAtMs).toISOString() };
    },

    async closeRoom(roomName: string, identities: readonly string[]): Promise<void> {
      // LiveKit compares the cutoff with token nbf in whole Unix seconds.
      const revokeTokenTs = BigInt(Math.floor(Date.now() / 1000) + revokeMarginSeconds);
      const revoked = await Promise.allSettled(
        identities.map((identity) => rooms.removeParticipant(roomName, identity, { revokeTokenTs })),
      );
      try {
        await rooms.deleteRoom(roomName);
      } catch (error) {
        // With Cloud room auto-creation disabled, a missing room is already closed.
        if (!notFound(error)) throw error;
      }
      const retry = revoked.find((result) => result.status === "rejected" && !notFound(result.reason));
      if (retry?.status === "rejected") throw retry.reason;
    },
  };
}
