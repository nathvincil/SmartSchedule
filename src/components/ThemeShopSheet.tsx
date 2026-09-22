import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { Check, ChevronRight, Crown, Lock, Search, Sparkles, X } from "lucide-react";
import {
  ACCENT_META,
  ALL_ACCENTS,
  accentUnlocked,
  type Accent,
  type PurchasableTheme,
  type ThemeUpgradeTier,
  type Tier,
} from "../lib/tiers";
import { filterThemeShopThemes, type ThemeShopFilter } from "../lib/themeShop";
import type { StoreThemePrices } from "../lib/billing";
import { ThemeTile } from "./ThemePreviewSheet";
import { Sheet, Tap, spring } from "./ui";
import { recordRuntimeSurface } from "../lib/runtimeTelemetry";
import { trackAnalyticsEvent } from "../lib/analytics";

const FILTERS: readonly { id: ThemeShopFilter; label: string }[] = [
  { id: "featured", label: "Featured" },
  { id: "all", label: "All" },
  { id: "evergreen", label: "Evergreen" },
  { id: "seasonal", label: "Seasonal" },
  { id: "holiday", label: "Holidays" },
  { id: "event", label: "Events" },
  { id: "available", label: "Available" },
];

export default function ThemeShopSheet({
  open,
  currentTheme,
  tier,
  ownedThemes,
  prices,
  purchaseAvailable,
  featuredThemes,
  onClose,
  onPreview,
  onUpgradeToTier,
}: {
  open: boolean;
  currentTheme: Accent;
  tier: Tier;
  ownedThemes: readonly string[];
  prices: StoreThemePrices | null;
  purchaseAvailable: boolean;
  featuredThemes: readonly Accent[];
  onClose: () => void;
  onPreview: (theme: Accent) => void;
  onUpgradeToTier: (tier: ThemeUpgradeTier) => void;
}) {
  const [filter, setFilter] = useState<ThemeShopFilter>("featured");
  const [query, setQuery] = useState("");
  const availableThemes = useMemo(
    () => ALL_ACCENTS.filter((theme) => accentUnlocked(theme, tier, ownedThemes)),
    [ownedThemes, tier],
  );
  const visibleThemes = useMemo(
    () => filterThemeShopThemes({ themes: ALL_ACCENTS, featuredThemes, filter, query, availableThemes }),
    [availableThemes, featuredThemes, filter, query],
  );
  // The shop represents the whole collection, so its headline upgrade always
  // points to Pro: it is the one plan that includes every theme. A preview of
  // an individual evergreen theme can still recommend Plus where appropriate.
  const shopUpgradeTier: ThemeUpgradeTier | null = tier === "pro" ? null : "pro";
  const shopUpgradeLabel = "Pro";

  useEffect(() => {
    if (!open) return;
    setFilter("featured");
    setQuery("");
    trackAnalyticsEvent({ name: "theme_shop_view", category: "growth", feature: "themes", screen: "settings" });
    recordRuntimeSurface("theme_shop");
  }, [open]);

  const handlePreview = (theme: Accent) => {
    trackAnalyticsEvent({ name: "theme_preview_view", category: "growth", feature: "themes", screen: "settings", target: theme });
    onPreview(theme);
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Theme shop"
      presentation="deliberate"
      dragHandleOnly
      headerAction={(
        <Tap haptic="light" onClick={onClose} ariaLabel="Close theme shop" className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ background: "var(--fill)" }}>
          <X size={19} />
        </Tap>
      )}
    >
      <div className="pb-3">
        <div className="flex items-center gap-2 text-[12px] leading-snug mb-3" style={{ color: "var(--text-dim)" }}>
          <Sparkles size={15} className="shrink-0" style={{ color: "var(--accent-soft)" }} />
          <span>Preview every surface before you unlock or apply a theme.</span>
        </div>

        {shopUpgradeTier && (
          <div
            className="w-full rounded-2xl p-3.5 mb-4"
            style={{
              background: "color-mix(in srgb, var(--accent) 13%, var(--fill))",
              border: "1px solid color-mix(in srgb, var(--accent) 35%, var(--card-border))",
            }}
          >
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center" style={{ background: "var(--grad)", color: "#fff" }}>
                <Crown size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-bold">
                  Every theme is included with Pro
                </div>
                <p className="text-[11.5px] leading-snug mt-1" style={{ color: "var(--text-dim)" }}>
                  Get every seasonal, holiday, and event drop without buying them one by one, plus Game Plan, 300 Planner asks, 200 imports, live traffic, and Exam mode.
                </p>
                <Tap
                  haptic="medium"
                  onClick={() => onUpgradeToTier(shopUpgradeTier)}
                  className="mt-3 min-h-9 rounded-xl px-3 inline-flex items-center gap-1.5 text-[12px] font-bold text-white"
                  style={{ background: "var(--grad)" }}
                >
                  <span>Switch to {shopUpgradeLabel} — themes included</span>
                  <ChevronRight size={14} strokeWidth={2.5} />
                </Tap>
              </div>
            </div>
          </div>
        )}

        <label className="relative block">
          <span className="sr-only">Search themes</span>
          <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: "var(--text-dim)" }} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search themes"
            inputMode="search"
            className="w-full h-11 rounded-2xl pl-10 pr-10 text-[14px] outline-none"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
          />
          {query && (
            <Tap haptic="light" onClick={() => setQuery("")} ariaLabel="Clear theme search" className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center" style={{ color: "var(--text-dim)" }}>
              <X size={15} />
            </Tap>
          )}
        </label>

        <div className="flex gap-2 overflow-x-auto no-scrollbar py-3 -mx-4 px-4 sm:-mx-6 sm:px-6" role="tablist" aria-label="Theme filters">
          {FILTERS.map((item) => {
            const active = item.id === filter;
            return (
              <Tap
                key={item.id}
                haptic="selection"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(item.id)}
                className="relative h-9 px-3.5 rounded-full shrink-0 text-[12px] font-semibold"
                style={{ color: active ? "#fff" : "var(--text-dim)", border: active ? "1px solid transparent" : "1px solid var(--card-border)" }}
              >
                {active && <motion.span layoutId="theme-shop-filter" className="absolute inset-0 rounded-full" style={{ background: "var(--grad)" }} transition={spring} />}
                <span className="relative z-10">{item.label}</span>
              </Tap>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <div className="text-[15px] font-bold">{FILTERS.find((item) => item.id === filter)?.label}</div>
            <div className="text-[11px] mt-0.5" style={{ color: "var(--text-dim)" }}>{visibleThemes.length} {visibleThemes.length === 1 ? "theme" : "themes"}</div>
          </div>
          {filter === "featured" && <span className="text-[10px] font-bold uppercase tracking-[0.12em]" style={{ color: "var(--accent-soft)" }}>Picked for you</span>}
        </div>

        <div className="theme-shop-grid grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-4 min-h-[220px]" aria-live="polite">
          {visibleThemes.map((theme) => {
              const meta = ACCENT_META[theme];
              const unlocked = accentUnlocked(theme, tier, ownedThemes);
              const active = theme === currentTheme;
              const price = theme !== "default" && theme !== "cofounder" && purchaseAvailable && !unlocked
                ? prices?.[theme as PurchasableTheme]?.price
                : undefined;
              const status = active
                ? "In use"
                : unlocked
                  ? "Available"
                  : theme === "cofounder"
                    ? "Contributor reward"
                    : `${meta.includedTier === "pro" ? "Pro" : "Plus"}${price ? ` or ${price}` : ""}`;
              return (
                <div key={theme} className="theme-shop-card">
                  <Tap
                    haptic="selection"
                    onClick={() => handlePreview(theme)}
                    ariaLabel={`Preview ${meta.label} theme`}
                    className="group w-full text-left min-w-0"
                  >
                    <div className="relative">
                      <ThemeTile theme={theme} className="w-full aspect-[1.42] rounded-2xl p-1" />
                      <span className="absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center" style={{ background: "rgba(8,8,14,.72)", color: "#fff", border: "1px solid rgba(255,255,255,.13)" }}>
                        {active ? <Check size={15} strokeWidth={3} /> : unlocked ? <ChevronRight size={15} /> : <Lock size={13} />}
                      </span>
                    </div>
                    <div className="mt-2 px-0.5 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[12.5px] font-semibold truncate flex-1">{meta.label}</span>
                        {featuredThemes.includes(theme) && <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: "var(--accent-soft)" }} />}
                      </div>
                      <div className="text-[10.5px] mt-0.5 truncate" style={{ color: active ? "var(--accent-soft)" : "var(--text-dim)" }}>{status}</div>
                    </div>
                  </Tap>
                </div>
              );
          })}
        </div>

        {visibleThemes.length === 0 && (
          <div className="min-h-[220px] flex flex-col items-center justify-center text-center px-8">
            <Search size={24} style={{ color: "var(--text-dim)" }} />
            <div className="text-[14px] font-semibold mt-3">No matching themes</div>
            <div className="text-[12px] mt-1" style={{ color: "var(--text-dim)" }}>Try another name or filter.</div>
          </div>
        )}
      </div>
    </Sheet>
  );
}
