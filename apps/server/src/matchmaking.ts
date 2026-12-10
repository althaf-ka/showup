export type MatchCandidate = {
  id: string;
  language: string;
  gymId: string | null;
  visitGymId: string | null;
  visitExpiresAt: number | null;
  durationMinutes: 10 | 15 | 20;
  allowRemote: boolean;
  queuedAt: number;
};

type Match = {
  candidate: MatchCandidate;
  sameGym: boolean;
  availableModes: ("audio" | "in_person")[];
};

function hasActiveVisit(candidate: MatchCandidate, now: number): boolean {
  return (
    candidate.gymId !== null &&
    candidate.visitGymId === candidate.gymId &&
    candidate.visitExpiresAt !== null &&
    candidate.visitExpiresAt > now
  );
}

export function chooseMatch(
  caller: MatchCandidate,
  candidates: readonly MatchCandidate[],
  now: number,
): Match | null {
  const callerHasActiveVisit = hasActiveVisit(caller, now);
  let bestMatch: Match | null = null;
  let bestPriority = Infinity;

  for (const candidate of candidates) {
    if (
      candidate.id === caller.id ||
      candidate.language !== caller.language ||
      candidate.durationMinutes !== caller.durationMinutes
    ) {
      continue;
    }

    const sameGym = caller.gymId !== null && caller.gymId === candidate.gymId;
    const sharedVisit = sameGym && callerHasActiveVisit && hasActiveVisit(candidate, now);
    if (!sharedVisit && !(caller.allowRemote && candidate.allowRemote)) {
      continue;
    }

    const priority = sharedVisit ? 0 : sameGym ? 1 : 2;
    if (bestMatch) {
      const order = priority - bestPriority || candidate.queuedAt - bestMatch.candidate.queuedAt;
      if (order > 0 || (order === 0 && candidate.id >= bestMatch.candidate.id)) {
        continue;
      }
    }

    bestPriority = priority;
    bestMatch = {
      candidate,
      sameGym,
      availableModes: sharedVisit ? ["audio", "in_person"] : ["audio"],
    };
  }

  return bestMatch;
}
