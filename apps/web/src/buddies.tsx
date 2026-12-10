import { CalendarPlus, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AcceptSessionInput, Buddy, Invitation, InviteInput, QueueInput } from "@showup/shared";
import { errorMessage } from "./api";
import type { ShowUpClient } from "./api";
import { useServerNow } from "./clock";
import type { ServerClock } from "./clock";
import { Safety } from "./safety";
import type { StateChange } from "./state";
import { Button, Choice, Dialog, DurationPicker, ErrorText, Icon, Identity } from "./ui";

export const modeLabel = { audio: "Audio", in_person: "In person" } as const;
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const localDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function Proposal({ buddy, close, send }: { buddy: Buddy; close: () => void; send: (plan: InviteInput) => Promise<void> }) {
  const [when, setWhen] = useState("");
  const [duration, setDuration] = useState<QueueInput["durationMinutes"]>(15);
  const [mode, setMode] = useState<AcceptSessionInput["mode"]>("audio");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <Dialog title="Propose a workout" close={() => { if (!busy) close(); }}>
      <form className="stack" onSubmit={async (event) => {
        event.preventDefault();
        const input = event.currentTarget.elements.namedItem("startsAt") as HTMLInputElement;
        const start = new Date(when);
        if (!Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) {
          setError("Choose a date and time in the future.");
          input.focus();
          return;
        }
        setBusy(true);
        setError("");
        try {
          await send({ buddyId: buddy.id, startsAt: start.toISOString(), durationMinutes: duration, mode });
          close();
        } catch (failure) {
          setError(errorMessage(failure));
        } finally {
          setBusy(false);
        }
      }}>
        <p>With {buddy.companion.displayName}. Sending the proposal confirms your side of the plan.</p>
        <label className="field">Date and time
          <input name="startsAt" type="datetime-local" value={when} required
            aria-describedby="invite-timezone invite-error" onChange={(event) => setWhen(event.target.value)} />
          <small id="invite-timezone">Times use {timezone}.</small>
        </label>
        <DurationPicker value={duration} onChange={setDuration} />
        <fieldset className="stack">
          <legend>Workout mode</legend>
          <Choice name="invite-mode" value="audio" checked={mode === "audio"} onChange={() => setMode("audio")}>Audio</Choice>
          <Choice name="invite-mode" value="in_person" checked={mode === "in_person"}
            onChange={() => setMode("in_person")}>In person at your shared gym</Choice>
        </fieldset>
        <ErrorText id="invite-error">{error}</ErrorText>
        <Button type="submit" busy={busy} tone="primary">Send proposal</Button>
        <Button disabled={busy} tone="plain" onClick={close}>Cancel</Button>
      </form>
    </Dialog>
  );
}

