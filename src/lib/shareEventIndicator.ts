import type { SchedEvent, ShareGrantSummary } from "./types";
import { projectEventForShare, type ShareFilter } from "./shareProjection";
import { isReceivedSharedProjection } from "./sharedEventIdentity";
import { safePersonNameForDisplay, socialProfileNameForViewer } from "./userFacingText";

function grantFilter(grant: ShareGrantSummary): ShareFilter {
  return grant.filter && typeof grant.filter === "object" ? grant.filter as ShareFilter : {};
}

/** Returns active outgoing grants that actually include this event. Keeping this
 * next to the projection logic prevents badges from drifting from share scope. */
export function outgoingSharesForEvent(event: SchedEvent, grants: ShareGrantSummary[]): ShareGrantSummary[] {
  if (!event || isReceivedSharedProjection(event)) return [];
  return (Array.isArray(grants) ? grants : []).filter((grant) =>
    grant?.status === "active" && projectEventForShare(event, grantFilter(grant)) !== null,
  );
}

/** Human-facing recipients for an outgoing share. Group names take precedence
 * over member names; private nicknames are resolved only for this viewer. */
export function outgoingShareAudienceLabels(
  event: SchedEvent,
  grants: ShareGrantSummary[],
  nicknames: Readonly<Record<string, string>> | null | undefined,
): string[] {
  const labels = new Set<string>();
  for (const grant of outgoingSharesForEvent(event, grants)) {
    const groupName = safePersonNameForDisplay(grant.groupName, "").replace(/\s+/gu, " ").trim();
    if (groupName) {
      labels.add(groupName);
      continue;
    }
    for (const profile of grant.recipientProfiles || []) {
      const label = socialProfileNameForViewer(profile, nicknames, "");
      if (label) labels.add(label);
    }
    if (!grant.recipientProfiles?.length && grant.audience?.uids?.length) labels.add("someone");
  }
  return [...labels];
}

