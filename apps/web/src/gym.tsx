import { Check, Clock3 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { State } from "@showup/shared";
import { errorMessage } from "./api";
import type { ShowUpClient } from "./api";
import { useServerNow } from "./clock";
import type { ServerClock } from "./clock";
import type { StateChange } from "./state";
import { Button, ErrorText, Icon } from "./ui";

export function GymVisitPanel({ client, state, clock, change, refresh, busy }: {
  client: ShowUpClient; state: Extract<State, { onboardingRequired: false }>; clock: ServerClock;
  change: StateChange; refresh: () => Promise<void>; busy: boolean;
}) {
  const now = useServerNow(clock);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const visit = state.gymVisit;
  const expiresAt = visit ? Date.parse(visit.expiresAt) : 0;
  const expired = Boolean(visit && expiresAt <= now);
  const expiryRefresh = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (busy || !expired || !visit || expiryRefresh.current === visit.version) return;
    expiryRefresh.current = visit.version;
    void refresh();
  }, [busy, expired, refresh, visit]);

  async function update(action: "check-in" | "extend" | "checkout") {
    setError("");
    setNote("");
    try {
      const checkInVersion = state.gymCheckInVersion;
      if (action === "check-in" && checkInVersion) {
        await change(() => client.checkIn({ checkInVersion }));
        setNote("Checked in.");
      } else if (visit && action === "extend") {
        await change(() => client.extendVisit({ visitId: visit.id, visitVersion: visit.version }));
        setNote("Visit extended by 30 minutes.");
      } else if (visit && action === "checkout") {
        await change(() => client.checkout({ visitId: visit.id }));
        setNote("Checked out.");
      }
    } catch (failure) {
      setError(errorMessage(failure));
      await refresh();
    }
  }

  return (
    <section className="gym-panel stack" aria-labelledby="gym-visit-title">
      <h2 id="gym-visit-title">Gym visit</h2>
      {!state.profile.gymId ? <p>Scan the QR at your gym to join its community.</p> : <>
        <p className="inline-status"><Icon as={Check} /> Gym community linked</p>
        {visit && !expired ? <>
          <p className="visit-time"><Icon as={Clock3} />
            <span>Checked in until <time dateTime={visit.expiresAt}>
              {new Date(expiresAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
            </time> · {Math.ceil((expiresAt - now) / 60_000)} min left</span>
          </p>
          <div className="action-row">
            <Button disabled={busy} onClick={() => void update("extend")}>Extend 30 min</Button>
            <Button disabled={busy} onClick={() => void update("checkout")}>Check out</Button>
          </div>
        </> : expired ? <>
          <p>Your visit ended.</p>
          <Button disabled={busy} onClick={() => void refresh()}>Refresh gym visit</Button>
        </> : <>
          <p>At your gym now? Check in for this visit.</p>
          <Button busy={busy} disabled={!state.gymCheckInVersion}
            onClick={() => void update("check-in")}>Check in</Button>
        </>}
        <p className="notice" role="status">{note}</p>
        {error && <ErrorText>{error}</ErrorText>}
      </>}
    </section>
  );
}
