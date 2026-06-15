import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Link2, ArrowRight, X } from "lucide-react";
import { useStore, aiAddedIds } from "../lib/store";
import { localSuggestLinks, key } from "../lib/links";
import { detectLinks } from "../lib/ai";
import type { LinkSuggestion, SchedEvent } from "../lib/types";
import { CATEGORY_META } from "../lib/theme";
import { Sheet, Tap } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

/**
 * Watches for newly added events and proposes dependency links
 * (instant local heuristic + planner service). Mounted once in App.
 */
export default function LinkDetector() {
  const t = useT();
  const events = useStore((s) => s.events);
  const [suggestions, setSuggestions] = useState<LinkSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const knownIds = useRef<Set<string> | null>(null);
  const dismissed = useRef<Set<string>>(new Set());

  useEffect(() => {
    const ids = new Set(events.map((e) => e.id));
    // First run: remember existing events, don't suggest for them.
    if (knownIds.current === null) {
      knownIds.current = ids;
      return;
    }
    const newIds = events
      .filter((e) => !knownIds.current!.has(e.id) && !aiAddedIds.has(e.id))
      .map((e) => e.id);
    knownIds.current = ids;
    if (newIds.length === 0) return;
    // Skip bulk operations (imports, game plans, check-in fixes) — only surface
    // suggestions for small, intentional adds like a single new appointment.
    if (newIds.length > 2) return;

    const newEvents = events.filter((e) => newIds.includes(e.id));
    const links = useStore.getState().links;

    const valid = (s: LinkSuggestion): boolean => {
      if (s.dependentId === s.prerequisiteId) return false;
      if (!ids.has(s.dependentId) || !ids.has(s.prerequisiteId)) return false;
      if (dismissed.current.has(key(s.dependentId, s.prerequisiteId))) return false;
      const already = links.some(
        (l) =>
          key(l.dependentId, l.prerequisiteId) === key(s.dependentId, s.prerequisiteId)
      );
      return !already && s.confidence >= 0.5;
    };

    // 1) instant local heuristic
    const local = localSuggestLinks(newEvents, events, links).filter(valid);
    if (local.length) {
      setSuggestions(local);
      setOpen(true);
      haptics.impact("light");
    }

    // 2) deeper planner service detection (does not consume the user's planner quota)
    let cancelled = false;
    detectLinks(newEvents, events)
      .then((ai) => {
        if (cancelled) return;
        const merged = mergeUnique([...local, ...ai.filter(valid)]);
        if (merged.length) {
          setSuggestions(merged);
          setOpen(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events]);

  const byId = (id: string) => events.find((e) => e.id === id);

  const accept = (s: LinkSuggestion) => {
    // Linking is free — it costs us nothing and it's a "this app is smart" hook
    // that helps conversion. Real cost/depth features (uploads, AI, sync) are gated.
    useStore.getState().addLink(s.dependentId, s.prerequisiteId, s.kind, "ai", s.reason);
    haptics.success();
    remove(s);
  };
  const reject = (s: LinkSuggestion) => {
    dismissed.current.add(key(s.dependentId, s.prerequisiteId));
    haptics.impact("light");
    remove(s);
  };
  const remove = (s: LinkSuggestion) => {
    setSuggestions((prev) => {
      const next = prev.filter((x) => key(x.dependentId, x.prerequisiteId) !== key(s.dependentId, s.prerequisiteId));
      if (next.length === 0) setOpen(false);
      return next;
    });
  };

  return (
    <Sheet open={open && suggestions.length > 0} onClose={() => setOpen(false)} title={t("link.foundTitle")}>
      <div className="flex items-center gap-2 mb-3">
        <Link2 size={14} color="var(--accent-soft)" />
        <p className="text-[13px]" style={{ color: "var(--text-dim)" }}>{t("link.foundSub")}</p>
      </div>
      <div className="space-y-3 pb-2">
        {suggestions.map((s, i) => {
          const dep = byId(s.dependentId);
          const pre = byId(s.prerequisiteId);
          if (!dep || !pre) return null;
          return (
            <motion.div key={i} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
              className="rounded-2xl p-4" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="flex items-center gap-2 mb-2">
                <EventChip ev={pre} />
                <ArrowRight size={16} color="var(--accent-soft)" className="shrink-0" />
                <EventChip ev={dep} />
              </div>
              <p className="text-[12.5px] mb-3 leading-snug" style={{ color: "var(--text-dim)" }}>{s.reason}</p>
              <div className="flex gap-2">
                <Tap haptic="none" onClick={() => accept(s)} className="flex-1 py-2.5 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5"
                  style={{ background: "var(--grad)", color: "#fff" }}>
                  <Link2 size={14} /> {t("link.linkThem")}
                </Tap>
                <Tap haptic="none" onClick={() => reject(s)} className="px-4 py-2.5 rounded-xl text-[13px] font-semibold flex items-center gap-1"
                  style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>
                  <X size={14} /> {t("link.dismiss")}
                </Tap>
              </div>
            </motion.div>
          );
        })}
      </div>
    </Sheet>
  );
}

function EventChip({ ev }: { ev: SchedEvent }) {
  const m = CATEGORY_META[ev.category] || CATEGORY_META.other;
  return (
    <div className="flex items-center gap-1.5 min-w-0 px-2.5 py-1.5 rounded-lg" style={{ background: "var(--fill-2)" }}>
      <span className="text-sm shrink-0">{m.emoji}</span>
      <span className="text-[12.5px] font-medium truncate">{ev.title}</span>
    </div>
  );
}

function mergeUnique(list: LinkSuggestion[]): LinkSuggestion[] {
  const seen = new Set<string>();
  const out: LinkSuggestion[] = [];
  for (const s of list.sort((a, b) => b.confidence - a.confidence)) {
    const k = key(s.dependentId, s.prerequisiteId);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}
