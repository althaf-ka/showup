import { ClerkFailed, ClerkLoading, HandleSSOCallback, SignOutButton, useAuth, useSignIn, useUser } from "@clerk/react";
import { ArrowRight, Bell, Clock3, LogOut, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { workoutLanguages } from "@showup/shared";
import type { OnboardingInput, QueueInput } from "@showup/shared";
import { ApiError, createShowUpClient, errorMessage } from "./api";
import type { ShowUpClient } from "./api";
import welcomePhoto from "./assets/golden-gym-motion.png";
import { Buddies, Invitations } from "./buddies";
import { useServerNow } from "./clock";
import { SessionScreen } from "./session";
import { availableNow, awaitingResponse, canStartPlan, useBuddyPlans } from "./social";
import { useShowUpState } from "./state";
import { Avatar, Button, Dialog, ErrorText, Icon, Overflow, Wordmark } from "./ui";
import { Completion, MatchScreen, SearchScreen, WorkoutHome } from "./workout";

function gymLink(path: string): { code?: string; invalid: boolean } {
  if (path !== "/join" && !path.startsWith("/join/")) return { invalid: false };
  const match = /^\/join\/([^/]+)\/?$/.exec(path);
  if (match) {
    try {
      const code = decodeURIComponent(match[1]).trim();
      if (code) return { code, invalid: false };
    } catch {
      // Treat malformed encoding like any other invalid link.
    }
  }
  return { invalid: true };
}

function Shell({ children, signOutTo, avatar, invitations }: {
  children: ReactNode; signOutTo: string; avatar: ReactNode; invitations?: ReactNode;
}) {
  return (
    <div className="shell">
      <header className="masthead">
        <Wordmark />
        <div className="header-actions">
          {invitations}
          <Overflow label="Account menu" trigger={avatar} className="account-menu">
            <SignOutButton redirectUrl={signOutTo}>
              <Button tone="plain"><Icon as={LogOut} /> Sign out</Button>
            </SignOutButton>
          </Overflow>
        </div>
      </header>
      {children}
    </div>
  );
}

export function Welcome({ children }: { children: ReactNode }) {
  return (
    <div className="shell shell--welcome">
      <main className="welcome">
        <img className="welcome-photo" src={welcomePhoto} alt="" width={941} height={1672} fetchPriority="high" />
        <header className="welcome-masthead"><Wordmark /></header>
        <div className="welcome-bottom">
          <div className="welcome-copy">
            <h1>Meet. Move. Repeat.</h1>
            <p>Find company for a short walk or a little light cardio.</p>
          </div>
          <div className="welcome-action">{children}</div>
        </div>
      </main>
    </div>
  );
}

export function MissingConfiguration() {
  return (
    <Welcome>
      <Button tone="primary" disabled>Continue with Google <Icon as={ArrowRight} /></Button>
      <p className="support" role="status">Sign-in is unavailable until ShowUp is configured.</p>
    </Welcome>
  );
}

function Loading({ label = "Loading your profile" }: { label?: string }) {
  return (
    <main className="screen-body loading-screen">
      <div className="loading-spinner" aria-hidden="true" />
      <h1 tabIndex={-1} aria-live="polite">{label}</h1>
    </main>
  );
}

function Onboarding({ submitProfile, link }: {
  submitProfile: (input: OnboardingInput, signal: AbortSignal) => Promise<void>; link: ReturnType<typeof gymLink>;
}) {
  const [language, setLanguage] = useState("");
  const [adult, setAdult] = useState(false);
  const [joinGym, setJoinGym] = useState(false);
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const joinInput = useRef<HTMLInputElement>(null);
  const invalidCode = error?.code === "INVALID_GYM_CODE";

  useEffect(() => () => request.current?.abort(), []);

  async function submit(input: OnboardingInput) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      await submitProfile(input, controller.signal);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiError) {
        setError(failure);
        if (failure.code === "INVALID_GYM_CODE") {
          requestAnimationFrame(() => joinInput.current?.focus());
        }
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      request.current = undefined;
    }
  }

  return (
    <main className="screen-body">
      <div className="screen-intro"><h1 tabIndex={-1}>Set up your profile</h1></div>
      <form className="stack form-stack" onSubmit={(event) => {
        event.preventDefault();
        if (adult) void submit({ language, isAdult: true, gymCode: joinGym ? link.code : undefined });
      }}>
        <label className="field">Language preference
          <select value={language} required disabled={busy} onChange={(event) => setLanguage(event.target.value)}>
            <option value="">Choose a language</option>
            {workoutLanguages.map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="check-field">
          <input type="checkbox" checked={adult} required disabled={busy} onChange={(event) => setAdult(event.target.checked)} />
          <span>I confirm that I am 18 or older.</span>
        </label>
        <fieldset className="stack">
          <legend>Gym community <small>Optional</small></legend>
          {link.code ? <>
            <label className="check-field">
              <input ref={joinInput} type="checkbox" checked={joinGym} disabled={busy}
                aria-invalid={invalidCode || undefined} aria-describedby={invalidCode ? "gym-link-error" : undefined}
                onChange={(event) => {
                  setJoinGym(event.target.checked);
                  if (invalidCode) setError(undefined);
                }} />
              <span>Join the gym from your QR link</span>
            </label>
            {invalidCode && <ErrorText id="gym-link-error">This gym link is invalid. Uncheck the option to continue without a gym.</ErrorText>}
          </> : <p className="support">{link.invalid
            ? "This gym link is invalid. You can continue without a gym."
            : "Scan a gym’s QR code before setup to add a gym community."}</p>}
        </fieldset>
        {error && !invalidCode && <ErrorText>{error.message}</ErrorText>}
        <Button type="submit" tone="primary" busy={busy} disabled={error?.status === 401}>
          Continue <Icon as={ArrowRight} />
        </Button>
      </form>
    </main>
  );
}

