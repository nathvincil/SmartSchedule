import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import dayjs from "dayjs";
import {
  BellRing,
  BookOpen,
  CalendarDays,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  CloudUpload,
  GraduationCap,
  Globe2,
  LayoutGrid,
  Palette,
  Search,
  Settings,
  Sparkles,
  Target,
  TimerReset,
  UsersRound,
  WandSparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import { motion } from "motion/react";
import {
  hubUnseenPeopleActivityCount,
  hubUnseenSourceCount,
  useStore,
} from "../lib/store";
import { type Tier } from "../lib/tiers";
import { Spinner, Tap, spring } from "../components/ui";
import type { Tab } from "../App";
import { useT } from "../lib/useT";

// Keep the Hub shell cheap to open. These destinations pull in substantially more
// code and are loaded only after the user chooses the corresponding tool.
const EmbeddedCourseHubScreen = lazy(() => import("./CourseHubScreen"));
const EmbeddedMoneyScreen = lazy(() => import("./MoneyScreen"));
const EmbeddedPeopleScreen = lazy(() => import("./PeopleScreen"));
const EmbeddedPomodoroTimer = lazy(() => import("../components/PomodoroTimer"));

type HubProps = {
  onNavigate: (tab: Tab) => void;
  onAddEvent: () => void;
  onAddGoal: () => void;
  onOpenPomodoro: () => void;
  onOpenTodayWidgets: () => void;
  onOpenDay: (date: string) => void;
  onOpenSettings: (section?: string, focus?: "themes" | "widgets") => void;
  onOpenWebApp: () => void;
  onUpgrade: (context?: "aiAsks" | "studyTools" | "moneyForecast" | "gamePlan" | "cloudSync") => void;
  sharingEnabled: boolean;
  hubActivityCount: number;
};

type Feature = {
  id: string;
  title: string;
  description: string;
  keywords: string;
  icon: LucideIcon;
  accent: string;
  tier?: Exclude<Tier, "free">;
  attentionCount?: number;
  onOpen: () => void;
};

type SearchResult = {
  id: string;
  kind: string;
  title: string;
  detail: string;
  icon: LucideIcon;
  onOpen: () => void;
};

const HUB_USAGE_STORAGE_KEY = "fasti-hub-feature-usage-v1";
const PRIMARY_HUB_FEATURE_IDS = ["study", "money", "focus", "people"] as const;

function FeaturePill({
  feature,
  selected,
  onSelect,
  attentionCount,
}: {
  feature: Feature;
  selected: boolean;
  onSelect: () => void;
  attentionCount?: number;
}) {
  const Icon = feature.icon;
  return (
    <Tap
      haptic="selection"
      onClick={onSelect}
      ariaPressed={selected}
      ariaLabel={feature.title}
      className="relative flex h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-full px-1 text-left text-[10px] font-bold whitespace-nowrap glass"
      style={{ border: selected ? `1px solid color-mix(in srgb, ${feature.accent} 70%, var(--card-border))` : "1px solid var(--card-border)", background: selected ? `color-mix(in srgb, ${feature.accent} 13%, var(--card))` : undefined, boxShadow: selected ? `0 8px 20px -16px ${feature.accent}` : undefined }}
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full" style={{ background: `color-mix(in srgb, ${feature.accent} 17%, var(--fill))` }}>
        <Icon size={12} color={feature.accent} />
      </span>
      <span className="min-w-0 truncate">{feature.title}</span>
      {!!attentionCount && <span className="absolute right-0 top-0 min-w-3.5 h-3.5 px-0.5 rounded-full flex items-center justify-center text-[8px] font-black text-white" style={{ background: "#ff5c5c" }}>{attentionCount > 99 ? "99+" : attentionCount}</span>}
    </Tap>
  );
}

export default function HubScreen({
  onNavigate,
  onAddEvent,
  onAddGoal,
  onOpenPomodoro,
  onOpenTodayWidgets,
  onOpenDay,
  onOpenSettings,
  onOpenWebApp,
  onUpgrade,
  sharingEnabled,
  hubActivityCount,
}: HubProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [selectedFeatureId, setSelectedFeatureId] = useState<string | null>("study");
  const [usageCounts, setUsageCounts] = useState<Record<string, number>>(() => {
    try {
      const raw = typeof window !== "undefined" ? window.localStorage.getItem(HUB_USAGE_STORAGE_KEY) : null;
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed as Record<string, number> : {};
    } catch { return {}; }
  });
  const events = useStore((s) => s.events);
  const courses = useStore((s) => s.courses);
  const courseItems = useStore((s) => s.courseItems);
  const goals = useStore((s) => s.userGoals);
  const importJobs = useStore((s) => s.importJobs);
  const markHubNotificationsSeen = useStore((s) => s.markHubNotificationsSeen);
  const peopleHubData = useStore((s) => s.peopleHubData);
  const tier = useStore((s) => s.tier);
  const pendingCalendarMatches = useStore((s) => hubUnseenSourceCount(s, ["calendar:"]));
  const studyActivity = useStore((s) => hubUnseenSourceCount(s, ["course:", "flashcards:"]));
  const importActivity = useStore((s) => hubUnseenSourceCount(s, ["import:"]));
  const peopleActivity = useStore(hubUnseenPeopleActivityCount);

  // A Hub visit is the read action for the aggregate badge. New or newly-settled
  // items receive a new source key and will surface again automatically.
  useEffect(() => {
    markHubNotificationsSeen();
  }, [markHubNotificationsSeen]);

  const features = useMemo<Feature[]>(() => [
    { id: "new-event", title: t("hub.feature.newEvent"), description: t("hub.feature.newEventDesc"), keywords: "create add calendar reminder appointment", icon: CalendarDays, accent: "#60a5fa", onOpen: onAddEvent },
    { id: "study", title: t("hub.feature.study"), description: t("hub.feature.studyDesc"), keywords: "workspace course school grades gpa flashcards milestones", icon: GraduationCap, accent: "#8b7cff", attentionCount: studyActivity, onOpen: () => onNavigate("courses") },
    { id: "focus", title: t("hub.feature.focus"), description: t("hub.feature.focusDesc"), keywords: "timer focus study break productivity", icon: TimerReset, accent: "#22c55e", onOpen: onOpenPomodoro },
    { id: "import", title: t("hub.feature.import"), description: t("hub.feature.importDesc"), keywords: "upload photo syllabus schedule file scan", icon: CloudUpload, accent: "#38bdf8", attentionCount: importActivity, onOpen: () => onNavigate("import") },
    { id: "goals", title: t("hub.feature.goals"), description: t("hub.feature.goalsDesc"), keywords: "goal habit target journey progress", icon: Target, accent: "#f59e0b", onOpen: onAddGoal },
    { id: "planner", title: t("hub.feature.planner"), description: t("hub.feature.plannerDesc"), keywords: "assistant ai chat plan reschedule", icon: WandSparkles, accent: "#c084fc", tier: "plus", onOpen: () => onNavigate("assistant") },
    { id: "money", title: t("hub.feature.money"), description: t("hub.feature.moneyDesc"), keywords: "budget wage pay expenses finance forecast", icon: CircleDollarSign, accent: "#34d399", tier: "plus", onOpen: () => onNavigate("money") },
    { id: "people", title: t("hub.feature.people"), description: t("hub.feature.peopleDesc"), keywords: "friends groups share chat social", icon: UsersRound, accent: "#fb7185", attentionCount: peopleActivity, onOpen: () => onNavigate("people") },
    { id: "calendar", title: t("hub.feature.calendar"), description: t("hub.feature.calendarDesc"), keywords: "schedule date week month agenda", icon: CalendarDays, accent: "#60a5fa", attentionCount: pendingCalendarMatches, onOpen: () => onNavigate("calendar") },
    { id: "widgets", title: t("hub.feature.widgets"), description: t("hub.feature.widgetsDesc"), keywords: "home today customize layout cards pomodoro", icon: LayoutGrid, accent: "#a78bfa", onOpen: onOpenTodayWidgets },
    { id: "notifications", title: t("hub.feature.notifications"), description: t("hub.feature.notificationsDesc"), keywords: "alerts reminders notification morning", icon: BellRing, accent: "#fb923c", onOpen: () => onOpenSettings("notifications") },
    { id: "appearance", title: t("hub.feature.appearance"), description: t("hub.feature.appearanceDesc"), keywords: "theme color dark light language appearance", icon: Palette, accent: "#ec4899", onOpen: () => onOpenSettings("appearance", "themes") },
    { id: "settings", title: t("hub.feature.settings"), description: t("hub.feature.settingsDesc"), keywords: "account preferences help guide sync settings", icon: Settings, accent: "#94a3b8", onOpen: () => onNavigate("settings") },
    { id: "webapp", title: t("app.webApp"), description: t("nudge.body.webapp"), keywords: "web browser desktop online app", icon: Globe2, accent: "#38bdf8", onOpen: onOpenWebApp },
  ], [importActivity, onAddEvent, onAddGoal, onNavigate, onOpenPomodoro, onOpenSettings, onOpenTodayWidgets, onOpenWebApp, pendingCalendarMatches, peopleActivity, sharingEnabled, studyActivity, t]);

  // Stable navigation beats an automatically moving target. Usage is still
  // recorded for analytics and can later power an explicit pin/reorder control,
  // but selecting a tool must not move every other tool beneath the user's finger.
  const orderedPrimaryFeatures = useMemo(() => PRIMARY_HUB_FEATURE_IDS
    .map((id) => features.find((feature) => feature.id === id))
    .filter((feature): feature is Feature => !!feature), [features]);

  useEffect(() => {
    try {
      window.localStorage.setItem(HUB_USAGE_STORAGE_KEY, JSON.stringify(usageCounts));
    } catch { /* usage is a convenience; the Hub remains usable if storage is unavailable */ }
  }, [usageCounts]);

  const selectFeature = (featureId: string) => {
    setSelectedFeatureId((current) => current === featureId ? null : featureId);
    setUsageCounts((current) => ({ ...current, [featureId]: (current[featureId] || 0) + 1 }));
  };
  const selectedFeature = orderedPrimaryFeatures.find((feature) => feature.id === selectedFeatureId) || null;

  const selectedWorkspace = selectedFeature?.id === "study" ? (
    <EmbeddedCourseHubScreen onNavigate={() => selectFeature("money")} />
  ) : selectedFeature?.id === "money" ? (
    <EmbeddedMoneyScreen onBack={() => setSelectedFeatureId(null)} />
  ) : selectedFeature?.id === "people" ? (
    <EmbeddedPeopleScreen embedded />
  ) : selectedFeature?.id === "focus" ? (
    <EmbeddedPomodoroTimer inline open onClose={() => setSelectedFeatureId(null)} />
  ) : null;
  const selectedWorkspaceWithFallback = selectedWorkspace ? (
    <Suspense fallback={<div className="glass rounded-3xl p-6 flex items-center justify-center" aria-live="polite"><Spinner size={20} /></div>}>
      {selectedWorkspace}
    </Suspense>
  ) : null;

  const searchResults = useMemo<SearchResult[]>(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const matches = (value: string) => value.toLowerCase().includes(needle);
    const featureResults: SearchResult[] = features
      .filter((feature) => matches(`${feature.title} ${feature.description} ${feature.keywords}`))
      .map((feature) => ({ id: `feature-${feature.id}`, kind: t("hub.result.feature"), title: feature.title, detail: feature.description, icon: feature.icon, onOpen: () => {
        setQuery("");
        if ((PRIMARY_HUB_FEATURE_IDS as readonly string[]).includes(feature.id)) {
          setSelectedFeatureId(feature.id);
          setUsageCounts((current) => ({ ...current, [feature.id]: (current[feature.id] || 0) + 1 }));
        } else {
          feature.onOpen();
        }
      } }));
    const eventResults: SearchResult[] = events
      .filter((event) => matches(`${event.title} ${event.location || ""} ${event.notes || ""} ${event.category}`))
      .slice(0, 8)
      .map((event) => ({ id: `event-${event.id}`, kind: t("hub.result.event"), title: event.title, detail: `${dayjs(event.date).format("MMM D")} · ${event.allDay ? t("hub.result.allDay") : event.start}`, icon: CalendarDays, onOpen: () => onOpenDay(event.date) }));
    const courseResults: SearchResult[] = courses
      .filter((course) => matches(`${course.code} ${course.name} ${course.term}`))
      .slice(0, 6)
      .map((course) => ({ id: `course-${course.id}`, kind: t("hub.result.course"), title: course.code || course.name, detail: `${course.name}${course.term ? ` · ${course.term}` : ""}`, icon: BookOpen, onOpen: () => onNavigate("courses") }));
    const itemResults: SearchResult[] = courseItems
      .filter((item) => matches(`${item.title} ${item.type} ${item.notes || ""}`))
      .slice(0, 6)
      .map((item) => ({ id: `course-item-${item.id}`, kind: t("hub.result.studyItem"), title: item.title, detail: item.date ? dayjs(item.date).format("MMM D") : item.type, icon: ClipboardList, onOpen: () => onNavigate("courses") }));
    const goalResults: SearchResult[] = goals
      .filter((goal) => matches(`${goal.title} ${goal.destination || ""} ${goal.kind}`))
      .slice(0, 5)
      .map((goal) => ({ id: `goal-${goal.id}`, kind: t("hub.result.goal"), title: goal.title, detail: goal.kind === "money" ? t("hub.result.moneyGoal") : t("hub.result.journey"), icon: Target, onOpen: () => onNavigate("home") }));
    const importResults: SearchResult[] = importJobs
      .filter((job) => matches(`${job.label} ${job.kind} ${job.category}`))
      .slice(0, 5)
      .map((job) => ({ id: `import-${job.id}`, kind: t("hub.result.import"), title: job.label, detail: job.status === "ready" ? t("hub.result.ready") : job.status, icon: CloudUpload, onOpen: () => onNavigate("import") }));
    const peopleResults: SearchResult[] = (peopleHubData?.connections || [])
      .filter((connection) => matches(`${connection.profile.displayName} ${connection.profile.handle || ""}`))
      .slice(0, 5)
      .map((connection) => ({ id: `person-${connection.otherUid}`, kind: t("hub.result.person"), title: connection.profile.displayName, detail: connection.profile.handle ? `@${connection.profile.handle}` : t("hub.feature.people"), icon: UsersRound, onOpen: () => onNavigate("people") }));
    return [...featureResults, ...eventResults, ...courseResults, ...itemResults, ...goalResults, ...peopleResults, ...importResults].slice(0, 24);
  }, [courseItems, courses, events, features, goals, importJobs, onNavigate, onOpenDay, peopleHubData?.connections, query, t]);

  return (
    <div
      className="app-page app-page-wide space-y-5"
      style={{ paddingBottom: "var(--app-page-bottom)" }}
    >
      <div>
        <h1 className="text-[26px] font-bold tracking-tight">{t("hub.title")}{hubActivityCount > 0 && <span className="ml-2 inline-flex align-middle min-w-5 h-5 px-1.5 rounded-full items-center justify-center text-[10px] font-black text-white" style={{ background: "#ff5c5c" }} role="status" aria-live="polite" aria-label={t("hub.attentionCount", { count: hubActivityCount })}>{hubActivityCount > 99 ? "99+" : hubActivityCount}</span>}</h1>
        <p className="mt-1 text-[13px]" style={{ color: "var(--text-dim)" }}>{t("hub.subtitle")}</p>
      </div>

      <label className="glass flex min-h-12 items-center gap-3 rounded-2xl px-4" aria-label={t("hub.searchAria")}>
        <Search size={18} color="var(--text-dim)" className="shrink-0" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("hub.searchPlaceholder")}
          className="min-w-0 flex-1 bg-transparent py-3 text-[14px] outline-none placeholder:text-[var(--text-dim)]"
        />
        {query && <Tap ariaLabel={t("hub.clearSearch")} onClick={() => setQuery("")} className="flex h-9 w-9 items-center justify-center rounded-full" style={{ background: "var(--fill)" }}><X size={16} /></Tap>}
      </label>

      {query.trim() ? (
        <section aria-live="polite">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-[13px] font-bold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("hub.searchResults")}</h2>
            <span className="text-[11.5px] tabular-nums" style={{ color: "var(--text-dim)" }}>{searchResults.length}</span>
          </div>
          {searchResults.length ? (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="glass overflow-hidden rounded-3xl">
              {searchResults.map((result, index) => {
                const Icon = result.icon;
                return (
                  <Tap key={result.id} haptic="light" onClick={result.onOpen} className="flex min-h-[62px] w-full items-center gap-3 px-4 py-3 text-left" style={{ borderTop: index ? "1px solid var(--card-border)" : undefined }}>
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl" style={{ background: "var(--fill)" }}><Icon size={18} color="var(--accent-soft)" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[10px] font-bold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{result.kind}</span>
                      <span className="block truncate text-[14px] font-semibold">{result.title}</span>
                      <span className="block truncate text-[11.5px]" style={{ color: "var(--text-dim)" }}>{result.detail}</span>
                    </span>
                    <ChevronRight size={17} color="var(--text-dim)" />
                  </Tap>
                );
              })}
            </motion.div>
          ) : (
            <div className="glass rounded-3xl p-6 text-center">
              <Search size={23} className="mx-auto" color="var(--text-dim)" />
              <div className="mt-2 text-[14px] font-bold">{t("hub.noMatch", { query: query.trim() })}</div>
              <div className="mt-1 text-[12px]" style={{ color: "var(--text-dim)" }}>{t("hub.noMatchHint")}</div>
            </div>
          )}
        </section>
      ) : (
        <>
          <section data-tour="tour-hub-feature-map">
            <div className="mb-2 flex items-end justify-between gap-3 px-1">
              <div>
                <h2 className="text-[17px] font-bold">{t("hub.tools")}</h2>
                <p className="mt-0.5 text-[11.5px]" style={{ color: "var(--text-dim)" }}>{t("hub.toolsDescStable")}</p>
              </div>
            </div>
            <div className="flex w-full min-w-0 gap-1 px-0.5 pb-1" role="group" aria-label={t("hub.toolsAria")}>
              {orderedPrimaryFeatures.map((feature) => (
                <FeaturePill
                  key={feature.id}
                  feature={feature}
                  selected={selectedFeatureId === feature.id}
                  onSelect={() => selectFeature(feature.id)}
                  attentionCount={feature.attentionCount}
                />
              ))}
              <Tap
                haptic="selection"
                onClick={onOpenWebApp}
                ariaLabel={t("app.webApp")}
                title={t("app.webApp")}
                className="flex h-11 min-w-0 flex-1 items-center justify-center rounded-full glass"
                style={{ border: "1px solid color-mix(in srgb, #38bdf8 70%, var(--card-border))", background: "color-mix(in srgb, #38bdf8 13%, var(--card))" }}
              >
                <Globe2 size={17} color="#38bdf8" />
              </Tap>
            </div>
            {selectedFeature && <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-3">{selectedWorkspaceWithFallback}</motion.div>}
          </section>

          {tier !== "pro" && (
            <Tap haptic="light" onClick={() => onUpgrade(tier === "free" ? "cloudSync" : "gamePlan")} className="relative w-full overflow-hidden rounded-3xl p-4 text-left" style={{ background: "linear-gradient(130deg, color-mix(in srgb, var(--accent) 24%, var(--card)), color-mix(in srgb, #f5c86b 12%, var(--card)))", border: "1px solid color-mix(in srgb, var(--accent) 34%, var(--card-border))" }}>
              <div className="relative z-10 flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl" style={{ background: "rgba(255,255,255,0.08)" }}><Sparkles size={20} color="var(--accent-soft)" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[10px] font-black uppercase tracking-[0.1em]" style={{ color: "var(--accent-soft)" }}>{tier === "free" ? t("hub.plus") : t("hub.pro")}</span>
                  <span className="mt-0.5 block text-[15px] font-bold">{tier === "free" ? t("hub.plusPitch") : t("hub.proPitch")}</span>
                  <span className="mt-1 block text-[11.5px]" style={{ color: "var(--text-dim)" }}>{t("hub.upgradeHint")}</span>
                </span>
                <ChevronRight size={18} color="var(--accent-soft)" />
              </div>
            </Tap>
          )}

        </>
      )}
    </div>
  );
}
