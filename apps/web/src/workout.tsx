import { ArrowRight, Clock3, Globe, Repeat2 } from "lucide-react";
import { useEffect, useState } from "react";
import { workoutLanguageName } from "@showup/shared";
import type { AcceptSessionInput, Activity, EndedActivity, Match, QueueInput, State } from "@showup/shared";
import { errorMessage } from "./api";
import type { ShowUpClient } from "./api";
import { useServerNow } from "./clock";
import type { ServerClock } from "./clock";
import { GymVisitPanel } from "./gym";
import type { StateChange } from "./state";
import { Button, Choice, DurationPicker, ErrorText, Icon, Identity } from "./ui";

type Mode = AcceptSessionInput["mode"];
type WorkoutState = Extract<State, { onboardingRequired: false }>;

export function WorkoutHome({ client, state, clock, busy, change, refresh, note, queue, setQueue }: {
  client: ShowUpClient; state: WorkoutState; clock: ServerClock; change: StateChange; busy: boolean;
  refresh: () => Promise<void>; note: string; queue: QueueInput; setQueue: (queue: QueueInput) => void;
}) {
  const { durationMinutes, allowRemote } = queue;
  const [error, setError] = useState("");
  const joinVersion = state.queueJoinVersion;
  const now = useServerNow(clock, 1_000);
  const checkedIn = Boolean(state.gymVisit && Date.parse(state.gymVisit.expiresAt) > now);
  const canSearch = checkedIn || allowRemote;

  return (
    <main className="screen-body">
      <div className="screen-intro">
        <h1 tabIndex={-1}>Work out together</h1>
      </div>
      <GymVisitPanel key={state.profile.gymId} client={client} state={state} now={now} change={change}
        refresh={refresh} busy={busy} />
      <form className="stack form-stack" onSubmit={async (event) => {
        event.preventDefault();
        if (busy || !joinVersion || !canSearch) return;
        setError("");
        try {
          await change(() => client.joinQueue({ ...queue, joinVersion }));
        } catch (failure) {
          setError(errorMessage(failure));
          await refresh();
        }
      }}>
        <DurationPicker value={durationMinutes} onChange={(durationMinutes) => setQueue({ ...queue, durationMinutes })} />
        <label className="check-field">
          <input type="checkbox" checked={allowRemote} onChange={(event) => setQueue({ ...queue, allowRemote: event.target.checked })} />
          <span className="check-content">
            <span>Match by audio from anywhere</span>
            <small>Find someone who’s also open to an audio workout.</small>
          </span>
        </label>
        {!canSearch && <p className="support" id="search-requirement">
          {state.profile.gymId ? "Check in above or turn on audio matching to find a companion."
            : "Turn on audio matching to find a companion without a gym."}
        </p>}
        <Button tone="primary" type="submit" busy={busy} disabled={!joinVersion || !canSearch}
          aria-describedby={canSearch ? undefined : "search-requirement"}>Find a companion <Icon as={ArrowRight} /></Button>
        {error && <ErrorText>{error}</ErrorText>}
      </form>
      <p className="notice" role="status">{note}</p>
    </main>
  );
}

export function SearchScreen({ activity, client, change, refresh, stale, clock, visit, acknowledge }: {
  activity: Extract<Activity, { status: "searching" }>; visit: WorkoutState["gymVisit"]; client: ShowUpClient; change: StateChange; stale: boolean;
  refresh: () => Promise<void>; clock: ServerClock; acknowledge: (note: string) => void;
}) {
  const [error, setError] = useState("");
  const [stopRequested, setStopRequested] = useState(false);
  const [cancelling, setCancelling] = useState<"cancel" | "solo">();
  const searchId = activity.searchId;
  const now = useServerNow(clock);
  const expired = now >= Date.parse(activity.expiresAt);
  const needsCheckIn = !activity.queue.allowRemote && (!visit || now >= Date.parse(visit.expiresAt));
  const [firstRenewalDelay] = useState(() => Math.min(20_000, Math.max(0, Date.parse(activity.expiresAt) - clock.serverTime - 5000)));

  useEffect(() => {
    let active = true;
    const renew = async () => {
      if (!active || stopRequested || needsCheckIn || document.hidden) return;
      try {
        await change(() => client.renew({ searchId }), true);
      } catch {
        if (active) await refresh();
      }
    };
    let interval: number | undefined;
    const first = window.setTimeout(() => {
      void renew();
      interval = window.setInterval(() => void renew(), 20_000);
    }, firstRenewalDelay);
    const foreground = () => { if (!document.hidden) void renew(); };
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("online", foreground);
    return () => {
      active = false;
      window.clearTimeout(first);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("online", foreground);
    };
  }, [stopRequested, needsCheckIn, change, client, firstRenewalDelay, refresh, searchId]);

  useEffect(() => {
    if (expired) void refresh();
  }, [expired, refresh]);

  async function cancel(choice: "cancel" | "solo") {
    setStopRequested(true);
    setCancelling(choice);
    setError("");
    try {
      const next = await change(() => client.cancel({ searchId }));
      if (next.activity.status === "idle" || next.activity.status === "ended") {
        acknowledge(choice === "solo" ? "You’re ready to work out solo." : "Search canceled.");
      }
    } catch (failure) {
      setError(errorMessage(failure));
      await refresh();
    } finally {
      setCancelling(undefined);
    }
  }

  return (
    <main className="screen-body">
      <div className="screen-intro">
        <h1 tabIndex={-1}>Finding a companion</h1>
        <p role="status">{stale ? "Reconnecting to match updates…" : expired ? "Checking search status…"
          : needsCheckIn ? "Your gym check-in ended. Check in again or turn on audio matching to keep looking."
          : "Looking for an available companion."}</p>
      </div>
      <dl className="details">
        <div><dt><Icon as={Clock3} /> Duration</dt><dd>Up to {activity.queue.durationMinutes} min</dd></div>
        <div><dt><Icon as={Globe} /> Audio matching from anywhere</dt><dd>{activity.queue.allowRemote ? "On" : "Off"}</dd></div>
      </dl>
      <div className="stack">
        <Button busy={cancelling === "cancel"} disabled={Boolean(cancelling)} onClick={() => void cancel("cancel")}>{needsCheckIn ? "Back to workout options" : "Cancel search"}</Button>
        <Button tone="plain" busy={cancelling === "solo"} disabled={Boolean(cancelling)} onClick={() => void cancel("solo")}>Continue solo</Button>
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </main>
  );
}

