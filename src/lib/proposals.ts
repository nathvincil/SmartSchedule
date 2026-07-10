import { peopleHubApi } from "./peopleHub";

export type ProposalTime = { date: string; start: string; end: string };
export type ProposalStatus = "pending" | "accepted" | "declined" | "countered" | "expired" | "void";
export type ProposalCard = {
  proposalId: string;
  shareId: string;
  eventId: string;
  current: ProposalTime;
  proposed: ProposalTime;
  note?: string;
  status: ProposalStatus;
  fromUid: string;
  toUid: string;
};

export async function proposeReschedule(input: {
  shareId: string;
  eventId: string;
  proposed: ProposalTime;
  note?: string;
  toUid?: string;
  counterOfPid?: string;
}): Promise<{ proposal: ProposalCard }> {
  const res = await peopleHubApi<{ ok: true; proposal: ProposalCard }>("/api/share/propose", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return { proposal: res.proposal };
}

export async function respondToProposal(pid: string, action: "accept" | "decline"): Promise<{ proposal: ProposalCard }> {
  const res = await peopleHubApi<{ ok: true; proposal: ProposalCard }>("/api/share/proposal/respond", {
    method: "POST",
    body: JSON.stringify({ pid, action }),
  });
  return { proposal: res.proposal };
}
