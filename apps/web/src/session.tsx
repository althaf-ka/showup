import { Headphones, LogOut, Mic, MicOff, Shield } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { mockRequest, modeLabel, previewEnd, previewName, previewScenario, refreshActivity } from "./mock";
import type { Activity, Person } from "./mock";
import { Button, Dialog, ErrorText, Icon, Identity, MockLabel } from "./ui";

export function Safety({ person, block }: { person: Person; block: () => void }) {
  const [panel, setPanel] = useState<"actions" | "block" | "report" | "reported">();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);

  function close() {
    setPanel(undefined);
    setError("");
    setReason("");
    requestAnimationFrame(() => trigger.current?.focus());
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await mockRequest(() => {
        if (panel === "block") { block(); close(); }
        else setPanel("reported");
      });
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const title = { actions: "Safety", block: "Block this person?", report: "Report this person", reported: "Report submitted" };
  return (
    <>
      <button className="button button--secondary" ref={trigger} aria-haspopup="dialog" onClick={() => setPanel("actions")}>
        <Icon as={Shield} /> Safety
      </button>
      {panel && (
        <Dialog key={panel} title={title[panel]} close={() => { if (!busy) close(); }}>
          {panel === "actions" && <>
            <Button tone="danger" onClick={() => setPanel("block")}>Block</Button>
            <Button onClick={() => setPanel("report")}>Report</Button>
            <Button tone="plain" onClick={close}>Close</Button>
          </>}
          {panel === "block" && <>
            <p>Blocking {person.name} ends your current session and connection with them. You won’t be matched together again.</p>
            <ErrorText>{error}</ErrorText>
            <Button tone="danger" busy={busy} onClick={submit}>Block {person.name}</Button>
            <Button tone="plain" disabled={busy} onClick={close}>Cancel</Button>
          </>}
          {panel === "report" && (
            <form className="stack" onSubmit={(event) => { event.preventDefault(); if (reason.trim()) void submit(); }}>
              <p>Your report is private.</p>
              <label className="field">Reason
                <textarea value={reason} required onChange={(event) => {
                  setReason(event.target.value);
                  event.target.setCustomValidity(event.target.value.trim() ? "" : "Enter a reason.");
                }} rows={4} maxLength={1000} />
              </label>
              <ErrorText>{error}</ErrorText>
              <Button tone="primary" busy={busy} type="submit">Submit report</Button>
              <Button tone="plain" disabled={busy} onClick={close}>Cancel</Button>
            </form>
          )}
          {panel === "reported" && <>
            <p>Thanks for letting us know. Your report was submitted privately in this preview.</p>
            <Button tone="primary" onClick={close}>Done</Button>
          </>}
        </Dialog>
      )}
    </>
  );
}

type Active = Extract<Activity, { kind: "active" }>;
type Audio = "ready" | "joining" | "muted" | "mic" | "denied" | "reconnecting" | "disconnected";

