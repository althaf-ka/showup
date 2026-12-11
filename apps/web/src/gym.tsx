import { Check, Clock3 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { State } from "@showup/shared";
import { errorMessage } from "./api";
import type { ShowUpClient } from "./api";
import type { StateChange } from "./state";
import { Button, ErrorText, Icon } from "./ui";

export function GymVisitPanel({ client, state, now, change, refresh, busy }: {
  client: ShowUpClient; state: Extract<State, { onboardingRequired: false }>; now: number;
  change: StateChange; refresh: () => Promise<void>; busy: boolean;
}) {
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
    <section className="stack gym-panel" aria-labelledby="gym-visit-title">
      <h2 id="gym-visit-title">Your gym</h2>
      {!state.profile.gymId ? <>
        <p><strong>No gym joined</strong></p>
        <p className="support">Scan your gym’s ShowUp QR code to join. Then check in when you arrive.</p>
      </> : <>
        <p className="inline-status"><Icon as={Check} /> Gym membership active</p>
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
          <Button disabled={busy} onClick={() => void refresh()}>Refresh check-in</Button>
        </> : <>
          <p className="support">Check in when you’re there to find someone at the same gym.</p>
          <Button busy={busy} disabled={!state.gymCheckInVersion}
            onClick={() => void update("check-in")}>Check in</Button>
        </>}
        <p className="notice" role="status">{note}</p>
        {error && <ErrorText>{error}</ErrorText>}
      </>}
    </section>
  );
}
