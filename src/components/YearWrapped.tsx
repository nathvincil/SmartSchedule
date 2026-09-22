import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import { X, ChevronRight, Clock, MapPin, Coffee, Sunrise, Moon, CalendarHeart, PartyPopper, Share2 } from "lucide-react";
import { shareCard } from "../lib/shareCard";
import { useStore } from "../lib/store";
import { useBackHandler } from "../lib/backButton";
import { computeWrapped, estimateYearDistanceKm, wrappedIsMeaningful, wrappedSeasonYear, type WrappedStats } from "../lib/stats";
import { isMarketingDemo } from "../lib/marketingDemo";
import { geocode } from "../lib/maps";
import { CATEGORY_META } from "../lib/theme";
import { CheckInCard } from "./CheckIn";
import { Tap } from "./ui";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import type { SchedEvent } from "../lib/types";

// QA escape hatch: force the Wrapped open outside the Dec–mid-Jan window. Set
// VITE_WRAPPED_PREVIEW=true (or run a dev build) to preview it any time of year.
const _ENV = (import.meta as unknown as { env?: Record<string, string | undefined> & { DEV?: boolean } }).env || {};
const WRAPPED_PREVIEW = !isMarketingDemo() && (!!_ENV.DEV || _ENV.VITE_WRAPPED_PREVIEW === "true");

// ── slide model ──────────────────────────────────────────────────────────────
interface Slide {
  bg: string; // gradient
  icon: React.ReactNode;
  kicker: string;
  big: string;
  sub: string;
  foot?: string;
}

function weekdayName(i: number) {
  return dayjs().day(i).format("dddd");
}

