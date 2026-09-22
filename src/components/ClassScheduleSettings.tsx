import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { ArrowDown, ArrowUp, CalendarRange, Pencil, Plus, Trash2, X } from "lucide-react";
import { useStore } from "../lib/store";
import type { Break, RotationCycle } from "../lib/types";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { PrimaryButton, Tap } from "./ui";

type CycleDraft = Omit<RotationCycle, "id"> & { id?: string };
type BreakDraft = Omit<Break, "id"> & { id?: string };

function emptyCycle(): CycleDraft {
  return {
    name: "",
    dayLabels: ["Day A", "Day B"],
    anchorDate: dayjs().format("YYYY-MM-DD"),
    skipWeekends: true,
  };
}

function emptyBreak(): BreakDraft {
  const today = dayjs().format("YYYY-MM-DD");
  return { label: "", startDate: today, endDate: today };
}

export default function ClassScheduleSettings() {
  const t = useT();
  const cycles = useStore((state) => state.rotationCycles);
  const breaks = useStore((state) => state.breaks);
  const addRotationCycle = useStore((state) => state.addRotationCycle);
  const updateRotationCycle = useStore((state) => state.updateRotationCycle);
  const deleteRotationCycle = useStore((state) => state.deleteRotationCycle);
  const addBreak = useStore((state) => state.addBreak);
  const updateBreak = useStore((state) => state.updateBreak);
  const deleteBreak = useStore((state) => state.deleteBreak);
  const [cycleDraft, setCycleDraft] = useState<CycleDraft | null>(null);
  const [breakDraft, setBreakDraft] = useState<BreakDraft | null>(null);

  const saveCycle = () => {
    if (!cycleDraft?.name.trim() || !cycleDraft.dayLabels.some((label) => label.trim()) || !cycleDraft.anchorDate) return;
    const payload = {
      name: cycleDraft.name.trim(),
      dayLabels: cycleDraft.dayLabels.map((label) => label.trim()).filter(Boolean),
      anchorDate: cycleDraft.anchorDate,
      skipWeekends: cycleDraft.skipWeekends,
      skipDates: cycleDraft.skipDates,
    };
    if (cycleDraft.id) updateRotationCycle(cycleDraft.id, payload);
    else addRotationCycle(payload);
    setCycleDraft(null);
    haptics.success();
  };

  const saveBreak = () => {
    if (!breakDraft?.label.trim() || !breakDraft.startDate || !breakDraft.endDate) return;
    const payload = { label: breakDraft.label.trim(), startDate: breakDraft.startDate, endDate: breakDraft.endDate };
    if (breakDraft.id) updateBreak(breakDraft.id, payload);
    else addBreak(payload);
    setBreakDraft(null);
    haptics.success();
  };

  return (
    <div className="space-y-4">
      <div className="glass rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[14px] font-semibold">{t("schedule.cycles")}</div>
            <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{t("schedule.cyclesSub")}</div>
          </div>
          {!cycleDraft && (
            <Tap haptic="light" onClick={() => setCycleDraft(emptyCycle())} className="px-3 py-2 rounded-xl text-[12px] font-semibold flex items-center gap-1.5 shrink-0" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}>
              <Plus size={14} /> {t("schedule.addCycle")}
            </Tap>
          )}
        </div>

        {!cycles.length && !cycleDraft && <EmptyRow text={t("schedule.noCycles")} />}
        {cycles.map((cycle) => (
          <div key={cycle.id} className="rounded-2xl p-3 flex items-center gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <CalendarRange size={17} color="var(--accent-soft)" className="shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-semibold truncate">{cycle.name}</div>
              <div className="text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>{cycle.dayLabels.join(" · ")} · {cycle.anchorDate}</div>
            </div>
            <Tap ariaLabel={t("schedule.editCycle")} haptic="light" onClick={() => setCycleDraft({ ...cycle, dayLabels: [...cycle.dayLabels] })} className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: "var(--fill-2)" }}><Pencil size={13} /></Tap>
            <Tap ariaLabel={t("schedule.deleteCycle")} haptic="heavy" onClick={() => { if (confirm(t("schedule.deleteCycle"))) { deleteRotationCycle(cycle.id); haptics.warning(); } }} className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: "rgba(255,80,80,0.1)" }}><Trash2 size={13} color="#ff6b6b" /></Tap>
          </div>
        ))}
        {cycleDraft && <CycleEditor draft={cycleDraft} onChange={setCycleDraft} onCancel={() => setCycleDraft(null)} onSave={saveCycle} />}
      </div>

      <div className="glass rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[14px] font-semibold">{t("schedule.breaks")}</div>
            <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{t("schedule.breaksSub")}</div>
          </div>
          {!breakDraft && (
            <Tap haptic="light" onClick={() => setBreakDraft(emptyBreak())} className="px-3 py-2 rounded-xl text-[12px] font-semibold flex items-center gap-1.5 shrink-0" style={{ background: "var(--fill)", color: "var(--accent-soft)" }}>
              <Plus size={14} /> {t("schedule.addBreak")}
            </Tap>
          )}
        </div>
        {!breaks.length && !breakDraft && <EmptyRow text={t("schedule.noBreaks")} />}
        {breaks.map((item) => (
          <div key={item.id} className="rounded-2xl p-3 flex items-center gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-semibold truncate">{item.label}</div>
              <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>{item.startDate} – {item.endDate}</div>
            </div>
            <Tap ariaLabel={t("schedule.editBreak")} haptic="light" onClick={() => setBreakDraft({ ...item })} className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: "var(--fill-2)" }}><Pencil size={13} /></Tap>
            <Tap ariaLabel={t("schedule.deleteBreak")} haptic="heavy" onClick={() => { if (confirm(t("schedule.deleteBreak"))) { deleteBreak(item.id); haptics.warning(); } }} className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: "rgba(255,80,80,0.1)" }}><Trash2 size={13} color="#ff6b6b" /></Tap>
          </div>
        ))}
        {breakDraft && <BreakEditor draft={breakDraft} onChange={setBreakDraft} onCancel={() => setBreakDraft(null)} onSave={saveBreak} />}
      </div>
    </div>
  );
}

