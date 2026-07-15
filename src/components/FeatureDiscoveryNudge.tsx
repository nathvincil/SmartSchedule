import { useEffect, useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ClipboardList, Globe2, GraduationCap, Upload, UsersRound, WalletCards, X, type LucideIcon } from "lucide-react";
import { Tap, spring } from "./ui";
import { useStore } from "../lib/store";
import { useT } from "../lib/useT";
import {
  FEATURE_NUDGE_META,
  featureNudgeDismissKey,
  fetchUnusedFeatures,
  markFeatureNudgesChecked,
  pickNudgeCandidate,
  shouldCheckFeatureNudges,
  type DiscoverableFeature,
  type FeatureNudgeTargetTab,
} from "../lib/featureNudges";
import { scheduleFeatureNudgeNotification } from "../lib/notify";

const FEATURE_ICON: Record<DiscoverableFeature, LucideIcon> = {
  assistant: ClipboardList,
  import: Upload,
  courses: GraduationCap,
  money: WalletCards,
  people: UsersRound,
  webapp: Globe2,
};

const NUDGE_PUSH_DELAY_MS = 20 * 60 * 60 * 1000; // ~20h — a gentle "come back and try this" if they don't return sooner

/** A single, quiet "have you tried…" card — at most one every two weeks, never more
 *  than one feature at a time. Checks against server-tracked usage (screen_view events
 *  already sent for every tab visit) so it only ever nudges toward something genuinely
 *  unused, not something the user already found on their own. */
export default function FeatureDiscoveryNudge({ onNavigate }: { onNavigate?: (tab: FeatureNudgeTargetTab) => void }) {
  const t = useT();
  const onboarded = useStore((s) => s.onboarded);
  const notifEnabled = useStore((s) => s.notifPrefs.enabled);
  const sharingEnabled = useStore((s) => s.sharingConfig?.sharing.enabled === true);
  const featurePrompts = useStore((s) => s.featurePrompts);
  const dismissFeaturePrompt = useStore((s) => s.dismissFeaturePrompt);
  const [candidate, setCandidate] = useState<DiscoverableFeature | null>(null);
  const reduceMotion = useReducedMotion();
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    if (!onboarded || !shouldCheckFeatureNudges()) return;
    let cancelled = false;
    (async () => {
      try {
        const unused = await fetchUnusedFeatures();
        if (cancelled) return;
        markFeatureNudgesChecked();
        const pick = pickNudgeCandidate(unused, featurePrompts, { people: sharingEnabled });
        if (!pick) return;
        setCandidate(pick);
        if (notifEnabled) {
          const meta = FEATURE_NUDGE_META[pick];
          void scheduleFeatureNudgeNotification(pick, t(meta.titleKey), t(meta.bodyKey), NUDGE_PUSH_DELAY_MS);
        }
      } catch {
        /* offline or signed out — try again next time this mounts */
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onboarded]);

  useEffect(() => {
    if (candidate === "people" && !sharingEnabled) setCandidate(null);
  }, [candidate, sharingEnabled]);

  if (!candidate) return null;
  const meta = FEATURE_NUDGE_META[candidate];
  const Icon = FEATURE_ICON[candidate];

  const dismiss = () => {
    dismissFeaturePrompt(featureNudgeDismissKey(candidate));
    setCandidate(null);
  };

  return (
    <motion.div
      role="region"
      aria-live="polite"
      aria-atomic="true"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduceMotion ? { duration: 0 } : spring}
      className="relative max-w-full min-w-0 rounded-[18px] p-3.5 flex items-start gap-3"
      style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}
    >
      <div aria-hidden="true" className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)" }}>
        <Icon size={18} color="var(--accent-soft)" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="min-w-0 pr-8">
          <div id={titleId} className="text-[14px] font-semibold leading-snug break-words">{t(meta.titleKey)}</div>
          <div id={bodyId} className="text-[12.5px] mt-0.5 leading-snug break-words" style={{ color: "var(--text-dim)" }}>{t(meta.bodyKey)}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2 mt-2.5 min-w-0">
          <Tap
            haptic="selection"
            onClick={() => { dismissFeaturePrompt(featureNudgeDismissKey(candidate)); onNavigate?.(meta.tab); setCandidate(null); }}
            className="min-h-10 max-w-full px-3.5 py-2 rounded-[10px] text-[12.5px] leading-tight font-semibold text-center text-white break-words"
            style={{ background: "var(--accent)" }}
          >
            {t("nudge.cta")}
          </Tap>
          <Tap haptic="light" onClick={dismiss} className="min-h-10 max-w-full px-3 py-2 rounded-[10px] text-[12.5px] leading-tight font-medium text-center break-words" style={{ color: "var(--text-dim)" }}>
            {t("nudge.notNow")}
          </Tap>
        </div>
      </div>
      <Tap haptic="light" onClick={dismiss} ariaLabel={t("common.dismiss")} className="absolute top-1.5 right-1.5 w-10 h-10 rounded-full flex items-center justify-center">
        <X size={15} color="var(--text-dim)" aria-hidden="true" />
      </Tap>
    </motion.div>
  );
}