function buildSlides(w: WrappedStats, distanceKm: number | null, t: (k: string) => string): Slide[] {
  const cat = w.topCategory;
  const catLabel = cat ? (t(`area.${cat.category}`) || cat.category) : "";
  const catEmoji = cat ? (CATEGORY_META[cat.category as keyof typeof CATEGORY_META]?.emoji ?? "📌") : "📌";
  const slides: Slide[] = [];

  slides.push({
    bg: "linear-gradient(160deg,#7c5cff,#18e0c8)",
    icon: <CalendarHeart size={34} color="#fff" />,
    kicker: `${w.year}`,
    big: "Your year,\nwrapped",
    sub: "Let's relive how you spent your time.",
    foot: "Swipe or tap →",
  });

  slides.push({
    bg: "linear-gradient(160deg,#ff7a45,#ff4d8d)",
    icon: <Clock size={34} color="#fff" />,
    kicker: "Time on the calendar",
    big: `${w.totalHours.toLocaleString()} h`,
    sub: `across ${w.totalEvents.toLocaleString()} events. That's ${Math.round(w.totalHours / 24)} full days you planned out.`,
    foot: w.totalHours > 600 ? "You don't do idle. 🫡" : "Every hour, intentional.",
  });

  slides.push({
    bg: "linear-gradient(160deg,#3b82f6,#22d3ee)",
    icon: <Coffee size={34} color="#fff" />,
    kicker: "Breathing room",
    big: `${w.freeHours.toLocaleString()} h`,
    sub: "of unscheduled, do-whatever-you-want time. The space between the plans.",
    foot: w.freeHours < w.totalHours ? "More booked than free — careful. 👀" : "You protected your downtime. 🌿",
  });

  if (distanceKm && distanceKm > 1) {
    slides.push({
      bg: "linear-gradient(160deg,#22c55e,#a3e635)",
      icon: <MapPin size={34} color="#fff" />,
      kicker: "Places you showed up",
      big: `${distanceKm.toLocaleString()} km`,
      sub: `moving between ${w.locationsVisited} different spots. ${distanceKm > 200 ? "That's a road trip's worth." : "One step at a time."}`,
      foot: "And you made it to all of them.",
    });
  } else if (w.locationsVisited > 0) {
    slides.push({
      bg: "linear-gradient(160deg,#22c55e,#a3e635)",
      icon: <MapPin size={34} color="#fff" />,
      kicker: "Out in the world",
      big: `${w.locationsVisited}`,
      sub: `different places on your calendar this year.`,
      foot: "You showed up.",
    });
  }

  if (w.busiestDay) {
    slides.push({
      bg: "linear-gradient(160deg,#f43f5e,#a855f7)",
      icon: <CalendarHeart size={34} color="#fff" />,
      kicker: "Your most-booked day",
      big: dayjs(w.busiestDay.date).format("MMM D"),
      sub: `${Math.round(w.busiestDay.hours)} hours in a single day.${w.busiestWeekday != null ? ` And ${weekdayName(w.busiestWeekday)}s were your busiest weekday.` : ""}`,
      foot: w.busiestDay.hours > 10 ? "How are you still standing? 😮‍💨" : "A day well spent.",
    });
  }

  if (cat) {
    slides.push({
      bg: "linear-gradient(160deg,#8b5cf6,#ec4899)",
      icon: <span className="text-4xl">{catEmoji}</span>,
      kicker: "Where your hours went",
      big: catLabel,
      sub: `${Math.round(cat.hours)} hours — your number one this year.`,
      foot: "No surprise there, right?",
    });
  }

  if (w.earlyStarts > w.lateNights && w.earlyStarts > 0) {
    slides.push({
      bg: "linear-gradient(160deg,#f59e0b,#fde047)",
      icon: <Sunrise size={34} color="#fff" />,
      kicker: "Turns out…",
      big: "Early bird",
      sub: `${w.earlyStarts} events before 8am. The world was still asleep.`,
      foot: "Respect. ☀️",
    });
  } else if (w.lateNights > 0) {
    slides.push({
      bg: "linear-gradient(160deg,#1e1b4b,#6d28d9)",
      icon: <Moon size={34} color="#fff" />,
      kicker: "Turns out…",
      big: "Night owl",
      sub: `${w.lateNights} events starting after 9pm. The night was yours.`,
      foot: "We see you. 🌙",
    });
  }

  if (w.checkInCount > 0 || w.completedEvents > 0) {
    slides.push({
      bg: "linear-gradient(160deg,#fb923c,#ef4444)",
      icon: <CalendarHeart size={34} color="#fff" />,
      kicker: "Showing up for yourself",
      big: `${w.completedEvents.toLocaleString()} done`,
      sub: `${w.checkInCount} tune-ins, ${w.completedEvents} things you marked done. ${w.moodGood >= w.moodRough ? "Mostly good days." : "Some rough ones — and you kept going."}`,
      foot: "That's the quiet work paying off.",
    });
  }

  slides.push({
    bg: "linear-gradient(160deg,#7c5cff,#18e0c8)",
    icon: <PartyPopper size={34} color="#fff" />,
    kicker: "That was your year",
    big: `${w.daysActive} active days`,
    sub: "Here's to the next one — may it be even more yours.",
    foot: "Tap to close",
  });

  return slides;
}

