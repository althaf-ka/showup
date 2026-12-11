import type { ReactNode } from "react";
import { Headphones, LogOut, Mic, MicOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RemoteTrack, Room as LiveRoom } from "livekit-client";
import type { Profile, Session } from "@showup/shared";
import { ApiError, errorMessage } from "./api";
import type { ShowUpClient } from "./api";
import { useServerNow } from "./clock";
import type { ServerClock } from "./clock";
import { Safety } from "./safety";
import { Button, ErrorText, Icon, Identity } from "./ui";

type AudioStatus = "ready" | "joining" | "connected" | "reconnecting" | "disconnected";

async function requestAudioToken(client: ShowUpClient, sessionId: string, signal: AbortSignal) {
  for (const delay of [750, 3000, 5000, 7000]) {
    try {
      return await client.audioToken(sessionId, signal);
    } catch (error) {
      if (signal.aborted || !(error instanceof ApiError) || error.status !== 503) throw error;
      await new Promise<void>((resolve) => {
        const finished = () => {
          window.clearTimeout(timer);
          signal.removeEventListener("abort", finished);
          resolve();
        };
        const timer = window.setTimeout(finished, delay);
        signal.addEventListener("abort", finished, { once: true });
      });
      signal.throwIfAborted();
    }
  }
  return client.audioToken(sessionId, signal);
}

