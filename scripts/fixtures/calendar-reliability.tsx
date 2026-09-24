// Isolated, unsigned-in UI fixture; no calendar writes or forecast network calls.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import dayjs from "dayjs";
import SettingsScreen from "../../src/screens/SettingsScreen";
import WeatherChip from "../../src/components/WeatherChip";
import { useStore } from "../../src/lib/store";
import OverlapFixSheet from "../../src/components/OverlapFixSheet";
import { isConflictAlertSuppressed } from "../../src/lib/retention";
import type { SchedEvent } from "../../src/lib/types";
import "../../src/index.css";

const date = dayjs().format("YYYY-MM-DD");
const location = "45.50,-73.57";
localStorage.setItem("fasti-weather-v1", JSON.stringify({
  [`45.50,-73.57:${date}:${location}`]: { ts: Date.now(), day: {
    date, tempMaxC: 20, tempMinC: 10, precipProb: 0, precipMm: 0, code: 0,
    label: "Clear", icon: "sun", sourceLabel: "Local test forecast",
    hourly: [{ time: `${date}T12:00`, tempC: 20, precipProb: 0, precipMm: 0, code: 0 }],
  } },
}));
useStore.setState({ language: "en", languageAuto: false, themeMode: "light", collapsedSettingsSections: [], settingsSectionDefaultsApplied: true });
document.documentElement.dataset.theme = "light";
const first: SchedEvent = { id: "fixture-shift", title: "Work shift", category: "work", date, start: "10:00", end: "18:00" };
const second: SchedEvent = { id: "fixture-lecture", title: "Lecture", category: "school", date, start: "11:00", end: "12:00" };
useStore.setState({ events: [first, second] });

function Fixture() {
  const unit = useStore((s) => s.temperatureUnit);
  const retention = useStore((s) => s.retention);
  const [review, setReview] = useState(false);
  return <main style={{ padding: 16, maxWidth: 480, margin: "auto" }}>
    <aside style={{ position: "sticky", top: 0, zIndex: 30, background: "var(--bg, white)", padding: 12 }}>
      <h1>Local weather consistency test</h1>
      <p>Forecast: 20°C / 68°F. Saved unit: {unit}</p>
      <WeatherChip dateISO={date} time="12:00" location={location} variant="chip"/>
      <WeatherChip dateISO={date} time="12:00" location={location} variant="mini"/>
      <p>Overlap warning: {isConflictAlertSuppressed(retention, first, second) ? "suppressed" : "active"}</p>
      <button onClick={() => setReview(true)}>Review test overlap</button>
    </aside>
    <OverlapFixSheet open={review} first={first} second={second} onClose={() => setReview(false)}/>
    <SettingsScreen initialSection="temperature" onOpenWebApp={() => {}}/>
  </main>;
}
createRoot(document.getElementById("root")!).render(<Fixture/>);
