import { Clock3, ScanLine } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, ErrorText, Icon } from "./ui";
import { mockRequest } from "./mock";
import type { Profile } from "./mock";

const gyms = [
  { id: "gym-a", name: "Sample gym A", path: "/join/SHOWUP-DEV-A" },
  { id: "gym-b", name: "Sample gym B", path: "/join/SHOWUP-DEV-B" },
] as const;
export type Gym = typeof gyms[number];
export type GymId = Gym["id"];
export type GymVisit = { gymId: GymId; expiresAt: number };

const storageKey = "showup.mock.gym";
const visitLength = 90 * 60_000;
const extensionLength = 30 * 60_000;

export function getGym(id?: GymId) {
  return gyms.find((gym) => gym.id === id);
}

export function getGymEntry(path: string) {
  if (!path.startsWith("/join/") && path !== "/join") return;
  try {
    const match = /^\/join\/([^/]+)\/?$/.exec(path);
    if (match) {
      const code = decodeURIComponent(match[1]).trim();
      const gym = gyms.find((candidate) => candidate.path === `/join/${code}`);
      if (gym) return gym;
    }
  } catch {
    return "invalid" as const;
  }
  return "invalid" as const;
}

export function readMockGymState(): { profile?: Profile; visit?: GymVisit } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (typeof saved?.profile?.language !== "string") return {};
    const gym = getGym(saved.profile.gymId);
    const profile = { language: saved.profile.language, gymId: gym?.id };
    const visit = saved.visit;
    return {
      profile,
      visit: gym && visit?.gymId === gym.id && Number.isFinite(visit.expiresAt) && visit.expiresAt > Date.now()
        ? { gymId: gym.id, expiresAt: visit.expiresAt } : undefined,
    };
  } catch {
    return {};
  }
}

export function writeMockGymState(profile?: Profile, visit?: GymVisit) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ profile, visit }));
  } catch {
    // Keep the preview usable when the browser blocks session storage.
  }
}

export function SampleGymLinks({ open, currentGym }: { open: (gym: Gym) => void; currentGym?: GymId }) {
  const choices = currentGym ? gyms.filter((gym) => gym.id !== currentGym) : gyms.slice(0, 1);
  return choices.map((gym) => (
    <a key={gym.id} className="button button--secondary" href={gym.path} onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open(gym);
    }}>
      <Icon as={ScanLine} /> {currentGym ? "Try a different gym QR" : "Try a sample gym QR"}
    </a>
  ));
}

export function GymConfirmation({ gym, currentGym, busy, error, confirm, cancel }: {
  gym: Gym; currentGym?: Gym; busy: boolean; error: string; confirm: () => void; cancel: () => void;
}) {
  const action = currentGym ? "Switch gym" : "Join gym";
  return (
    <main className="screen-body">
      <div className="screen-intro">
        <h1 tabIndex={-1}>{action}</h1>
        <p>{currentGym
          ? `Switch from ${currentGym.name} to ${gym.name}? Switching ends any active visit at your current gym.`
          : `Join ${gym.name} from the gym QR link.`}</p>
      </div>
      <div className="stack">
        <Button busy={busy} tone="primary" onClick={confirm}>{action}</Button>
        <Button disabled={busy} tone="plain" onClick={cancel}>Cancel</Button>
        <ErrorText>{error}</ErrorText>
      </div>
    </main>
  );
}

export function GymVisitPanel({ gym, visit, setVisit, open }: {
  gym?: Gym; visit?: GymVisit; setVisit: (visit?: GymVisit) => void; open: (gym: Gym) => void;
}) {
  const [now, setNow] = useState(Date.now);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const active = visit && visit.gymId === gym?.id && visit.expiresAt > now;

  useEffect(() => {
    if (!visit) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [visit]);

  async function update(action: "check-in" | "extend" | "checkout") {
    if (!gym) return;
    setPending(true);
    setError("");
    setNote("");
    try {
      await mockRequest(() => {
        const time = Date.now();
        setNow(time);
        if (action === "check-in") {
          if (!visit || visit.expiresAt <= time) setVisit({ gymId: gym.id, expiresAt: time + visitLength });
          setNote("Checked in.");
        } else if (!visit || visit.expiresAt <= time) {
          setVisit(undefined);
          setNote("Your visit ended.");
        } else if (action === "extend") {
          setVisit({ ...visit, expiresAt: visit.expiresAt + extensionLength });
          setNote("Visit extended by 30 minutes.");
        } else {
          setVisit(undefined);
          setNote("Checked out.");
        }
      });
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="gym-panel stack" aria-labelledby="gym-visit-title">
      <h2 id="gym-visit-title">Gym visit</h2>
      {gym ? <>
        <p className="inline-status">{gym.name} · Gym community linked</p>
        {active ? <>
          <p className="visit-time">
            <Icon as={Clock3} />
            <span>Checked in until <time dateTime={new Date(visit.expiresAt).toISOString()}>
              {new Date(visit.expiresAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
            </time> · {Math.ceil((visit.expiresAt - now) / 60_000)} min left</span>
          </p>
          <div className="action-row">
            <Button disabled={pending} onClick={() => void update("extend")}>Extend 30 min</Button>
            <Button disabled={pending} onClick={() => void update("checkout")}>Check out</Button>
          </div>
        </> : <>
          <p>At your gym now? Check in to start a 90-minute visit.</p>
          <Button busy={pending} onClick={() => void update("check-in")}>Check in</Button>
        </>}
        <p className="notice" role="status">{note || (visit && !active ? "Your visit ended." : "")}</p>
        <ErrorText>{error}</ErrorText>
      </> : <p>Scan the QR at your gym to join its community.</p>}
      {!pending && <SampleGymLinks currentGym={gym?.id} open={open} />}
    </section>
  );
}
