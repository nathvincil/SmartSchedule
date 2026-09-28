import { useEffect, useMemo, useState } from "react";
import type { ImportJob } from "../lib/importJob";
import type { SchedEvent } from "../lib/types";
import { planScheduleRevision, type ScheduleFields, type ScheduleRevisionPlan } from "../lib/scheduleRevision";
import { useT } from "../lib/useT";
import { PrimaryButton, Tap } from "./ui";
import { trackAnalyticsEvent } from "../lib/analytics";

export default function ScheduleUpdateReview({ job, target, events, onApply, onBack }: {
  job: ImportJob; target: ImportJob; events: SchedEvent[];
  onApply: (plan: ScheduleRevisionPlan, selected: number[]) => void; onBack: () => void;
}) {
  const t = useT();
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [selected, setSelected] = useState<number[]>([]);
  // Freeze the reviewed snapshot. A concurrent sync/edit is rejected at apply,
  // never silently accepted by regenerating the plan under the user's finger.
  const [originals] = useState(() => events.filter((event) => event.importJobId === target.id));
  const incoming = useMemo(() => (job.results || []).filter((event) => event._selected), [job.results]);
  const plan = useMemo(() => planScheduleRevision(target.id, job.id, originals, incoming, overrides), [target.id, job.id, originals, incoming, overrides]);
  useEffect(() => { setSelected(plan.rows.filter((row) => row.status === "unchanged" || row.status === "added" || row.status === "changed" && !row.protectedFields.length).map((row) => row.index)); }, [plan]);
  useEffect(() => { trackAnalyticsEvent({ name: "schedule_update_reviewed", feature: "import", screen: "import", meta: { changed: plan.rows.filter((row) => row.status === "changed").length, added: plan.rows.filter((row) => row.status === "added").length, ambiguous: plan.rows.filter((row) => row.status === "ambiguous").length } }); }, [job.id, target.id]);
  const counts = { changed: plan.rows.filter((row) => row.status === "changed").length, added: plan.rows.filter((row) => row.status === "added").length, unchanged: plan.rows.filter((row) => row.status === "unchanged").length };
  const describe = (event: ScheduleFields) => [event.date, event.endDate && event.endDate !== event.date ? `→ ${event.endDate}` : "", event.allDay ? t("detail.allDay") : `${event.start}–${event.end}`, event.recurrenceStepDays ? t("growth.everyDays", { n: event.recurrenceStepDays }) : t(`rec.${event.recurrence || "none"}`), event.recurrenceEnd ? `→ ${event.recurrenceEnd}` : ""].filter(Boolean).join(" · ");
  return <section className="growth-surface space-y-4" aria-label={t("growth.updateTitle")}>
    <h2 className="text-xl font-bold">{t("growth.updateTitle")}</h2>
    <p className="text-sm" role="status">{t("growth.updateSummary", counts)}</p>
    {plan.unseen > 0 && <p className="growth-secondary">{t("growth.missingSafe", { n: plan.unseen })}</p>}
    <div className="space-y-3">
      {plan.rows.map((row) => <div key={row.index} className="growth-review-row">
        <label className="flex gap-3 items-start min-h-11">
          <input type="checkbox" className="mt-1 w-5 h-5 shrink-0" disabled={row.status === "unchanged" || row.status === "ambiguous"} checked={row.status === "unchanged" || selected.includes(row.index)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, row.index] : current.filter((index) => index !== row.index))}/>
          <span className="min-w-0"><strong className="block break-words">{row.incoming.title}</strong>
            {row.before && <span className="block growth-secondary">{row.before.title} · {describe(row.before)} →</span>}
            <span className="block text-sm">{describe(row.incoming)}</span>
            {row.changes.includes("room") && <span className="block text-sm">{t("editor.room")}: {row.before?.room || "—"} → {row.incoming.room || "—"}</span>}
          </span>
        </label>
        {!!row.protectedFields.length && <p className="mt-2 growth-secondary">{t("growth.protected")}</p>}
        {row.status !== "unchanged" && <label className="block mt-3 growth-secondary">{t("growth.match")}
          <select className="growth-input mt-2" value={overrides[row.index] || row.existingId || (row.status === "added" ? "new" : "")} onChange={(event) => setOverrides((current) => ({ ...current, [row.index]: event.target.value }))}>
            <option value="" disabled>{t("growth.unresolved")}</option>
            <option value="new">{t("growth.addNew")}</option>
            {originals.filter((event) => !event.cancelled && !event.deviceDeletePending).map((event) => <option key={event.id} value={event.id}>{event.title} · {event.date} · {event.start}–{event.end}</option>)}
          </select>
        </label>}
      </div>)}
    </div>
    <PrimaryButton disabled={!selected.length || plan.rows.some((row) => row.status === "ambiguous")} onClick={() => onApply(plan, selected)}>{t("growth.applyUpdates")}</PrimaryButton>
    <Tap className="w-full min-h-11" onClick={onBack}>{t("common.back")}</Tap>
  </section>;
}
