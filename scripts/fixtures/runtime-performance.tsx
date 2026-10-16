// Synthetic, isolated browser fixture. The runner blocks all external traffic.
import React, { Profiler } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import dayjs from "dayjs";
import App from "../../src/App";
import HomeScreen from "../../src/screens/HomeScreen";
import CourseHubScreen from "../../src/screens/CourseHubScreen";
import DayTimeRail from "../../src/components/DayTimeRail";
import { useStore, selectVisibleEvents, hubUnseenSourceCount } from "../../src/lib/store";
import { translate } from "../../src/lib/i18n";
import type { SchedEvent, Course, CourseItem } from "../../src/lib/types";
import "../../src/index.css";

const mode = new URLSearchParams(location.search).get("mode") || "rail";
const base = dayjs("2026-10-14T12:00:00");
const noop = () => {};
const events: SchedEvent[] = Array.from({ length: mode === "home" ? 100 : 800 }, (_, i) => ({
  id: `perf-event-${i}`, title: `Meeting ${i % 17}`, category: "school", date: base.add(i % 60, "day").format("YYYY-MM-DD"),
  start: `${String(8 + i % 10).padStart(2, "0")}:00`, end: `${String(9 + i % 10).padStart(2, "0")}:00`,
  courseId: `perf-course-${i % 20}`, courseComponent: "lecture", recurrence: "none", notes: "Synthetic fixture content",
}));
const courses: Course[] = Array.from({ length: 20 }, (_, i) => ({ id: `perf-course-${i}`, name: `Performance course ${i}`, code: `PERF${i}`, term: "Fall 2026", color: "#8b7cff", priority: "normal", weeklyStudyHours: 3, createdAt: base.valueOf(), updatedAt: base.valueOf(), autoCreated: false } as Course));
const courseItems: CourseItem[] = Array.from({ length: 2000 }, (_, i) => ({ id: `perf-item-${i}`, courseId: courses[i % 20].id, sourceId: "manual", title: `Assignment ${i}`, type: "assignment", status: i % 3 ? "approved" : "needsReview", date: base.add(i % 70, "day").format("YYYY-MM-DD"), createdAt: base.valueOf() } as CourseItem));
useStore.setState({ events, courses, courseItems, courseSources: [], flashcards: [], language: "en", languageAuto: false,
  onboarded: true, onboardedAt: base.subtract(50, "day").valueOf(), tier: "free", tourSeen: true, whatsNewEnabled: false,
  activeTerm: "all", confirmedTerms: ["Fall 2026"], seenFlows: { "workspace-getting-started": true, "study-companion": true },
  todayCards: ["ring", "upnext"], lastOpenedAt: base.valueOf(),
  notifPrefs: { ...useStore.getState().notifPrefs, enabled: false, chatNotifications: false },
  chatMessages: Array.from({ length: 60 }, (_, i) => ({ id: `chat-${i}`, role: i % 2 ? "assistant" : "user", text: `Fixture message ${i} ` + "content ".repeat(100), createdAt: base.valueOf() })) as any,
});
document.documentElement.dataset.theme = "dark";
const railEvents = Array.from({ length: 50 }, (_, i) => ({ ...events[i], id: `rail-${i}`, date: base.format("YYYY-MM-DD"), start: `${String(8 + i % 10).padStart(2, "0")}:00` }));
const commits: number[] = [];
let pulses = 0;
let railRects = 0;
const originalRect = Element.prototype.getBoundingClientRect;
Element.prototype.getBoundingClientRect = function () {
  if ((this as HTMLElement).dataset.timeRailKey || (this as HTMLElement).id === "rail-host") railRects++;
  return originalRect.call(this);
};
const root = createRoot(document.getElementById("root")!);
const render = () => <Profiler id="fixture" onRender={(_, phase, duration) => { if (phase !== "mount") commits.push(duration); }}>
  {mode === "rail" ? <div id="rail-scroll" className="app-main-scroll" style={{ height: 600, overflow: "auto", width: 390 }}><div id="rail-host" style={{ position: "relative" }}>
    <DayTimeRail dateISO={base.format("YYYY-MM-DD")} events={railEvents}/>
    {railEvents.map((event) => <div data-time-rail-key={`${event.id}:${event.date}:${event.start}`} key={event.id} style={{ height: 105, marginBottom: 12, paddingLeft: 70, background: "var(--card)", borderRadius: 20 }}>{event.title}</div>)}
  </div></div> : mode === "home" ? <HomeScreen onNavigate={noop}/> : mode === "courses" ? <CourseHubScreen onNavigate={noop}/> : mode === "app" ? <App/> : <div>Pure computation fixture</div>}
