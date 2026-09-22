// Synthetic data only. CSP forbids external connections; do not sign in here.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import ScheduleUpdateReview from "../../src/components/ScheduleUpdateReview";
import CalendarConnectionStatus from "../../src/components/CalendarConnectionStatus";
import PostImportOffer from "../../src/components/PostImportOffer";
import { useStore } from "../../src/lib/store";
import { scheduleFields } from "../../src/lib/scheduleRevision";
import { reportCalendarSyncStatus } from "../../src/lib/calendarSyncStatus";
import type { SchedEvent } from "../../src/lib/types";
import type { ImportJob } from "../../src/lib/importJob";
import "../../src/index.css";
const originals: SchedEvent[] = [
  { id: "lecture", title: "ENGR 233 LEC", category: "school", date: "2026-09-18", start: "13:15", end: "14:30", notes: "Personal notes preserved", reminderLeadMinutes: 25, importJobId: "semester", extId: "synthetic-native-key" },
  { id: "tutorial", title: "ENGR 233 TUT", category: "school", date: "2026-09-19", start: "08:30", end: "10:00", importJobId: "semester" },
];
originals[0].importBaseline = scheduleFields(originals[0]);
const target: ImportJob = { id: "semester", label: "Semester", category: "school", kind: "schedule", variation: "a", recurrence: "none", createdAt: 1, status: "ready", accepted: true };
const job: ImportJob = { ...target, id: "revision", accepted: false, results: [{ ...originals[0], end: "15:00", _selected: true }, { ...originals[1], end: "10:30", _selected: true }, { ...originals[0], title: "New lecture", date: "2026-09-21", _selected: true }] };
useStore.setState({ events: originals, sharedEvents: {}, importJobs: [target, job], language: "en", tier: "free", featurePrompts: {}, pendingCalMatches: [], calendarSync: { ...useStore.getState().calendarSync, enabled: true, lastSync: Date.now() } });
function Fixture() {
  const events = useStore((state) => state.events);
  const [result, setResult] = useState("");
  const [key, setKey] = useState(0);
  return <main style={{ maxWidth: 440, margin: "auto", padding: 16 }}>
    <h1 className="text-xl font-bold">Local growth review</h1><p className="growth-secondary mb-4">Synthetic data · No account connected</p>
    <CalendarConnectionStatus/>
    <button className="growth-input mb-3" onClick={() => reportCalendarSyncStatus("failed")}>Simulate sync failure</button>
    <button className="growth-input mb-3" onClick={() => { useStore.setState({ events: useStore.getState().events.map((event, index) => index === 0 ? { ...event, start: "12:00" } : event) }); }}>Simulate concurrent edit</button>
    <ScheduleUpdateReview key={key} job={job} target={target} events={events} onBack={() => setKey(key + 1)} onApply={(plan, selected) => setResult(useStore.getState().applyScheduleRevision(plan, selected))}/>
    <p role="status">Apply result: {result || "not applied"}</p>
    <PostImportOffer onUpgrade={() => setResult("Upgrade selected (no purchase)")}/>
    <h2>Stored originals</h2>{events.map((event) => <p className="growth-secondary" key={event.id}>{event.id}: {event.title} · {event.start}–{event.end} · {event.notes} · Reminder {event.reminderLeadMinutes ?? "default"}</p>)}
  </main>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
