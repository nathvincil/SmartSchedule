import { useEffect, useRef } from "react";
import { useStore } from "../lib/store";

/**
 * Auto-derives courses from school events (imports, manual adds, AI, calendar
 * pulls) — the school analogue of how the money view live-derives from work
 * events. Debounced and idempotent: once events are linked to a course they
 * stop counting, so it never loops. Also migrates pre-existing school events on
 * first mount. No-ops when there's nothing new to link.
 */
export default function CourseSyncController() {
  const sync = useStore((s) => s.syncCoursesFromSchedule);
  // signature = school events that either need a first course link or carry a stale course id
  const linkableSchool = useStore((s) => {
    const courseIds = new Set(s.courses.map((c) => c.id));
    return s.events.reduce(
      (n, e) => n + (e.category === "school" && !e.courseAutoLinkSuppressed && (!e.courseId || !courseIds.has(e.courseId)) ? 1 : 0),
      0,
    );
  });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => sync(), 700);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [linkableSchool, sync]);

  return null;
}
