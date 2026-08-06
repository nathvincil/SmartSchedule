import { useEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { ChevronLeft, X } from "lucide-react";
import { Tap, PrimaryButton, spring } from "../ui";
import { useTour } from "../../lib/tour/controller";
import { useBackHandler } from "../../lib/backButton";
import { useT } from "../../lib/useT";

type Rect = { top: number; left: number; width: number; height: number };

const CARD_W = 332;
const PAD = 8; // spotlight breathing room around the target
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export default function TourOverlay() {
  const t = useT();
  const flowId = useTour((s) => s.flowId);
  const stepIndex = useTour((s) => s.stepIndex);
  const steps = useTour((s) => s.steps);
  const next = useTour((s) => s.next);
  const prev = useTour((s) => s.prev);
  const stop = useTour((s) => s.stop);
  const reduce = useReducedMotion();
  const [rect, setRect] = useState<Rect | null>(null);
  const [ready, setReady] = useState(false);

  const active = !!flowId && steps.length > 0;
  const step = active ? steps[stepIndex] : undefined;

  useBackHandler(active, () => {
    if (stepIndex > 0) prev();
    else stop(false);
  });

  // Find the anchor (waiting out lazy screen mounts), scroll it into view, measure
  // it, and keep the rect in sync on scroll/resize. Falls back to a centered card.
  useEffect(() => {
    if (!step) return;
    let cancelled = false;
    let raf = 0;
    const startT = performance.now();
    let el: HTMLElement | null = null;
    let ro: ResizeObserver | null = null;
    setReady(false);
    setRect(null);

    if (step.anchor === "none") {
      setReady(true);
      return;
    }

    const measure = () => {
      if (!el || cancelled) return;
      const r = el.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    const onScrollResize = () => measure();

    const attach = (found: HTMLElement) => {
      el = found;
      try {
        found.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
      } catch {
        /* scrollIntoView options unsupported on some webviews */
      }
      window.setTimeout(() => {
        if (cancelled) return;
        measure();
        setReady(true);
        window.addEventListener("scroll", onScrollResize, true);
        window.addEventListener("resize", onScrollResize);
        try {
          ro = new ResizeObserver(onScrollResize);
          ro.observe(found);
        } catch {
          /* ResizeObserver unavailable */
        }
      }, reduce ? 0 : 260);
    };

    const find = () => {
      if (cancelled) return;
      const found = document.querySelector(`[data-tour="${step.anchor}"]`) as HTMLElement | null;
      if (found) {
        attach(found);
        return;
      }
      if (performance.now() - startT > 1600) {
        setReady(true); // give up → centered card fallback
        return;
      }
      raf = requestAnimationFrame(find);
    };
    raf = requestAnimationFrame(find);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScrollResize, true);
      window.removeEventListener("resize", onScrollResize);
      ro?.disconnect();
    };
  }, [flowId, stepIndex, step?.anchor, reduce]);

  if (!active || !step || typeof document === "undefined") return null;

  const isLast = stepIndex >= steps.length - 1;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const hasSpot = ready && !!rect && rect.width > 0;
  const compactHeight = vh < 480;

  // card placement: when anchored, pin above/below the target with absolute px
  // coords (NOT translate — framer-motion owns `transform` for the enter animation).
  // When unanchored, the card is centered by a flex wrapper in the tree below.
  let cardPos: CSSProperties = {};
  if (hasSpot && rect) {
    const left = clamp(rect.left + rect.width / 2 - CARD_W / 2, 16, Math.max(16, vw - CARD_W - 16));
    const targetExtendsBeyondViewport = rect.top < 0 || rect.top + rect.height > vh;
    if (compactHeight || targetExtendsBeyondViewport) {
      // Landscape phones have too little vertical room to safely infer the
      // card height from a fixed constant. Oversized targets can likewise make
      // above/below placement land off-screen. Pinning the card keeps every
      // line and control reachable while the spotlight remains visible.
      cardPos = { left, bottom: 16 };
    } else {
      const placeBelow = step.placement === "bottom" ? true : step.placement === "top" ? false : rect.top + rect.height < vh * 0.5;
      cardPos = placeBelow
        ? { left, top: Math.min(rect.top + rect.height + 14, vh - 220) }
        : { left, bottom: Math.max(16, vh - rect.top + 14) };
    }
  }

  const card = (
    <motion.div
      role="dialog"
      aria-modal="true"
      key={`${flowId}-${stepIndex}`}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
      transition={spring}
      className={`${hasSpot ? "fixed" : ""} z-[2] rounded-2xl p-4 pointer-events-auto`}
      style={{
        width: `min(${CARD_W}px, calc(100vw - 32px))`,
        background: "var(--card)",
        border: "1px solid var(--card-border)",
        boxShadow: "0 24px 64px -16px rgba(0,0,0,0.75)",
        maxHeight: "calc(100dvh - 32px)",
        overflowY: "auto",
        overscrollBehavior: "contain",
        ...cardPos,
      }}
    >
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-1.5">
          {steps.map((_, i) => (
            <span
              key={i}
              className="rounded-full transition-all"
              style={{
                width: i === stepIndex ? 18 : 6,
                height: 6,
                background: i === stepIndex ? "var(--grad)" : i < stepIndex ? "var(--accent-soft)" : "var(--fill-2)",
              }}
            />
          ))}
        </div>
        <Tap haptic="light" ariaLabel="Skip tour" onClick={() => stop(false)} className="w-7 h-7 -mr-1 rounded-full flex items-center justify-center" style={{ color: "var(--text-dim)" }}>
          <X size={15} />
        </Tap>
      </div>

      {step.title && <h3 className="text-[16px] font-bold leading-tight mb-1">{t(step.title)}</h3>}
      <p className="text-[13.5px] leading-relaxed" style={{ color: "var(--text-dim)" }}>{t(step.body)}</p>

      <div className="flex items-center gap-2 mt-4">
        {stepIndex > 0 ? (
          <Tap haptic="light" onClick={() => prev()} className="h-10 px-3 rounded-xl flex items-center justify-center gap-1 text-[13px] font-semibold" style={{ background: "var(--fill)", color: "var(--text)" }}>
            <ChevronLeft size={15} /> Back
          </Tap>
        ) : (
          <Tap haptic="light" onClick={() => stop(false)} className="h-10 px-3 rounded-xl flex items-center justify-center text-[13px] font-semibold" style={{ color: "var(--text-dim)" }}>
            Skip
          </Tap>
        )}
        <div className="flex-1">
          <PrimaryButton onClick={() => next()}>{isLast ? "Done" : "Next"}</PrimaryButton>
        </div>
      </div>
    </motion.div>
  );

  const tree = (
    <div className="fixed inset-0 z-[200]" aria-live="polite">
      {/* Dim layer — captures taps so the app underneath isn't accidentally hit.
          Tapping the backdrop is a no-op (explicit Skip/Next only). */}
      <motion.div
        className="absolute inset-0"
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reduce ? 0 : 0.2 }}
        onClick={(e) => e.stopPropagation()}
      >
        {hasSpot && rect ? (
          <svg className="absolute inset-0 w-full h-full" style={{ pointerEvents: "none" }}>
            <defs>
              <mask id="fasti-tour-mask">
                <rect x="0" y="0" width="100%" height="100%" fill="white" />
                <rect
                  x={clamp(rect.left - PAD, 0, vw)}
                  y={clamp(rect.top - PAD, 0, vh)}
                  width={rect.width + PAD * 2}
                  height={rect.height + PAD * 2}
                  rx="16"
                  fill="black"
                />
              </mask>
            </defs>
            <rect x="0" y="0" width="100%" height="100%" fill="rgba(0,0,0,0.72)" mask="url(#fasti-tour-mask)" />
            <rect
              x={clamp(rect.left - PAD, 0, vw)}
              y={clamp(rect.top - PAD, 0, vh)}
              width={rect.width + PAD * 2}
              height={rect.height + PAD * 2}
              rx="16"
              fill="none"
              stroke="var(--accent-soft)"
              strokeWidth="2"
            />
          </svg>
        ) : (
          <div className="absolute inset-0" style={{ background: "rgba(0,0,0,0.72)" }} />
        )}
      </motion.div>
      {hasSpot ? (
        card
      ) : (
        <div className="absolute inset-0 flex items-center justify-center p-4 pointer-events-none">{card}</div>
      )}
    </div>
  );

  return createPortal(<AnimatePresence>{tree}</AnimatePresence>, document.body);
}
