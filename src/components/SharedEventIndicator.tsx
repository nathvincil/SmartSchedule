import { Share2 } from "lucide-react";
import type { SchedEvent, ShareGrantSummary } from "../lib/types";
import { outgoingShareAudienceLabels } from "../lib/shareEventIndicator";
import { useStore } from "../lib/store";
import { useT } from "../lib/useT";

const EMPTY_GRANTS: ShareGrantSummary[] = [];

export default function SharedEventIndicator({ event, compact = false }: { event: SchedEvent; compact?: boolean }) {
  const t = useT();
  const ownedShares = useStore((state) => state.peopleHubData?.shares.owned || EMPTY_GRANTS);
  const contactNicknames = useStore((state) => state.contactNicknames);
  const labels = outgoingShareAudienceLabels(event, ownedShares, contactNicknames);
  if (!labels.length) return null;

  const visible = labels.slice(0, 2);
  const extra = labels.length - visible.length;
  const audience = visible.join(", ");
  const fullLabel = extra > 0
    ? t("event.sharedWithMore", { name: audience, n: extra })
    : t("event.sharedWith", { name: audience });

  return (
    <span
      className={`inline-flex items-center gap-1 shrink-0 ${compact ? "max-w-[5rem]" : "max-w-full"} truncate`}
      title={fullLabel}
      aria-label={fullLabel}
      style={{ color: "var(--accent-soft)" }}
    >
      <Share2 size={compact ? 10 : 12} strokeWidth={2.4} className="shrink-0" />
      <span className="truncate">{compact ? t("event.shared") : fullLabel}</span>
    </span>
  );
}

