import { Tap } from "./ui";
import { useT } from "../lib/useT";
import type { CancellationFeedbackReasonCode } from "../lib/feedback";

const REASONS: Array<{ code: CancellationFeedbackReasonCode; key: string }> = [
  { code: "too_expensive", key: "billing.cancelReasonTooExpensive" },
  { code: "missing_features", key: "billing.cancelReasonMissingFeatures" },
  { code: "not_what_expected", key: "billing.cancelReasonNotExpected" },
  { code: "not_using_enough", key: "billing.cancelReasonNotUsingEnough" },
  { code: "switched_app", key: "billing.cancelReasonSwitchedApp" },
  { code: "technical_issues", key: "billing.cancelReasonTechnical" },
  { code: "other", key: "billing.cancelReasonOther" },
];

export default function CancellationFeedbackFields({
  reasonCode,
  onReasonCodeChange,
  details,
  onDetailsChange,
  disabled = false,
}: {
  reasonCode?: CancellationFeedbackReasonCode;
  onReasonCodeChange: (code?: CancellationFeedbackReasonCode) => void;
  details: string;
  onDetailsChange: (details: string) => void;
  disabled?: boolean;
}) {
  const t = useT();
  return (
    <div className="space-y-2.5">
      <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>
        {t("billing.cancelReason")}
      </div>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label={t("billing.cancelReason")}>
        {REASONS.map(({ code, key }) => {
          const selected = reasonCode === code;
          return (
            <Tap
              key={code}
              disabled={disabled}
              ariaPressed={selected}
              onClick={() => onReasonCodeChange(selected ? undefined : code)}
              className="min-h-10 rounded-xl px-2.5 py-2 text-[12px] font-semibold leading-tight text-left"
              style={{
                background: selected ? "color-mix(in srgb, var(--accent) 18%, var(--card))" : "var(--fill)",
                border: `1px solid ${selected ? "var(--accent)" : "var(--card-border)"}`,
                color: selected ? "var(--accent-soft)" : "var(--text)",
              }}
            >
              {t(key)}
            </Tap>
          );
        })}
      </div>
      <textarea
        value={details}
        onChange={(event) => onDetailsChange(event.target.value)}
        placeholder={t("billing.cancelReasonPh")}
        rows={2}
        maxLength={3500}
        disabled={disabled}
        className="w-full rounded-2xl p-3 text-[14px] outline-none resize-none"
        style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
      />
    </div>
  );
}
