import { useMemo, useState } from "react";
import dayjs from "dayjs";
import { Check, Search, X } from "lucide-react";
import { Sheet, Tap } from "./ui";
import { useStore, selectVisibleEvents } from "../lib/store";
import { isSharedEvent } from "../lib/shareSync";
import { categoryMeta } from "../lib/theme";
import type { Category, SchedEvent, SharedSchedEvent } from "../lib/types";
import { useT } from "../lib/useT";

const FILTERABLE_CATEGORIES: Category[] = ["work", "school", "personal", "fitness", "health", "social", "family", "project", "other"];

function shareOwners(sharedEvents: Record<string, SharedSchedEvent>): { uid: string; name: string }[] {
  const map = new Map<string, string>();
  for (const event of Object.values(sharedEvents)) {
    if (!map.has(event.shareOwnerUid)) map.set(event.shareOwnerUid, event.shareOwnerName);
  }
  return [...map.entries()].map(([uid, name]) => ({ uid, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Single drawer for controlling which shared events show on the calendar — by
 *  friend and/or category — plus a search bar to jump straight to an event.
 *  Deliberately a checklist drawer, not chip bubbles: with enough friends and
 *  categories, a flat cloud of toggles stops being scannable. */
export default function ShareFilterDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const events = useStore((s) => s.events);
  const sharedEvents = useStore((s) => s.sharedEvents);
  const shareView = useStore((s) => s.shareView);
  const toggleShareOwnerHidden = useStore((s) => s.toggleShareOwnerHidden);
  const setShareCategoryFilter = useStore((s) => s.setShareCategoryFilter);
  const [query, setQuery] = useState("");

  const owners = useMemo(() => shareOwners(sharedEvents), [sharedEvents]);
  const hiddenOwnerCount = shareView.hiddenOwnerUids.length;
  const activeCategoryCount = shareView.categories.length;

  const searchResults = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const visible = selectVisibleEvents({ events, sharedEvents, shareView });
    return visible
      .filter((event) => !event.cancelled && event.title?.toLowerCase().includes(needle))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 20);
  }, [query, events, sharedEvents, shareView]);

  const jumpToEvent = (event: SchedEvent) => {
    window.dispatchEvent(new CustomEvent("fasti-open-day", { detail: { date: event.date } }));
    onClose();
  };

  const toggleCategory = (category: Category) => {
    const next = shareView.categories.includes(category)
      ? shareView.categories.filter((c) => c !== category)
      : [...shareView.categories, category];
    setShareCategoryFilter(next);
  };

  return (
    <Sheet open={open} onClose={onClose} title={t("cal.filter.title")}>
      <div className="space-y-5 pb-2">
        <div className="relative h-11">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" color="var(--text-dim)" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("cal.filter.searchPlaceholder")}
            aria-label={t("cal.filter.searchPlaceholder")}
            autoCorrect="off"
            spellCheck={false}
            className="w-full h-11 rounded-[13px] pl-9 pr-10 text-[14px] outline-none"
            style={{ background: "var(--fill)", color: "var(--text)" }}
          />
          {query && (
            <Tap onClick={() => setQuery("")} ariaLabel={t("cal.filter.clearSearch")} className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center">
              <X size={15} color="var(--text-dim)" />
            </Tap>
          )}
        </div>

        {query.trim() ? (
          <div className="space-y-1.5">
            {searchResults.length === 0 ? (
              <div className="text-[12.5px] text-center py-6" style={{ color: "var(--text-dim)" }}>{t("cal.filter.noResults")}</div>
            ) : (
              searchResults.map((event) => (
                <Tap
                  key={event.id}
                  haptic="selection"
                  onClick={() => jumpToEvent(event)}
                  className="w-full flex items-center gap-3 px-3.5 py-3 rounded-[14px] text-left"
                  style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}
                >
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: categoryMeta(event.category).color }} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-medium truncate">{event.title}</div>
                    <div className="text-[11.5px] truncate mt-0.5" style={{ color: "var(--text-dim)" }}>
                      {dayjs(event.date).format("MMM D")}{isSharedEvent(event) ? ` · ${event.shareOwnerName}` : ""}
                    </div>
                  </div>
                </Tap>
              ))
            )}
          </div>
        ) : (
          <>
            <div>
              <div className="flex items-center justify-between gap-3 px-1 mb-1.5">
                <h3 className="text-[10.5px] uppercase tracking-[0.14em] font-semibold" style={{ color: "var(--text-dim)" }}>{t("cal.filter.people")}</h3>
                {hiddenOwnerCount > 0 && (
                  <Tap haptic="light" onClick={() => owners.forEach((owner) => toggleShareOwnerHidden(owner.uid, false))} className="text-[12px] font-semibold" style={{ color: "var(--accent-soft)" }}>
                    {t("cal.filter.showAll")}
                  </Tap>
                )}
              </div>
              <div className="text-[12px] px-1 mb-2 leading-snug" style={{ color: "var(--text-dim)" }}>{t("cal.filter.peopleHint")}</div>
              {owners.length === 0 ? (
                <div className="text-[12.5px] px-1" style={{ color: "var(--text-dim)" }}>{t("cal.filter.noFriendsSharing")}</div>
              ) : (
                <div className="rounded-[16px] overflow-hidden" style={{ border: "1px solid var(--card-border)" }}>
                  {owners.map((owner, i) => {
                    const hidden = shareView.hiddenOwnerUids.includes(owner.uid);
                    return (
                      <Tap
                        key={owner.uid}
                        haptic="selection"
                        onClick={() => toggleShareOwnerHidden(owner.uid)}
                        className="w-full flex items-center justify-between gap-3 px-3.5 py-3 text-left"
                        style={{ borderTop: i > 0 ? "1px solid var(--card-border)" : undefined, background: "var(--bg-soft)" }}
                      >
                        <span className="text-[14px] font-medium truncate">{owner.name}</span>
                        <CheckToggle checked={!hidden} />
                      </Tap>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between gap-3 px-1 mb-1.5">
                <h3 className="text-[10.5px] uppercase tracking-[0.14em] font-semibold" style={{ color: "var(--text-dim)" }}>{t("cal.filter.categories")}</h3>
                {activeCategoryCount > 0 && (
                  <Tap haptic="light" onClick={() => setShareCategoryFilter([])} className="text-[12px] font-semibold" style={{ color: "var(--accent-soft)" }}>
                    {t("cal.filter.showAll")}
                  </Tap>
                )}
              </div>
              <div className="text-[12px] px-1 mb-2 leading-snug" style={{ color: "var(--text-dim)" }}>{t("cal.filter.categoriesHint")}</div>
              <div className="rounded-[16px] overflow-hidden" style={{ border: "1px solid var(--card-border)" }}>
                {FILTERABLE_CATEGORIES.map((category, i) => {
                  const active = shareView.categories.includes(category);
                  const meta = categoryMeta(category);
                  return (
                    <Tap
                      key={category}
                      haptic="selection"
                      onClick={() => toggleCategory(category)}
                      className="w-full flex items-center gap-3 px-3.5 py-3 text-left"
                      style={{ borderTop: i > 0 ? "1px solid var(--card-border)" : undefined, background: "var(--bg-soft)" }}
                    >
                      <span className="text-[15px] shrink-0">{meta.emoji}</span>
                      <span className="text-[14px] font-medium flex-1 truncate">{t(`area.${category}`)}</span>
                      <CheckToggle checked={active} />
                    </Tap>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}

function CheckToggle({ checked }: { checked: boolean }) {
  return (
    <span
      className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
      style={{ background: checked ? "var(--accent-control)" : "var(--fill)", border: checked ? "none" : "1px solid var(--card-border)" }}
    >
      {checked && <Check size={12} color="#fff" strokeWidth={3} />}
    </span>
  );
}
