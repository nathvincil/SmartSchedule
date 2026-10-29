import type { ReactNode, CSSProperties } from "react";
import { categoryMeta } from "../lib/theme";
import { resolveEventColor } from "../lib/eventAppearance";
import type { SchedEvent } from "../lib/types";

export default function EventOverlapStack({ events, children }: { events: readonly SchedEvent[]; children: ReactNode }) {
  const sources = events.length === 1 && events[0].combinedSources?.length ? events[0].combinedSources : events;
  if (sources.length < 2) return <>{children}</>;
  const ordered = [...sources].sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const first = ordered[0], last = ordered[ordered.length - 1];
  const style = {
    "--stack-top": resolveEventColor(first, categoryMeta(first.category).color),
    "--stack-bottom": resolveEventColor(last, categoryMeta(last.category).color),
  } as CSSProperties;
  return <div className="event-overlap-stack" data-overlap-stack style={style}>{children}</div>;
}