// ── full-screen story sheet ──────────────────────────────────────────────────
export function WrappedSheet({ open, onClose, stats }: { open: boolean; onClose: () => void; stats: WrappedStats }) {
  const t = useT();
  const events = useStore((s) => s.events);
  const [distance, setDistance] = useState<number | null>(null);
  const [i, setI] = useState(0);

  // best-effort distance enrichment
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    estimateYearDistanceKm(events, stats.year, (q) => geocode(q).then((g) => (g ? { lat: g.lat, lon: g.lon } : null)))
      .then((km) => { if (!cancelled) setDistance(km); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, stats.year, events]);

  useEffect(() => { if (open) setI(0); }, [open]);
  // Android back closes the story (not the app).
  useBackHandler(open, onClose);

  const slides = useMemo(() => buildSlides(stats, distance, t), [stats, distance, t]);
  const slide = slides[Math.min(i, slides.length - 1)];

  const next = () => {
    if (i >= slides.length - 1) { haptics.impact("light"); onClose(); return; }
    haptics.selection();
    setI((v) => v + 1);
  };
  const prev = () => { if (i > 0) { haptics.selection(); setI((v) => v - 1); } };

  const [sharing, setSharing] = useState(false);
  const onShare = async () => {
    if (sharing) return;
    setSharing(true);
    haptics.impact("light");
    try {
      await shareCard(
        { kicker: slide.kicker, big: slide.big, sub: slide.sub },
        `My ${stats.year} on Fasti 📅`,
      );
    } finally {
      setSharing(false);
    }
  };

  // Render through a portal to <body> so the full-screen story escapes every
  // in-page stacking context (header layers, the z-0 content wrapper, etc.) and
  // always sits above the whole app — including the bottom dock.
  const tree = (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[60] overflow-hidden"
          style={{ background: "#06060a", touchAction: "none" }}
          // base is opaque from frame 1 (no app peek on open); we fade out on close
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
        >
          {/* Persistent gradient backdrop — crossfades between slides so the app
              behind is NEVER revealed (no bleed-through). */}
          <AnimatePresence>
            <motion.div
              key={`bg-${i}`}
              className="absolute inset-0"
              style={{ background: slide.bg }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.45, ease: "easeInOut" }}
            />
          </AnimatePresence>
          {/* soft depth: top + bottom darkening for legibility */}
          <div className="absolute inset-0 pointer-events-none" style={{ background: "linear-gradient(to bottom, rgba(0,0,0,0.22), transparent 22%, transparent 70%, rgba(0,0,0,0.28))" }} />

          {/* Transparent gesture layer — captures swipe + tap. It moves nothing
              visible, so dragging can't reveal anything behind. */}
          <motion.div
            className="absolute inset-0 z-20"
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.2}
            dragMomentum={false}
            onDragEnd={(_, info) => {
              if (info.offset.x < -55) next();
              else if (info.offset.x > 55) prev();
            }}
            onTap={(_, info) => {
              const w = typeof window !== "undefined" ? window.innerWidth : 400;
              if (info.point.x < w * 0.32) prev();
              else next();
            }}
          />

          {/* progress segments */}
          <div className="absolute inset-x-0 top-0 z-30 flex gap-1.5 px-4 pointer-events-none" style={{ paddingTop: "max(env(safe-area-inset-top,0px), 16px)" }}>
            {slides.map((_, idx) => (
              <div key={idx} className="flex-1 rounded-full overflow-hidden" style={{ height: 3, background: "rgba(255,255,255,0.3)" }}>
                <motion.div
                  className="h-full rounded-full"
                  style={{ background: "#fff", transformOrigin: "left" }}
                  initial={false}
                  animate={{ scaleX: idx <= i ? 1 : 0 }}
                  transition={{ duration: 0.3, ease: "easeOut" }}
                />
              </div>
            ))}
          </div>

          {/* share + close */}
          <div className="absolute right-3 z-40 flex items-center gap-2" style={{ top: "max(env(safe-area-inset-top,0px), 16px)" }}>
            <Tap haptic="medium" onClick={onShare} ariaLabel="Share this card" className="h-9 px-3 rounded-full flex items-center justify-center gap-1.5 text-[13px] font-bold" style={{ background: "rgba(255,255,255,0.92)", color: "#1a1430", marginTop: 12 }}>
              <Share2 size={15} /> Share
            </Tap>
            <Tap haptic="light" onClick={onClose} ariaLabel="Close" className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,0.22)", marginTop: 12 }}>
              <X size={18} color="#fff" />
            </Tap>
          </div>

          {/* content — centered, framed, responsive; pointer-events off so the
              gesture layer underneath still gets taps/swipes */}
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center text-center pointer-events-none" style={{ paddingLeft: 28, paddingRight: 28, paddingTop: 72, paddingBottom: "calc(env(safe-area-inset-bottom,0px) + 40px)" }}>
            <AnimatePresence mode="wait">
              <motion.div
                key={`c-${i}`}
                initial={{ opacity: 0, y: 16, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.98 }}
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                className="flex flex-col items-center w-full max-w-[20rem]"
              >
                <div className="rounded-3xl flex items-center justify-center mb-6 shrink-0" style={{ width: 72, height: 72, background: "rgba(255,255,255,0.16)", border: "1px solid rgba(255,255,255,0.22)" }}>
                  {slide.icon}
                </div>
                <div className="text-[11.5px] font-bold uppercase tracking-[0.2em] mb-3.5" style={{ color: "rgba(255,255,255,0.82)" }}>{slide.kicker}</div>
                <h2
                  className="font-black text-white whitespace-pre-line break-words text-balance mb-4"
                  style={{ fontSize: "clamp(30px, 8.5vw, 44px)", lineHeight: 1.06, letterSpacing: "-0.01em", textShadow: "0 2px 24px rgba(0,0,0,0.22)" }}
                >
                  {slide.big}
                </h2>
                <p className="text-[15.5px] leading-[1.45] font-medium" style={{ color: "rgba(255,255,255,0.94)" }}>{slide.sub}</p>
                {slide.foot && <p className="text-[13.5px] mt-6 font-semibold" style={{ color: "rgba(255,255,255,0.78)" }}>{slide.foot}</p>}
              </motion.div>
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return typeof document !== "undefined" ? createPortal(tree, document.body) : tree;
}