export function SessionScreen({ session, end, block }: {
  session: Active; end: (result: Activity) => void; block: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  const [online, setOnline] = useState(navigator.onLine);
  const [stateInterrupted, setStateInterrupted] = useState(false);
  const [audio, setAudio] = useState<Audio>("ready");
  const [joinedAt, setJoinedAt] = useState<number>();
  const simulatedAudioIssue = useRef(false);
  const [leavePending, setLeavePending] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [leaveError, setLeaveError] = useState("");
  const audioAttempt = useRef(0);
  const seconds = Math.max(0, Math.ceil((session.deadline - now) / 1000));
  const minutes = Math.floor(seconds / 60);
  const resultDue = now >= previewEnd(session.deadline, session.startedAt);
  const stateAvailable = online && !stateInterrupted;
  const clock = [String(minutes).padStart(2, "0"), String(seconds % 60).padStart(2, "0")];

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const getOnline = () => { setOnline(true); tick(); };
    const getOffline = () => {
      audioAttempt.current++;
      setOnline(false);
      setAudio((value) => value === "ready" ? value : "disconnected");
    };

    const timer = window.setInterval(tick, 250);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("online", getOnline);
    window.addEventListener("offline", getOffline);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("online", getOnline);
      window.removeEventListener("offline", getOffline);
    };
  }, []);

  useEffect(() => {
    if (!resultDue || !stateAvailable || leaving) return;
    const confirm = window.setTimeout(() => {
      if (navigator.onLine) end(refreshActivity(session, Date.now()));
    }, 850);
    return () => window.clearTimeout(confirm);
  }, [resultDue, stateAvailable, leaving, end, session]);

  useEffect(() => {
    if (previewScenario !== "state-disconnect") return;
    const interrupted = window.setTimeout(() => setStateInterrupted(true), 4000);
    const restored = window.setTimeout(() => {
      setStateInterrupted(false);
      setNow(Date.now());
    }, 8000);
    return () => {
      window.clearTimeout(interrupted);
      window.clearTimeout(restored);
    };
  }, []);

  useEffect(() => {
    if (previewScenario !== "audio-disconnect" || !joinedAt || simulatedAudioIssue.current || !online || leavePending) return;
    const timer = window.setTimeout(() => {
      simulatedAudioIssue.current = true;
      setAudio("reconnecting");
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [joinedAt, online, leavePending]);

  useEffect(() => {
    if (audio !== "reconnecting") return;
    const timer = window.setTimeout(() => setAudio("disconnected"), 1200);
    return () => window.clearTimeout(timer);
  }, [audio]);

  async function join() {
    const attempt = ++audioAttempt.current;
    setAudio("joining");
    setAudioError("");
    try {
      await mockRequest(() => {
        if (attempt === audioAttempt.current) {
          if (previewScenario === "mic-denied" && !simulatedAudioIssue.current) {
            simulatedAudioIssue.current = true;
            setAudio("denied");
            return;
          }
          setAudio("muted");
          setJoinedAt(Date.now());
        }
      });
    } catch (failure) {
      if (attempt === audioAttempt.current) {
        setAudio(joinedAt ? "disconnected" : "ready");
        setAudioError((failure as Error).message);
      }
    }
  }

  async function leave() {
    audioAttempt.current++;
    setAudio("disconnected");
    setLeavePending(true);
    setLeaving(true);
    setLeaveError("");
    try {
      await mockRequest(() => {
        if (stateInterrupted) throw new Error("Session updates are unavailable. Try leaving again when they reconnect.");
        end({ ...session, kind: "ended", scheduled: Date.now() >= session.deadline });
      });
    } catch (failure) {
      setLeaveError((failure as Error).message);
    } finally {
      setLeaving(false);
    }
  }

  const isAudio = session.mode === "audio";
  const connected = audio === "muted" || audio === "mic";
  const listening = connected || audio === "denied";
  const peerSpeaking = listening && previewScenario === "speaking";
  const localSpeaking = audio === "mic" && previewScenario === "speaking";
  const localStatus = { ready: "Audio not joined", joining: "Joining audio", muted: "Muted", mic: "Mic on", denied: "Microphone denied", reconnecting: "Audio reconnecting", disconnected: "Audio disconnected" };
  const buttonText = { ready: "Join audio", joining: "Joining audio", muted: "Unmute", mic: "Mute", denied: "Retry microphone", reconnecting: "Reconnecting audio", disconnected: "Rejoin audio" };
  return (
    <main className="session-screen">
      <header className="flow-header">
        <div><h1 className="mode-title" tabIndex={-1}>{modeLabel[session.mode]} session</h1><MockLabel /></div>
        <Safety person={session.person} block={block} />
      </header>
      <div className="session-center">
        <div className="clock-block">
          <p>Time left</p>
          <div className="clock" role="timer" aria-live="off" aria-label={`Time left: ${minutes} minutes ${seconds % 60} seconds`}>
            {clock[0].split("").map((digit, index) => <span aria-hidden="true" key={index}>{digit}</span>)}
            <span aria-hidden="true" className="clock-colon">:</span>
            {clock[1].split("").map((digit, index) => <span aria-hidden="true" key={index}>{digit}</span>)}
          </div>
          <p className="session-status" role="status">
            {!stateAvailable ? "Reconnecting to session updates…" : leavePending ? "Confirming the end of your session…" : seconds === 0 ? "Finishing session…" : ""}
          </p>
        </div>
        <div className="participants">
          <Identity person={{ name: previewName, sameGym: session.person.sameGym }} local status={isAudio ? localSpeaking ? "Speaking" : localStatus[audio] : undefined} />
          <Identity person={session.person} status={isAudio ? peerSpeaking ? "Speaking" : listening ? "Audio connected" : "Audio unavailable" : undefined} />
        </div>
      </div>
      <footer className="session-controls">
        {isAudio && <div className="stack">
          <p className="support">{audio === "muted" ? "You’re listening. Your microphone is muted."
            : audio === "mic" ? "Your microphone is on."
            : audio === "denied" ? "Allow microphone access in your browser and try again. You can still listen."
            : audio === "reconnecting" ? "Trying to reconnect your audio."
            : audio === "disconnected" ? "Rejoining starts with your microphone muted."
            : "Your microphone starts muted."}</p>
          <Button tone="primary" busy={audio === "joining" || audio === "reconnecting"} disabled={leavePending || !seconds}
            onClick={() => connected ? setAudio(audio === "muted" ? "mic" : "muted") : void join()}>
            <Icon as={audio === "mic" ? MicOff : audio === "muted" ? Mic : Headphones} /> {buttonText[audio]}
          </Button>
          {audioError && <ErrorText>{audioError}</ErrorText>}
        </div>}
        <Button tone="danger" busy={leaving} onClick={leave}><Icon as={LogOut} /> {leavePending ? "Retry leaving" : "Leave session"}</Button>
        {leaveError && <ErrorText>{leaveError}</ErrorText>}
      </footer>
    </main>
  );
}