export function MatchScreen({ match, clock, client, change, refresh, busy }: {
  match: Match; clock: ServerClock; client: ShowUpClient; change: StateChange; refresh: () => Promise<void>; busy: boolean;
}) {
  const [choice, setChoice] = useState<Mode | undefined>(match.yourAcceptedMode ?? match.availableModes[0]);
  const [error, setError] = useState("");
  const singleMode = match.availableModes.length === 1;
  const mode = choice && match.availableModes.includes(choice) ? choice : match.availableModes[0];
  const now = useServerNow(clock);
  const seconds = Math.max(0, Math.ceil((Date.parse(match.acceptBy) - now) / 1000));

  async function act(action: "accept" | "decline") {
    setError("");
    try {
      if (action === "decline") await change(() => client.decline(match.id));
      else if (mode && seconds) await change(() => client.accept(match.id, { mode }));
    } catch (failure) {
      setError(errorMessage(failure));
      await refresh();
    }
  }

  return (
    <main className="screen-body">
      <div className="screen-intro">
        <h1 tabIndex={-1}>{singleMode ? "Ready to work out?" : "Meet your companion"}</h1>
        <p role="status">{!seconds ? "Checking whether the match expired…" : match.yourAcceptedMode
          ? match.companionAcceptedMode && match.yourAcceptedMode !== match.companionAcceptedMode
            ? "You chose different modes. Choose the same mode to start."
            : "Waiting for your companion"
          : !mode ? "You can’t start this workout right now. For an in-person workout, both people need to be checked in."
            : singleMode ? "Confirm you’re ready. The workout starts when you both confirm." : "Choose how you’ll work out together."}</p>
        <p className="support">Respond within <span role="timer" aria-live="off">{seconds} sec</span></p>
      </div>
      <div className="match-details">
        <Identity person={match.companion} />
        <p>{match.sharedLanguage ?? `Prefers ${workoutLanguageName(match.companion.language)}`} · {match.durationMinutes} min</p>
        {match.sameGym && <p>You belong to the same gym</p>}
        {!singleMode && match.companionAcceptedMode && <p>Companion chose {match.companionAcceptedMode === "audio" ? "audio" : "in person"}.</p>}
      </div>
      <form className="stack" onSubmit={(event) => { event.preventDefault(); void act("accept"); }}>
        {singleMode && <p className="support">{mode === "audio"
          ? "Audio workout. Your microphone starts muted."
          : "Meet in person at your gym."}</p>}
        {match.availableModes.length > 1 && <fieldset className="stack">
          <legend>How to work out together</legend>
          {match.availableModes.includes("audio") && <Choice name="session-mode" value="audio" checked={mode === "audio"}
            onChange={() => setChoice("audio")} detail="Talk during the workout. Your microphone starts muted.">Audio</Choice>}
          {match.availableModes.includes("in_person") && <Choice name="session-mode" value="in_person" checked={mode === "in_person"}
            onChange={() => setChoice("in_person")} detail="Meet at your shared gym.">In person</Choice>}
        </fieldset>}
        <Button type="submit" tone="primary" busy={busy} disabled={!mode || !seconds || match.yourAcceptedMode === mode}>
          {match.yourAcceptedMode === mode && mode ? "Ready"
            : mode === "in_person" ? "I’m at our gym and ready" : "I’m ready"}
        </Button>
        <Button tone="danger" disabled={busy} onClick={() => void act("decline")}>Leave match</Button>
        {error && <ErrorText>{error}</ErrorText>}
      </form>
    </main>
  );
}

export function Completion({ result, client, clock, finish }: {
  result: EndedActivity; client: ShowUpClient; clock: ServerClock; finish: (note?: string) => void;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const now = useServerNow(clock);
  const canReview = Boolean(result.startedAt && result.feedbackUntil && Date.parse(result.feedbackUntil) > now);

  async function submit(runItBack: boolean) {
    if (!canReview) { finish(); return; }
    setError("");
    setPending(true);
    try {
      await client.feedback(result.match.id, { runItBack });
      finish("Thanks for sharing a workout.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  const title = result.reason === "completed" ? "Session complete" : result.startedAt ? "Session ended" : "Match ended";
  return <main className="screen-body">
    <div className="screen-intro">
      <h1 tabIndex={-1}>{title}</h1>
      <p>{result.startedAt ? `You shared a workout with ${result.match.companion.displayName}.`
        : result.reason === "expired" ? "The match expired before the workout began." : "You can start a new search whenever you’re ready."}</p>
    </div>
    {canReview && <p className="completion-copy">Choose Run It Back if you’d like to work out together again. You become buddies only when you both choose it.</p>}
    <div className="stack">
      {canReview && <Button tone="primary" busy={pending} onClick={() => void submit(true)}><Icon as={Repeat2} /> Run It Back</Button>}
      <Button tone={canReview ? "secondary" : "primary"} disabled={pending} onClick={() => void submit(false)}>Finish</Button>
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  </main>;
}
