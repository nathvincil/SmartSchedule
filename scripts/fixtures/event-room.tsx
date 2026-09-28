// Run on a dedicated localhost port: synthetic data, no account or native sync.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import EventEditor from "../../src/components/EventEditor";
import EventRoom from "../../src/components/EventRoom";
import SchedulePreview from "../../src/components/SchedulePreview";
import { useStore } from "../../src/lib/store";
import { buildEventChangesPreviewChangeSet } from "../../src/lib/plannerEventActions";
import type { SchedEvent } from "../../src/lib/types";
import "../../src/index.css";
useStore.setState({ events: [], language: "en", languageAuto: false, themeMode: "light" });
document.documentElement.dataset.theme = "light";
const initial: SchedEvent = { id: "room-qa", title: "COEN 352 Lecture", category: "school", date: "2026-10-01", start: "09:00", end: "10:15", room: "H-820" };
function Fixture() {
  const [event, setEvent] = useState(initial);
  const [open, setOpen] = useState(false);
  const preview = buildEventChangesPreviewChangeSet({ changes: [{ type: "edit", id: event.id, patch: { room: "H-920" } }], events: [event], label: "Change classroom", idSeed: "room-qa" });
  return <main style={{ maxWidth: 430, padding: 20, margin: "auto", minHeight: "100vh" }}>
    <h1>Room / classroom QA</h1>
    <article className="glass rounded-2xl p-4 mt-4"><h2>{event.title}</h2><p>9:00–10:15</p><EventRoom room={event.room}/></article>
    <button className="input my-4" onClick={() => setOpen(true)}>Edit test event</button>
    <p>Saved room: <output>{event.room || "none"}</output></p>
    {preview && <SchedulePreview changeSet={preview}/>}
    <EventEditor open={open} initial={event} onClose={() => setOpen(false)} onSave={draft => { setEvent({ ...draft, id: event.id }); setOpen(false); }}/>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
