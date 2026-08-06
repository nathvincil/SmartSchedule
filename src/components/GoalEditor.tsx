import { useEffect, useState } from "react";
import { Trash2, PiggyBank, Flame, ChevronRight } from "lucide-react";
import { Sheet, PrimaryButton, Tap } from "./ui";
import EmojiPicker from "./EmojiPicker";
import { useStore } from "../lib/store";
import type { Goal, GoalKind } from "../lib/types";
import { todayISO } from "../lib/date";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { trackAnalyticsEvent } from "../lib/analytics";

export default function GoalEditor({
  open,
  onClose,
  initial,
}: {
  open: boolean;
  onClose: () => void;
  initial?: Goal | null;
}) {
  const t = useT();
  const addUserGoal = useStore((s) => s.addUserGoal);
  const updateUserGoal = useStore((s) => s.updateUserGoal);
  const deleteUserGoal = useStore((s) => s.deleteUserGoal);

  const [kind, setKind] = useState<GoalKind>("money");
  const [title, setTitle] = useState("");
  const [emoji, setEmoji] = useState("✈️");
  const [target, setTarget] = useState("");
  const [saved, setSaved] = useState("");
  const [deadline, setDeadline] = useState("");
  const [destination, setDestination] = useState("");
  const [startDate, setStartDate] = useState(todayISO());
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    if (initial) {
      setKind(initial.kind);
      setTitle(initial.title);
      setEmoji(initial.emoji);
      setTarget(initial.targetAmount ? String(initial.targetAmount) : "");
      setSaved(initial.savedAmount ? String(initial.savedAmount) : "");
      setDeadline(initial.deadline || "");
      setDestination(initial.destination || "");
      setStartDate(initial.startDate || todayISO());
    } else {
      setKind("money"); setTitle(""); setEmoji("✈️"); setTarget(""); setSaved(""); setDeadline(""); setDestination(""); setStartDate(todayISO());
    }
  }, [open, initial]);

  const targetAmount = Number(target);
  const savedAmount = saved.trim() ? Number(saved) : 0;
  const valid = !!title.trim() && (
    kind === "event"
    || (Number.isFinite(targetAmount) && targetAmount > 0 && Number.isFinite(savedAmount) && savedAmount >= 0)
  );

  const save = () => {
    if (!valid) return;
    const base = { kind, title: title.trim(), emoji };
    const payload: Omit<Goal, "id" | "createdAt"> =
      kind === "money"
        ? { ...base, targetAmount, savedAmount, deadline: deadline || undefined, destination: destination.trim() || undefined }
        : { ...base, startDate };
    trackAnalyticsEvent({
      name: "money_goal_saved",
      category: "feature",
      feature: "money",
      screen: "money",
      target: initial ? "edit" : "create",
      meta: { kind, hasDeadline: !!deadline, hasDestination: !!destination.trim() },
    });
    if (initial) updateUserGoal(initial.id, payload);
    else addUserGoal(payload);
    haptics.success();
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title={initial ? t("goal.edit") : t("goal.new")}>
      <div className="space-y-4 pb-2 min-w-0">
        {!initial && (
          <div className="flex gap-2 p-1 rounded-2xl" style={{ background: "var(--fill)" }}>
            {(["money", "event"] as const).map((k) => (
              <Tap key={k} haptic="selection" onClick={() => { setKind(k); setEmoji(k === "money" ? "✈️" : "💪"); }}
                className="flex-1 py-2.5 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5"
                style={{ background: kind === k ? "var(--grad)" : "transparent", color: kind === k ? "#fff" : "var(--text-dim)" }}>
                {k === "money" ? <PiggyBank size={15} /> : <Flame size={15} />}
                {t(k === "money" ? "goal.money" : "goal.event")}
              </Tap>
            ))}
          </div>
        )}

        <Field label={t("goal.title")}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t(kind === "money" ? "goal.titlePhMoney" : "goal.titlePhEvent")} className="ginput" />
        </Field>

        <Field label={t("goal.icon")}>
          <Tap haptic="light" onClick={() => setEmojiOpen(true)} className="w-full flex items-center gap-3 rounded-2xl p-2.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="w-12 h-12 rounded-xl flex items-center justify-center text-2xl shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}>{emoji}</div>
            <span className="flex-1 text-left text-[14px] font-medium" style={{ color: "var(--text-dim)" }}>{t("goal.changeIcon")}</span>
            <ChevronRight size={18} color="var(--text-dim)" />
          </Tap>
        </Field>

        {kind === "money" ? (
          <>
            <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(142px, 1fr))" }}>
              <Field label={t("goal.target")}><div className="grel"><span className="gpre">$</span><input value={target} onChange={(e) => setTarget(e.target.value)} type="number" min="0" placeholder="1200" className="ginput pl-7" /></div></Field>
              <Field label={t("goal.saved")}><div className="grel"><span className="gpre">$</span><input value={saved} onChange={(e) => setSaved(e.target.value)} type="number" min="0" placeholder="0" className="ginput pl-7" /></div></Field>
            </div>
            <Field label={t("goal.destination")}>
              <input value={destination} onChange={(e) => setDestination(e.target.value)} placeholder={t("goal.destinationPh")} className="ginput" />
            </Field>
            <Field label={t("goal.deadline")}>
              <input value={deadline} onChange={(e) => setDeadline(e.target.value)} type="date" className="ginput" />
            </Field>
          </>
        ) : (
          <Field label={t("goal.started")}>
            <input value={startDate} onChange={(e) => setStartDate(e.target.value)} type="date" className="ginput" />
          </Field>
        )}

        {confirmDelete && initial ? (
          <div className="rounded-2xl p-3 space-y-3" role="alert" style={{ background: "rgba(255,80,80,0.1)", border: "1px solid rgba(255,80,80,0.35)" }}>
            <p className="text-[13px] font-semibold" style={{ color: "#ff8f8f" }}>
              Delete “{initial.title}”? This cannot be undone.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Tap haptic="light" onClick={() => setConfirmDelete(false)} className="py-3 rounded-xl text-[13px] font-semibold" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                {t("common.cancel")}
              </Tap>
              <Tap haptic="heavy" onClick={() => { trackAnalyticsEvent({ name: "money_goal_deleted", category: "feature", feature: "money", screen: "money", target: initial.kind }); deleteUserGoal(initial.id); haptics.warning(); onClose(); }} className="py-3 rounded-xl text-[13px] font-semibold" style={{ background: "rgba(255,80,80,0.18)", color: "#ff8f8f" }}>
                Delete goal
              </Tap>
            </div>
          </div>
        ) : (
          <div className="flex gap-3 pt-1">
            {initial && (
              <Tap aria-label={`Delete ${initial.title}`} haptic="heavy" onClick={() => { setConfirmDelete(true); haptics.warning(); }} className="px-4 rounded-2xl flex items-center justify-center" style={{ background: "rgba(255,80,80,0.14)", border: "1px solid rgba(255,80,80,0.4)" }}>
                <Trash2 size={18} color="#ff6b6b" />
              </Tap>
            )}
            <div className="flex-1"><PrimaryButton disabled={!valid} onClick={save}>{initial ? t("common.save") : t("goal.create")}</PrimaryButton></div>
          </div>
        )}
      </div>
      <EmojiPicker open={emojiOpen} onClose={() => setEmojiOpen(false)} onPick={(e) => setEmoji(e)} />

      <style>{`.ginput{display:block;width:100%;max-width:100%;min-width:0;box-sizing:border-box;background:var(--fill);border:1px solid var(--card-border);border-radius:14px;padding:12px 14px;color:var(--text);font-size:15px;outline:none}.ginput:focus{border-color:var(--accent)}.ginput::placeholder{color:var(--text-dim);opacity:.7}.grel{position:relative;min-width:0}.gpre{position:absolute;left:14px;top:50%;transform:translateY(-50%);color:var(--text-dim);font-size:14px}`}</style>
    </Sheet>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{label}</div>
      {children}
    </div>
  );
}
