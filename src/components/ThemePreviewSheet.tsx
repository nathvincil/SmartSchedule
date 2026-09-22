import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  ArrowUpRight,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Crown,
  DollarSign,
  Eye,
  GraduationCap,
  ListChecks,
  MessageCircle,
  Moon,
  Palette,
  Plus,
  Settings2,
  SunMedium,
  UsersRound,
  WalletCards,
  X,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ACCENT_META, themeCssVariables, themeUpgradeTier, type Accent, type ThemeUpgradeTier, type Tier } from "../lib/tiers";
import { PrimaryButton, Sheet, Tap, spring } from "./ui";
import { ThemeBackdrop, ThemeBrandMark } from "./ThemeVisuals";

type PreviewTabId = "today" | "calendar" | "workspace" | "people" | "planner" | "money" | "settings";
type PreviewTab = { id: PreviewTabId; label: string; icon: LucideIcon };

const PREVIEW_TABS: readonly PreviewTab[] = [
  { id: "today", label: "Today", icon: SunMedium },
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "workspace", label: "Workspace", icon: GraduationCap },
  { id: "people", label: "People", icon: UsersRound },
  { id: "planner", label: "Planner", icon: ClipboardList },
  { id: "money", label: "Money", icon: WalletCards },
  { id: "settings", label: "Settings", icon: Settings2 },
];

function currentThemeMode(): "light" | "dark" {
  if (typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "light") return "light";
  return "dark";
}

/** A clean theme swatch for galleries and discovery cards. The full live app
 * render is reserved for the swipeable Preview sheet below. */
export function ThemeTile({ theme, className = "", animated = false }: { theme: Accent; className?: string; animated?: boolean }) {
  const meta = ACCENT_META[theme] || ACCENT_META.default;
  const [primary, secondary] = meta.colors;

  return (
    <div
      aria-hidden="true"
      data-accent={theme}
      data-theme-motion={animated ? meta.motion : undefined}
      data-theme-pattern={meta.pattern}
      className={`theme-tile ${animated ? "theme-motion" : ""} relative overflow-hidden rounded-2xl p-1 shadow-lg ${className}`}
      style={{ ...themeCssVariables(theme), background: `linear-gradient(135deg, ${primary}, ${secondary})` }}
    >
      <ThemeBackdrop theme={theme} compact animated={animated} />
      {animated && <span className="theme-motion-shape" aria-hidden="true" />}
      <div className="relative h-full w-full overflow-hidden rounded-[13px] p-2.5" style={{ background: "linear-gradient(145deg, #101018, #242334)" }}>
        <div className="flex items-center gap-2">
          <ThemeBrandMark theme={theme} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="h-2 w-full rounded-full" style={{ background: `color-mix(in srgb, ${secondary} 78%, white)` }} />
            <div className="mt-2 h-1.5 w-2/3 rounded-full" style={{ background: `color-mix(in srgb, ${primary} 66%, white)` }} />
          </div>
        </div>
        <div className="mt-2 h-4 w-full rounded-lg" style={{ background: `linear-gradient(90deg, ${primary}, ${secondary})` }} />
      </div>
    </div>
  );
}

type PreviewMode = "light" | "dark";

