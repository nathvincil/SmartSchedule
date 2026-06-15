import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { Children, useEffect } from "react";
import { createPortal } from "react-dom";
import { haptics } from "../lib/haptics";
import { useBackHandler } from "../lib/backButton";

export const spring = { type: "spring" as const, stiffness: 380, damping: 30 };
export const softSpring = { type: "spring" as const, stiffness: 200, damping: 26 };
export const fadeUp = {
  hidden: { opacity: 0, y: 14, scale: 0.985 },
  show: { opacity: 1, y: 0, scale: 1 },
};

export function MotionStack({
  children,
  className = "",
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduceMotion = useReducedMotion();
  // Staggered fade-in often never runs on iOS after onboarding → invisible content.
  if (reduceMotion) return <div className={className}>{children}</div>;
  return (
    <motion.div
      initial={false}
      animate="show"
      variants={{
        hidden: {},
        show: { transition: { delayChildren: delay, staggerChildren: 0.04 } },
      }}
      className={className}
    >
      {Children.toArray(children).map((child, i) => (
        <motion.div key={i} variants={{ hidden: { opacity: 1, y: 0, scale: 1 }, show: { opacity: 1, y: 0, scale: 1 } }} transition={spring}>
          {child}
        </motion.div>
      ))}
    </motion.div>
  );
}

/** A button that scales on press and fires a haptic. */
export function Tap({
  children,
  onClick,
  className = "",
  haptic = "light",
  disabled,
  style,
  ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  className?: string;
  haptic?: "light" | "medium" | "heavy" | "selection" | "none";
  disabled?: boolean;
  style?: React.CSSProperties;
  ariaLabel?: string;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.button
      aria-label={ariaLabel}
      whileHover={!disabled && !reduceMotion ? { y: -1 } : undefined}
      whileTap={{ scale: disabled ? 1 : 0.94 }}
      transition={spring}
      disabled={disabled}
      style={style}
      onClick={() => {
        if (disabled) return;
        if (haptic === "selection") haptics.selection();
        else if (haptic !== "none") haptics.impact(haptic);
        onClick?.();
      }}
      className={className}
    >
      {children}
    </motion.button>
  );
}

export function PrimaryButton({
  children,
  onClick,
  disabled,
  loading,
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
}) {
  return (
    <Tap
      onClick={onClick}
      disabled={disabled || loading}
      haptic="medium"
      className={`w-full min-h-[52px] rounded-2xl px-3 py-3.5 font-semibold text-[15px] leading-tight text-white relative overflow-hidden flex items-center justify-center text-center ${className}`}
      style={{
        background: disabled ? "var(--fill-2)" : "var(--grad)",
        opacity: disabled ? 0.5 : 1,
        boxShadow: disabled ? "none" : "0 10px 30px -10px color-mix(in srgb, var(--accent) 60%, transparent)",
      }}
    >
      {loading ? <Spinner /> : children}
    </Tap>
  );
}

export function Spinner({ size = 20 }: { size?: number }) {
  return (
    <span className="inline-flex items-center justify-center">
      <motion.span
        style={{
          width: size,
          height: size,
          borderRadius: "50%",
          border: "2px solid rgba(255,255,255,0.3)",
          borderTopColor: "#fff",
          display: "inline-block",
        }}
        animate={{ rotate: 360 }}
        transition={{ repeat: Infinity, duration: 0.7, ease: "linear" }}
      />
    </span>
  );
}

/** Bottom sheet modal with drag-to-dismiss. */
export function Sheet({
  open,
  onClose,
  children,
  title,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: string;
}) {
  useEffect(() => {
    if (open) haptics.impact("light");
  }, [open]);
  // Android back button / edge-swipe dismisses the sheet instead of the app.
  useBackHandler(open, onClose);

  const sheet = (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="fixed inset-0"
            style={{ zIndex: 70, background: "rgba(0,0,0,0.55)", backdropFilter: "blur(4px)" }}
            initial={false}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            className="app-sheet fixed left-0 right-0 bottom-0 mx-auto glass-chrome rounded-t-[28px] overflow-hidden max-w-[100vw]"
            style={{
              maxWidth: "min(540px, 100vw)",
              width: "100%",
              zIndex: 80,
              boxSizing: "border-box",
              paddingBottom: "calc(var(--safe-bottom) + 16px)",
              touchAction: "pan-y",
              overscrollBehavior: "contain",
            }}
            initial={false}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            // No-overshoot ease (iOS-style). A bouncy spring overshot past flush,
            // lifting the sheet's bottom off-screen (the gap) and stuttering.
            transition={{ type: "tween", duration: 0.34, ease: [0.32, 0.72, 0, 1] }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.4 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 120) {
                haptics.impact("light");
                onClose();
              }
            }}
          >
            <div className="flex justify-center pt-3 pb-1">
              <div className="w-10 h-1.5 rounded-full" style={{ background: "rgba(255,255,255,0.2)" }} />
            </div>
            {title && <div className="px-4 sm:px-6 pt-2 pb-1 text-lg font-bold leading-tight break-words min-w-0">{title}</div>}
            <div
              className="app-sheet-content px-4 sm:px-6 pt-2 overflow-y-auto overflow-x-hidden no-scrollbar min-w-0"
              style={{
                maxHeight: "min(78dvh, calc(100dvh - var(--safe-top) - var(--safe-bottom) - 76px))",
                overscrollBehavior: "contain",
                maxWidth: "100%",
              }}
            >
              {children}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );

  if (typeof document === "undefined") return sheet;
  return createPortal(sheet, document.body);
}

/** Animated number that counts up. */
export function Stat({ label, value, suffix = "", color = "#fff" }: { label: string; value: number; suffix?: string; color?: string }) {
  return (
    <div className="flex flex-col">
      <motion.span
        key={value}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={spring}
        className="text-2xl font-bold tabular-nums"
        style={{ color }}
      >
        {value}
        {suffix}
      </motion.span>
      <span className="text-xs mt-0.5" style={{ color: "var(--text-dim)" }}>
        {label}
      </span>
    </div>
  );
}

export function Pill({ children, active, onClick }: { children: ReactNode; active?: boolean; onClick?: () => void }) {
  return (
    <Tap
      haptic="selection"
      onClick={onClick}
      className="px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-colors shrink-0"
      style={{
        background: active ? "var(--grad)" : "var(--fill)",
        color: active ? "#fff" : "var(--text-dim)",
        border: active ? "none" : "1px solid var(--card-border)",
      }}
    >
      {children}
    </Tap>
  );
}
