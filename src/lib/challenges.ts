import { peopleHubApi } from "./peopleHub";
import type { ChallengeCard } from "./types";

export type ChallengeProgress = ChallengeCard & {
  fromDeltaXp: number;
  toDeltaXp: number;
};

export async function proposeChallenge(input: {
  toUid: string;
  categoryKey?: string;
  windowDays: 3 | 7;
}): Promise<{ challenge: ChallengeProgress }> {
  const result = await peopleHubApi<{ ok: true; challenge: ChallengeProgress }>("/api/challenge/propose", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return { challenge: result.challenge };
}

export async function respondToChallenge(
  challengeId: string,
  action: "accept" | "decline",
): Promise<{ challenge: ChallengeProgress; idempotent?: boolean }> {
  const result = await peopleHubApi<{ ok: true; challenge: ChallengeProgress; idempotent?: boolean }>("/api/challenge/respond", {
    method: "POST",
    body: JSON.stringify({ challengeId, action }),
  });
  return { challenge: result.challenge, ...(result.idempotent ? { idempotent: true } : {}) };
}

export async function fetchChallenge(challengeId: string): Promise<ChallengeProgress> {
  const result = await peopleHubApi<{ ok: true; challenge: ChallengeProgress }>(`/api/challenge/${encodeURIComponent(challengeId)}`);
  return result.challenge;
}
