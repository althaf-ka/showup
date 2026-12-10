import { languageFallbackDelayMs, workoutLanguageName } from "@showup/shared";

export type MatchCandidate = {
  id: string;
  language: string;
  fallbackLanguages?: readonly string[];
  gymId: string | null;
  visitGymId: string | null;
  visitExpiresAt: number | null;
  durationMinutes: 10 | 15 | 20;
  allowRemote: boolean;
  queuedAt: number;
};

type Match = {
  candidate: MatchCandidate;
  sharedLanguage: string;
  durationMinutes: MatchCandidate["durationMinutes"];
  sameGym: boolean;
  availableModes: ("audio" | "in_person")[];
};

function searchLanguages(member: MatchCandidate, now: number): string[] {
  const primary = workoutLanguageName(member.language);
  return now - member.queuedAt >= languageFallbackDelayMs
    ? [primary, ...(member.fallbackLanguages ?? [])]
    : [primary];
}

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
  const callerLanguages = searchLanguages(caller, now);
  let bestMatch: Match | null = null;
  let bestPriority = Infinity;

  for (const candidate of candidates) {
    if (candidate.id === caller.id) continue;
    const sameGym = caller.gymId !== null && caller.gymId === candidate.gymId;
    const sharedVisit = sameGym && callerHasActiveVisit && hasActiveVisit(candidate, now);
    if (!sharedVisit && !(caller.allowRemote && candidate.allowRemote)) {
      continue;
    }

    const candidateLanguages = searchLanguages(candidate, now);
    const sharedLanguage = callerLanguages.find((language) => candidateLanguages.includes(language));
    if (!sharedLanguage) continue;

    const primaryLanguage = sharedLanguage === callerLanguages[0] && sharedLanguage === candidateLanguages[0];
    const gymPriority = sharedVisit ? 0 : sameGym ? 1 : 2;
    const priority = (primaryLanguage ? 0 : 3) + gymPriority;
    if (bestMatch) {
      const durationOrder = Number(caller.durationMinutes === bestMatch.candidate.durationMinutes) -
        Number(caller.durationMinutes === candidate.durationMinutes);
      const order = priority - bestPriority || durationOrder || candidate.queuedAt - bestMatch.candidate.queuedAt;
      if (order > 0 || (order === 0 && candidate.id >= bestMatch.candidate.id)) {
        continue;
      }
    }

    bestPriority = priority;
    bestMatch = {
      candidate,
      sharedLanguage,
      durationMinutes: caller.durationMinutes <= candidate.durationMinutes ? caller.durationMinutes : candidate.durationMinutes,
      sameGym,
      availableModes: sharedVisit ? ["audio", "in_person"] : ["audio"],
    };
  }

  return bestMatch;
}
