import { ArrowRight, BadgePercent, Megaphone, Palette, UsersRound, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Sheet, Tap } from "./ui";
import { haptics } from "../lib/haptics";
import { trackAnalyticsEvent } from "../lib/analytics";
import type { WhatsNewItem } from "../lib/whatsNew";
import { ACCENT_META, themeCssVariables } from "../lib/tiers";
import { ThemeTile } from "./ThemePreviewSheet";
import { usePriorityPanel } from "../lib/panelPriority";

function itemIcon(kind: WhatsNewItem["kind"]) {
  if (kind === "theme") return Palette;
  if (kind === "deal") return BadgePercent;
  return UsersRound;
}

function itemLabel(kind: WhatsNewItem["kind"]): string {
  if (kind === "theme") return "THEME SHOP";
  if (kind === "deal") return "VALUE OFFER";
  return "NEW IN FASTI";
}

export default function WhatsNewCard({
  open,
  onClose,
  onNavigate,
  onOpenFeedback,
  items,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (item: WhatsNewItem) => void;
  onOpenFeedback: () => void;
  items: readonly WhatsNewItem[];
}) {
  const reduceMotion = useReducedMotion();
  const presentedOpen = usePriorityPanel(open, "whats-new");
  const dailyTheme = items.some((item) => item.isDailyTheme);
  const updateCount = items.filter((item) => !item.isDailyTheme).length;
  const navigate = (item: WhatsNewItem) => {
    trackAnalyticsEvent({ name: "whats_new_action", category: "growth", feature: "whats_new", target: item.id, meta: { kind: item.kind } });
    haptics.impact("light");
    onNavigate(item);
  };

  return (
    <Sheet
      open={presentedOpen}
      onClose={onClose}
      title="What’s new"
      presentation="deliberate"
      headerAction={(
        <Tap
          onClick={onClose}
          haptic="light"
          ariaLabel="Close What’s new"
          className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 -mt-1"
          style={{ background: "var(--fill)", color: "var(--text)" }}
        >
          <X size={18} strokeWidth={2.5} />
        </Tap>
      )}
    >
      <div className="pb-1">
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 24 }}
          className="rounded-3xl p-4 mb-4 overflow-hidden relative w-full max-w-full"
          style={{ background: "var(--grad)", color: "#fff" }}
        >
          <div className="relative flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,255,255,0.18)" }}>
              <Megaphone size={20} />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-[0.16em] font-bold opacity-80">A quick look around</div>
              <div className="text-[19px] font-bold leading-tight mt-1">Fresh ways to make your week work</div>
              <div className="text-[12.5px] leading-snug opacity-90 mt-1.5">
                {updateCount > 0
                  ? `${updateCount} new update${updateCount === 1 ? "" : "s"} since your last visit${dailyTheme ? ", plus today's theme pick." : "."}`
                  : dailyTheme ? "Today's theme pick, chosen for your day." : "A quick look at what's new in Fasti."}
              </div>
            </div>
          </div>
        </motion.div>

        <div className="space-y-2.5">
          {items.map((item) => {
              const Icon = itemIcon(item.kind);
              const themeMeta = item.visualTheme ? ACCENT_META[item.visualTheme] : null;
              return (
                <div key={item.id}>
                  <Tap
                    haptic="none"
                    onClick={() => navigate(item)}
                    ariaLabel={`${item.title}. ${item.action}`}
                    data-accent={item.visualTheme}
                    className="group w-full text-left rounded-2xl p-3.5 flex items-center gap-3"
                    style={themeMeta ? {
                      ...themeCssVariables(item.visualTheme!),
                      background: `linear-gradient(135deg, color-mix(in srgb, ${themeMeta.colors[0]} 16%, var(--fill)), color-mix(in srgb, ${themeMeta.colors[1]} 14%, var(--fill)))`,
                      border: `1px solid color-mix(in srgb, ${themeMeta.colors[0]} 52%, var(--card-border))`,
                    } : { background: "var(--fill)", border: "1px solid var(--card-border)" }}
                  >
                    {item.visualTheme ? (
                      <ThemeTile theme={item.visualTheme} className="w-12 h-12 shrink-0 rounded-xl p-1" />
                    ) : (
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${item.accent} 18%, transparent)`, color: "var(--accent-soft)" }}>
                        <Icon size={18} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-[10px] uppercase tracking-[0.14em] font-bold" style={{ color: "var(--accent-soft)" }}>{itemLabel(item.kind)}</div>
                      <div className="text-[14px] font-bold mt-0.5">{item.title}</div>
                      <div className="text-[12px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{item.body}</div>
                      <div className="text-[12px] font-semibold mt-2" style={{ color: "var(--accent-soft)" }}>{item.action}</div>
                    </div>
                    <ArrowRight size={17} className="shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" style={{ color: "var(--text-dim)" }} />
                  </Tap>
                </div>
              );
          })}
        </div>

        <div className="text-center text-[11.5px] mt-4" style={{ color: "var(--text-dim)" }}>
          Any feedback or trouble? Go to{" "}
          <Tap
            onClick={onOpenFeedback}
            haptic="light"
            ariaLabel="Open Feedback settings"
            className="inline p-0 font-bold underline underline-offset-2 decoration-1"
            style={{ color: "var(--accent-soft)" }}
          >
            Feedback
          </Tap>{" "}to tell us more.
        </div>
      </div>
    </Sheet>
  );
}
