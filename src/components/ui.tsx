import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import type { CSSProperties, ReactNode } from "react";
import type { HTMLMotionProps } from "motion/react";
import { Children, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { haptics } from "../lib/haptics";
import { useBackHandler } from "../lib/backButton";
import { ACCENT_META, themeCssVariables, type Accent } from "../lib/tiers";
import { isAndroidNative } from "../lib/platform";

export const spring = { type: "spring" as const, stiffness: 380, damping: 30 };
export const softSpring = { type: "spring" as const, stiffness: 200, damping: 26 };
export const playfulSpring = { type: "spring" as const, stiffness: 420, damping: 22, mass: 0.9 };

/**
 * How far a concurrent event card may tuck under the one before it, in px.
 *
 * Measured from the rendered lists: the shortest event card is 56px tall and its
 * title/time row ends 39px below the card's top edge. A tuck deeper than ~16px
 * therefore starts slicing the title of the card underneath — which is what made a
 * stack of overlapping events unreadable. Capping at 16px keeps every card's title and
 * time legible while the offset (plus the opaque backing and lift shadow) still reads
 * as "these run at the same time". The amber border and Fix pill — not the depth of
 * the tuck — are what mark a real own-vs-own conflict.
 *
 * Shared by the Today list and the calendar day list so the two never drift apart.
 */
export const MAX_OVERLAP_TUCK = 16;
// Tab changes should feel immediate. Keep this to a compositor-friendly opacity
// fade only; translating/scaling a full screen of cards forces expensive layout
// and can briefly show the outgoing and incoming surfaces together.
export const pageTransition = { duration: 0.14, ease: "easeOut" } as const;
export const fadeUp = {
  hidden: { opacity: 0, y: 14, scale: 0.985 },
  show: { opacity: 1, y: 0, scale: 1 },
};

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

let sheetStack: symbol[] = [];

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
  if (reduceMotion || isAndroidNative) return <div className={className}>{children}</div>;
  // Each child animates independently with a manual stagger delay — NO parent-variant
  // orchestration. Android uses the same resting layout but skips this entrance work so
  // a long Home screen does not animate a whole subtree at once on lower-power devices.
  // The static opacity:1 keeps the resting state visible regardless.
  return (
    <div className={className}>
      {Children.toArray(children).map((child, i) => (
        <motion.div
          key={i}
          style={{ opacity: 1 }}
          initial={{ opacity: 0, y: 14, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ ...playfulSpring, delay: delay + i * 0.04 }}
        >
          {child}
        </motion.div>
      ))}
    </div>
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
  ariaPressed,
  ariaExpanded,
  ariaControls,
  type = "button",
  ...buttonProps
}: {
  children: ReactNode;
  onClick?: () => void;
  className?: string;
  haptic?: "light" | "medium" | "heavy" | "selection" | "none";
  disabled?: boolean;
  style?: CSSProperties;
  ariaLabel?: string;
  ariaPressed?: boolean;
  ariaExpanded?: boolean;
  ariaControls?: string;
  type?: "button" | "submit" | "reset";
} & Omit<HTMLMotionProps<"button">, "children" | "disabled" | "onClick" | "style" | "type">) {
  const reduceMotion = useReducedMotion();
  const lightweightPress = reduceMotion || isAndroidNative;
  return (
    <motion.button
      {...buttonProps}
      type={type}
      aria-label={ariaLabel ?? buttonProps["aria-label"]}
      aria-pressed={ariaPressed ?? buttonProps["aria-pressed"]}
      aria-expanded={ariaExpanded ?? buttonProps["aria-expanded"]}
      aria-controls={ariaControls ?? buttonProps["aria-controls"]}
      whileHover={!disabled && !lightweightPress ? { y: -1 } : undefined}
      whileTap={disabled || lightweightPress ? undefined : { scale: 0.94, y: 1, filter: "brightness(0.98)" }}
      transition={lightweightPress ? undefined : playfulSpring}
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
  const reduceMotion = useReducedMotion();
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
        animate={reduceMotion ? undefined : { rotate: 360 }}
        transition={reduceMotion ? undefined : { repeat: Infinity, duration: 0.7, ease: "linear" }}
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
  headerAction,
  presentation = "default",
  fullScreen = false,
  dragHandleOnly = false,
  themeMode,
  themeAccent,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: string;
  headerAction?: ReactNode;
  presentation?: "default" | "deliberate";
  /** Expand the dialog to the full viewport for long, high-intent flows. */
  fullScreen?: boolean;
  /** Keep content gestures available for sheets with horizontal/vertical scrollers. */
  dragHandleOnly?: boolean;
  /** Optional local theme scope for previews; normal sheets inherit the app theme. */
  themeMode?: "light" | "dark";
  themeAccent?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => haptics.impact("light"), presentation === "deliberate" ? 360 : 0);
    return () => window.clearTimeout(timer);
  }, [open, presentation]);
  // Android back button / edge-swipe dismisses the sheet instead of the app.
  useBackHandler(open, onClose);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const instanceRef = useRef<symbol>(Symbol("sheet"));
  const onCloseRef = useRef(onClose);
  const scopedThemeStyle = themeAccent ? themeCssVariables(themeAccent as Accent) : {};
  const scopedThemeMotion = themeAccent ? ACCENT_META[themeAccent as Accent]?.motion : undefined;
  const scopedThemePattern = themeAccent ? ACCENT_META[themeAccent as Accent]?.pattern : undefined;

  const handleDragEnd = (_event: unknown, info: { offset: { y: number } }) => {
    if (info.offset.y > 120) {
      haptics.impact("light");
      onCloseRef.current();
    }
  };

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const instance = instanceRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheetStack.push(instance);

    const isTopSheet = () => sheetStack[sheetStack.length - 1] === instance;
    const focusFirstElement = () => {
      const dialog = dialogRef.current;
      if (!dialog || !isTopSheet()) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        .filter((el) => !el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true");
      (focusable[0] ?? dialog).focus({ preventScroll: true });
    };
    const frame = window.requestAnimationFrame(focusFirstElement);

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopSheet()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        .filter((el) => !el.hasAttribute("disabled") && el.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      sheetStack = sheetStack.filter((item) => item !== instance);
      if (previousFocus && document.contains(previousFocus)) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open]);

  const sheet = (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="fixed inset-0"
            style={{ zIndex: 70, background: "rgba(0,0,0,0.55)", backdropFilter: isAndroidNative ? "none" : "blur(4px)" }}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: presentation === "deliberate" ? 0.58 : 0.38, ease: [0.22, 1, 0.36, 1] }}
            onClick={onClose}
          />
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            aria-label={title ? undefined : "Dialog"}
            tabIndex={-1}
            className={`app-sheet fixed left-0 right-0 ${fullScreen ? "top-0" : "bottom-0"} mx-auto glass-chrome ${fullScreen ? "rounded-none" : "rounded-t-[28px]"} overflow-hidden max-w-[100vw]`}
            data-sheet-fullscreen={fullScreen ? "true" : undefined}
            data-theme={themeMode}
            data-accent={themeAccent}
            data-theme-motion={scopedThemeMotion}
            data-theme-pattern={scopedThemePattern}
            style={{
              ...scopedThemeStyle,
              maxWidth: fullScreen ? "100vw" : "min(var(--sheet-max), calc(100vw - var(--safe-left) - var(--safe-right)))",
              width: "100%",
              height: fullScreen ? "100dvh" : undefined,
              display: fullScreen ? "flex" : undefined,
              flexDirection: fullScreen ? "column" : undefined,
              zIndex: 80,
              boxSizing: "border-box",
              background: themeMode === "light" ? "rgba(248, 249, 255, 0.985)" : themeMode === "dark" ? "rgba(10, 10, 15, 0.985)" : undefined,
              color: themeMode ? "var(--text)" : undefined,
              paddingTop: fullScreen ? "var(--safe-top)" : undefined,
              paddingBottom: "calc(var(--safe-bottom) + 16px)",
              touchAction: "pan-y",
              overscrollBehavior: "contain",
            }}
            initial={{ y: "104%", scale: presentation === "deliberate" ? 0.96 : 0.985 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: "104%", scale: 0.985 }}
            transition={presentation === "deliberate"
              ? { type: "spring", stiffness: 145, damping: 24, mass: 1.15 }
              : { type: "spring", stiffness: 250, damping: 30, mass: 1.05 }}
            drag={fullScreen || dragHandleOnly ? false : "y"}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.4 }}
            onDragEnd={fullScreen || dragHandleOnly ? undefined : handleDragEnd}
          >
            {fullScreen ? null : dragHandleOnly ? (
              <motion.div
                className="flex justify-center pt-3 pb-1 cursor-grab active:cursor-grabbing"
                drag="y"
                dragConstraints={{ top: 0, bottom: 0 }}
                dragElastic={{ top: 0, bottom: 0.4 }}
                onDragEnd={handleDragEnd}
                style={{ touchAction: "none" }}
                aria-hidden="true"
              >
                <div className="w-10 h-1.5 rounded-full" style={{ background: "rgba(255,255,255,0.2)" }} />
              </motion.div>
            ) : (
              <div className="flex justify-center pt-3 pb-1">
                <div className="w-10 h-1.5 rounded-full" style={{ background: "rgba(255,255,255,0.2)" }} />
              </div>
            )}
            {(title || headerAction) && (
              <div className="px-4 sm:px-6 pt-2 pb-1 flex items-start gap-3 min-w-0">
                {title && <div id={titleId} className="flex-1 min-w-0 text-lg font-bold leading-tight break-words">{title}</div>}
                {headerAction}
              </div>
            )}
            <div
              className="app-sheet-content px-4 sm:px-6 pt-2 overflow-y-auto overflow-x-hidden no-scrollbar min-w-0"
              style={{
                maxHeight: "min(78dvh, calc(100dvh - var(--safe-top) - var(--safe-bottom) - 76px))",
                ...(fullScreen ? { flex: "1 1 auto", minHeight: 0, maxHeight: "none" } : {}),
                overscrollBehavior: "contain",
                touchAction: "pan-y",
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