type ResolvedGym = { gymId: string } | { error: string; invalid: boolean };

function SignedIn({ client, path, sessionExpired }: {
  client: ShowUpClient; path: string; sessionExpired: boolean;
}) {
  const { user } = useUser();
  const { snapshot, error, busy, refresh, retryProfile, change } = useShowUpState(client);
  const [link, setLink] = useState(() => gymLink(path));
  const [gym, setGym] = useState<ResolvedGym>();
  const [attempt, setAttempt] = useState(0);
  const [gymError, setGymError] = useState("");
  const [tab, setTab] = useState<"workout" | "buddies">("workout");
  const [note, setNote] = useState("");
  const [invitesOpen, setInvitesOpen] = useState(false);
  const [queue, setQueue] = useState<QueueInput>({ durationMinutes: 15, allowRemote: false });
  const state = snapshot?.state;
  const activity = state?.activity;
  const profile = state?.profile;
  const avatar = {
    displayName: user?.fullName?.trim() || profile?.displayName || "ShowUp member",
    imageUrl: user?.hasImage ? user.imageUrl : null,
  };
  const feedbackKey = profile ? `showup:finished:${profile.id}` : undefined;
  const [finishedId, setFinishedId] = useState<string>();
  const acknowledged = finishedId ?? (feedbackKey ? readAcknowledgment(feedbackKey) : undefined);
  const validGym = gym && "gymId" in gym ? gym : undefined;
  const gymCode = link.code;
  const canResolveGym = Boolean(state);

  useEffect(() => {
    if (!gymCode || !canResolveGym) return;
    const controller = new AbortController();
    void client.resolveGym({ gymCode }, controller.signal).then(
      (result) => { if (!controller.signal.aborted) setGym(result); },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        setGym({ error: errorMessage(failure), invalid: failure instanceof ApiError && failure.code === "INVALID_GYM_CODE" });
      },
    );
    return () => controller.abort();
  }, [attempt, canResolveGym, client, gymCode]);

  function closeGym() {
    window.history.replaceState(null, "", "/");
    setLink({ invalid: false });
    setGym(undefined);
    setGymError("");
  }

  useEffect(() => {
    if (validGym && validGym.gymId === profile?.gymId) closeGym();
  }, [profile?.gymId, validGym]);

  const live = activity?.status === "searching" || activity?.status === "matched" || activity?.status === "active";
  const completion = activity?.status === "ended" && acknowledged !== activity.match.id ? activity : undefined;
  const plans = useBuddyPlans(client, Boolean(profile) && !sessionExpired, refresh);
  const now = useServerNow(snapshot?.clock, 1_000);
  const availability = state?.buddyAvailability;
  const available = Boolean(availability && availableNow(availability, now));
  const availabilityExpired = Boolean(availability?.available && !available);
  const profileId = profile?.id;
  const incoming = plans.data?.invites.filter((invite) =>
    invite.proposedBy !== profileId && awaitingResponse(invite, now)).length ?? 0;
  const expectingWorkout = !live && plans.data?.invites.some((invite) =>
    canStartPlan(invite, now) || (invite.kind === "immediate" &&
      (invite.proposedBy === profileId && awaitingResponse(invite, now) ||
        invite.status === "accepted" && now < Date.parse(invite.expiresAt))));

  useEffect(() => {
    if (!expectingWorkout || sessionExpired) return;
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 2_000);
    return () => window.clearInterval(timer);
  }, [expectingWorkout, refresh, sessionExpired]);

  const reloadPlans = plans.load;
  useEffect(() => {
    if (availabilityExpired) void refresh();
    if (availabilityExpired || activity?.status === "ended") void reloadPlans();
  }, [activity?.status, availabilityExpired, refresh, reloadPlans]);

  async function setAvailability(available: boolean) {
    await plans.update(() => change(() => client.setBuddyAvailability({ available })));
  }

  const inviteActions = profileId && !sessionExpired ? {
    client, plans, profileId, now, free: !live, available, change, setAvailability, busy,
  } : undefined;
  const invitationLabel = `${incoming} new workout ${incoming === 1 ? "invitation" : "invitations"}`;
  const invitationButton = inviteActions && <>
    <span className="sr-only" role="status">{incoming > 0 ? invitationLabel : ""}</span>
    {incoming > 0 && <Button tone="plain" className="invite-trigger" aria-label={invitationLabel} aria-haspopup="dialog"
      onClick={() => setInvitesOpen(true)}><Icon as={Bell} /><span>{incoming}</span></Button>}
  </>;
  const invitationDialog = inviteActions && invitesOpen && <Dialog title="Incoming invitations" close={() => setInvitesOpen(false)}>
    <Invitations {...inviteActions} incomingOnly onReady={() => setInvitesOpen(false)} />
  </Dialog>;

  const needsGymConfirmation = Boolean(profile && validGym && validGym.gymId !== profile.gymId);
  const screen = sessionExpired ? "auth-error" : !state ? error ? "state-error" : "loading"
    : live ? activity.status
    : gymCode && !gym ? "gym-loading"
    : link.invalid || (gym && "error" in gym) ? "gym-error"
    : state.onboardingRequired ? "onboarding"
    : needsGymConfirmation ? "gym-confirm"
    : completion ? "completion"
    : tab;

  useEffect(() => {
    if (screen === "matched" || screen === "active") setInvitesOpen(false);
    document.title = screen === "active" ? "Workout · ShowUp" : screen === "buddies" ? "Buddies · ShowUp" : "ShowUp";
    window.scrollTo(0, 0);
    document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  }, [screen]);

  function rememberCompletion(id: string) {
    setFinishedId(id);
    // Store only that this screen was dismissed. The feedback choice is sent only to the Worker.
    if (feedbackKey) {
      try { sessionStorage.setItem(feedbackKey, id); } catch { /* in-memory fallback */ }
    }
  }

  function goToWorkout(message = "") {
    setNote(message);
    setTab("workout");
  }

  async function onboard(input: OnboardingInput, signal: AbortSignal) {
    const result = await change(() => client.onboard(input, signal));
    if (!result.onboardingRequired) closeGym();
  }

  if (screen === "active" && snapshot && state && !state.onboardingRequired && activity?.status === "active") {
    const session = activity.session;
    const buddy = plans.data?.buddies.find(({ companion }) => companion.id === session.companion.id);
    return <div className="shell"><SessionScreen key={session.id} session={session} profile={{ ...state.profile, imageUrl: avatar.imageUrl }}
      companionImageUrl={buddy?.companion.imageUrl} client={client} clock={snapshot.clock} stale={Boolean(error)} refresh={refresh} invitations={invitationButton}
      end={async () => {
        try { await change(() => client.end(session.id)); }
        catch (failure) { await refresh(); throw failure; }
      }} />{invitationDialog}</div>;
  }

  return <Shell invitations={invitationButton} signOutTo={gymCode || link.invalid ? path : "/"}
    avatar={<Avatar person={avatar} className="account-avatar" />}>
    {screen === "auth-error" && <main className="screen-body">
      <div className="screen-intro"><h1 tabIndex={-1}>Sign in again</h1><p>Your ShowUp session expired.</p></div>
      <SignOutButton redirectUrl={gymCode || link.invalid ? path : "/"}>
        <Button tone="primary">Return to sign-in</Button>
      </SignOutButton>
    </main>}
    {screen === "state-error" && <main className="screen-body">
      <div className="screen-intro"><h1 tabIndex={-1}>Couldn’t load your profile</h1><ErrorText>{error}</ErrorText></div>
      <Button tone="primary" onClick={() => void retryProfile()}>Try again</Button>
    </main>}
    {screen === "loading" && <Loading />}
    {screen === "gym-loading" && <main className="screen-body" aria-busy="true">
      <h1 tabIndex={-1}>Checking gym link</h1><p role="status">Finding your gym community…</p>
    </main>}
    {screen === "gym-error" && <main className="screen-body">
      <div className="screen-intro"><h1 tabIndex={-1}>Gym link unavailable</h1>
        <p>{gym && "error" in gym && !gym.invalid ? gym.error : "Scan the QR at your gym again, or continue without using this link."}</p>
      </div>
      {gym && "error" in gym && !gym.invalid && <Button onClick={() => { setGym(undefined); setAttempt(attempt + 1); }}>Try again</Button>}
      <Button tone="primary" onClick={closeGym}>{profile ? "Back to workouts" : "Continue without a gym"}</Button>
    </main>}
    {screen === "onboarding" && <Onboarding submitProfile={onboard} link={link} />}
    {screen === "gym-confirm" && profile && gymCode && validGym && <main className="screen-body">
      <div className="screen-intro"><h1 tabIndex={-1}>{profile.gymId ? "Switch gym" : "Join gym"}</h1>
        <p>{profile.gymId ? "Changing your gym ends any visit at your current gym." : "Confirm that you want to join the gym from this QR link."}</p>
      </div>
      <div className="stack">
        <Button tone="primary" busy={busy} onClick={async () => {
          setGymError("");
          try {
            await change(() => client.joinGym({ gymCode, switchFromGymId: profile.gymId ?? undefined }));
            closeGym();
          } catch (failure) {
            setGymError(errorMessage(failure));
            await refresh();
          }
        }}>{profile.gymId ? "Switch gym" : "Join gym"}</Button>
        <Button tone="plain" disabled={busy} onClick={closeGym}>Cancel</Button>
        {gymError && <ErrorText>{gymError}</ErrorText>}
      </div>
    </main>}
    {snapshot && state && !state.onboardingRequired && <>
      {error && screen !== "auth-error" && <div className="stack recovery">
        <ErrorText>{error}</ErrorText><Button onClick={() => void refresh()}>Refresh</Button>
      </div>}
      {screen === "searching" && activity?.status === "searching" && <SearchScreen key={activity.searchId}
        activity={activity} visit={state.gymVisit} client={client} clock={snapshot.clock} change={change} refresh={refresh}
        stale={Boolean(error)} acknowledge={goToWorkout} />}
      {screen === "matched" && activity?.status === "matched" && <MatchScreen key={activity.match.id}
        match={activity.match} client={client} clock={snapshot.clock} change={change} refresh={refresh} busy={busy} />}
      {screen === "completion" && completion && <Completion key={completion.match.id} result={completion}
        clock={snapshot.clock} client={client} finish={(message) => {
          void reloadPlans(true);
          rememberCompletion(completion.match.id);
          goToWorkout(message);
        }} />}
      {screen === "workout" && <WorkoutHome client={client} state={state} clock={snapshot.clock}
        busy={busy} change={change} refresh={refresh} note={note} queue={queue} setQueue={setQueue} />}
      {screen === "buddies" && inviteActions && <Buddies {...inviteActions} hasGym={Boolean(profile?.gymId)}
        hasNewInvites={incoming > 0} find={() => goToWorkout()} refreshState={refresh} />}
      {(screen === "workout" || screen === "buddies") && <nav className="idle-nav" aria-label="Main navigation">
        <button type="button" aria-current={tab === "workout" ? "page" : undefined} onClick={() => goToWorkout()}>
          <Icon as={Clock3} /> Work out
        </button>
        <button type="button" aria-current={tab === "buddies" ? "page" : undefined}
          aria-label={incoming > 0 ? `Buddies, ${incoming} new ${incoming === 1 ? "invitation" : "invitations"}` : undefined}
          onClick={() => {
            if (tab === "buddies" && incoming > 0) setInvitesOpen(true);
            else setTab("buddies");
          }}>
          <Icon as={Users} /> Buddies
          {incoming > 0 && <span className="nav-invite-count" aria-hidden="true">{incoming}</span>}
        </button>
      </nav>}
    </>}
    {invitationDialog}
  </Shell>;
}

