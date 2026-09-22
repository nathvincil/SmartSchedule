import { useEffect, useState } from "react";
import type { Flashcard } from "../lib/types";
import { PrimaryButton, Sheet } from "./ui";
import { useT } from "../lib/useT";

export default function FlashcardEditSheet({
  card,
  onClose,
  onSave,
}: {
  card: Flashcard | null;
  onClose: () => void;
  onSave: (patch: Partial<Flashcard>) => void;
}) {
  const t = useT();
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [explanation, setExplanation] = useState("");
  const [choices, setChoices] = useState("");

  useEffect(() => {
    if (!card) return;
    setPrompt(card.prompt);
    setAnswer(card.answer);
    setExplanation(card.explanation || "");
    setChoices((card.choices || []).join("\n"));
  }, [card]);

  const save = () => {
    const cleanChoices = choices.split("\n").map((choice) => choice.trim()).filter(Boolean).slice(0, 6);
    const safeChoices = cleanChoices.length >= 2 ? cleanChoices : card?.choices || [];
    onSave({
      prompt: prompt.trim(),
      answer: answer.trim(),
      explanation: explanation.trim() || undefined,
      ...(card?.type === "multipleChoice" ? { choices: safeChoices } : {}),
    });
    onClose();
  };

  return (
    <Sheet open={!!card} onClose={onClose} title={t("flashcards.editTitle")}>
      <div className="space-y-4 pb-2">
        <div>
          <div className="course-label mb-1.5">{t("flashcards.question")}</div>
          <textarea value={prompt} onChange={(event) => setPrompt(event.target.value.slice(0, 600))} className="course-input resize-none min-h-[110px]" />
        </div>
        <div>
          <div className="course-label mb-1.5">{t("flashcards.answer")}</div>
          <textarea value={answer} onChange={(event) => setAnswer(event.target.value.slice(0, 1200))} className="course-input resize-none min-h-[100px]" />
        </div>
        {card?.type === "multipleChoice" && (
          <div>
            <div className="course-label mb-1.5">{t("flashcards.choices")}</div>
            <textarea value={choices} onChange={(event) => setChoices(event.target.value)} placeholder={t("flashcards.choicesHint")} className="course-input resize-none min-h-[100px]" />
          </div>
        )}
        <div>
          <div className="course-label mb-1.5">{t("flashcards.explanationOptional")}</div>
          <textarea value={explanation} onChange={(event) => setExplanation(event.target.value.slice(0, 1200))} className="course-input resize-none min-h-[90px]" />
        </div>
        <PrimaryButton disabled={!prompt.trim() || !answer.trim()} onClick={save}>{t("flashcards.saveCard")}</PrimaryButton>
      </div>
    </Sheet>
  );
}
