import { CalendarPlus, Ellipsis, Users, Zap } from "lucide-react";
import { useState } from "react";
import type { Buddy, Invitation, InviteInput, QueueInput } from "@showup/shared";
import { ApiError, errorMessage } from "./api";
import type { ShowUpClient } from "./api";
import { Safety } from "./safety";
import { availableNow, awaitingResponse, canStartPlan } from "./social";
import type { BuddyPlans } from "./social";
import type { StateChange } from "./state";
import { Button, Choice, Dialog, DurationPicker, ErrorText, Icon, Identity, Overflow } from "./ui";

const modeLabel = { audio: "Audio", in_person: "In person" } as const;
const localDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const localTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function Proposal({ buddy, immediate, hasGym, close, send }: {
  buddy: Buddy; immediate: boolean; hasGym: boolean; close: () => void; send: (plan: InviteInput) => Promise<void>;
}) {
  const [when, setWhen] = useState("");
  const [duration, setDuration] = useState<QueueInput["durationMinutes"]>(15);
  const [mode, setMode] = useState<Invitation["mode"]>("audio");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <Dialog title={immediate ? "Let’s go now" : "Plan next workout"} close={() => { if (!busy) close(); }}>
      <form className="stack" onSubmit={async (event) => {
        event.preventDefault();
        const start = new Date(when);
        if (!immediate && !(start.getTime() > Date.now())) {
          setError("Choose a date and time in the future.");
          event.currentTarget.querySelector<HTMLInputElement>('[name="startsAt"]')?.focus();
          return;
        }
        setBusy(true);
        setError("");
        try {
          const options = { buddyId: buddy.id, durationMinutes: duration, mode };
          await send(immediate ? { ...options, immediate: true } : { ...options, startsAt: start.toISOString() });
          close();
        } catch (failure) {
          setError(failure instanceof ApiError && failure.status === 409
            ? immediate ? "This buddy can’t join right now. Check your invitations or plan a workout for later."
              : "This plan couldn’t be sent. If you chose in person, make sure you both belong to the same gym."
            : errorMessage(failure));
        } finally {
          setBusy(false);
        }
      }}>
        <p>{immediate ? `Invite ${buddy.companion.displayName} to an audio workout now.`
          : `Choose a time that works for you and ${buddy.companion.displayName}.`}</p>
        {!immediate && <label className="field">Date and time
          <input name="startsAt" type="datetime-local" value={when} required
            aria-describedby="invite-timezone invite-error" onChange={(event) => setWhen(event.target.value)} />
          <small id="invite-timezone">Enter the time as it appears on your device.</small>
        </label>}
        <DurationPicker value={duration} onChange={setDuration} />
        {!immediate && hasGym && <fieldset className="stack">
          <legend>How to work out together</legend>
          <Choice name="invite-mode" value="audio" checked={mode === "audio"} onChange={() => setMode("audio")}>Audio</Choice>
          <Choice name="invite-mode" value="in_person" checked={mode === "in_person"}
            onChange={() => setMode("in_person")}>In person at your shared gym</Choice>
        </fieldset>}
        <ErrorText id="invite-error">{error}</ErrorText>
        <Button type="submit" busy={busy} tone="primary">{immediate ? "Send invite" : "Send plan"}</Button>
        <Button disabled={busy} tone="plain" onClick={close}>Cancel</Button>
      </form>
    </Dialog>
  );
}

type InvitationActions = {
  client: ShowUpClient; plans: BuddyPlans; profileId: string; now: number; free: boolean; available: boolean;
  change: StateChange; setAvailability: (available: boolean) => Promise<void>; busy: boolean;
};

