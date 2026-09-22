import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import type { SchedEvent } from "../lib/types";
import { fmtTime, isTimedEvent, toMin } from "../lib/date";

type RailPosition = { key: string; top: number; visible: boolean };

const eventKey = (event: SchedEvent) => `${event.id}:${event.date}:${event.start}`;

/**
 * A transient time overlay for agenda cards.
 *
 * The rail deliberately does not reserve a column. The cards remain full width and
 * the overlay follows their real DOM positions, so it reads as context for the
 * events currently being browsed instead of as a second calendar beside them.
 */
export default function DayTimeRail({ dateISO, events }: { dateISO: string; events: SchedEvent[] }) {
  const railRef = useRef<HTMLDivElement>(null);
  const scrollEndTimer = useRef<number | null>(null);
  const [isScrolling, setIsScrolling] = useState(false);
  const [layoutTick, setLayoutTick] = useState(0);
  const [visibleKeys, setVisibleKeys] = useState<Set<string>>(new Set());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const eventKeys = useMemo(() => events.map(eventKey).join("|"), [events]);

  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const rail = railRef.current;
    const host = rail?.parentElement;
    if (!rail || !host) return;

    const cards = () => Array.from(host.querySelectorAll<HTMLElement>("[data-time-rail-key]"));
    const refreshLayout = () => setLayoutTick((value) => value + 1);
    const markScrolling = () => {
      setIsScrolling(true);
      refreshLayout();
      if (scrollEndTimer.current !== null) window.clearTimeout(scrollEndTimer.current);
      scrollEndTimer.current = window.setTimeout(() => setIsScrolling(false), 650);
    };

    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      setVisibleKeys((previous) => {
        const next = new Set(previous);
        entries.forEach((entry) => {
          const key = (entry.target as HTMLElement).dataset.timeRailKey;
          if (!key) return;
          if (entry.isIntersecting) next.add(key);
          else next.delete(key);
        });
        return next;
      });
    }, { threshold: [0, 0.01] });

    cards().forEach((card) => observer?.observe(card));
    window.addEventListener("scroll", markScrolling, { passive: true });
    document.addEventListener("scroll", markScrolling, { passive: true, capture: true });
    window.addEventListener("resize", refreshLayout);
    const frame = window.requestAnimationFrame(refreshLayout);

    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("scroll", markScrolling);
      document.removeEventListener("scroll", markScrolling, { capture: true });
      window.removeEventListener("resize", refreshLayout);
      if (scrollEndTimer.current !== null) window.clearTimeout(scrollEndTimer.current);
    };
  }, [dateISO, eventKeys]);

  // The tick makes the rail re-read card positions during a scroll. It is intentionally
  // kept local so this visual aid never causes Today or Calendar to re-render.
  void layoutTick;

  const now = dayjs(nowMs);
  const timed = events.filter((event) => isTimedEvent(event) && event.date === dateISO && event.start && event.end);
  const host = railRef.current?.parentElement;
  const hostRect = host?.getBoundingClientRect();
  const cardPositions = new Map<string, { top: number; height: number; visible: boolean }>();

  if (host && hostRect) {
    host.querySelectorAll<HTMLElement>("[data-time-rail-key]").forEach((card) => {
      const key = card.dataset.timeRailKey;
      if (!key) return;
      const rect = card.getBoundingClientRect();
      cardPositions.set(key, {
        top: Math.max(0, rect.top - hostRect.top),
        height: rect.height,
        visible: visibleKeys.has(key),
      });
    });
  }

  const positions: RailPosition[] = timed
    .map((event) => {
      const position = cardPositions.get(eventKey(event));
      return position ? { key: eventKey(event), top: position.top, visible: position.visible } : null;
    })
    .filter((position): position is RailPosition => position !== null);

  const minute = now.hour() * 60 + now.minute();
  const active = timed.find((event) => event.date === now.format("YYYY-MM-DD") && toMin(event.start) <= minute && toMin(event.end) > minute);
  const activePosition = active ? cardPositions.get(eventKey(active)) : undefined;
  const todayPositions = timed
    .map((event) => ({ event, position: cardPositions.get(eventKey(event)) }))
    .filter((entry): entry is { event: SchedEvent; position: { top: number; height: number; visible: boolean } } => Boolean(entry.position))
    .sort((a, b) => toMin(a.event.start) - toMin(b.event.start));
  let currentPosition: number | null = null;
  if (dateISO === now.format("YYYY-MM-DD") && todayPositions.length > 0) {
    if (activePosition) {
      currentPosition = activePosition.top + Math.min(22, Math.max(10, activePosition.height * 0.18));
    } else {
      const nextIndex = todayPositions.findIndex(({ event }) => toMin(event.start) > minute);
      if (nextIndex === 0) {
        currentPosition = Math.max(8, todayPositions[0].position.top - 18);
      } else if (nextIndex === -1) {
        const last = todayPositions[todayPositions.length - 1].position;
        currentPosition = last.top + last.height;
      } else {
        const previous = todayPositions[nextIndex - 1];
        const next = todayPositions[nextIndex];
        const span = Math.max(1, toMin(next.event.start) - toMin(previous.event.start));
        const progress = Math.max(0, Math.min(1, (minute - toMin(previous.event.start)) / span));
        currentPosition = previous.position.top + (next.position.top - previous.position.top) * progress;
      }
    }
  }
  const showLabels = isScrolling && positions.some((position) => position.visible);

  return (
    <div
      ref={railRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-30 overflow-hidden transition-opacity duration-300"
      style={{ opacity: isScrolling ? 1 : 0 }}
    >
      {/* Keep the rail itself transparent. A full-height backdrop here creates a
          visible rectangular cut whenever it ends over an event card. */}
      <div className="absolute left-[48px] top-0 bottom-0 w-px" style={{ background: "linear-gradient(180deg, transparent, color-mix(in srgb, var(--accent) 48%, transparent) 12%, color-mix(in srgb, var(--accent) 48%, transparent) 88%, transparent)" }} />

      <AnimatePresence initial={false}>
        {showLabels && positions.filter((position) => position.visible).map((position) => {
          const event = timed.find((candidate) => eventKey(candidate) === position.key);
          if (!event) return null;
          return (
            <motion.div
              key={position.key}
              initial={{ opacity: 0, x: -7 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -7 }}
              transition={{ duration: 0.16 }}
              className="absolute left-0 flex items-center"
              style={{ top: position.top, transform: "translateY(-50%)" }}
            >
              <span className="rounded-full px-2 py-1 text-[10px] font-black tabular-nums whitespace-nowrap" style={{ background: "color-mix(in srgb, var(--card) 78%, transparent)", color: "var(--text)", border: "1px solid color-mix(in srgb, var(--accent) 45%, var(--card-border))", boxShadow: "0 3px 10px rgba(0,0,0,0.16)" }}>
                {fmtTime(event.start)}
              </span>
            </motion.div>
          );
        })}
      </AnimatePresence>

      {currentPosition !== null && (
        <motion.div
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: isScrolling ? 1 : 0, scale: 1 }}
          transition={{ duration: 0.18 }}
          className="absolute left-[48px] z-10"
          style={{ top: currentPosition, transform: "translate(-50%, -50%)" }}
        >
          <span className="block w-3 h-3 rounded-full" style={{ background: "#ff6b6b", border: "2px solid var(--bg-soft)", boxShadow: "0 0 0 3px rgba(255,107,107,0.22), 0 0 12px rgba(255,107,107,0.72)" }} />
          <span className="absolute left-3 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[8px] font-black tabular-nums" style={{ background: "#ff6b6b", color: "#1e0b0b" }}>{fmtTime(now.format("HH:mm"))}</span>
        </motion.div>
      )}
    </div>
  );
}
