import { ArrowRight, Clock3, Globe, Headphones, MapPin, Repeat2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import welcomePhoto from "./assets/golden-gym-motion.png";
import { Buddies } from "./buddies";
import { getGym, getGymEntry, GymConfirmation, GymVisitPanel, readMockGymState, SampleGymLinks, writeMockGymState } from "./gym";
import type { Gym, GymVisit } from "./gym";
import { createPlan, firstMatch, mockRequest, previewScenario, refreshActivity } from "./mock";
import type { Activity, Duration, Mode, Person, Plan, Profile } from "./mock";
import { SessionScreen } from "./session";
import { Button, Choice, DurationPicker, ErrorText, Icon, Identity, MockLabel, Wordmark } from "./ui";

type Entry = "welcome" | "loading" | "entry-error" | "onboarding" | "app";

const screenTitle = {
  welcome: "ShowUp", loading: "Loading", "entry-error": "Connection lost", onboarding: "Set up your profile",
  idle: "Work out", buddies: "Buddies", searching: "Finding a companion", matched: "Meet your companion",
  active: "Session", ended: "Session ended", "gym-confirm": "Gym community", "bad-qr": "Gym link unavailable",
};

function Onboarding({ gym, openGym, submit, busy, error }: {
  gym?: Gym; openGym: (gym: Gym) => void; submit: (profile: Profile) => void; busy: boolean; error: string;
}) {
  const [language, setLanguage] = useState("");
  const [adult, setAdult] = useState(false);
  const [selectedGym, setSelectedGym] = useState<Gym["id"]>();

  return (
    <main className="screen-body">
      <div className="screen-intro"><h1 tabIndex={-1}>Set up your profile</h1><p>Choose how you’d like to connect for a workout.</p></div>
      <form className="stack form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit({ language, gymId: gym?.id === selectedGym ? selectedGym : undefined });
      }}>
        <label className="field">Language preference
          <select value={language} required onChange={(event) => setLanguage(event.target.value)}>
            <option value="">Choose a language</option>
            {["English", "Hindi", "Malayalam", "Spanish", "French"].map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="check-field"><input type="checkbox" checked={adult} required
          onChange={(event) => setAdult(event.target.checked)} /><span>I confirm that I am 18 or older.</span></label>
        <fieldset className="stack">
          <legend>Gym community <small>Optional</small></legend>
          {gym ? <>
            <label className="check-field">
              <input type="checkbox" checked={selectedGym === gym.id}
                onChange={(event) => setSelectedGym(event.target.checked ? gym.id : undefined)} />
              <span>Join {gym.name}</span>
            </label>
            <p className="support">You can check in separately after setup.</p>
          </> : <>
            <p className="support">Scan your gym’s QR to add a gym community, or continue without one.</p>
            {!busy && <SampleGymLinks open={openGym} />}
          </>}
        </fieldset>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" tone="primary" busy={busy}>Continue <Icon as={ArrowRight} /></Button>
      </form>
    </main>
  );
}

