import { AnimatePresence, motion } from "motion/react";
import { Check, X, ChevronUp, ChevronDown, Plus, GripVertical } from "lucide-react";
import { useStore, ALL_TODAY_CARDS } from "../lib/store";
import { Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

type CardId = (typeof ALL_TODAY_CARDS)[number];

// Label + one-line description keys for every customizable Today card. The keys
// live in i18n (en); other languages fall back to English until translated.
const CARD_KEY: Record<CardId, string> = {
  launch: "tcard.launch",
  ring: "tcard.ring",
  upnext: "tcard.upnext",
  commute: "tcard.commute",
  money: "tcard.money",
  weekhealth: "tcard.weekhealth",
  pay: "tcard.pay",
  study: "tcard.study",
  tips: "tcard.tips",
  goals: "tcard.goals",
  review: "tcard.review",
  pomodoro: "tcard.pomodoro",
};

export default function TodayCustomizer(_props: { onNavigate?: (t: any) => void }) {
  const t = useT();
  const todayCards = useStore((s) => s.todayCards) as CardId[];
  const setTodayCards = useStore((s) => s.setTodayCards);

  const shown = todayCards.filter((id) => (ALL_TODAY_CARDS as readonly string[]).includes(id));
  const available = (ALL_TODAY_CARDS as readonly CardId[]).filter((id) => !shown.includes(id));

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= shown.length) return;
    const next = [...shown];
    [next[i], next[j]] = [next[j], next[i]];
    setTodayCards(next);
    haptics.selection();
  };
  const remove = (id: CardId) => { setTodayCards(shown.filter((c) => c !== id)); haptics.impact("light"); };
  const add = (id: CardId) => { setTodayCards([...shown, id]); haptics.success(); };

  return (
    <div>
      <div data-tour="tour-home-widgets-panel" className="mb-3 px-1">
        <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{t("today.customize.title")}</span>
        <p className="text-[12.5px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>{t("today.customize.sub")}</p>
      </div>

      <div className="text-[11px] uppercase tracking-wide font-semibold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{t("today.customize.shown")}</div>
      {shown.length === 0 ? (
        <div className="glass rounded-2xl p-5 text-center text-[13px]" style={{ color: "var(--text-dim)" }}>{t("today.customize.empty")}</div>
      ) : (
        <div className="space-y-2">
          <AnimatePresence mode="popLayout">
            {shown.map((id, i) => (
              <motion.div key={id} data-tour={id === "launch" ? "tour-home-widget-launch-row" : undefined} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={spring}
                className="glass rounded-2xl p-3 flex items-center gap-3">
                <GripVertical size={16} color="var(--text-dim)" className="shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-[14px] font-semibold leading-tight">{t(CARD_KEY[id])}</div>
                  <div className="text-[11.5px] leading-snug mt-0.5 truncate" style={{ color: "var(--text-dim)" }}>{t(`${CARD_KEY[id]}.d`)}</div>
                </div>
                <Tap ariaLabel={`Move ${t(CARD_KEY[id])} up`} disabled={i === 0} haptic="selection" onClick={() => move(i, -1)} className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 disabled:opacity-40" style={{ background: "var(--fill)" }}><ChevronUp size={16} color="var(--text)" /></Tap>
                <Tap ariaLabel={`Move ${t(CARD_KEY[id])} down`} disabled={i === shown.length - 1} haptic="selection" onClick={() => move(i, 1)} className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 disabled:opacity-40" style={{ background: "var(--fill)" }}><ChevronDown size={16} color="var(--text)" /></Tap>
                <Tap ariaLabel={`Hide ${t(CARD_KEY[id])}`} haptic="light" onClick={() => remove(id)} className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: "rgba(255,80,80,0.12)" }}><X size={15} color="#ff6b6b" /></Tap>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      <div className="flex items-center gap-1.5 mt-3 px-1 text-[11.5px]" style={{ color: "var(--text-dim)" }}>
        <Check size={13} /> {t("today.customize.always")}
      </div>

      {available.length > 0 && (
        <div className="mt-5">
          <div className="text-[11px] uppercase tracking-wide font-semibold mb-2 px-1" style={{ color: "var(--text-dim)" }}>{t("today.customize.available")}</div>
          <div className="space-y-2">
            {available.map((id) => (
              <Tap key={id} data-tour={id === "launch" ? "tour-home-widget-launch-row" : undefined} ariaLabel={`Add ${t(CARD_KEY[id])}`} haptic="none" onClick={() => add(id)} className="w-full text-left glass rounded-2xl p-3 flex items-center gap-3"
                style={{ border: "1px dashed var(--card-border)" }}>
                <div className="flex-1 min-w-0">
                  <div className="text-[14px] font-semibold leading-tight" style={{ color: "var(--accent-soft)" }}>{t(CARD_KEY[id])}</div>
                  <div className="text-[11.5px] leading-snug mt-0.5 truncate" style={{ color: "var(--text-dim)" }}>{t(`${CARD_KEY[id]}.d`)}</div>
                </div>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}><Plus size={16} color="var(--accent-soft)" /></div>
              </Tap>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
