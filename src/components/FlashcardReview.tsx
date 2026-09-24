import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronRight, Clock3, ListFilter, Lock, MessageSquareWarning, Pencil, RotateCcw, Sparkles, X, XCircle } from "lucide-react";
import type { Flashcard } from "../lib/types";
import { flashcardMasteryLabel, flashcardReviewQueue, gradeMultipleChoice, shuffleFlashcardChoices, type FlashcardFocus } from "../lib/flashcards";
import { haptics } from "../lib/haptics";
import { PrimaryButton, Spinner, Tap } from "./ui";
import { useT } from "../lib/useT";
import StudyText from "./StudyText";
import { isAndroidNative } from "../lib/platform";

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
  onEdit?: (card: Flashcard) => void;
  sessionKind?: "review" | "exam";
  sessionLimit?: number;
  timeLimitMinutes?: number;
  onSessionComplete?: (result: { sessionId: string; reviewedCount: number; correctCount: number; kind: "review" | "exam" }) => void;
  onNotUseful?: (card: Flashcard, reason: string) => Promise<void>;
  focus?: FlashcardFocus;
  availableTopics?: string[];
  onFocusChange?: (focus: FlashcardFocus) => void;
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
  onEdit,
  sessionKind = "review",
  sessionLimit,
  timeLimitMinutes,
  onSessionComplete,
  onNotUseful,
  focus = { kind: "all", label: "All course material" },
  availableTopics = [],
  onFocusChange,
}: FlashcardReviewProps) {
  const t = useT();
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [sessionCorrect, setSessionCorrect] = useState(0);
  const [sessionReviewed, setSessionReviewed] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reportError, setReportError] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportedIds, setReportedIds] = useState<Set<string>>(() => new Set());
  const sessionIdRef = useRef("");
  const completionNotifiedRef = useRef(false);

  const setFocus = (next: FlashcardFocus) => onFocusChange?.(next);

  const startSession = (nextCards = cards) => {
    setQueueIds(flashcardReviewQueue(nextCards).slice(0, sessionLimit || nextCards.length).map((card) => card.id));
    setIndex(0);
    setRevealed(false);
    setSelectedChoice(null);
    setSessionCorrect(0);
    setSessionReviewed(0);
    setRemainingSeconds(timeLimitMinutes ? timeLimitMinutes * 60 : null);
    sessionIdRef.current = `flashcard-session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    completionNotifiedRef.current = false;
    setReporting(false);
    setReportReason("");
    setReportError("");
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

  useEffect(() => {
    if (!open || !timeLimitMinutes || done || remainingSeconds == null) return;
    if (remainingSeconds <= 0) {
      setIndex(queueIds.length);
      return;
    }
    const timer = window.setTimeout(() => setRemainingSeconds((value) => value == null ? value : Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [done, open, queueIds.length, remainingSeconds, timeLimitMinutes]);

  useEffect(() => {
    if (!done || completionNotifiedRef.current || !onSessionComplete) return;
    completionNotifiedRef.current = true;
    onSessionComplete({ sessionId: sessionIdRef.current, reviewedCount: sessionReviewed, correctCount: sessionCorrect, kind: sessionKind });
  }, [done, onSessionComplete, sessionCorrect, sessionKind, sessionReviewed]);

  const advance = (correct: boolean) => {
    if (!card) return;
    onReview(card.id, correct, Date.now());
    setSessionReviewed((value) => value + 1);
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
    setSessionReviewed((value) => value + 1);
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

  const submitReport = async () => {
    if (!card || !onNotUseful || reportSubmitting) return;
    const reason = reportReason.trim();
    if (reason.length < 2) {
      setReportError(t("flashcards.notUsefulTooShort"));
      return;
    }
    setReportSubmitting(true);
    setReportError("");
    try {
      await onNotUseful(card, reason);
      setReportedIds((current) => new Set(current).add(card.id));
      setReporting(false);
      setReportReason("");
      haptics.success();
    } catch (caught) {
      setReportError(caught instanceof Error ? caught.message : t("flashcards.notUsefulError"));
      haptics.error();
    } finally {
      setReportSubmitting(false);
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal((
    <AnimatePresence>
      {open && (
        <motion.div
          className="flashcard-review-dialog fixed inset-0 z-[150] flex flex-col"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          style={{ background: "color-mix(in srgb, var(--bg) 94%, #080b20)", backdropFilter: isAndroidNative ? "none" : "blur(20px)" }}
          role="dialog"
          aria-modal="true"
          aria-label={t("flashcards.dialogAria", { course: courseName })}
        >
          <div className="flashcard-review-scroll w-full max-w-xl mx-auto flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col px-4 sm:px-5 pt-[max(12px,env(safe-area-inset-top))] pb-4">
            <header className="flex items-center gap-3 mb-5">
              <Tap haptic="light" onClick={onClose} aria-label={t("flashcards.closeAria")} className="w-10 h-10 rounded-full glass flex items-center justify-center">
                <X size={18} />
              </Tap>
              <div className="flex-1 min-w-0">
                <div className="text-[17px] font-black truncate">{courseName}</div>
                <div className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>
                  {queueIds.length ? t(sessionKind === "exam" ? "flashcards.examProgress" : "flashcards.progress", { current: Math.min(index + 1, queueIds.length), total: queueIds.length }) : t("flashcards.aiDeck")}
                </div>
              </div>
              {sessionKind === "exam" && remainingSeconds != null && !done && (
                <div className="text-[12px] font-bold tabular-nums flex items-center gap-1.5" style={{ color: remainingSeconds <= 30 ? "#ff8585" : "var(--accent-soft)" }}>
                  <Clock3 size={14} /> {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, "0")}
                </div>
              )}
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

            {generating && cards.length > 0 && (
              <div className="rounded-2xl px-3.5 py-3 mb-4 flex items-center gap-2.5" style={{ background: "color-mix(in srgb, var(--accent) 12%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 24%, transparent)" }}>
                <Spinner size={14} />
                <span className="flex-1 text-[12.5px] font-semibold" style={{ color: "var(--accent-soft)" }}>{t("flashcards.backgroundSub")}</span>
                <Tap haptic="light" onClick={onClose} className="text-[11.5px] font-bold shrink-0" style={{ color: "var(--accent-soft)" }}>
                  {t("flashcards.continueInBackground")}
                </Tap>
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
            ) : !cards.length && generating ? (
              <div className="flex-1 flex items-center justify-center">
                <motion.div initial={{ opacity: 0, y: 18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} className="glass rounded-[30px] p-6 w-full text-center">
                  <div className="w-16 h-16 mx-auto rounded-[22px] flex items-center justify-center" style={{ background: "var(--grad)" }}>
                    <Spinner size={28} />
                  </div>
                  <h2 className="text-[22px] font-black mt-5">{t("flashcards.buildingDeck")}</h2>
                  <p className="text-[13px] leading-relaxed mt-2 mb-5" style={{ color: "var(--text-dim)" }}>
                    {t("flashcards.backgroundSub")}
                  </p>
                  <div className="text-[11px] mb-4" style={{ color: "var(--text-dim)" }}>{t("flashcards.generationTiming")}</div>
                  <Tap haptic="light" onClick={onClose} className="rounded-2xl py-3.5 px-5 font-bold text-[13px] inline-flex items-center justify-center" style={{ background: "var(--fill)" }}>
                    {t("flashcards.continueInBackground")}
                  </Tap>
                </motion.div>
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
                  {onFocusChange && (
                    <div className="text-left rounded-2xl p-3 mb-4" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                      <div className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.12em] mb-2" style={{ color: "var(--text-dim)" }}>
                        <ListFilter size={14} /> {t("flashcards.studyFocus")}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { kind: "all" as const, label: t("flashcards.focusAll") },
                          { kind: "assessment" as const, assessment: "midterm" as const, label: t("flashcards.focusMidterm") },
                          { kind: "assessment" as const, assessment: "final" as const, label: t("flashcards.focusFinal") },
                          { kind: "topics" as const, label: t("flashcards.focusTopics") },
                        ].map((option) => {
                          const selected = focus.kind === option.kind && (option.kind !== "assessment" || focus.assessment === option.assessment);
                          return (
                            <Tap key={option.label} haptic="selection" aria-pressed={selected} onClick={() => setFocus({ ...option, ...(option.kind === "topics" ? { topics: availableTopics.slice(0, 6) } : {}) })} className="rounded-xl py-2.5 px-2 text-[11px] font-bold" style={{ background: selected ? "var(--grad)" : "var(--fill-2)", color: selected ? "#fff" : "var(--text-dim)" }}>
                              {option.label}
                            </Tap>
                          );
                        })}
                      </div>
                      {focus.kind === "topics" && availableTopics.length > 0 && (
                        <div className="mt-3 max-h-28 overflow-y-auto space-y-1.5">
                          {availableTopics.slice(0, 12).map((topic) => {
                            const selected = focus.topics?.includes(topic) ?? false;
                            return (
                              <Tap key={topic} haptic="selection" onClick={() => {
                                const nextTopics = selected ? (focus.topics || []).filter((candidate) => candidate !== topic) : [...(focus.topics || []), topic];
                                setFocus({ kind: "topics", label: nextTopics.length ? t("flashcards.focusTopicsSelected", { count: nextTopics.length }) : t("flashcards.focusTopics"), topics: nextTopics });
                              }} className="w-full flex items-center gap-2 text-left text-[11.5px] py-1" style={{ color: selected ? "var(--accent-soft)" : "var(--text-dim)" }}>
                                <span className="w-4 h-4 rounded-md flex items-center justify-center" style={{ background: selected ? "var(--grad)" : "var(--fill-2)" }}>{selected && <Check size={11} color="#fff" />}</span>
                                <span className="truncate">{topic}</span>
                              </Tap>
                            );
                          })}
                        </div>
                      )}
                      <div className="text-[10.5px] mt-2" style={{ color: "var(--text-dim)" }}>{t("flashcards.focusHint")}</div>
                    </div>
                  )}
                  <div className="text-[11px] mb-4" style={{ color: "var(--text-dim)" }}>{t("flashcards.generationTiming")}</div>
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
                  <div className="flex items-center gap-3 mb-2 min-h-8">
                    <div className="text-[10.5px] uppercase tracking-[0.16em] font-black flex-1 min-w-0 truncate" style={{ color: "var(--accent-soft)" }}>
                      {card.topic || (card.type === "multipleChoice" ? t("flashcards.type.multipleChoice") : card.type === "shortAnswer" ? t("flashcards.type.shortAnswer") : t("flashcards.type.flashcard"))}
                    </div>
                    <div className="shrink-0 rounded-xl px-2.5 py-1.5 text-[10px] font-black" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                      {t(`flashcards.mastery.${flashcardMasteryLabel(card)}`)}
                    </div>
                    {onNotUseful && (
                      <Tap
                        haptic="light"
                        disabled={reportedIds.has(card.id)}
                        onClick={() => { setReporting(true); setReportReason(""); setReportError(""); }}
                        className="shrink-0 rounded-xl px-2.5 py-1.5 text-[11px] font-bold inline-flex items-center gap-1.5"
                        style={{ background: "var(--fill)", color: reportedIds.has(card.id) ? "#34d399" : "var(--text-dim)" }}
                        aria-label={t("flashcards.notUseful")}
                      >
                        {reportedIds.has(card.id) ? <Check size={13} /> : <MessageSquareWarning size={13} />}
                        {reportedIds.has(card.id) ? t("flashcards.feedbackSent") : t("flashcards.notUseful")}
                      </Tap>
                    )}
                    {onEdit && (
                      <Tap haptic="light" onClick={() => onEdit(card)} className="shrink-0 rounded-xl px-2.5 py-1.5 text-[11px] font-bold inline-flex items-center gap-1.5" style={{ background: "var(--fill)", color: "var(--text-dim)" }} aria-label={t("flashcards.editAria")}>
                        <Pencil size={13} /> {t("flashcards.edit")}
                      </Tap>
                    )}
                  </div>

                  {card.type === "multipleChoice" ? (
                    <>
                      <div className="flashcard-review-prompt glass rounded-[28px] flex items-center justify-center text-center">
                        <div className="text-[clamp(16px,4.8vw,20px)] leading-snug font-black"><StudyText value={card.prompt} /></div>
                      </div>
                      <div className="flashcard-review-choices">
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
                              className="flashcard-review-choice w-full rounded-2xl text-left flex items-center"
                              style={{
                                background: graded && correct ? "rgba(52,211,153,0.16)" : picked ? "rgba(255,100,100,0.14)" : "var(--fill)",
                                border: `1px solid ${graded && correct ? "rgba(52,211,153,0.5)" : picked ? "rgba(255,100,100,0.45)" : "var(--card-border)"}`,
                              }}
                            >
                              <span className="w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-black shrink-0" style={{ background: "var(--fill-2)" }}>{String.fromCharCode(65 + choiceIndex)}</span>
                              <span className="flashcard-review-choice-text font-semibold flex-1"><StudyText value={choice} /></span>
                              {graded && correct && <Check size={16} color="#34d399" />}
                              {picked && !correct && <XCircle size={16} color="#ff7373" />}
                            </motion.button>
                          );
                        })}
                      </div>
                      {selectedChoice && (
                        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="flashcard-review-explanation">
                          {card.explanation && (
                            <div className="flashcard-review-rationale rounded-2xl p-4 mb-3" style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 24%, var(--card-border))" }}>
                              <div className="text-[10px] uppercase tracking-[0.14em] font-black mb-1.5" style={{ color: "var(--accent-soft)" }}>{t("flashcards.answer")}</div>
                              <div className="text-[13px] leading-relaxed font-semibold"><StudyText value={card.explanation} /></div>
                            </div>
                          )}
                        </motion.div>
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
                            <div className="text-[21px] leading-snug font-black"><StudyText value={card.prompt} /></div>
                            <div className="text-[11.5px] mt-5" style={{ color: "var(--text-dim)" }}>{t("flashcards.tapToReveal")}</div>
                          </div>
                          <div className="absolute inset-0 glass rounded-[30px] p-7 flex flex-col items-center justify-center text-center" style={{ backfaceVisibility: "hidden", transform: "rotateY(180deg)", border: "1px solid color-mix(in srgb, var(--accent) 38%, var(--card-border))" }}>
                            <div className="text-[10px] uppercase tracking-[0.16em] font-black mb-4" style={{ color: "var(--accent-soft)" }}>{t("flashcards.answer")}</div>
                            <div className="text-[19px] leading-relaxed font-bold"><StudyText value={card.answer} /></div>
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

            <AnimatePresence>
              {reporting && card && (
                <motion.div
                  className="fixed inset-0 z-[170] flex items-end sm:items-center justify-center overflow-y-auto overscroll-contain p-3 sm:p-4"
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                  style={{ background: "rgba(7,9,20,0.58)", backdropFilter: isAndroidNative ? "none" : "blur(10px)", paddingTop: "max(calc(var(--safe-top) + 12px), 12px)", paddingBottom: "max(calc(var(--safe-bottom) + 12px), 12px)" }}
                  role="dialog"
                  aria-modal="true"
                  aria-label={t("flashcards.notUsefulTitle")}
                  onClick={() => !reportSubmitting && setReporting(false)}
                >
                  <motion.div
                    initial={{ y: 30, scale: 0.97 }} animate={{ y: 0, scale: 1 }} exit={{ y: 20, scale: 0.98 }}
                    transition={{ type: "spring", stiffness: 320, damping: 28 }}
                    className="w-full max-w-md max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-24px)] overflow-y-auto overscroll-contain rounded-[26px] p-5"
                    style={{ background: "var(--card)", border: "1px solid var(--card-border)", boxShadow: "0 24px 70px rgba(0,0,0,.35)" }}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div className="flex items-start gap-3">
                      <div className="flex-1 min-w-0">
                        <h2 className="text-[18px] font-black">{t("flashcards.notUsefulTitle")}</h2>
                      </div>
                      <Tap haptic="light" disabled={reportSubmitting} onClick={() => setReporting(false)} className="w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }} aria-label={t("common.close")}>
                        <X size={16} />
                      </Tap>
                    </div>
                    <textarea
                      autoFocus
                      value={reportReason}
                      onChange={(event) => { setReportReason(event.target.value.slice(0, 1000)); setReportError(""); }}
                      placeholder={t("flashcards.notUsefulPlaceholder")}
                      className="course-input resize-none mt-4 min-h-[104px]"
                      maxLength={1000}
                    />
                    {reportError && <div role="alert" className="mt-2 text-[11px]" style={{ color: "#ff8585" }}>{reportError}</div>}
                    <PrimaryButton disabled={reportReason.trim().length < 2 || reportSubmitting} loading={reportSubmitting} onClick={submitReport} className="mt-4">
                      {t("flashcards.sendFeedback")}
                    </PrimaryButton>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          {card?.type === "multipleChoice" && selectedChoice && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="flashcard-review-continue shrink-0 w-full max-w-xl mx-auto px-4 pt-2"
              style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))", background: "color-mix(in srgb, var(--bg) 96%, transparent)" }}
            >
              <Tap haptic="light" onClick={continueAfterChoice} className="w-full min-h-12 rounded-2xl py-3 font-bold flex items-center justify-center gap-2" style={{ background: "var(--grad)", color: "#fff" }}>
                {t("common.continue")} <ChevronRight size={16} />
              </Tap>
            </motion.div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  ), document.body);
}
