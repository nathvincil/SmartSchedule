// Local-only synthetic fixture. Never calls live APIs, starts AI jobs, or signs in.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/index.css";
const browserFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/api/") || /^https?:/.test(url) && !url.startsWith(location.origin)) {
    return Promise.resolve(new Response(JSON.stringify({ ok: true, available: 0, tier: "free", events: [], accepted: 1 }), { status: 200, headers: { "Content-Type": "application/json" } }));
  }
  return browserFetch(input, init);
};
const { useStore } = await import("../../src/lib/store");
const { default: Onboarding } = await import("../../src/screens/Onboarding");
const { FirstWeekLoopCard } = await import("../../src/screens/HomeScreen");
const { default: AssistantScreen } = await import("../../src/screens/AssistantScreen");
const { default: ImportScreen } = await import("../../src/screens/ImportScreen");
const { default: CalendarSyncSettings } = await import("../../src/components/CalendarSyncSettings");
const { default: FeedbackSheet } = await import("../../src/components/FeedbackSheet");
useStore.setState({ events: [], sharedEvents: {}, importJobs: [], language: "en", tier: "free", subscription: null, chatMessages: [], pendingCalMatches: [], calendarSync: { ...useStore.getState().calendarSync, enabled: false } });
function Fixture() {
  const [tab, setTab] = useState("onboarding");
  const [action, setAction] = useState("");
  const events = useStore((state) => state.events);
  const tier = useStore((state) => state.tier);
  const loop = { day: 1, health: { score: 6, label: "At-risk week", summary: "6 conflicts need action.", overloadedDays: 1, tightTransitions: 0, conflicts: 6, studyGap: 0, payForecast: 652, progressCount: 0, streak: 1, color: "#ff6666" }, actions: [
    { id: "conflict", day: 1, intent: "fixConflict", priority: "high", title: "Two events overlap", body: "Today 10 AM — BX286 overlaps COEN 352 TUT by 1h 15min.", cta: "Review overlap", icon: "alert", accent: "#ff6666", notifyHour: 9 },
    { id: "pay", day: 1, intent: "payForecast", priority: "low", title: "Projected pay: $652", body: "See the scheduled estimate.", cta: "Check forecast", icon: "pay", accent: "#34c878", notifyHour: 9 },
  ] } as import("../../src/lib/retention").FirstWeekLoop;
  return <>
    <nav style={{ padding: 8, background: "#222", position: "relative", zIndex: 50000 }}>
      <p style={{ fontSize: 11 }}>SYNTHETIC QA · {events.length} saved events · {tier}</p>
      { ["onboarding", "today", "planner", "import", "calendar", "feedback"].map((name) => <button key={name} style={{ padding: 6 }} onClick={() => setTab(name)}>{name}</button>) }
      <button style={{ padding: 6 }} onClick={() => useStore.getState().subscribe("pro", "monthly")}>Simulate Pro entitlement</button>
    </nav>
    {tab === "onboarding" && <Onboarding onStartImport={() => { setAction("Import explicitly requested"); }}/>} 
    {tab === "today" && <main style={{ padding: 16, maxWidth: 440, margin: "auto" }}><div className="growth-surface mb-3"><p>UP NEXT</p><h2>COEN 352 LEC</h2><p>8:45 AM–10 AM</p></div><FirstWeekLoopCard loop={loop} compact onAction={(row) => setAction(row.cta)} onComplete={(id) => setAction(`Completed ${id}`)} onDismiss={(id) => setAction(`Dismissed ${id}`)} onLocate={(row) => setAction(row.title)}/></main>}
    {tab === "planner" && <AssistantScreen/>}
    {tab === "import" && <ImportScreen onStartImport={() => setAction("Import explicitly requested")} onDone={() => setAction("Import confirmed")}/>}
    {tab === "calendar" && <CalendarSyncSettings/>}
    {tab === "feedback" && <FeedbackSheet open onClose={() => setTab("today")} signedIn={false}/>}
    <p role="status">{action}</p>
  </>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