// ── teaser card that lives in the Today slot ─────────────────────────────────
function WrappedTeaser({ stats, onOpen }: { stats: WrappedStats; onOpen: () => void }) {
  return (
    <Tap haptic="medium" onClick={onOpen} className="w-full text-left">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        whileTap={{ scale: 0.98 }}
        className="relative overflow-hidden rounded-3xl p-4 flex items-center gap-3"
        style={{ background: "linear-gradient(135deg,#7c5cff,#18e0c8)" }}
      >
        <div className="absolute -right-6 -top-8 w-28 h-28 rounded-full" style={{ background: "rgba(255,255,255,0.16)" }} />
        <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,255,255,0.22)" }}>
          <CalendarHeart size={22} color="#fff" />
        </div>
        <div className="flex-1 relative">
          <div className="text-[15px] font-bold text-white">{stats.year} Wrapped is ready</div>
          <div className="text-[12.5px]" style={{ color: "rgba(255,255,255,0.9)" }}>Relive your year — tap to play</div>
        </div>
        <ChevronRight size={18} color="#fff" />
      </motion.div>
    </Tap>
  );
}

// ── swipeable Today header: Wrapped ⇄ check-in ───────────────────────────────
export function DailyHeader({ events }: { events: SchedEvent[] }) {
  const checkIns = useStore((s) => s.checkIns);
  const [sheet, setSheet] = useState(false);
  const [pane, setPane] = useState(0); // 0 = wrapped, 1 = check-in
  const ref = useRef<HTMLDivElement>(null);

  const { stats, available } = useMemo(() => {
    const now = dayjs();
    // Only surfaces in the end-of-year window (Spotify/Apple-Music style). The
    // dev/preview flag forces it open year-round for QA; production is seasonal.
    const year = wrappedSeasonYear(now) ?? (WRAPPED_PREVIEW ? now.year() : null);
    if (year == null) return { stats: null, available: false };
    const w = computeWrapped(events, checkIns, year, now);
    return { stats: w, available: wrappedIsMeaningful(w) };
  }, [events, checkIns]);

  if (!available || !stats) {
    // out of season (or not enough data) — just the daily check-in, as before
    return <CheckInCard events={events} />;
  }

  return (
    <>
      <div
        ref={ref}
        className="relative overflow-x-auto no-scrollbar snap-x snap-mandatory flex gap-3"
        style={{ scrollbarWidth: "none" }}
        onScroll={(e) => {
          const el = e.currentTarget;
          setPane(el.scrollLeft > el.clientWidth * 0.4 ? 1 : 0);
        }}
      >
        <div className="snap-center shrink-0 w-full">
          <WrappedTeaser stats={stats} onOpen={() => setSheet(true)} />
        </div>
        <div className="snap-center shrink-0 w-full">
          <CheckInCard events={events} forceShow />
        </div>
      </div>
      {/* dots */}
      <div className="flex items-center justify-center gap-1.5 -mt-1">
        {[0, 1].map((d) => (
          <div key={d} className="rounded-full transition-all" style={{ width: pane === d ? 16 : 6, height: 6, background: pane === d ? "var(--accent)" : "var(--card-border)" }} />
        ))}
      </div>
      <WrappedSheet open={sheet} onClose={() => setSheet(false)} stats={stats} />
    </>
  );
}
