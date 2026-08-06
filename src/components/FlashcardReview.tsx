import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronRight, Lock, RotateCcw, Sparkles, X, XCircle } from "lucide-react";
import type { Flashcard } from "../lib/types";
import { flashcardReviewQueue, gradeMultipleChoice, shuffleFlashcardChoices } from "../lib/flashcards";
import { haptics } from "../lib/haptics";
import { PrimaryButton, Tap } from "./ui";
import { useT } from "../lib/useT";

interface FlashcardReviewProps {
  open: boolean;
  courseName: string;
  cards: Flashcard[];
  generating?: boolean;
  error?: string;
  canGenerate?: boolean;
  onClose: () => void;
  onGenerate: () => void | Promise<void>;
  onUnlock?: () => void;
  onReview: (cardId: string, correct: boolean, reviewedAt: number) => void;
}

export default function FlashcardReview({
  open,
  courseName,
  cards,
  generating = false,
  error,
  canGenerate = true,
  onClose,
  onGenerate,
  onUnlock,
  onReview,
}: FlashcardReviewProps) {
  const t = useT();
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [sessionCorrect, setSessionCorrect] = useState(0);

  const startSession = (nextCards = cards) => {
    setQueueIds(flashcardReviewQueue(nextCards).map((card) => card.id));
    setIndex(0);
    setRevealed(false);
    setSelectedChoice(null);
    setSessionCorrect(0);
  };

  useEffect(() => {
    if (open) startSession(cards);
    // A new open is a new review session. Card review updates must not reshuffle
    // the active queue while the student is moving through it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || !cards.length || queueIds.length) return;
    startSession(cards);
    // This is the empty-deck generation transition; normal reviews keep length.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards.length, open, queueIds.length]);

  useEffect(() => {
    if (!open || !queueIds.length || cards.length <= queueIds.length || index < queueIds.length) return;
    startSession(cards);
    // Newly generated cards become a fresh weak-first session after completion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards.length, index, open, queueIds.length]);

  const card = cards.find((candidate) => candidate.id === queueIds[index]);
  const choices = useMemo(() => card ? shuffleFlashcardChoices(card) : [], [card?.id]);
  const done = queueIds.length > 0 && index >= queueIds.length;

  const advance = (correct: boolean) => {
    if (!card) return;
    onReview(card.id, correct, Date.now());
    if (correct) setSessionCorrect((value) => value + 1);
    correct ? haptics.success() : haptics.warning();
    setIndex((value) => value + 1);
    setRevealed(false);
    setSelectedChoice(null);
  };

  const choose = (choice: string) => {
    if (!card || selectedChoice) return;
    const correct = gradeMultipleChoice(card, choice);
    setSelectedChoice(choice);
    onReview(card.id, correct, Date.now());
    if (correct) {
      setSessionCorrect((value) => value + 1);
      haptics.success();
    } else {
      haptics.warning();
    }
  };

  const continueAfterChoice = () => {
    setIndex((value) => value + 1);
    setSelectedChoice(null);
    setRevealed(false);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[150] flex flex-col"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          style={{ background: "color-mix(in srgb, var(--bg) 94%, #080b20)", backdropFilter: "blur(20px)" }}
          role="dialog"
          aria-modal="true"
          aria-label={t("flashcards.dialogAria", { course: courseName })}
        >
          <div className="w-full max-w-xl mx-auto flex-1 flex flex-col px-5 pt-[max(18px,env(safe-area-inset-top))] pb-[max(20px,env(safe-area-inset-bottom))]">
            <header className="flex items-center gap-3 mb-5">
              <Tap haptic="light" onClick={onClose} aria-label={t("flashcards.closeAria")} className="w-10 h-10 rounded-full glass flex items-center justify-center">
                <X size={18} />
              </Tap>
              <div className="flex-1 min-w-0">
                <div className="text-[17px] font-black truncate">{courseName}</div>
                <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>
                  {queueIds.length ? t("flashcards.progress", { current: Math.min(index + 1, queueIds.length), total: queueIds.length }) : t("flashcards.aiDeck")}
                </div>
              </div>
              {queueIds.length > 0 && !done && (
                <div className="text-[12px] font-bold tabular-nums" style={{ color: "var(--accent-soft)" }}>{t("flashcards.correctCount", { count: sessionCorrect })}</div>
              )}
            </header>

            {queueIds.length > 0 && (
              <div className="h-1.5 rounded-full overflow-hidden mb-6" style={{ background: "var(--fill)" }}>
                <motion.div
                  className="h-full rounded-full"
                  style={{ background: "var(--grad)" }}
                  animate={{ width: `${Math.min(100, (index / queueIds.length) * 100)}%` }}
                  transition={{ type: "spring", stiffness: 260, damping: 28 }}
                />
              </div>
            )}

            {!cards.length && !canGenerate ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="rounded-3xl p-5 text-center w-full" style={{ background: "var(--grad)", color: "#fff" }}>
                  <div className="flex items-center justify-center gap-2 mb-1">
                    <Sparkles size={18} /><span className="font-bold text-[15px]">{t("flashcards.unlockTitle")}</span>
                  </div>
                  <p className="text-[12.5px] opacity-90 leading-relaxed mb-3">
                    {t("flashcards.unlockSub")}
                  </p>
                  <div className="max-w-[220px] mx-auto">
                    <PrimaryButton onClick={onUnlock || onGenerate}>
                      <span className="flex items-center justify-center gap-2"><Lock size={15} /> {t("sync.unlock", { tier: "Plus" })}</span>
                    </PrimaryButton>
                  </div>
                </div>
              </div>
            ) : !cards.length ? (
              <div className="flex-1 flex items-center justify-center">
                <motion.div initial={{ opacity: 0, y: 18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} className="glass rounded-[30px] p-6 w-full text-center">
                  <div className="w-16 h-16 mx-auto rounded-[22px] flex items-center justify-center" style={{ background: "var(--grad)" }}>
                    <Sparkles size={28} color="#fff" />
                  </div>
                  <h2 className="text-[22px] font-black mt-5">{t("flashcards.generateTitle")}</h2>
                  <p className="text-[13px] leading-relaxed mt-2 mb-5" style={{ color: "var(--text-dim)" }}>
                    {t("flashcards.generateSub")}
                  </p>
                  {error && <div role="alert" className="text-[12px] mb-4" style={{ color: "#ff8f8f" }}>{error}</div>}
                  <div data-tour="tour-flashcards-generate">
                    <PrimaryButton disabled={generating} loading={generating} onClick={onGenerate}>
                      {generating ? t("flashcards.buildingDeck") : t("flashcards.generateCount", { count: 15 })}
                    </PrimaryButton>
                  </div>
                </motion.div>
              </div>
            ) : done ? (
              <div className="flex-1 flex items-center justify-center">
                <motion.div initial={{ opacity: 0, y: 24, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 23 }} className="glass rounded-[30px] p-6 w-full text-center">
                  <motion.div animate={{ rotate: [0, -7, 7, 0], scale: [1, 1.12, 1] }} className="w-16 h-16 mx-auto rounded-[22px] flex items-center justify-center" style={{ background: "linear-gradient(145deg,#34d399,#16a34a)" }}>
                    <Check size={30} color="#fff" />
                  </motion.div>
                  <h2 className="text-[23px] font-black mt-5">{t("flashcards.sessionComplete")}</h2>
                  <div className="text-[34px] font-black mt-2 tabular-nums">{sessionCorrect}/{queueIds.length}</div>
                  <div className="text-[12.5px] mb-5" style={{ color: "var(--text-dim)" }}>{t("flashcards.nextSessionSub")}</div>
                  {error && <div role="alert" className="text-[12px] mb-4" style={{ color: "#ff8f8f" }}>{error}</div>}
                  <div className="grid grid-cols-2 gap-3">
                    <Tap haptic="light" onClick={() => startSession(cards)} className="rounded-2xl py-3.5 font-bold text-[13px] flex items-center justify-center gap-2" style={{ background: "var(--fill)" }}>
                      <RotateCcw size={15} /> {t("flashcards.reviewAgain")}
                    </Tap>
                    <Tap data-tour="tour-flashcards-generate" haptic="medium" disabled={generating} onClick={canGenerate ? onGenerate : onUnlock} className="rounded-2xl py-3.5 font-bold text-[13px] flex items-center justify-center gap-2" style={{ background: "var(--grad)", color: "#fff", opacity: generating ? 0.65 : 1 }}>
                      {canGenerate ? <Sparkles size={15} /> : <Lock size={15} />} {generating ? t("flashcards.generating") : canGenerate ? t("flashcards.generateMore") : t("sync.unlock", { tier: "Plus" })}
                    </Tap>
                  </div>
                </motion.div>
              </div>
            ) : card ? (
              <AnimatePresence mode="wait">
                <motion.div
                  key={card.id}
                  data-tour="tour-flashcards-review"
                  className="flex-1 flex flex-col"
                  drag={card.type !== "multipleChoice" && revealed ? "x" : false}
                  dragConstraints={{ left: 0, right: 0 }}
                  dragElastic={0.16}
                  onDragEnd={(_event, info) => {
                    if (!revealed) return;
                    if (info.offset.x >= 110) advance(true);
                    else if (info.offset.x <= -110) advance(false);
                  }}
                  initial={{ opacity: 0, x: 44, scale: 0.98 }}
                  animate={{ opacity: 1, x: 0, scale: 1 }}
                  exit={{ opacity: 0, x: -54, scale: 0.97 }}
                  transition={{ type: "spring", stiffness: 300, damping: 28 }}
                >
                  <div className="text-[10.5px] uppercase tracking-[0.16em] font-black mb-2" style={{ color: "var(--accent-soft)" }}>
                    {card.topic || (card.type === "multipleChoice" ? t("flashcards.type.multipleChoice") : card.type === "shortAnswer" ? t("flashcards.type.shortAnswer") : t("flashcards.type.flashcard"))}
                  </div>

                  {card.type === "multipleChoice" ? (
                    <>
                      <div className="glass rounded-[28px] p-6 min-h-[180px] flex items-center justify-center text-center">
                        <div className="text-[20px] leading-snug font-black">{card.prompt}</div>
                      </div>
                      <div className="space-y-3 mt-5">
                        {choices.map((choice, choiceIndex) => {
                          const picked = selectedChoice === choice;
                          const correct = choice === card.answer;
                          const graded = selectedChoice !== null;
                          return (
                            <motion.button
                              key={choice}
                              type="button"
                              whileTap={graded ? undefined : { scale: 0.985 }}
                              onClick={() => choose(choice)}
                              disabled={graded}
                              className="w-full rounded-2xl p-4 text-left flex items-center gap-3"
                              style={{
                                background: graded && correct ? "rgba(52,211,153,0.16)" : picked ? "rgba(255,100,100,0.14)" : "var(--fill)",
                                border: `1px solid ${graded && correct ? "rgba(52,211,153,0.5)" : picked ? "rgba(255,100,100,0.45)" : "var(--card-border)"}`,
                              }}
                            >
                              <span className="w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-black shrink-0" style={{ background: "var(--fill-2)" }}>{String.fromCharCode(65 + choiceIndex)}</span>
                              <span className="text-[13.5px] font-semibold flex-1">{choice}</span>
                              {graded && correct && <Check size={16} color="#34d399" />}
                              {picked && !correct && <XCircle size={16} color="#ff7373" />}
                            </motion.button>
                          );
                        })}
                      </div>
                      {selectedChoice && (
                        <Tap haptic="light" onClick={continueAfterChoice} className="mt-5 rounded-2xl py-3.5 font-bold flex items-center justify-center gap-2" style={{ background: "var(--grad)", color: "#fff" }}>
                          {t("common.continue")} <ChevronRight size={16} />
                        </Tap>
                      )}
                    </>
                  ) : (
                    <>
                      <button data-tour="tour-flashcards-reveal" type="button" onClick={() => { setRevealed(true); haptics.selection(); }} className="relative w-full min-h-[340px] text-left" style={{ perspective: 1200 }} aria-label={revealed ? t("flashcards.answerRevealedAria") : t("flashcards.revealAnswerAria")}>
                        <motion.div
                          className="absolute inset-0"
                          animate={{ rotateY: revealed ? 180 : 0 }}
                          transition={{ type: "spring", stiffness: 220, damping: 24 }}
                          style={{ transformStyle: "preserve-3d" }}
                        >
                          <div className="absolute inset-0 glass rounded-[30px] p-7 flex flex-col items-center justify-center text-center" style={{ backfaceVisibility: "hidden" }}>
                            <div className="text-[21px] leading-snug font-black">{card.prompt}</div>
                            <div className="text-[11.5px] mt-5" style={{ color: "var(--text-dim)" }}>{t("flashcards.tapToReveal")}</div>
                          </div>
                          <div className="absolute inset-0 glass rounded-[30px] p-7 flex flex-col items-center justify-center text-center" style={{ backfaceVisibility: "hidden", transform: "rotateY(180deg)", border: "1px solid color-mix(in srgb, var(--accent) 38%, var(--card-border))" }}>
                            <div className="text-[10px] uppercase tracking-[0.16em] font-black mb-4" style={{ color: "var(--accent-soft)" }}>{t("flashcards.answer")}</div>
                            <div className="text-[19px] leading-relaxed font-bold">{card.answer}</div>
                          </div>
                        </motion.div>
                      </button>
                      <AnimatePresence>
                        {revealed && (
                          <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-5">
                            <div className="grid grid-cols-2 gap-3">
                              <Tap haptic="medium" onClick={() => advance(false)} className="rounded-2xl py-4 font-bold flex items-center justify-center gap-2" style={{ background: "rgba(255,100,100,0.13)", color: "#ff8585", border: "1px solid rgba(255,100,100,0.3)" }}>
                                <XCircle size={17} /> {t("flashcards.missedIt")}
                              </Tap>
                              <Tap haptic="medium" onClick={() => advance(true)} className="rounded-2xl py-4 font-bold flex items-center justify-center gap-2" style={{ background: "rgba(52,211,153,0.15)", color: "#34d399", border: "1px solid rgba(52,211,153,0.34)" }}>
                                <Check size={17} /> {t("flashcards.gotIt")}
                              </Tap>
                            </div>
                            <div className="text-[10.5px] text-center mt-2" style={{ color: "var(--text-dim)" }}>{t("flashcards.swipeHint")}</div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </>
                  )}
                </motion.div>
              </AnimatePresence>
            ) : null}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
