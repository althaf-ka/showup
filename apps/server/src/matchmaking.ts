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
  sharedLanguage: string | null;
  durationMinutes: MatchCandidate["durationMinutes"];
  sameGym: boolean;
  availableModes: ("audio" | "in_person")[];
};

function searchLanguages(member: MatchCandidate, primary: string, widened: boolean): string[] {
  return widened ? [primary, ...(member.fallbackLanguages ?? [])] : [primary];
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
  const callerLanguage = workoutLanguageName(caller.language);
  const callerWidened = now - caller.queuedAt >= languageFallbackDelayMs;
  const callerLanguages = searchLanguages(caller, callerLanguage, callerWidened);
  let bestMatch: Match | null = null;
  let bestPriority = Infinity;

  for (const candidate of candidates) {
    if (candidate.id === caller.id) continue;
    const sameGym = caller.gymId !== null && caller.gymId === candidate.gymId;
    const sharedVisit = sameGym && callerHasActiveVisit && hasActiveVisit(candidate, now);
    if (!sharedVisit && !(caller.allowRemote && candidate.allowRemote)) {
      continue;
    }

    const candidateLanguage = workoutLanguageName(candidate.language);
    const candidateWidened = now - candidate.queuedAt >= languageFallbackDelayMs;
    const candidateLanguages = searchLanguages(candidate, candidateLanguage, candidateWidened);
    const sharedLanguage = callerLanguages.find((language) => candidateLanguages.includes(language)) ?? null;
    if (sharedLanguage === null && !(callerWidened && candidateWidened)) continue;

    const primaryLanguage = callerLanguage === candidateLanguage;
    const gymPriority = sharedVisit ? 0 : sameGym ? 1 : 2;
    const languagePriority = primaryLanguage ? 0 : sharedLanguage !== null ? 1 : 2;
    const priority = languagePriority * 3 + gymPriority;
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