export function Invitations({ client, plans, profileId, now, free, available, change, setAvailability, busy,
  incomingOnly = false, onReady }: InvitationActions & { incomingOnly?: boolean; onReady?: () => void }) {
  const [pending, setPending] = useState("");
  const [error, setError] = useState<{ id: string; message: string }>();
  const invites = plans.data?.invites.filter((invite) => !incomingOnly ||
    (invite.proposedBy !== profileId && awaitingResponse(invite, now)));

  async function act(invite: Invitation, operation: () => Promise<unknown>, refreshActivity = false) {
    setPending(invite.id);
    setError(undefined);
    try {
      await plans.update(operation, refreshActivity);
    } catch (failure) {
      setError({ id: invite.id, message: failure instanceof ApiError && failure.status === 409
        ? "This invitation or workout is no longer available. Check the updated details and try again."
        : errorMessage(failure) });
    } finally {
      setPending("");
    }
  }

  return <section className="stack invitations" aria-label="Workout invitations">
    {!incomingOnly && <h2>Invitations</h2>}
    {invites?.length === 0 && <p>{incomingOnly ? "No new invitations." : "No workout invitations yet."}</p>}
    {invites && invites.length > 0 && <ul className="plan-list">
      {invites.map((invite) => {
        const buddy = plans.data?.buddies.find((person) => person.id === invite.buddyId);
        const sent = invite.proposedBy === profileId;
        const immediate = invite.kind === "immediate";
        const waiting = awaitingResponse(invite, now);
        const canRespond = !sent && waiting;
        const canCancel = sent && (waiting || (!immediate && invite.status === "accepted" && now < Date.parse(invite.startsAt)));
        const canStart = free && canStartPlan(invite, now);
        const expired = invite.status === "pending" && !waiting;
        const status = expired ? "Expired" : waiting ? sent ? "Waiting for reply" : "New invite"
          : invite.status[0].toUpperCase() + invite.status.slice(1);
        const disabled = Boolean(pending) || busy;
        return <li key={invite.id} className="plan">
          <div><strong>{buddy?.companion.displayName ?? "Workout buddy"}</strong><p>{sent ? "Sent" : "Received"} · {status}</p></div>
          <div>
            {immediate ? <span>Workout now</span> : <time dateTime={invite.startsAt}>{localDate.format(Date.parse(invite.startsAt))}</time>}
            <p>{invite.durationMinutes} min · {modeLabel[invite.mode]}</p>
          </div>
          {immediate && waiting && <p>Reply by <time dateTime={invite.expiresAt}>{localTime.format(Date.parse(invite.expiresAt))}</time></p>}
          {canRespond && immediate && !free && <p>Finish your current search or workout to join.</p>}
          {(canRespond || canCancel || canStart) && <div className="action-row">
            {canRespond && <>
              {immediate && free && !available
                ? <Button disabled={disabled} onClick={() => void act(invite, () => setAvailability(true))}>Share availability to accept</Button>
                : <Button tone="primary" disabled={disabled || (immediate && !free)}
                  onClick={() => void act(invite, async () => {
                    await client.respond(invite.id, { response: "accept" });
                    if (immediate) onReady?.();
                  }, immediate)}>Accept</Button>}
              <Button disabled={disabled} onClick={() => void act(invite, () => client.respond(invite.id, { response: "decline" }))}>Decline</Button>
            </>}
            {canStart && <Button tone="primary" disabled={disabled}
              onClick={() => void act(invite, () => change(() => client.startInvite(invite.id)))}>Start workout</Button>}
            {canCancel && <Button tone="plain" disabled={disabled}
              onClick={() => void act(invite, () => client.cancelInvite(invite.id), true)}>{immediate ? "Cancel invite" : "Cancel plan"}</Button>}
          </div>}
          {pending === invite.id && <p role="status">Updating invitation…</p>}
          {error?.id === invite.id && <ErrorText>{error.message}</ErrorText>}
        </li>;
      })}
    </ul>}
  </section>;
}