function PreviewShell({ theme, mode, tab, animated, children }: { theme: Accent; mode: PreviewMode; tab: PreviewTab; animated: boolean; children: React.ReactNode }) {
  const Icon = tab.icon;
  const meta = ACCENT_META[theme] || ACCENT_META.default;
  return (
    <div
      data-theme={mode}
      data-accent={theme}
      data-theme-motion={animated ? meta.motion : undefined}
      data-theme-pattern={meta.pattern}
      className={`theme-preview-shell ${animated ? "theme-motion" : ""} relative overflow-hidden rounded-[24px] border shadow-2xl`}
      style={{ ...themeCssVariables(theme), background: "var(--bg)", color: "var(--text)", borderColor: "var(--card-border)" }}
    >
      <ThemeBackdrop theme={theme} animated={animated} />
      {animated && <div className="theme-preview-motion" aria-hidden="true" />}
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <ThemeBrandMark theme={theme} size="sm" />
          <div className="min-w-0">
            <div className="text-[15px] font-bold leading-none">Fasti</div>
            <div className="flex items-center gap-1.5 mt-1 text-[11px] font-semibold" style={{ color: "var(--accent-soft)" }}>
              <Icon size={12} />
              {tab.label}
            </div>
          </div>
        </div>
        <div className="text-[11px] font-semibold tabular-nums" style={{ color: "var(--text-dim)" }}>2:30 PM</div>
      </div>

      <div className="px-4 pb-4 min-h-[276px]">{children}</div>

      <div className="grid grid-cols-6 gap-1 px-3 py-3 border-t" style={{ borderColor: "var(--card-border)", background: "var(--fill)" }}>
        {PREVIEW_TABS.slice(0, 6).map((item) => {
          const NavIcon = item.icon;
          const active = item.id === tab.id;
          return (
            <div key={item.id} className="flex flex-col items-center gap-1 min-w-0" style={{ color: active ? "var(--accent-soft)" : "var(--text-dim)", opacity: active ? 1 : 0.72 }}>
              <NavIcon size={15} />
              <span className="text-[8px] font-semibold truncate max-w-full">{item.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PreviewEvent({ title, time, accent = "var(--accent)" }: { title: string; time: string; accent?: string }) {
  return (
    <div className="flex items-center gap-2.5 rounded-2xl px-3 py-2.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <span className="w-1.5 h-9 rounded-full shrink-0" style={{ background: accent }} />
      <div className="min-w-0 flex-1">
        <div className="text-[12.5px] font-bold truncate">{title}</div>
        <div className="text-[10.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>{time}</div>
      </div>
      <ArrowUpRight size={14} style={{ color: "var(--accent-soft)" }} />
    </div>
  );
}

function PreviewTabContent({ id }: { id: PreviewTabId }) {
  if (id === "today") {
    return (
      <div className="space-y-3">
        <div className="flex items-end justify-between">
          <div>
            <div className="text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>Monday, July 21</div>
            <div className="text-[22px] font-bold leading-tight mt-1">Your day, in focus</div>
          </div>
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--accent) 16%, var(--fill))", color: "var(--accent-soft)" }}>
            <SunMedium size={19} />
          </div>
        </div>
        <div className="rounded-2xl p-3" style={{ background: "var(--grad)", color: "#fff" }}>
          <div className="text-[10px] font-bold uppercase tracking-[0.14em] opacity-80">Up next</div>
          <div className="text-[16px] font-bold mt-1">Study session</div>
          <div className="text-[11px] opacity-85 mt-0.5">2:45 PM · Library</div>
        </div>
        <PreviewEvent title="Work shift" time="5:00 PM – 9:00 PM" />
      </div>
    );
  }

  if (id === "calendar") {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div><div className="text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>Calendar</div><div className="text-[21px] font-bold mt-1">July 2026</div></div>
          <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}><CalendarRange size={17} /></div>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center">
          {["S", "M", "T", "W", "T", "F", "S"].map((day, index) => <div key={`${day}-${index}`} className="text-[9px] font-bold py-1" style={{ color: "var(--text-dim)" }}>{day}</div>)}
          {Array.from({ length: 21 }, (_, index) => <div key={index} className="h-7 rounded-lg flex items-center justify-center text-[10px] font-semibold" style={{ background: index === 16 ? "var(--grad)" : index % 7 === 0 ? "var(--fill)" : "transparent", color: index === 16 ? "#fff" : "var(--text)" }}>{index + 1}</div>)}
        </div>
        <PreviewEvent title="Study session" time="Today · 2:45 PM" />
      </div>
    );
  }

  if (id === "workspace") {
    return (
      <div className="space-y-3">
        <div className="flex items-end justify-between"><div><div className="text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>Workspace</div><div className="text-[21px] font-bold mt-1">Keep moving</div></div><GraduationCap size={23} style={{ color: "var(--accent-soft)" }} /></div>
        <div className="rounded-2xl p-3" style={{ background: "color-mix(in srgb, var(--accent) 12%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 28%, var(--card-border))" }}>
          <div className="flex items-center justify-between"><span className="text-[12px] font-bold">Biology · Week 4</span><span className="text-[11px] font-bold" style={{ color: "var(--accent-soft)" }}>72%</span></div>
          <div className="h-2 rounded-full mt-3" style={{ background: "var(--fill-2)" }}><div className="h-full w-[72%] rounded-full" style={{ background: "var(--grad)" }} /></div>
        </div>
        <div className="grid grid-cols-2 gap-2"><div className="rounded-2xl p-3" style={{ background: "var(--fill)" }}><ListChecks size={16} style={{ color: "var(--accent-soft)" }} /><div className="text-[15px] font-bold mt-3">4</div><div className="text-[10px]" style={{ color: "var(--text-dim)" }}>Tasks left</div></div><div className="rounded-2xl p-3" style={{ background: "var(--fill)" }}><CalendarDays size={16} style={{ color: "var(--accent-soft)" }} /><div className="text-[15px] font-bold mt-3">2</div><div className="text-[10px]" style={{ color: "var(--text-dim)" }}>Due today</div></div></div>
      </div>
    );
  }

  if (id === "people") {
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between"><div><div className="text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>People</div><div className="text-[21px] font-bold mt-1">Plan together</div></div><Plus size={20} style={{ color: "var(--accent-soft)" }} /></div>
        <div className="rounded-2xl px-3 py-2.5 flex items-center gap-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}><UsersRound size={15} /><span className="text-[11px]">Search connections</span></div>
        <div className="rounded-2xl p-3 flex items-center gap-2.5" style={{ background: "color-mix(in srgb, var(--accent) 12%, var(--fill))" }}><div className="w-9 h-9 rounded-xl flex items-center justify-center font-bold" style={{ background: "var(--grad)", color: "#fff" }}>N</div><div className="min-w-0 flex-1"><div className="text-[12.5px] font-bold">Nath · shared calendar</div><div className="text-[10.5px]" style={{ color: "var(--text-dim)" }}>2 events this week</div></div><MessageCircle size={16} style={{ color: "var(--accent-soft)" }} /></div>
        <div className="text-[10.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: "var(--text-dim)" }}>Shared schedule</div>
        <PreviewEvent title="Dinner with friends" time="Friday · 7:00 PM" accent="var(--accent-2)" />
      </div>
    );
  }

  if (id === "planner") {
    return (
      <div className="space-y-3">
        <div><div className="text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>Planner</div><div className="text-[21px] font-bold mt-1">Schedule strategy</div></div>
        <div className="max-w-[82%] rounded-2xl rounded-bl-md px-3 py-2.5 text-[11.5px] leading-relaxed" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>I found a calmer time for your study block.</div>
        <div className="ml-auto max-w-[82%] rounded-2xl rounded-br-md px-3 py-2.5 text-[11.5px] leading-relaxed" style={{ background: "var(--grad)", color: "#fff" }}>Move it to Thursday afternoon.</div>
        <div className="rounded-2xl p-3" style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 28%, var(--card-border))" }}><div className="text-[10px] font-bold uppercase tracking-[0.12em]" style={{ color: "var(--accent-soft)" }}>Calendar update</div><div className="text-[13px] font-bold mt-2">Study session</div><div className="text-[10.5px] mt-0.5" style={{ color: "var(--text-dim)" }}>Before  ·  Mon 2:45 PM</div><div className="text-[10.5px] mt-0.5" style={{ color: "var(--accent-soft)" }}>After  ·  Thu 3:30 PM</div></div>
      </div>
    );
  }

  if (id === "money") {
    return (
      <div className="space-y-3">
        <div className="flex items-end justify-between"><div><div className="text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>Money</div><div className="text-[21px] font-bold mt-1">Your forecast</div></div><DollarSign size={22} style={{ color: "var(--accent-soft)" }} /></div>
        <div className="rounded-2xl p-3" style={{ background: "var(--grad)", color: "#fff" }}><div className="text-[10px] font-bold uppercase tracking-[0.12em] opacity-80">This month</div><div className="text-[24px] font-bold mt-1">$1,240</div><div className="text-[10.5px] opacity-85 mt-0.5">+$320 expected after shifts</div></div>
        <div className="flex items-end gap-1.5 h-16 px-1">{[35, 52, 44, 68, 57, 82, 64].map((height, index) => <div key={index} className="flex-1 rounded-t-md" style={{ height: `${height}%`, background: index === 5 ? "var(--accent)" : "color-mix(in srgb, var(--accent-2) 60%, var(--fill-2))" }} />)}</div>
        <div className="flex items-center justify-between text-[10.5px]"><span className="font-semibold">Next paycheck</span><span style={{ color: "var(--accent-soft)" }}>Friday · $480</span></div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div><div className="text-[11px] font-semibold" style={{ color: "var(--text-dim)" }}>Settings</div><div className="text-[21px] font-bold mt-1">Make it yours</div></div>
      <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}><div className="flex items-center justify-between"><span className="text-[12.5px] font-bold">Appearance</span><Settings2 size={15} style={{ color: "var(--accent-soft)" }} /></div><div className="flex gap-2 mt-3"><span className="flex-1 h-8 rounded-xl" style={{ background: "var(--grad)" }} /><span className="w-8 h-8 rounded-xl" style={{ background: "var(--accent)" }} /><span className="w-8 h-8 rounded-xl" style={{ background: "var(--accent-2)" }} /></div></div>
      <div className="flex items-center gap-2.5 rounded-2xl p-3" style={{ background: "color-mix(in srgb, var(--accent) 11%, var(--fill))" }}><Palette size={16} style={{ color: "var(--accent-soft)" }} /><div className="min-w-0 flex-1"><div className="text-[12px] font-bold">Accent theme</div><div className="text-[10.5px]" style={{ color: "var(--text-dim)" }}>Preview before you apply</div></div><ChevronRight size={15} style={{ color: "var(--text-dim)" }} /></div>
    </div>
  );
}

export default function ThemePreviewSheet({
  open,
  theme,
  tier,
  unlocked,
  canPurchase,
  accountRequired = false,
  price,
  busy = false,
  authBusy = null,
  authError = "",
  appleSignInAvailable = false,
  onClose,
  onUse,
  onSignIn,
  onUpgradeToTier,
}: {
  open: boolean;
  theme: Accent | null;
  tier: Tier;
  unlocked: boolean;
  canPurchase: boolean;
  /** Native one-time purchases must belong to a verified Fasti account. */
  accountRequired?: boolean;
  price?: string;
  busy?: boolean;
  authBusy?: "apple" | "google" | null;
  authError?: string;
  appleSignInAvailable?: boolean;
  onClose: () => void;
  onUse: () => void;
  onSignIn?: (provider: "apple" | "google") => void;
  onUpgradeToTier?: (tier: ThemeUpgradeTier) => void;
}) {
  const reduceMotion = useReducedMotion();
  const isAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  // Preview motion is decorative. Keeping it off in the Android WebView avoids
  // a continuous compositor workload while the purchase sheet is open.
  const previewMotionEnabled = !reduceMotion && !isAndroid;
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [previewMode, setPreviewMode] = useState<PreviewMode>(() => currentThemeMode());
  const [checkoutStep, setCheckoutStep] = useState<"buy" | "sign-in" | "providers">("buy");

  useEffect(() => {
    if (!open || !theme) return;
    if (scrollFrameRef.current !== null) {
      window.cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = null;
    }
    setActiveIndex(0);
    setCheckoutStep("buy");
    window.requestAnimationFrame(() => carouselRef.current?.scrollTo({ left: 0, behavior: "auto" }));
  }, [open, theme]);

  useEffect(() => {
    if (!accountRequired) setCheckoutStep("buy");
  }, [accountRequired]);

  useEffect(() => () => {
    if (scrollFrameRef.current !== null) window.cancelAnimationFrame(scrollFrameRef.current);
  }, []);

  if (!theme) return null;
  const meta = ACCENT_META[theme] || ACCENT_META.default;
  const requiredUpgradeTier = themeUpgradeTier(theme, tier);
  const requiredUpgradeLabel = requiredUpgradeTier === "pro" ? "Pro" : "Plus";
  const authenticationBusy = authBusy !== null;
  const needsInlineAuthentication = accountRequired && canPurchase && !unlocked;
  const cta = busy
    ? "Opening purchase…"
    : authenticationBusy
      ? `Signing in with ${authBusy === "apple" ? "Apple" : "Google"}…`
      : unlocked
        ? `Use ${meta.label}`
        : needsInlineAuthentication && checkoutStep !== "buy"
          ? "Sign in to continue"
        : canPurchase
          ? `Buy ${meta.label}${price ? ` · ${price}` : ""}`
          : theme === "cofounder"
            ? "Earn through feedback"
            : `See ${requiredUpgradeLabel} plans`;
  const canAct = unlocked || canPurchase || accountRequired || theme !== "cofounder";

  const handlePrimaryAction = () => {
    if (!needsInlineAuthentication) {
      onUse();
      return;
    }
    if (checkoutStep === "buy") {
      setCheckoutStep("sign-in");
      return;
    }
    if (checkoutStep === "sign-in") {
      if (appleSignInAvailable) setCheckoutStep("providers");
      else onSignIn?.("google");
    }
  };

  const scrollToPreview = (index: number) => {
    const node = carouselRef.current;
    const slide = node?.children[index] as HTMLElement | undefined;
    if (node && slide) {
      // scrollIntoView() also scrolls the sheet's vertical ancestor on Android,
      // which made a page click jump away from the price/purchase controls.
      const left = slide.getBoundingClientRect().left - node.getBoundingClientRect().left + node.scrollLeft;
      node.scrollTo({ left, behavior: previewMotionEnabled ? "smooth" : "auto" });
    }
    setActiveIndex(index);
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`${meta.label} preview`}
      presentation="deliberate"
      dragHandleOnly
      themeMode={previewMode}
      themeAccent={theme}
      headerAction={(
        <Tap onClick={onClose} haptic="light" ariaLabel="Close theme preview" title="Close theme preview" className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 -mt-1" style={{ background: "var(--fill)", color: "var(--text)" }}>
          <X size={18} strokeWidth={2.5} />
        </Tap>
      )}
    >
      <div data-theme={previewMode} data-accent={theme} data-theme-pattern={meta.pattern} className="theme-preview-content space-y-3 pb-1" style={{ ...themeCssVariables(theme), color: "var(--text)" }}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2" style={{ color: "var(--accent-soft)" }}>
            <Palette size={16} />
            <span className="text-[11px] uppercase tracking-[0.16em] font-bold">Live app preview</span>
          </div>
          <span className="text-[11px] font-semibold tabular-nums" style={{ color: "var(--text-dim)" }}>{activeIndex + 1} / {PREVIEW_TABS.length}</span>
        </div>

        <div
          role="group"
          aria-label="Preview color mode"
          className="flex items-center gap-1 rounded-2xl p-1"
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}
        >
          <Tap
            onClick={() => setPreviewMode("light")}
            haptic="selection"
            ariaLabel="Preview in light mode"
            ariaPressed={previewMode === "light"}
            className="flex-1 min-h-10 rounded-xl px-3 flex items-center justify-center gap-2 text-[12px] font-semibold transition-colors"
            style={{
              background: previewMode === "light" ? "var(--fill-2)" : "transparent",
              color: previewMode === "light" ? "var(--text)" : "var(--text-dim)",
            }}
          >
            <SunMedium size={15} />
            Light
          </Tap>
          <Tap
            onClick={() => setPreviewMode("dark")}
            haptic="selection"
            ariaLabel="Preview in dark mode"
            ariaPressed={previewMode === "dark"}
            className="flex-1 min-h-10 rounded-xl px-3 flex items-center justify-center gap-2 text-[12px] font-semibold transition-colors"
            style={{
              background: previewMode === "dark" ? "var(--fill-2)" : "transparent",
              color: previewMode === "dark" ? "var(--text)" : "var(--text-dim)",
            }}
          >
            <Moon size={15} />
            Dark
          </Tap>
        </div>

        <div
          ref={carouselRef}
          role="region"
          aria-label={`${meta.label} app preview`}
          onScroll={(event) => {
            if (scrollFrameRef.current !== null) return;
            const node = event.currentTarget;
            scrollFrameRef.current = window.requestAnimationFrame(() => {
              scrollFrameRef.current = null;
              const viewportCenter = node.scrollLeft + node.clientWidth / 2;
              let nextIndex = 0;
              let nearestDistance = Number.POSITIVE_INFINITY;
              Array.from(node.children).forEach((child, index) => {
                const slide = child as HTMLElement;
                const slideCenter = slide.offsetLeft + slide.offsetWidth / 2;
                const distance = Math.abs(slideCenter - viewportCenter);
                if (distance < nearestDistance) {
                  nearestDistance = distance;
                  nextIndex = index;
                }
              });
              setActiveIndex((current) => current === nextIndex ? current : nextIndex);
            });
          }}
          className="flex overflow-x-auto snap-x snap-mandatory no-scrollbar -mx-1 px-1"
          style={{ touchAction: "pan-x", overscrollBehaviorX: "contain" }}
        >
          {PREVIEW_TABS.map((tab, index) => (
            <motion.div
              key={tab.id}
              role="group"
              aria-label={`${tab.label} preview`}
              initial={previewMotionEnabled ? { opacity: 0.55 } : false}
              animate={previewMotionEnabled ? { opacity: index === activeIndex ? 1 : 0.55 } : undefined}
              transition={previewMotionEnabled ? spring : { duration: 0 }}
              className="theme-preview-slide w-full shrink-0 snap-center px-1"
            >
              {/* Android WebView can keep a stale paint tile when every live
                  preview surface is retained inside the nested sheet scroll.
                  Keep the current page and its neighbors live so swipe and
                  dot navigation remain intact without seven simultaneous
                  themed app renders. */}
              {!isAndroid || Math.abs(index - activeIndex) <= 1 ? (
                <PreviewShell theme={theme} mode={previewMode} tab={tab} animated={previewMotionEnabled && index === activeIndex}>
                  <PreviewTabContent id={tab.id} />
                </PreviewShell>
              ) : (
                <div className="theme-preview-slide-placeholder" aria-hidden="true" />
              )}
            </motion.div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-3">
          <Tap onClick={() => scrollToPreview(Math.max(0, activeIndex - 1))} disabled={activeIndex === 0} ariaLabel="Previous app preview" className="w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-35" style={{ background: "var(--fill)", color: "var(--text)" }}>
            <ChevronLeft size={17} />
          </Tap>
          <div className="flex items-center gap-1.5" aria-label="Preview pages">
            {PREVIEW_TABS.map((tab, index) => (
              <Tap key={tab.id} onClick={() => scrollToPreview(index)} haptic="none" ariaLabel={`Show ${tab.label} preview`} ariaPressed={activeIndex === index} className="w-5 h-5 flex items-center justify-center">
                <span className="block rounded-full transition-all duration-200" style={{ width: activeIndex === index ? 16 : 6, height: 6, background: activeIndex === index ? "var(--accent)" : "var(--fill-2)" }} />
              </Tap>
            ))}
          </div>
          <Tap onClick={() => scrollToPreview(Math.min(PREVIEW_TABS.length - 1, activeIndex + 1))} disabled={activeIndex === PREVIEW_TABS.length - 1} ariaLabel="Next app preview" className="w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-35" style={{ background: "var(--fill)", color: "var(--text)" }}>
            <ChevronRight size={17} />
          </Tap>
        </div>

        <div className="rounded-2xl p-3 flex items-start gap-2.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <Eye size={16} className="shrink-0 mt-0.5" style={{ color: "var(--accent-soft)" }} />
          <p className="text-[12px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
            This is a live preview of Fasti surfaces, not a static screenshot. Swipe across the app tabs to see how {meta.label} carries through.
          </p>
        </div>

        <div className="theme-preview-sticky-actions">
          <div className="min-h-[52px]">
            <AnimatePresence mode="wait" initial={false}>
              {needsInlineAuthentication && checkoutStep === "providers" && appleSignInAvailable && !busy && !authenticationBusy ? (
                <motion.div
                  key="theme-auth-providers"
                  role="group"
                  aria-label="Choose how to sign in"
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.985 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduceMotion ? undefined : { opacity: 0, scale: 0.985 }}
                  transition={reduceMotion ? { duration: 0 } : spring}
                  className="grid min-h-[52px] w-full grid-cols-2 overflow-hidden rounded-2xl text-white shadow-lg"
                  style={{ background: "var(--grad)", boxShadow: "0 12px 28px color-mix(in srgb, var(--accent) 24%, transparent)" }}
                >
                  <Tap
                    onClick={() => onSignIn?.("apple")}
                    haptic="medium"
                    ariaLabel="Sign in with Apple and continue purchase"
                    className="min-w-0 px-3 text-[14px] font-bold flex items-center justify-center border-r border-white/25 active:bg-white/10"
                  >
                    Apple
                  </Tap>
                  <Tap
                    onClick={() => onSignIn?.("google")}
                    haptic="medium"
                    ariaLabel="Sign in with Google and continue purchase"
                    className="min-w-0 px-3 text-[14px] font-bold flex items-center justify-center active:bg-white/10"
                  >
                    Google
                  </Tap>
                </motion.div>
              ) : (
                <motion.div
                  key="theme-checkout-action"
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.985 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduceMotion ? undefined : { opacity: 0, scale: 0.985 }}
                  transition={reduceMotion ? { duration: 0 } : spring}
                >
                  <PrimaryButton
                    onClick={handlePrimaryAction}
                    disabled={!canAct || busy || authenticationBusy}
                    loading={busy || authenticationBusy}
                  >
                    {unlocked ? <Check size={16} /> : null}
                    {cta}
                  </PrimaryButton>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {!!authError && (
            <p role="alert" className="text-center text-[11px] font-semibold leading-relaxed mt-2" style={{ color: "#ff7d8c" }}>
              {authError}
            </p>
          )}

          {!unlocked && requiredUpgradeTier && onUpgradeToTier && (
            <Tap
              haptic="medium"
              onClick={() => onUpgradeToTier(requiredUpgradeTier)}
              className="w-full rounded-2xl px-4 py-3 mt-3 flex items-center gap-3 text-left"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}
            >
              <span className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)", color: "#fff" }}>
                <Crown size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-bold">Switch to {requiredUpgradeLabel} — this theme is included</span>
                <span className="block text-[10.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>
                  {requiredUpgradeTier === "pro"
                    ? "Every theme, Game Plan, more Planner asks and imports, live traffic, and Exam mode."
                    : "Evergreen themes, cloud sync, calendar sync, more Planner asks and imports, grade tracking, and study tools."}
                </span>
              </span>
              <ChevronRight size={16} className="shrink-0" style={{ color: "var(--accent-soft)" }} />
            </Tap>
          )}
        </div>
      </div>
    </Sheet>
  );
}
