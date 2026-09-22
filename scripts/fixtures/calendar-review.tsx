// Isolated visual fixture: no account, cloud controller, or native calendar writes.
// Serve with Vite on a separate local port, then open /scripts/fixtures/calendar-review.html.
import React from "react";
import { createRoot } from "react-dom/client";
import CalendarMatchPrompt from "../../src/components/CalendarMatchPrompt";
import { useStore } from "../../src/lib/store";
import "../../src/index.css";

const deviceKey = "v2:fixture-native:2026-09-18T08:45";
function loadScenario(shared = false) {
  const local = { id: "course", title: "ENGR 233 TUT", category: "school" as const, date: "2026-09-18", start: "08:30", end: "10:00" };
  const mirror = { ...local, id: "mirror", start: "08:45", origin: "device" as const, extId: deviceKey };
  useStore.setState({ language: "en", events: shared ? [mirror] : [local, mirror], sharedEvents: {}, links: [], pendingCalMatches: [], calendarMatchUndo: undefined, dismissedMatchKeys: [] });
  if (shared) useStore.getState().setSharedEvents([{ ...local, shareId: "fixture-share", shareOwnerUid: "fixture-owner", shareOwnerName: "Test owner" }]);
  useStore.getState().addCalMatches([{ id: "fixture-review", pairKey: "course|fixture-native", localId: local.id,
    ...(shared ? { localShareId: "fixture-share" } : {}), deviceEventId: mirror.id, deviceKey,
    title: local.title, mineDetail: "Fri, Sep 18 · 8:30 AM–10 AM", theirsDetail: "Fri, Sep 18 · 8:45 AM–10 AM · Calendar" }]);
}

function Fixture() {
  const events = useStore((s) => s.events);
  return <main style={{ padding: 24, maxWidth: 480, margin: "auto" }}>
    <h1>Local calendar review test</h1>
    <p>No account or calendar is connected.</p>
    <button onClick={() => loadScenario(false)}>Review owned event</button><br/>
    <button onClick={() => loadScenario(true)}>Review shared event</button>
    <p>Stored test events: {events.length}</p>
    <CalendarMatchPrompt/>
  </main>;
}
loadScenario();
createRoot(document.getElementById("root")!).render(<Fixture/>);