function readAcknowledgment(key: string) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function Account({ path, getToken }: { path: string; getToken: ReturnType<typeof useAuth>["getToken"] }) {
  const [sessionExpired, setSessionExpired] = useState(false);
  const client = useMemo(() => createShowUpClient(getToken, () => setSessionExpired(true)), [getToken]);
  return <SignedIn client={client} path={path} sessionExpired={sessionExpired} />;
}

const oauthCallbackPath = "/sso-callback";

function signInPath(pathname: string) {
  const entry = gymLink(pathname);
  if (entry.invalid) return "/join";
  return entry.code ? `/join/${encodeURIComponent(entry.code)}` : "/";
}

export function App() {
  const { isLoaded, isSignedIn, sessionId, getToken } = useAuth();
  const { signIn } = useSignIn();
  const [returnTo] = useState(() => {
    const { pathname, search } = window.location;
    if (pathname !== oauthCallbackPath) return signInPath(pathname);
    return signInPath(new URLSearchParams(search).get("returnTo") ?? "/");
  });
  const [finishing, setFinishing] = useState(() => window.location.pathname === oauthCallbackPath);
  const [redirecting, setRedirecting] = useState(false);
  const [signInIssue, setSignInIssue] = useState("");

  useEffect(() => {
    const restoreButton = (event: PageTransitionEvent) => {
      if (event.persisted) setRedirecting(false);
    };
    window.addEventListener("pageshow", restoreButton);
    return () => window.removeEventListener("pageshow", restoreButton);
  }, []);

  function returnToWelcome(message = "") {
    window.history.replaceState(null, "", returnTo);
    setFinishing(false);
    setSignInIssue(message);
  }

  async function continueWithGoogle() {
    if (!isLoaded || redirecting) return;
    setSignInIssue("");
    setRedirecting(true);
    const callback = new URL(oauthCallbackPath, window.location.origin);
    if (returnTo !== "/") callback.searchParams.set("returnTo", returnTo);
    try {
      const { error } = await signIn.sso({
        strategy: "oauth_google",
        redirectCallbackUrl: callback.href,
        redirectUrl: new URL(returnTo, window.location.origin).href,
      });
      if (!error) return;
    } catch {
      // Keep ShowUp's sign-in screen available if OAuth fails to start.
    }
    setRedirecting(false);
    setSignInIssue("Couldn’t start Google sign-in. Try again.");
  }

  if (!isLoaded) {
    return <div className="shell">
      <header className="masthead"><Wordmark /></header>
      <ClerkLoading><Loading label={finishing ? "Finishing Google sign-in" : "Checking your sign-in"} /></ClerkLoading>
      <ClerkFailed>
        <main className="screen-body">
          <div className="screen-intro"><h1>Sign-in unavailable</h1>
            <p>Couldn’t load Google sign-in. Check your connection and try again.</p></div>
          <Button tone="primary" onClick={() => window.location.reload()}>Try again</Button>
        </main>
      </ClerkFailed>
    </div>;
  }

  if (!finishing && isSignedIn) {
    return <Account key={sessionId} getToken={getToken} path={returnTo} />;
  }

  return <Welcome>
    {finishing ? <>
      <p className="support" role="status">Finishing Google sign-in…</p>
      <HandleSSOCallback
        navigateToApp={({ session, decorateUrl }) => {
          if (session?.currentTask) {
            returnToWelcome("Your Google account needs another sign-in step. Try again or contact support.");
            return;
          }
          const destination = decorateUrl(returnTo);
          if (destination === returnTo) {
            window.history.replaceState(null, "", returnTo);
            setFinishing(false);
          } else {
            window.location.replace(destination);
          }
        }}
        navigateToSignIn={() => returnToWelcome("Google sign-in couldn’t finish. Try again.")}
        navigateToSignUp={() => returnToWelcome("Google sign-up couldn’t finish. Try again or contact support.")}
      />
      <Button tone="plain" onClick={() => returnToWelcome()}>Back to sign-in</Button>
    </> : <Button tone="primary" busy={redirecting} onClick={() => void continueWithGoogle()}>
      {redirecting ? "Opening Google…" : "Continue with Google"} <Icon as={ArrowRight} />
    </Button>}
    {signInIssue && <ErrorText>{signInIssue}</ErrorText>}
  </Welcome>;
}