export function Buddies({ client, profileId, clock, find, change }: {
  client: ShowUpClient; profileId: string; clock: ServerClock; find: () => void; change: StateChange;
}) {
  const [data, setData] = useState<{ buddies: Buddy[]; invites: Invitation[] }>();
  const [dialog, setDialog] = useState<{ type: "propose" | "remove"; buddy: Buddy }>();
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [pending, setPending] = useState("");
  const inFlight = useRef<AbortController | undefined>(undefined);
  const now = useServerNow(clock);

  const load = useCallback(async (replace = false) => {
    if (replace) inFlight.current?.abort();
    else if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    try {
      const [buddies, invites] = await Promise.all([client.buddies(controller.signal), client.invites(controller.signal)]);
      if (!controller.signal.aborted) {
        setData({ buddies, invites });
        setError("");
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      if (inFlight.current === controller) inFlight.current = undefined;
    }
  }, [client]);

  useEffect(() => {
    void load();
    const interval = window.setInterval(() => { if (!document.hidden) void load(); }, 10_000);
    const foreground = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("online", foreground);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("online", foreground);
      inFlight.current?.abort();
      inFlight.current = undefined;
    };
  }, [load]);

  async function act(id: string, operation: () => Promise<unknown>) {
    setPending(id);
    setActionError("");
    try {
      await operation();
      await load(true);
      return true;
    } catch (failure) {
      setActionError(errorMessage(failure));
      await load(true);
      return false;
    } finally {
      setPending("");
    }
  }

  function closeDialog() {
    setDialog(undefined);
    setActionError("");
  }

  return (
    <main className="screen-body">
      <div className="screen-intro"><h1 tabIndex={-1}>Buddies</h1><p>Make a plan for your next shared workout.</p></div>
      {error && <div className="stack">
        <ErrorText>{data ? `Showing the last known plans. ${error}` : error}</ErrorText>
        <Button onClick={() => void load(true)}>Refresh buddies and plans</Button>
      </div>}
      {!data && !error && <p role="status">Loading your buddies and plans…</p>}
      {data?.buddies.length === 0 && <div className="empty-state stack">
        <Icon as={Users} />
        <h2>No buddies yet</h2>
        <p>After a shared workout, you become buddies when you both choose Run It Back.</p>
        <Button tone="primary" onClick={find}>Find a companion</Button>
      </div>}
      {data && data.buddies.length > 0 && <>
        <div>
          {data.buddies.map((buddy) => (
            <section className="buddy-row" key={buddy.id} aria-label={buddy.companion.displayName}>
              <Identity person={buddy.companion} />
              <div className="buddy-actions">
                <Button tone="primary" onClick={() => setDialog({ type: "propose", buddy })}><Icon as={CalendarPlus} /> Propose a workout</Button>
                <div className="action-row">
                  <Safety person={buddy.companion} client={client} blocked={() => load(true)} />
                  <Button tone="plain" onClick={() => setDialog({ type: "remove", buddy })}>Remove buddy</Button>
                </div>
              </div>
            </section>
          ))}
        </div>
        <section className="stack invitations">
          <h2>Invitations</h2>
          {data.invites.length === 0 && <p>No workout invitations yet.</p>}
          <ul className="plan-list">
            {data.invites.map((plan) => {
              const buddy = data.buddies.find((candidate) => candidate.id === plan.buddyId);
              if (!buddy) return null;
              const sent = plan.proposedBy === profileId;
              const start = Date.parse(plan.startsAt);
              const pendingPlan = plan.status === "pending";
              const canRespond = !sent && pendingPlan && now < start;
              const canCancel = sent && (pendingPlan || plan.status === "accepted") && now < start;
              const canStart = plan.status === "accepted" && now >= start - 5 * 60_000 && now <= start + 15 * 60_000;
              const status = pendingPlan && now >= start ? "Expired" : plan.status[0].toUpperCase() + plan.status.slice(1);
              return <li key={plan.id} className="plan">
                <div><strong>{buddy.companion.displayName}</strong><p>{sent ? "Sent" : "Received"} · {status}</p></div>
                <div><time dateTime={plan.startsAt}>{localDate.format(new Date(start))}</time>
                  <p>{plan.durationMinutes} min · {modeLabel[plan.mode]} · {timezone}</p></div>
                {(canRespond || canCancel || canStart) && <div className="action-row">
                  {canRespond && <>
                    <Button tone="primary" disabled={Boolean(pending)}
                      onClick={() => void act(plan.id, () => client.respond(plan.id, { response: "accept" }))}>Accept</Button>
                    <Button disabled={Boolean(pending)}
                      onClick={() => void act(plan.id, () => client.respond(plan.id, { response: "decline" }))}>Decline</Button>
                  </>}
                  {canStart && <Button tone="primary" disabled={Boolean(pending)}
                    onClick={() => void act(plan.id, () => change(() => client.startInvite(plan.id)))}>Start workout</Button>}
                  {canCancel && <Button tone="danger" disabled={Boolean(pending)}
                    onClick={() => void act(plan.id, () => client.cancelInvite(plan.id))}>Cancel plan</Button>}
                </div>}
                {pending === plan.id && <p role="status">Updating invitation…</p>}
              </li>;
            })}
          </ul>
          {!dialog && actionError && <ErrorText>{actionError}</ErrorText>}
        </section>
      </>}
      {dialog?.type === "propose" && <Proposal buddy={dialog.buddy} close={closeDialog}
        send={async (input) => { await client.propose(input); await load(true); }} />}
      {dialog?.type === "remove" && <Dialog title="Remove buddy?" close={() => { if (!pending) closeDialog(); }}>
        <p>This removes your buddy connection and shared plans with {dialog.buddy.companion.displayName}.</p>
        {actionError && <ErrorText>{actionError}</ErrorText>}
        <Button busy={Boolean(pending)} tone="danger" onClick={async () => {
          await act("remove", async () => { await client.removeBuddy(dialog.buddy.id); closeDialog(); });
        }}>Remove buddy</Button>
        <Button disabled={Boolean(pending)} tone="plain" onClick={closeDialog}>Cancel</Button>
      </Dialog>}
    </main>
  );
}