function useSessionAudio(client: ShowUpClient, sessionId: string, refresh: () => Promise<void>) {
  const room = useRef<LiveRoom | undefined>(undefined);
  const attempt = useRef<AbortController | undefined>(undefined);
  const micGeneration = useRef(0);
  const tracks = useRef(new Set<RemoteTrack>());
  const [status, setStatus] = useState<AudioStatus>("ready");
  const [micOn, setMicOn] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [speakers, setSpeakers] = useState({ me: false, peer: false });
  const [peerAudio, setPeerAudio] = useState(false);
  const [error, setError] = useState("");

  const release = useCallback((connection: LiveRoom) => {
    micGeneration.current++;
    room.current = undefined;
    connection.removeAllListeners();
    for (const publication of connection.localParticipant.audioTrackPublications.values()) {
      publication.track?.stop();
    }
    for (const track of tracks.current) track.detach().forEach((element) => element.remove());
    tracks.current.clear();
    void connection.disconnect().catch(() => undefined);
  }, []);

  const stop = useCallback(() => {
    micGeneration.current++;
    attempt.current?.abort();
    attempt.current = undefined;
    if (room.current) release(room.current);
  }, [release]);

  useEffect(() => stop, [stop]);

  async function join() {
    if (attempt.current || room.current) return;
    const current = new AbortController();
    attempt.current = current;
    setStatus("joining");
    setError("");
    setMicOn(false);
    setMicBusy(false);
    setPeerAudio(false);
    setPlaybackBlocked(false);
    setSpeakers({ me: false, peer: false });
    try {
      const [{ Room, RoomEvent, Track }, token] = await Promise.all([
        import("livekit-client"), requestAudioToken(client, sessionId, current.signal),
      ]);
      if (current.signal.aborted) return;
      const connection = new Room();
      room.current = connection;
      const updatePeerAudio = () => setPeerAudio(Array.from(connection.remoteParticipants.values()).some((participant) =>
        Array.from(participant.audioTrackPublications.values()).some((publication) =>
          publication.isSubscribed && !publication.isMuted)));
      connection
        .on(RoomEvent.TrackSubscribed, (track) => {
          if (track.kind !== Track.Kind.Audio || current.signal.aborted) return;
          tracks.current.add(track);
          document.body.append(track.attach());
          updatePeerAudio();
        })
        .on(RoomEvent.TrackUnsubscribed, (track) => {
          tracks.current.delete(track);
          track.detach().forEach((element) => element.remove());
          updatePeerAudio();
        })
        .on(RoomEvent.TrackMuted, updatePeerAudio)
        .on(RoomEvent.TrackUnmuted, updatePeerAudio)
        .on(RoomEvent.ParticipantDisconnected, updatePeerAudio)
        .on(RoomEvent.AudioPlaybackStatusChanged, () => setPlaybackBlocked(!connection.canPlaybackAudio))
        .on(RoomEvent.ActiveSpeakersChanged, (participants) => {
          setSpeakers({
            me: participants.includes(connection.localParticipant),
            peer: participants.some((participant) => participant !== connection.localParticipant),
          });
        })
        .on(RoomEvent.Reconnecting, () => {
          micGeneration.current++;
          setMicOn(false);
          setMicBusy(true);
          setSpeakers({ me: false, peer: false });
          setStatus("reconnecting");
          for (const publication of connection.localParticipant.audioTrackPublications.values()) {
            if (!publication.track) continue;
            publication.track.stop();
            void connection.localParticipant.unpublishTrack(publication.track, true).catch(() => undefined);
          }
        })
        .on(RoomEvent.Reconnected, () => {
          setStatus("connected");
          setMicBusy(false);
          updatePeerAudio();
        })
        .on(RoomEvent.Disconnected, () => {
          if (room.current === connection) release(connection);
          setMicOn(false);
          setMicBusy(false);
          setPeerAudio(false);
          setStatus("disconnected");
        });

      await connection.connect(token.url, token.token);
      if (current.signal.aborted) {
        await connection.disconnect();
        return;
      }
      if (room.current !== connection) return;
      setStatus("connected");
      setPlaybackBlocked(!connection.canPlaybackAudio);
      updatePeerAudio();
    } catch (failure) {
      if (current.signal.aborted) return;
      if (room.current) release(room.current);
      setStatus("disconnected");
      setError(failure instanceof ApiError ? failure.message : "Couldn’t join audio. Check your connection and try again.");
      if (failure instanceof ApiError && (failure.status === 409 || failure.status === 404)) await refresh();
    } finally {
      if (attempt.current === current) attempt.current = undefined;
    }
  }

  async function toggleMic() {
    const connection = room.current;
    if (!connection || status !== "connected" || micBusy) return;
    const next = !micOn;
    const generation = ++micGeneration.current;
    setError("");
    setMicBusy(true);
    try {
      const publication = await connection.localParticipant.setMicrophoneEnabled(next);
      if (room.current !== connection || generation !== micGeneration.current) {
        if (next) {
          publication?.track?.stop();
          await connection.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
        }
        return;
      }
      setMicOn(next);
    } catch {
      if (room.current === connection && generation === micGeneration.current) {
        setError("Couldn’t change your microphone. Check your browser’s microphone permissions and try again.");
      }
    } finally {
      if (room.current === connection && generation === micGeneration.current) setMicBusy(false);
    }
  }

  async function startPlayback() {
    try {
      await room.current?.startAudio();
    } catch {
      setError("Couldn’t play audio. Check your sound settings and try again.");
    }
  }

  return { status, micOn, micBusy, playbackBlocked, speakers, peerAudio, error, stop, join, startPlayback, toggleMic };
}

