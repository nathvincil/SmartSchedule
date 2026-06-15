import { Check } from "lucide-react";
import type { CommuteMethod } from "../lib/types";
import { useT } from "../lib/useT";
import { CommuteMethodMark, RIDESHARE_METHODS, STANDARD_COMMUTE_METHODS } from "./CommuteMethodMark";
import { Sheet, Tap } from "./ui";

export default function CommuteMethodPickerSheet({
  open,
  selected,
  onSelect,
  onClose,
}: {
  open: boolean;
  selected: CommuteMethod;
  onSelect: (method: CommuteMethod) => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <Sheet open={open} onClose={onClose} title={t("commute.chooseMethod")}>
      <div className="pb-2 space-y-4">
        <MethodGroup methods={STANDARD_COMMUTE_METHODS} selected={selected} onSelect={onSelect} />
        <div>
          <div className="text-[10px] uppercase font-bold mb-2 px-1" style={{ color: "var(--text-dim)", letterSpacing: 0 }}>
            {t("commute.rideshare")}
          </div>
          <MethodGroup methods={RIDESHARE_METHODS} selected={selected} onSelect={onSelect} />
        </div>
      </div>
    </Sheet>
  );
}

function MethodGroup({
  methods,
  selected,
  onSelect,
}: {
  methods: CommuteMethod[];
  selected: CommuteMethod;
  onSelect: (method: CommuteMethod) => void;
}) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {methods.map((method) => {
        const active = selected === method;
        return (
          <Tap
            key={method}
            haptic="selection"
            ariaLabel={t(`commute.${method}`)}
            onClick={() => onSelect(method)}
            className="rounded-2xl p-3 flex items-center justify-between gap-2 text-left"
            style={{
              background: active ? "var(--grad)" : "var(--fill)",
              color: active ? "#fff" : "var(--text)",
              border: `1px solid ${active ? "transparent" : "var(--card-border)"}`,
            }}
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <CommuteMethodMark method={method} active={active} size="compact" />
              <span className="text-[13px] font-semibold truncate">{t(`commute.${method}`)}</span>
            </span>
            {active && <Check size={14} />}
          </Tap>
        );
      })}
    </div>
  );
}