export function App() {
  const [savedGymState] = useState(readMockGymState);
  const [entry, setEntry] = useState<Entry>(savedGymState.profile ? "app" : "welcome");
  const [gymEntry, setGymEntry] = useState(() => getGymEntry(window.location.pathname));
  const [visit, setVisit] = useState<GymVisit | undefined>(savedGymState.visit);
  const [activity, setActivity] = useState<Activity>({ kind: "idle" });
  const [tab, setTab] = useState<"idle" | "buddies">("idle");
  const [profile, setProfile] = useState<Profile | undefined>(savedGymState.profile);
  const [duration, setDuration] = useState<Duration>(15);
  const [allowRemote, setAllowRemote] = useState(false);
  const [mode, setMode] = useState<Mode>("audio");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cancelAction, setCancelAction] = useState<"cancel" | "solo">();
  const [buddy, setBuddy] = useState<Person>();
  const [blocked, setBlocked] = useState<string[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [searchStale, setSearchStale] = useState(false);
  const gym = getGym(profile?.gymId);
  const screen = (entry === "app" || entry === "onboarding") && gymEntry === "invalid" ? "bad-qr"
    : entry === "app" && gymEntry && gymEntry !== "invalid" && gymEntry.id !== profile?.gymId ? "gym-confirm"
    : entry === "app" && activity.kind === "idle" ? tab
    : entry === "app" ? activity.kind : entry;

  useEffect(() => {
    writeMockGymState(profile, visit);
  }, [profile, visit]);

  useEffect(() => {
    const syncPath = () => setGymEntry(getGymEntry(window.location.pathname));
    window.addEventListener("popstate", syncPath);
    return () => window.removeEventListener("popstate", syncPath);
  }, []);

  useEffect(() => {
    if (entry === "app" && gymEntry && gymEntry !== "invalid" && gymEntry.id === profile?.gymId) {
      window.history.replaceState(null, "", `/${window.location.search}`);
      setGymEntry(undefined);
    }
  }, [entry, gymEntry, profile?.gymId]);

  useEffect(() => {
    const heading = document.querySelector<HTMLElement>("main h1");
    document.title = screen === "welcome" ? "ShowUp" : `${screenTitle[screen]} · ShowUp`;
    document.documentElement.scrollTop = 0;
    if (screen !== "welcome") heading?.focus({ preventScroll: true });
  }, [screen]);

  useEffect(() => {
    if (screen !== "searching" && screen !== "matched") return;
    function poll() {
      setSearchStale(!navigator.onLine);
      if (navigator.onLine) setActivity((current) => refreshActivity(current, Date.now()));
    }
    const timer = window.setInterval(poll, 300);
    document.addEventListener("visibilitychange", poll);
    window.addEventListener("online", poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      window.removeEventListener("online", poll);
    };
  }, [screen]);

  async function act(operation: () => void, onError?: () => void) {
    setBusy(true);
    setError("");
    try {
      await mockRequest(operation);
    } catch (failure) {
      setError((failure as Error).message);
      onError?.();
    } finally {
      setBusy(false);
    }
  }

  function signIn() {
    setEntry("loading");
    void act(() => setEntry("onboarding"), () => setEntry("entry-error"));
  }

  function openGym(nextGym: Gym) {
    setError("");
    window.history.pushState(null, "", nextGym.path + window.location.search);
    setGymEntry(nextGym);
  }

  function closeGym() {
    setError("");
    window.history.replaceState(null, "", `/${window.location.search}`);
    setGymEntry(undefined);
  }

  function goTo(nextTab: "idle" | "buddies", acknowledgment = "") {
    setError("");
    setNote(acknowledgment);
    setActivity({ kind: "idle" });
    setTab(nextTab);
  }

  function start() {
    if (!profile) return;
    const queue = { durationMinutes: duration, allowRemote };
    const candidate = firstMatch(profile, queue);
    const person = candidate && !blocked.includes(candidate.name) ? candidate : undefined;
    setNote("");
    setMode("audio");
    setSearchStale(false);
    void act(() => setActivity({ kind: "searching", queue, person, matchAt: Date.now() + 2800 }));
  }

  function cancelSearch(action: "cancel" | "solo") {
    setCancelAction(action);
    void act(() => {
      setActivity((current) => {
        const latest = refreshActivity(current, Date.now());
        return latest.kind === "searching" ? { kind: "idle" } : latest;
      });
      setNote(action === "solo" ? "You’re ready to work out solo." : "Search canceled.");
    }).finally(() => setCancelAction(undefined));
  }

  function acceptMatch() {
    void act(() => setActivity((current) => current.kind === "matched" ? {
      ...current, mode, responseAt: Date.now() + 1400,
      peerMode: current.peerMode ?? (previewScenario === "mode-mismatch" && current.person.sameGym
        ? mode === "audio" ? "in_person" : "audio" : undefined),
    } : current));
  }

  function leaveMatch() {
    void act(() => {
      setActivity((current) => current.kind === "active"
        ? { ...current, kind: "ended", scheduled: false }
        : { kind: "idle" });
      setNote("You left the match.");
    });
  }

  function removeBuddy() {
    setBuddy(undefined);
    setPlans([]);
    requestAnimationFrame(() => document.querySelector<HTMLElement>("main h1")?.focus());
  }

  function block(person: Person) {
    setBlocked((current) => [...current, person.name]);
    if (buddy?.name === person.name) removeBuddy();
    if (activity.kind === "active") setActivity({ ...activity, kind: "ended", scheduled: false });
  }

  function finish(runItBack: boolean) {
    if (activity.kind !== "ended") return;
    const { person } = activity;
    void act(() => {
      // The sample gym companion also chooses Run It Back. The remote match demonstrates unilateral feedback.
      if (runItBack && person.sameGym && !blocked.includes(person.name) && buddy?.name !== person.name) {
        setBuddy(person);
        setPlans([createPlan(new Date(Date.now() + 86_400_000).toISOString(), 15, "audio", "received")]);
      }
      goTo("idle", "Thanks for sharing a workout.");
    });
  }

  if (activity.kind === "active") return <div className="shell"><SessionScreen session={activity} end={setActivity} block={() => block(activity.person)} /></div>;

  const idle = screen === "idle" || screen === "buddies";
  return (
    <div className={`shell ${screen === "welcome" ? "shell--welcome" : ""}`}>
      {screen !== "welcome" && <header className="masthead"><Wordmark /><MockLabel /></header>}
      {screen === "welcome" && (
        <main className="welcome">
          <img className="welcome-photo" src={welcomePhoto} alt="" width={941} height={1672} fetchPriority="high" />
          <header className="welcome-masthead"><Wordmark /><MockLabel /></header>
          <div className="welcome-bottom">
            <div className="welcome-copy">
              <h1>Meet. Move. Repeat.</h1>
              <p>Find company for a short walk or a little light cardio.</p>
            </div>
            <div className="welcome-action">
              <Button tone="primary" onClick={signIn}>Continue with Google <Icon as={ArrowRight} /></Button>
              <p className="support">This preview uses a sample account.</p>
            </div>
          </div>
        </main>
      )}
      {screen === "loading" && <main className="screen-body" aria-busy="true">
        <h1 tabIndex={-1}>Loading your profile</h1>
        <p role="status">Checking your account…</p>
        <div className="placeholder" aria-hidden="true"><div /><div /><div /></div>
      </main>}
      {screen === "entry-error" && <main className="screen-body">
        <h1 tabIndex={-1}>Couldn’t load your profile</h1><ErrorText>{error}</ErrorText>
        <Button tone="primary" onClick={signIn}>Try again</Button>
        <Button tone="plain" onClick={() => { setError(""); setEntry("welcome"); }}>Back to sign-in</Button>
      </main>}
      {screen === "bad-qr" && <main className="screen-body">
        <div className="screen-intro">
          <h1 tabIndex={-1}>Gym link unavailable</h1>
          <p>Scan the QR at your gym again, or continue without using this link.</p>
        </div>
        <Button tone="primary" onClick={closeGym}>{profile ? "Back to work out" : "Continue without a gym"}</Button>
      </main>}
      {screen === "gym-confirm" && gymEntry && gymEntry !== "invalid" && <GymConfirmation
        gym={gymEntry} currentGym={gym} busy={busy} error={error} cancel={closeGym} confirm={() => void act(() => {
          if (!profile) return;
          setProfile({ ...profile, gymId: gymEntry.id });
          setVisit(undefined);
          closeGym();
        })} />}
      {screen === "onboarding" && <Onboarding gym={gymEntry === "invalid" ? undefined : gymEntry} openGym={openGym}
        busy={busy} error={error} submit={(nextProfile) => {
          void act(() => { setProfile(nextProfile); setEntry("app"); closeGym(); });
        }} />}
      {screen === "idle" && (
        <main className="screen-body setup">
          <div className="screen-intro">
            <h1 tabIndex={-1}>Work out together</h1>
            <p>Set the time and find someone to move with.</p>
          </div>
          <form className="stack form-stack" onSubmit={(event) => { event.preventDefault(); start(); }}>
            <DurationPicker value={duration} onChange={setDuration} />
            <div className="remote-setting">
              <label className="check-field">
                <input type="checkbox" checked={allowRemote} onChange={(event) => setAllowRemote(event.target.checked)} aria-describedby="remote-help" />
                <span>Allow remote matches</span>
              </label>
              <p className="support" id="remote-help">We match by language and duration, with your gym community first. Remote matches happen only when you both opt in.</p>
            </div>
            <Button tone="primary" type="submit" busy={busy}>Find a companion <Icon as={ArrowRight} /></Button>
            <ErrorText>{error}</ErrorText>
          </form>
          <p className="notice" role="status">{note}</p>
          <GymVisitPanel key={gym?.id} gym={gym} visit={visit} setVisit={setVisit} open={openGym} />
        </main>
      )}
      {screen === "buddies" && <Buddies buddy={buddy} plans={plans}
        send={(plan) => setPlans((current) => [plan, ...current])}
        respond={(id, status) => setPlans((current) => current.map((plan) => plan.id === id ? { ...plan, status } : plan))}
        remove={removeBuddy} block={() => { if (buddy) block(buddy); }} find={() => goTo("idle")} />}
      {screen === "searching" && activity.kind === "searching" && (
        <main className="screen-body">
          <div className="screen-intro">
            <h1 tabIndex={-1}>Finding a companion</h1>
            <p role="status">{searchStale ? "Reconnecting to match updates…" : "Looking for someone who shares your language and workout duration."}</p>
          </div>
          <dl className="details">
            <div><dt><Icon as={Clock3} /> Duration</dt><dd>{activity.queue.durationMinutes} min</dd></div>
            <div><dt><Icon as={Globe} /> Remote matches</dt><dd>{activity.queue.allowRemote ? "On" : "Off"}</dd></div>
          </dl>
          <div className="stack">
            <Button busy={cancelAction === "cancel"} disabled={busy} onClick={() => cancelSearch("cancel")}>Cancel search</Button>
            <Button tone="plain" busy={cancelAction === "solo"} disabled={busy} onClick={() => cancelSearch("solo")}>Continue solo</Button>
            <ErrorText>{error}</ErrorText>
          </div>
        </main>
      )}
      {screen === "matched" && activity.kind === "matched" && (
        <main className="screen-body">
          <div className="screen-intro">
            <h1 tabIndex={-1}>Meet your companion</h1>
            <p role="status">{searchStale ? "Reconnecting to match updates…"
              : activity.peerMode && activity.peerMode !== activity.mode ? "You chose different modes. You both need to agree."
              : activity.mode ? "Waiting for your companion" : "Choose how you’ll work out together."}</p>
          </div>
          <div className="match-details">
            <Identity person={activity.person} />
            <p>{profile?.language} · {activity.duration} min</p>
            {activity.person.sameGym && <p>Shared gym community</p>}
          </div>
          <form className="stack" onSubmit={(event) => { event.preventDefault(); acceptMatch(); }}>
            <fieldset className="stack">
              <legend>Session mode</legend>
              <Choice name="session-mode" value="audio" checked={mode === "audio"} onChange={() => setMode("audio")}
                detail="Talk during the workout. Your microphone starts muted.">Audio</Choice>
              {activity.person.sameGym && <Choice name="session-mode" value="in_person" checked={mode === "in_person"}
                onChange={() => setMode("in_person")} detail="Meet in person if you’re both at your shared gym.">In person</Choice>}
            </fieldset>
            <Button type="submit" tone="primary" busy={busy} disabled={activity.mode === mode && (!activity.peerMode || activity.peerMode === mode)}>
              <Icon as={mode === "audio" ? Headphones : MapPin} /> {mode === "audio" ? "Accept audio" : "I’m at our gym · Accept"}
            </Button>
            <Button tone="danger" disabled={busy} onClick={leaveMatch}>Leave match</Button>
            <ErrorText>{error}</ErrorText>
          </form>
        </main>
      )}
      {screen === "ended" && activity.kind === "ended" && (
        <main className="screen-body">
          <div className="screen-intro">
            <h1 tabIndex={-1}>{activity.scheduled ? "Session complete" : "Session ended"}</h1>
            <p>You shared a workout with {activity.person.name}.</p>
          </div>
          {blocked.includes(activity.person.name) ? <Button tone="primary" onClick={() => goTo("idle")}>Finish</Button> : <>
            <p className="completion-copy">Choose Run It Back if you’d like to work out together again. You become buddies only when you both choose it.</p>
            <div className="stack">
              <Button tone="primary" busy={busy} onClick={() => finish(true)}><Icon as={Repeat2} /> Run It Back</Button>
              <Button disabled={busy} onClick={() => finish(false)}>Finish</Button>
              <ErrorText>{error}</ErrorText>
            </div>
          </>}
        </main>
      )}
      {idle && <nav className="idle-nav" aria-label="Main navigation">
        <button type="button" disabled={busy} aria-current={tab === "idle" ? "page" : undefined} onClick={() => goTo("idle")}><Icon as={Clock3} /> Work out</button>
        <button type="button" disabled={busy} aria-current={tab === "buddies" ? "page" : undefined} onClick={() => goTo("buddies")}><Icon as={Users} /> Buddies</button>
      </nav>}
    </div>
  );
}
