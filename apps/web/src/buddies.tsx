import { CalendarPlus, Users } from "lucide-react";
import { useState } from "react";
import { createPlan, mockRequest, modeLabel } from "./mock";
import type { Duration, Mode, Person, Plan } from "./mock";
import { Safety } from "./session";
import { Button, Choice, Dialog, DurationPicker, ErrorText, Icon, Identity } from "./ui";

const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const localDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function Proposal({ buddy, close, send }: { buddy: Person; close: () => void; send: (plan: Plan) => void }) {
  const [when, setWhen] = useState("");
  const [duration, setDuration] = useState<Duration>(15);
  const [mode, setMode] = useState<Mode>("audio");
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
          await mockRequest(() => {
            if (mode === "in_person" && !buddy.sameGym) throw new Error("In-person workouts require a shared gym community.");
            send(createPlan(start.toISOString(), duration, mode, "sent"));
            close();
          });
        } catch (failure) {
          setError((failure as Error).message);
        } finally {
          setBusy(false);
        }
      }}>
        <p>With {buddy.name}. Sending the proposal confirms your side of the plan.</p>
        <label className="field">Date and time
          <input name="startsAt" type="datetime-local" value={when} required
            aria-describedby="invite-timezone invite-error" onChange={(event) => setWhen(event.target.value)} />
          <small id="invite-timezone">Times use {timezone}.</small>
        </label>
        <DurationPicker value={duration} onChange={setDuration} />
        <fieldset className="stack">
          <legend>Workout mode</legend>
          <Choice name="invite-mode" value="audio" checked={mode === "audio"} onChange={() => setMode("audio")}>Audio</Choice>
          {buddy.sameGym && <Choice name="invite-mode" value="in_person" checked={mode === "in_person"}
            onChange={() => setMode("in_person")}>In person at your shared gym</Choice>}
        </fieldset>
        <ErrorText id="invite-error">{error}</ErrorText>
        <Button type="submit" busy={busy} tone="primary">Send proposal</Button>
        <Button disabled={busy} tone="plain" onClick={close}>Cancel</Button>
      </form>
    </Dialog>
  );
}

export function Buddies({ buddy, plans, send, respond, find, remove, block }: {
  buddy?: Person; plans: Plan[]; send: (plan: Plan) => void; respond: (id: string, status: "accepted" | "declined") => void;
  find: () => void; remove: () => void; block: () => void;
}) {
  const [dialog, setDialog] = useState<"propose" | "remove">();
  const [pending, setPending] = useState("");
  const [error, setError] = useState<{ action: string; message: string }>();

  async function act(id: string, action: () => void) {
    setPending(id);
    setError(undefined);
    try {
      await mockRequest(action);
    } catch (failure) {
      setError({ action: id, message: (failure as Error).message });
    } finally {
      setPending("");
    }
  }

  return (
    <main className="screen-body">
      <div className="screen-intro"><h1 tabIndex={-1}>Buddies</h1><p>Make a plan for your next shared workout.</p></div>
      {buddy ? <>
        <section className="buddy-row" aria-label={buddy.name}>
          <Identity person={buddy} />
          <div className="buddy-actions">
            <Button tone="primary" onClick={() => setDialog("propose")}><Icon as={CalendarPlus} /> Propose a workout</Button>
            <div className="action-row">
              <Safety person={buddy} block={block} />
              <Button tone="plain" onClick={() => setDialog("remove")}>Remove buddy</Button>
            </div>
          </div>
        </section>
        <section className="stack invitations">
          <h2>Invitations</h2>
          {plans.length === 0 && <p>No workout invitations yet.</p>}
          <ul className="plan-list">
            {plans.map((plan) => (
              <li key={plan.id} className="plan">
                <div><strong>{buddy.name}</strong><p>{plan.direction === "sent" ? "Sent" : "Received"} · {plan.status === "pending" ? "Pending" : plan.status === "accepted" ? "Accepted" : "Declined"}</p></div>
                <div><time dateTime={plan.startsAt}>{localDate.format(new Date(plan.startsAt))}</time>
                  <p>{plan.durationMinutes} min · {modeLabel[plan.mode]} · {timezone}</p></div>
                {plan.direction === "received" && plan.status === "pending" && <div className="action-row">
                  <Button tone="primary" disabled={Boolean(pending)} onClick={() => act(plan.id, () => respond(plan.id, "accepted"))}>Accept</Button>
                  <Button disabled={Boolean(pending)} onClick={() => act(plan.id, () => respond(plan.id, "declined"))}>Decline</Button>
                </div>}
                {pending === plan.id && <p role="status">Updating invitation…</p>}
                {error?.action === plan.id && <ErrorText>{error.message}</ErrorText>}
              </li>
            ))}
          </ul>
        </section>
        {dialog === "propose" && <Proposal buddy={buddy} close={() => setDialog(undefined)} send={send} />}
        {dialog === "remove" && <Dialog title="Remove buddy?" close={() => { if (!pending) setDialog(undefined); }}>
          <p>This removes your buddy connection and shared plans with {buddy.name}.</p>
          <ErrorText>{error?.action === "remove" && error.message}</ErrorText>
          <Button busy={Boolean(pending)} tone="danger" onClick={() => act("remove", () => { remove(); setDialog(undefined); })}>Remove buddy</Button>
          <Button disabled={Boolean(pending)} tone="plain" onClick={() => { setDialog(undefined); setError(undefined); }}>Cancel</Button>
        </Dialog>}
      </> : <div className="empty-state stack">
        <Icon as={Users} />
        <h2>No buddies yet</h2>
        <p>After a shared workout, you become buddies when you both choose Run It Back.</p>
        <Button tone="primary" onClick={find}>Find a companion</Button>
      </div>}
    </main>
  );
}
