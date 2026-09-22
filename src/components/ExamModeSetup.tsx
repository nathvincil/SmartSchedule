import { useMemo, useState } from "react";
import { ClipboardCheck, Clock3, HelpCircle } from "lucide-react";
import { PrimaryButton, Sheet, Tap } from "./ui";
import { useT } from "../lib/useT";

export default function ExamModeSetup({
  open,
  onClose,
  courseName,
  availableCards,
  onStart,
}: {
  open: boolean;
  onClose: () => void;
  courseName: string;
  availableCards: number;
  onStart: (questionCount: number, timeLimitMinutes: number) => void;
}) {
  const t = useT();
  const questionOptions = useMemo(
    () => {
      const standard = [5, 10, 15].filter((count) => count <= availableCards);
      return standard.length || availableCards < 5 ? (availableCards >= 3 ? [availableCards] : []) : standard;
    },
    [availableCards],
  );
  const [questionCount, setQuestionCount] = useState(5);
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(10);

  const safeQuestionCount = questionOptions.includes(questionCount)
    ? questionCount
    : questionOptions[questionOptions.length - 1] || 0;

  return (
    <Sheet open={open} onClose={onClose} title={t("flashcards.examTitle")}>
      <div className="space-y-5 pb-2">
        <div className="rounded-3xl p-5" style={{ background: "color-mix(in srgb, var(--accent) 12%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 28%, var(--card-border))" }}>
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--grad)" }}>
              <ClipboardCheck size={21} color="#fff" />
            </div>
            <div className="min-w-0">
              <div className="font-black text-[16px]">{courseName}</div>
              <div className="text-[12.5px] leading-relaxed mt-1" style={{ color: "var(--text-dim)" }}>{t("flashcards.examSub")}</div>
            </div>
          </div>
        </div>

        {!questionOptions.length ? (
          <div className="rounded-2xl p-4 flex items-start gap-3" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
            <HelpCircle size={17} className="shrink-0 mt-0.5" />
            <span className="text-[13px] leading-relaxed">{t("flashcards.examNeedsDeck")}</span>
          </div>
        ) : (
          <>
            <div>
              <div className="course-label mb-2">{t("flashcards.questions")}</div>
              <div className="grid grid-cols-3 gap-2">
                {questionOptions.map((count) => (
                  <Tap key={count} haptic="selection" onClick={() => setQuestionCount(count)} className="rounded-2xl py-3.5 text-center font-bold text-[13px]" style={{ background: safeQuestionCount === count ? "var(--grad)" : "var(--fill)", color: safeQuestionCount === count ? "#fff" : "var(--text)", border: `1px solid ${safeQuestionCount === count ? "transparent" : "var(--card-border)"}` }}>
                    {count}
                  </Tap>
                ))}
              </div>
            </div>
            <div>
              <div className="course-label mb-2 flex items-center gap-1.5"><Clock3 size={13} /> {t("flashcards.minutes")}</div>
              <div className="grid grid-cols-3 gap-2">
                {[5, 10, 15].map((minutes) => (
                  <Tap key={minutes} haptic="selection" onClick={() => setTimeLimitMinutes(minutes)} className="rounded-2xl py-3.5 text-center font-bold text-[13px]" style={{ background: timeLimitMinutes === minutes ? "var(--grad)" : "var(--fill)", color: timeLimitMinutes === minutes ? "#fff" : "var(--text)", border: `1px solid ${timeLimitMinutes === minutes ? "transparent" : "var(--card-border)"}` }}>
                    {minutes}
                  </Tap>
                ))}
              </div>
            </div>
            <PrimaryButton onClick={() => onStart(safeQuestionCount, timeLimitMinutes)}>
              {t("flashcards.startExam")}
            </PrimaryButton>
          </>
        )}
      </div>
    </Sheet>
  );
}