function BuddyRow({ buddy, client, plans, now, hasGym, refreshState }: {
  buddy: Buddy; client: ShowUpClient; plans: BuddyPlans; now: number; hasGym: boolean; refreshState: () => Promise<void>;
}) {
  const [dialog, setDialog] = useState<"now" | "plan" | "remove">();
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const [sent, setSent] = useState("");
  const available = availableNow(buddy.availability, now);
  const hasImmediate = plans.data?.invites.some((invite) =>
    invite.buddyId === buddy.id && invite.kind === "immediate" && awaitingResponse(invite, now));
  const availability = available ? "Available now" : "Not available right now";

  function close() {
    setDialog(undefined);
    setError("");
  }

  return (
    <section className="buddy-row stack" aria-label={buddy.companion.displayName}>
      <div className="buddy-heading">
        <Identity person={buddy.companion} />
        <Overflow label={`More actions for ${buddy.companion.displayName}`} trigger={<Icon as={Ellipsis} />}>
          <Safety person={buddy.companion} client={client} blocked={async () => {
            await Promise.all([plans.load(true), refreshState()]);
          }} />
          <Button tone="plain" onClick={() => setDialog("remove")}>Remove buddy</Button>
          {dialog === "remove" && <Dialog title="Remove buddy?" close={() => { if (!removing) close(); }}>
            <p>This removes your buddy connection and shared plans with {buddy.companion.displayName}.</p>
            {error && <ErrorText>{error}</ErrorText>}
            <Button busy={removing} tone="danger" onClick={async () => {
              setRemoving(true);
              setError("");
              try {
                await plans.update(() => client.removeBuddy(buddy.id), true);
                close();
              } catch (failure) {
                setError(errorMessage(failure));
              } finally {
                setRemoving(false);
              }
            }}>Remove buddy</Button>
            <Button disabled={removing} tone="plain" onClick={close}>Cancel</Button>
          </Dialog>}
        </Overflow>
      </div>
      <p className={available ? "inline-status" : "support"}>{hasImmediate ? "You have an open invite" : availability}</p>
      <div className="stack">
        <Button tone="primary" disabled={!available || hasImmediate} onClick={() => setDialog("now")}><Icon as={Zap} /> Let’s go now</Button>
        <Button onClick={() => setDialog("plan")}><Icon as={CalendarPlus} /> Plan next workout</Button>
      </div>
      <p className="notice" role="status">{sent}</p>
      {(dialog === "now" || dialog === "plan") && <Proposal buddy={buddy} immediate={dialog === "now"} hasGym={hasGym} close={close}
        send={async (input) => {
          const invite = await plans.update(() => client.propose(input), "immediate" in input);
          setSent(invite.status === "pending" ? "Invitation sent." : "You already have an invitation for this time.");
        }} />}
    </section>
  );
}

export function Buddies({ find, hasGym, hasNewInvites, refreshState, ...actions }: InvitationActions & {
  find: () => void; hasGym: boolean; hasNewInvites: boolean; refreshState: () => Promise<void>;
}) {
  const { plans, available, setAvailability, busy, client, now } = actions;
  const [error, setError] = useState("");

  return (
    <main className="screen-body">
      <h1 tabIndex={-1}>Buddies</h1>
      <section className="stack gym-panel" aria-label="Your availability">
        <label className="check-field">
          <input type="checkbox" role="switch" checked={available} disabled={busy} onChange={async (event) => {
            setError("");
            try { await setAvailability(event.target.checked); }
            catch (failure) { setError(errorMessage(failure)); }
          }} />
          <span className="check-content">
            <span>Available for a workout now</span>
            <small>Let your buddies send you a workout invite.</small>
          </span>
        </label>
        {error && <ErrorText>{error}</ErrorText>}
      </section>
      {plans.error && <div className="stack">
        <ErrorText>{plans.error}</ErrorText>
        <Button onClick={() => void plans.load(true)}>Refresh buddies and invitations</Button>
      </div>}
      {!plans.data && !plans.error && <p role="status">Loading your buddies and invitations…</p>}
      {plans.data && plans.data.buddies.length === 0 && <div className="empty-state stack">
        <Icon as={Users} />
        <h2>No buddies yet</h2>
        <p>After a shared workout, you become buddies when you both choose Run It Back.</p>
        <Button tone="primary" onClick={find}>Find a companion</Button>
      </div>}
      {hasNewInvites && <Invitations key="invitations" {...actions} />}
      {plans.data && plans.data.buddies.length > 0 && <div>
        {plans.data.buddies.map((buddy) => <BuddyRow key={buddy.id} buddy={buddy} client={client} plans={plans}
          now={now} hasGym={hasGym} refreshState={refreshState} />)}
      </div>}
      {!hasNewInvites && <Invitations key="invitations" {...actions} />}
    </main>
  );
}
