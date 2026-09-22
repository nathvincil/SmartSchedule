import { useEffect, useState } from "react";
import { Sun, Bell, ArrowLeftRight, Check } from "lucide-react";
import type { SchedEvent } from "../lib/types";
import { Tap } from "./ui";
import { categoryMeta } from "../lib/theme";
import { haptics } from "../lib/haptics";
import { resolveEventColor } from "../lib/eventAppearance";
import { useT } from "../lib/useT";

/** The header bar above Up Next or Calendar grids: all-day events and reminders, the way Apple/Google
 *  calendars surface them. A tappable title flips between "All day" and "Reminders"
 *  (a swap icon signals it's interactive); items scroll horizontally and each opens
 *  like any event. The row caps its width so a busy day still looks tidy. */
export default function AllDayReminderBar({ items, onOpen }: { items: SchedEvent[]; onOpen: (e: SchedEvent) => void }) {
  const t = useT();
  const allDay = items.filter((e) => e.allDay && !e.reminder);
  const reminders = items.filter((e) => e.reminder);
  const hasBoth = allDay.length > 0 && reminders.length > 0;
  const [tab, setTab] = useState<"allday" | "reminders">(allDay.length ? "allday" : "reminders");
  useEffect(() => {
    if (!allDay.length && reminders.length) setTab("reminders");
    if (allDay.length && !reminders.length) setTab("allday");
  }, [allDay.length, reminders.length]);
  if (!allDay.length && !reminders.length) return null;
  // never get stuck on an empty tab
  const effective: "allday" | "reminders" = (tab === "allday" && allDay.length) || (tab === "reminders" && reminders.length)
    ? tab
    : (allDay.length ? "allday" : "reminders");
  const list = effective === "allday" ? allDay : reminders;
  const toggle = () => { if (!hasBoth) return; haptics.selection(); setTab(effective === "allday" ? "reminders" : "allday"); };
  const keepSwipeLocal = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <div
      className="glass rounded-2xl px-3 py-2.5"
      onPointerDownCapture={keepSwipeLocal}
      onPointerMoveCapture={keepSwipeLocal}
      onTouchStartCapture={keepSwipeLocal}
      onTouchMoveCapture={keepSwipeLocal}
    >
      <div className="flex items-center gap-2 mb-2 px-0.5">
        <button
          type="button"
          onClick={toggle}
          disabled={!hasBoth}
          className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em]"
          style={{ color: "var(--accent-soft)" }}
          aria-label={hasBoth ? `${t("detail.allDay")} / ${t("editor.typeReminder")}` : undefined}
        >
          {effective === "allday" ? <Sun size={13} /> : <Bell size={13} />}
          {effective === "allday" ? t("detail.allDay") : t("editor.typeReminder")}
          {hasBoth && <ArrowLeftRight size={12} className="opacity-80" />}
        </button>
        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full" style={{ background: "var(--fill-2)", color: "var(--text-dim)" }}>{list.length}</span>
      </div>
      <div
        className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1"
        style={{ touchAction: "pan-x", overscrollBehaviorX: "contain" }}
      >
        {list.map((e) => {
          const color = resolveEventColor(e, categoryMeta(e.category).color);
          const done = !!e.done || !!e.cancelled;
          return (
            <Tap
              key={`${e.id}-${e.date}`}
              haptic="light"
              onClick={() => onOpen(e)}
              className="shrink-0 max-w-[170px] flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)", opacity: done ? 0.6 : 1 }}
            >
              {effective === "reminders"
                ? <span className="w-3.5 h-3.5 rounded-full flex items-center justify-center shrink-0" style={{ background: done ? "var(--grad)" : "transparent", border: done ? "none" : `1.5px solid ${color}` }}>{done && <Check size={9} color="#fff" strokeWidth={3} />}</span>
                : <span className="w-1.5 self-stretch rounded-full shrink-0" style={{ background: color }} />}
              <span className="text-[12.5px] font-semibold truncate" style={{ textDecoration: done ? "line-through" : "none" }}>{e.cancelled ? `${e.title} · ${t("event.cancelled")}` : e.title}</span>
            </Tap>
          );
        })}
      </div>
    </div>
  );
}
