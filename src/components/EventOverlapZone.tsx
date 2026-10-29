import { forwardRef } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowUpRight, GitMerge, Clock3 } from "lucide-react";
import type { SchedEvent } from "../lib/types";
import { overlapSuggestionKey, type EventOverlapAction } from "../lib/relatedCourseEvents";
import { useStore } from "../lib/store";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

/** A quiet, readable joint within a shared event surface. Motion is reserved
 * for deliberate interaction; nothing continuously pulses over calendar content. */
export default forwardRef<HTMLDivElement, { event: SchedEvent; action: EventOverlapAction; onResolve: () => void }>(function EventOverlapZone({ event, action, onResolve }, ref) {
  const t = useT();
  const key = overlapSuggestionKey(event, action.peer);
  const discarded = useStore((state) => state.retention.discardedOverlapSuggestions?.includes(key));
  const discard = useStore((state) => state.discardOverlapSuggestion);
  const reduceMotion = useReducedMotion();
  const related = action.kind === "related";
  const label = related ? t("calendar.merge") : t("overlap.fix");
  const tint = related ? "var(--accent-soft)" : "#e8b77b";
  if (discarded) return null;
  return <div ref={ref} className="event-stack-joint" data-overlap-zone={action.kind}>
    <span className="event-stack-joint-label" style={{ color: "var(--text-dim)" }}>
      {related ? <GitMerge size={11} aria-hidden /> : <Clock3 size={11} aria-hidden />}
      <span className="event-stack-joint-label-text">{related ? t("calendar.related") : t("calendar.timeOverlap")}</span>
    </span>
    <span className="event-stack-joint-rule" aria-hidden />
    <button type="button" className="event-stack-joint-action event-stack-discard"
      aria-label={`${t("calendar.discardSuggestion")}: ${event.title} · ${action.peer.title}`}
      onPointerDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); haptics.selection(); discard(event, action.peer); }}>
      {t("calendar.discard")}
    </button>
    <motion.button data-kind={action.kind} type="button" aria-label={`${label}: ${event.title} · ${action.peer.title}`} title={`${event.title} · ${action.peer.title}`}
      onPointerDown={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); haptics.impact("light"); onResolve(); }}
      whileTap={reduceMotion ? undefined : { scale: 0.96 }}
      className="event-stack-joint-action" style={{ color: tint }}>
      {label}<ArrowUpRight size={12} aria-hidden />
    </motion.button>
  </div>;
});