export function SessionScreen({ session, profile, companionImageUrl, client, clock, stale, end, refresh, invitations }: {
  session: Session; profile: Profile; companionImageUrl?: string | null; client: ShowUpClient; clock: ServerClock; stale: boolean;
  end: () => Promise<void>; refresh: () => Promise<void>; invitations?: ReactNode;
}) {
  const now = useServerNow(clock);
  const seconds = Math.max(0, Math.ceil((Date.parse(session.scheduledEndAt) - now) / 1000));
  const minutes = Math.floor(seconds / 60);
  const clockDigits = [String(minutes).padStart(2, "0"), String(seconds % 60).padStart(2, "0")];
  const audio = useSessionAudio(client, session.id, refresh);
  const [leavePending, setLeavePending] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState("");
  const finished = seconds === 0;

  useEffect(() => {
    if (finished) audio.stop();
  }, [finished, audio.stop]);

  async function leave() {
    audio.stop();
    setLeavePending(true);
    setLeaving(true);
    setLeaveError("");
    try {
      await end();
    } catch (failure) {
      setLeaveError(errorMessage(failure));
    } finally {
      setLeaving(false);
    }
  }

  const isAudio = session.mode === "audio";
  const connected = audio.status === "connected" && !leavePending && !finished;
  const localStatus = leavePending || finished ? "Audio stopped"
    : connected ? audio.micOn ? audio.speakers.me ? "Speaking" : "Mic on" : "Muted"
    : { ready: "Audio not joined", joining: "Joining audio", connected: "Muted",
      reconnecting: "Audio reconnecting", disconnected: "Audio disconnected" }[audio.status];

  return (
    <main className="session-screen">
      <header className="flow-header">
        <h1 className="mode-title" tabIndex={-1}>{isAudio ? "Audio session" : "In-person session"}</h1>
        <div className="header-actions">
          {invitations}
          <Safety person={session.companion} client={client} sessionId={session.id} blocked={async () => {
            audio.stop();
            setLeavePending(true);
            await refresh();
          }} />
        </div>
      </header>
      <div className="session-center">
        <div className="clock-block">
          <p>Time left</p>
          <div className="clock" role="timer" aria-live="off" aria-label={`Time left: ${minutes} minutes ${seconds % 60} seconds`}>
            {clockDigits[0].split("").map((digit, index) => <span aria-hidden="true" key={index}>{digit}</span>)}
            <span aria-hidden="true" className="clock-colon">:</span>
            {clockDigits[1].split("").map((digit, index) => <span aria-hidden="true" key={index}>{digit}</span>)}
          </div>
          <p className="session-status" role="status">
            {stale ? "Reconnecting to session updates…" : finished ? "Finishing session…" : leavePending ? "Confirming the end of your session…" : ""}
          </p>
        </div>
        <div className="participants">
          <Identity person={profile} local status={isAudio ? localStatus : undefined} />
          <Identity person={{ ...session.companion, imageUrl: companionImageUrl }}
            status={isAudio ? connected && audio.peerAudio ? audio.speakers.peer ? "Speaking" : "Audio connected" : "Audio unavailable" : undefined} />
        </div>
      </div>
      {isAudio && <details className="conversation-starters">
        <summary>Conversation starters</summary>
        <ul>
          <li>What got you moving today?</li>
          <li>What do you like to listen to on a walk?</li>
          <li>What’s a favorite place to go for a walk?</li>
        </ul>
      </details>}
      <footer className="session-controls">
        {isAudio && <div className="stack">
          <p className="support">{connected && audio.micOn ? "Your microphone is on." : "Your microphone starts muted."}</p>
          {connected && audio.playbackBlocked && <Button onClick={() => void audio.startPlayback()}>Enable audio playback</Button>}
          <Button tone="primary" disabled={leavePending || finished} busy={audio.micBusy || audio.status === "joining" || audio.status === "reconnecting"}
            onClick={() => void (connected ? audio.toggleMic() : audio.join())}>
            <Icon as={connected ? audio.micOn ? MicOff : Mic : Headphones} />
            {connected ? audio.micOn ? "Mute" : "Unmute" : audio.status === "joining" ? "Joining audio"
              : audio.status === "reconnecting" ? "Reconnecting audio" : audio.status === "disconnected" ? "Rejoin audio" : "Join audio"}
          </Button>
          {audio.error && <ErrorText>{audio.error}</ErrorText>}
        </div>}
        <Button tone="danger" busy={leaving} onClick={() => void leave()}><Icon as={LogOut} /> {leavePending ? "Retry leaving" : "Leave session"}</Button>
        {leaveError && <ErrorText>{leaveError}</ErrorText>}
      </footer>
    </main>
  );
}