</Profiler>;
flushSync(() => root.render(render()));
const frames = async (n = 2) => { for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame); };
const view = () => ({ text: document.getElementById("root")!.textContent?.replace(/\s+/g, " ").trim(),
  rail: Array.from(document.querySelectorAll("#rail-host > div:first-child [style*='top:']")).map((el) => ({ text: el.textContent, top: (el as HTMLElement).style.top })),
});
const duration = (fn: () => void) => { const start = performance.now(); fn(); return performance.now() - start; };
const badgeState = { ...useStore.getState(), importJobs: Array.from({ length: 12 }, (_, i) => ({ id: `job-${i}`, createdAt: i, status: "ready" })),
  courseImports: Array.from({ length: 120 }, (_, i) => ({ id: `course-job-${i}`, createdAt: i, status: "done" })),
  flashcardGenerationJobs: Array.from({ length: 120 }, (_, i) => ({ id: `cards-job-${i}`, createdAt: i, status: "done" })),
  pendingCalMatches: Array.from({ length: 120 }, (_, i) => ({ pairKey: `pair-${i}` })), hubSeenNotificationKeys: ["import:job-0:ready:0"], retentionLaunchActionId: null } as any;
(window as any).perfFixture = {
  mode, ready: true,
  async prepare() {
    if (["persistence", "duplicates", "badges"].includes(mode)) return;
    await frames(3);
    if (mode === "app") { window.dispatchEvent(new CustomEvent("fasti-tour-nav", { detail: { tab: "hub" } })); await new Promise((r) => setTimeout(r, 1300)); }
    await frames(3);
    if ((mode === "app" || mode === "courses") && !document.querySelector('[data-tour="tour-workspace-course-perf-course-0"]')) throw new Error("Workspace screen did not mount: the render workload is invalid");
  },
  async run() {
    commits.length = 0; railRects = 0; (window as any).__storageWrites = 0;
    let elapsedMs = 0; let result: any;
    if (mode === "rail") {
      const scroll = document.getElementById("rail-scroll")!;
      const start = performance.now();
      for (let i = 0; i < 40; i++) { scroll.scrollTop = (i % 20) * 20; scroll.dispatchEvent(new Event("scroll")); await frames(1); }
      elapsedMs = performance.now() - start; result = view();
    } else if (mode === "home") {
      const snapshots: any[] = []; const start = performance.now();
      for (let i = 0; i < 20; i++) {
        flushSync(() => (window as any).__advanceClock((window as any).__perfNow + 30_000));
        flushSync(() => (window as any).__advanceClock((window as any).__perfNow + 30_000));
        snapshots.push(view().text);
      }
      elapsedMs = performance.now() - start; result = snapshots;
    } else if (mode === "courses") {
      elapsedMs = duration(() => { for (let i = 0; i < 20; i++) flushSync(() => root.render(render())); }); result = view();
    } else if (mode === "app") {
      elapsedMs = duration(() => { for (let i = 0; i < 20; i++) flushSync(() => useStore.setState({ mutedChatIds: [`perf-muted-${pulses++}`] })); }); result = view();
    } else if (mode === "persistence") {
      elapsedMs = duration(() => { for (let i = 0; i < 60; i++) useStore.setState({ mapsSheetLocation: `Fixture ${i}`, peopleActivityCount: i }); });
      const writes = (window as any).__storageWrites;
      const before = localStorage.getItem("smartschedule-v1");
      useStore.setState({ language: "fr" }); const durable = JSON.parse(localStorage.getItem("smartschedule-v1")!).state.language;
      useStore.setState({ language: "en" });
      const pending = [...useStore.getState().chatMessages, { id: "stream", role: "assistant", text: "Pending", pending: true }];
      useStore.setState({ chatMessages: pending as any }); const omitted = !JSON.parse(localStorage.getItem("smartschedule-v1")!).state.chatMessages.some((m: any) => m.id === "stream");
      useStore.setState({ chatMessages: pending.map((m) => m.id === "stream" ? { ...m, text: "Completed", pending: false } : m) as any });
      const settled = JSON.parse(localStorage.getItem("smartschedule-v1")!).state.chatMessages.find((m: any) => m.id === "stream");
      result = { writes, durable, omitted, settled: settled?.text, before: JSON.parse(before!).state.events.map((e: any) => e.id) };
    } else if (mode === "duplicates") {
      const state = useStore.getState(); let selected: SchedEvent[] = [];
      elapsedMs = duration(() => { for (let i = 0; i < 30; i++) selected = selectVisibleEvents({ ...state, events: [...events] }); });
      result = selected.map((e) => e.id);
    } else if (mode === "badges") {
      let counts: number[] = [];
      elapsedMs = duration(() => { for (let i = 0; i < 1000; i++) { const state = { ...badgeState, mapsSheetLocation: String(i) }; counts = [undefined, ["import:"], ["course:", "flashcards:"], ["calendar:"]].map((prefixes) => hubUnseenSourceCount(state, prefixes)); } }); result = counts;
    }
    return { elapsedMs, renderMs: commits.reduce((a, b) => a + b, 0), commits: commits.length, railRects, result };
  },
  async verify() {
    const checks: any[] = [];
    if (mode === "rail") {
      const cards = document.querySelectorAll<HTMLElement>("[data-time-rail-key]");
      const scroll = document.getElementById("rail-scroll")!;
      cards[0].style.height = "170px";
      scroll.scrollTop = 780;
      scroll.dispatchEvent(new Event("scroll")); window.dispatchEvent(new Event("resize"));
      await new Promise((r) => setTimeout(r, 250)); await frames(2); checks.push(view());
      cards[3].style.transform = "translateY(9px)";
      scroll.dispatchEvent(new Event("scroll"));
      await new Promise((r) => setTimeout(r, 250)); await frames(2); checks.push(view());
      await new Promise((r) => setTimeout(r, 1000)); checks.push(view());
    } else if (mode === "home") {
      const timeline = ["2026-10-14T23:59:00", "2026-10-15T00:01:00", "2026-10-18T00:01:00", "2026-11-01T01:59:00", "2026-11-01T02:01:00"];
      useStore.setState({ events: [...events, { id: "boundary", title: "Boundary event", category: "school", date: "2026-10-14", start: "23:50", end: "23:59", recurrence: "daily" }, { id: "reminder", title: "Daily reminder", category: "other", reminder: true, date: "2026-10-14", start: "00:00", end: "00:00", recurrence: "daily" }] as SchedEvent[] });
      for (const time of timeline) { flushSync(() => (window as any).__advanceClock(dayjs(time).valueOf())); await frames(2); checks.push(view().text); }
      flushSync(() => useStore.setState({ events: useStore.getState().events.map((event) => event.id === "boundary" ? { ...event, title: "Edited boundary event" } : event), breaks: [{ id: "test-break", startDate: "2026-11-01", endDate: "2026-11-02", name: "Test break" }] as any }));
      await frames(2); checks.push(view().text);
      for (const locale of ["fr", "de", "en"]) {
        dayjs.locale(locale);
        flushSync(() => useStore.setState({ language: locale as any }));
        checks.push(view().text);
        flushSync(() => (window as any).__advanceClock((window as any).__perfNow + 60_000));
        await frames(2); checks.push(view().text);
      }
    } else if (mode === "persistence") {
      const original = Storage.prototype.setItem;
      let fail = true;
      Storage.prototype.setItem = function (key, value) { if (key === "smartschedule-v1" && fail) { fail = false; throw new Error("Fixture quota failure"); } return original.call(this, key, value); };
      try { useStore.setState({ language: "fr" }); } catch { /* recover on the next attempted write */ }
      useStore.setState({ mapsSheetLocation: "Recovery" });
      checks.push(JSON.parse(localStorage.getItem("smartschedule-v1")!).state.language);
      Storage.prototype.setItem = original;
      useStore.persist.clearStorage(); useStore.setState({ mapsSheetLocation: "After clear" });
      checks.push(JSON.parse(localStorage.getItem("smartschedule-v1")!).state.language);
      useStore.setState({ language: "en" });
      const persisted = JSON.parse(localStorage.getItem("smartschedule-v1")!);
      localStorage.setItem("smartschedule-v1", JSON.stringify({ ...persisted, state: { ...persisted.state, language: "fr" } }));
      useStore.setState({ mapsSheetLocation: "After external cloud write" });
      checks.push(JSON.parse(localStorage.getItem("smartschedule-v1")!).state.language);
    } else if (mode === "badges") {
      const states = [badgeState, { ...badgeState, hubSeenNotificationKeys: [] }, { ...badgeState, importJobs: badgeState.importJobs.map((job: any) => ({ ...job, dismissed: true })) }, { ...badgeState, pendingCalMatches: [] }, { ...badgeState, courseImports: [] }, badgeState];
      checks.push(states.map((state) => [undefined, [], [""], ["course:", ""], ["course:", "flashcards:"], ["missing:"]].map((prefixes) => hubUnseenSourceCount(state, prefixes))));
    } else if (mode === "app") {
      for (const feature of ["hub.feature.newEvent", "hub.feature.goals"]) {
        const title = translate("en", feature);
        const input = document.querySelector<HTMLInputElement>(".app-page input");
        if (!input) throw new Error("Hub search did not mount");
        flushSync(() => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, title);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await frames(3);
        const button = Array.from(document.querySelectorAll<HTMLButtonElement>('section[aria-live="polite"] button')).find((row) => Array.from(row.querySelectorAll("span")).some((span) => span.textContent === title));
        if (!button) throw new Error(`Hub search destination did not appear: ${title}`);
        const previousDialogs = new Set(document.querySelectorAll('[role="dialog"]'));
        button.click(); await new Promise((r) => setTimeout(r, 500));
        const dialog = Array.from(document.querySelectorAll('[role="dialog"]')).find((node) => !previousDialogs.has(node));
        if (!dialog) throw new Error(`Hub callback failed to open a dialog: ${title}`);
        checks.push(dialog.textContent?.replace(/\s+/g, " ").trim());
        const backdrop = dialog.previousElementSibling as HTMLElement;
        if (backdrop?.getAttribute("aria-hidden") !== "true") throw new Error("Dialog backdrop was not found");
        backdrop.click();
        for (let attempt = 0; dialog.isConnected && attempt < 40; attempt++) await new Promise((r) => setTimeout(r, 100));
        if (dialog.isConnected) throw new Error(`Fixture dialog failed to close: ${title}`);
      }
      window.dispatchEvent(new CustomEvent("fasti-tour-nav", { detail: { tab: "hub" } })); await new Promise((r) => setTimeout(r, 500)); checks.push(view());
    }
    return checks;
  }, view,
};
