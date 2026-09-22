// Isolated visual fixture. Never connect this origin to a real user account.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import dayjs from "dayjs";
import OverlapFixSheet from "../../src/components/OverlapFixSheet";
import EventDetailSheet from "../../src/components/EventDetailSheet";
import { useStore, selectVisibleEvents } from "../../src/lib/store";
import { expandEvents } from "../../src/lib/date";
import type { SchedEvent } from "../../src/lib/types";
import "../../src/index.css";

const originals: SchedEvent[] = [
  { id: "syllabus-source", title: "ENGR 233 LEC / Vectors", category: "school", date: "2026-09-18", start: "13:15", end: "14:45", notes: "Original syllabus notes", courseId: "course-233" },
  { id: "apple-source", title: "ENGR 233 LEC", category: "school", date: "2026-09-18", start: "13:15", end: "14:30", notes: "Original Apple notes", origin: "device", extId: "v2:fixture-native:2026-09-18T13:15" },
];
useStore.setState({ language: "en", events: originals, eventCombinations: [], sharedEvents: {}, links: [], pendingCalMatches: [], calendarMatchUndo: undefined, tier: "pro" });
function Fixture() {
  const events = useStore((s) => s.events);
  const visible = useStore(selectVisibleEvents);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [detail, setDetail] = useState<SchedEvent | null>(null);
  const cards = expandEvents(visible, dayjs("2026-09-18"), dayjs("2026-09-18"));
  return <main style={{ padding: 24, maxWidth: 480, margin: "auto" }}>
    <h1>Source-preserving combination</h1>
    <p>No account or native calendar is connected.</p>
    <p>Stored originals: {events.length} · Calendar cards: {cards.length}</p>
    <button onClick={() => setMergeOpen(true)}>Review overlap</button>
    {cards.map((event) => <button key={event.id} style={{ display: "block", padding: 20, marginTop: 20, borderRadius: 20, background: "var(--fill)" }} onClick={() => setDetail(event)}>{event.title}<br/>{event.start}–{event.end}</button>)}
    <h2 style={{ marginTop: 20 }}>Original records</h2>
    {events.map((event) => <p key={event.id}>{event.id}: {event.title} · {event.start}–{event.end}</p>)}
    <OverlapFixSheet open={mergeOpen} first={originals[0]} second={originals[1]} onClose={() => setMergeOpen(false)}/>
    <EventDetailSheet event={detail} onClose={() => setDetail(null)} onEdit={() => setDetail(null)}/>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