function CycleEditor({ draft, onChange, onCancel, onSave }: { draft: CycleDraft; onChange: (draft: CycleDraft) => void; onCancel: () => void; onSave: () => void }) {
  const t = useT();
  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draft.dayLabels.length) return;
    const dayLabels = [...draft.dayLabels];
    [dayLabels[index], dayLabels[target]] = [dayLabels[target], dayLabels[index]];
    onChange({ ...draft, dayLabels });
  };
  return (
    <div className="rounded-2xl p-3.5 space-y-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <input value={draft.name} onChange={(event) => onChange({ ...draft, name: event.target.value })} placeholder={t("schedule.cycleNamePh")} aria-label={t("schedule.cycleName")} className="input" />
      <label className="block">
        <span className="block text-[11px] font-semibold mb-1.5" style={{ color: "var(--text-dim)" }}>{t("schedule.anchorDate")}</span>
        <input type="date" value={draft.anchorDate} onChange={(event) => onChange({ ...draft, anchorDate: event.target.value })} className="input" />
      </label>
      <Tap haptic="selection" onClick={() => onChange({ ...draft, skipWeekends: !draft.skipWeekends })} className="w-full flex items-center justify-between gap-3 rounded-xl p-3" style={{ background: "var(--fill-2)" }}>
        <span className="text-[13px] font-medium">{t("schedule.skipWeekends")}</span>
        <span className="w-10 h-6 rounded-full p-0.5" style={{ background: draft.skipWeekends ? "var(--accent-control)" : "var(--card-border)" }}><span className="block w-5 h-5 rounded-full bg-white transition-transform" style={{ transform: draft.skipWeekends ? "translateX(16px)" : undefined }} /></span>
      </Tap>
      <div>
        <div className="text-[11px] font-semibold mb-2" style={{ color: "var(--text-dim)" }}>{t("schedule.dayLabels")}</div>
        <div className="space-y-2">
          {draft.dayLabels.map((label, index) => (
            <div key={index} className="flex items-center gap-1.5">
              <input value={label} onChange={(event) => onChange({ ...draft, dayLabels: draft.dayLabels.map((item, i) => i === index ? event.target.value : item) })} placeholder={t("schedule.dayLabelPh")} className="input flex-1" />
              <Tap ariaLabel={t("schedule.moveDayUp")} haptic="light" disabled={index === 0} onClick={() => move(index, -1)} className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: "var(--fill-2)", opacity: index === 0 ? 0.35 : 1 }}><ArrowUp size={13} /></Tap>
              <Tap ariaLabel={t("schedule.moveDayDown")} haptic="light" disabled={index === draft.dayLabels.length - 1} onClick={() => move(index, 1)} className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: "var(--fill-2)", opacity: index === draft.dayLabels.length - 1 ? 0.35 : 1 }}><ArrowDown size={13} /></Tap>
              <Tap ariaLabel={t("schedule.removeDay")} haptic="light" disabled={draft.dayLabels.length <= 1} onClick={() => onChange({ ...draft, dayLabels: draft.dayLabels.filter((_, i) => i !== index) })} className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: "var(--fill-2)", opacity: draft.dayLabels.length <= 1 ? 0.35 : 1 }}><X size={13} /></Tap>
            </div>
          ))}
        </div>
        <Tap haptic="light" onClick={() => onChange({ ...draft, dayLabels: [...draft.dayLabels, `Day ${draft.dayLabels.length + 1}`] })} className="mt-2 px-3 py-2 rounded-xl text-[12px] font-semibold flex items-center gap-1.5" style={{ background: "var(--fill-2)", color: "var(--accent-soft)" }}><Plus size={13} /> {t("schedule.addDay")}</Tap>
      </div>
      <EditorActions onCancel={onCancel} onSave={onSave} saveLabel={t("schedule.saveCycle")} disabled={!draft.name.trim() || !draft.dayLabels.some((label) => label.trim())} />
    </div>
  );
}

function BreakEditor({ draft, onChange, onCancel, onSave }: { draft: BreakDraft; onChange: (draft: BreakDraft) => void; onCancel: () => void; onSave: () => void }) {
  const t = useT();
  return (
    <div className="rounded-2xl p-3.5 space-y-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <input value={draft.label} onChange={(event) => onChange({ ...draft, label: event.target.value })} placeholder={t("schedule.breakLabelPh")} aria-label={t("schedule.breakLabel")} className="input" />
      <div className="grid grid-cols-2 gap-2">
        <label><span className="block text-[11px] font-semibold mb-1.5" style={{ color: "var(--text-dim)" }}>{t("schedule.starts")}</span><input type="date" value={draft.startDate} onChange={(event) => onChange({ ...draft, startDate: event.target.value, endDate: event.target.value > draft.endDate ? event.target.value : draft.endDate })} className="input" /></label>
        <label><span className="block text-[11px] font-semibold mb-1.5" style={{ color: "var(--text-dim)" }}>{t("schedule.ends")}</span><input type="date" min={draft.startDate} value={draft.endDate} onChange={(event) => onChange({ ...draft, endDate: event.target.value })} className="input" /></label>
      </div>
      <EditorActions onCancel={onCancel} onSave={onSave} saveLabel={t("schedule.saveBreak")} disabled={!draft.label.trim()} />
    </div>
  );
}

function EditorActions({ onCancel, onSave, saveLabel, disabled }: { onCancel: () => void; onSave: () => void; saveLabel: string; disabled?: boolean }) {
  const t = useT();
  return <div className="flex gap-2"><Tap haptic="light" onClick={onCancel} className="flex-1 py-3 rounded-2xl text-[13px] font-semibold text-center" style={{ background: "var(--fill-2)" }}>{t("common.cancel")}</Tap><div className="flex-1"><PrimaryButton disabled={disabled} onClick={onSave}>{saveLabel}</PrimaryButton></div></div>;
}

function EmptyRow({ text }: { text: string }) {
  return <div className="rounded-2xl p-4 text-center text-[12.5px]" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>{text}</div>;
}
