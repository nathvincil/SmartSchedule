import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";

const {
  saveFeedback,
  listFeedback,
  implementFeedbackEntry,
  listFeedbackRewardsForUser,
  ensureCofounderAccountReward,
  listFeedbackRewardsForAccount,
  buildWeeklyFlashcardFeedbackPrompt,
  cancellationReasonCounts,
} = await import("../server.ts");

const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;

// A verified contributor receives exactly one durable reward, even when an admin
// repeats an implementation action after a flaky browser/network retry.
{
  const saved = await saveFeedback({
    message: "Please add a better way to compare available study slots.",
    email: "student@example.com",
    createdAt: new Date().toISOString(),
    installId: `test-install-${suffix}`,
    installHash: "test-install-hash",
    tier: "free",
    persona: "student",
    appVersion: "test",
    platform: "self-test",
    page: "settings",
    kind: "idea",
    status: "new",
    userUid: `feedback-user-${suffix}`,
  });
  const first = await implementFeedbackEntry(saved.id, {
    ideaKey: "Availability comparison",
    xp: 125,
    unlockCofounderTheme: true,
  });
  assert.equal(first.entry.status, "implemented");
  assert.equal(first.rewarded, true);
  assert.equal(first.duplicate, false);
  assert.equal(first.entry.reward?.xp, 125);
  assert.equal(first.entry.reward?.themeId, "cofounder_theme");

  const duplicate = await implementFeedbackEntry(saved.id, {
    ideaKey: "Availability comparison",
    xp: 125,
    unlockCofounderTheme: true,
  });
  assert.equal(duplicate.rewarded, false, "the same feedback item cannot award XP twice");
  assert.equal(duplicate.duplicate, true);

  const rewards = await listFeedbackRewardsForUser(`feedback-user-${suffix}`);
  assert.equal(rewards.filter((reward) => reward.feedbackId === saved.id).length, 1, "one feedback item creates one reward record");
  assert.equal(rewards.find((reward) => reward.feedbackId === saved.id)?.xp, 125);
}

// Study-question reports are intentionally XP-only. Even when the portal sends
// its general theme checkbox as true, the server must never grant that theme.
{
  const flashcard = await saveFeedback({
    message: "This asks for a prerequisite instead of a differential-equation problem.",
    email: "student@example.com",
    createdAt: new Date().toISOString(),
    installId: `flashcard-install-${suffix}`,
    installHash: "flashcard-install-hash",
    tier: "plus",
    persona: "student",
    appVersion: "test",
    platform: "self-test",
    page: "workspace/flashcards",
    kind: "flashcard",
    status: "new",
    userUid: `flashcard-user-${suffix}`,
    flashcardContext: {
      cardId: `card-${suffix}`,
      question: "What are the prerequisites for ENGR 213?",
      answer: "MATH 204 and MATH 205",
      cardType: "multipleChoice",
      courseId: "engr-213",
      courseCode: "ENGR 213",
      courseName: "Differential Equations",
      taxonomy: {
        subject: "Engineering",
        subcategory: "Engineering Mathematics & Science",
        specialization: "Differential Equations",
        level: "Intermediate",
        exerciseProfile: "quantitative",
        evidenceSource: "syllabus",
      },
      sourceTypes: ["syllabus"],
      materialLabels: ["syllabus: Course outline"],
      assessedSkills: ["separable equations", "integrating factors"],
      assessmentLabels: ["exam: Final: differential equations"],
      generatedAt: Date.now(),
    },
  });
  const prompt = buildWeeklyFlashcardFeedbackPrompt([flashcard]);
  assert.equal(prompt.count, 1);
  assert.match(prompt.prompt, /Engineering > Engineering Mathematics & Science > Differential Equations/, "weekly repair prompt groups by full taxonomy");
  assert.match(prompt.prompt, /Course outline/, "weekly repair prompt identifies source material labels");
  assert.match(prompt.prompt, /XP only/, "repair handoff states the reward contract");

  const implemented = await implementFeedbackEntry(flashcard.id, {
    ideaKey: "Syllabus-first quantitative practice",
    xp: 175,
    unlockCofounderTheme: true,
  });
  assert.equal(implemented.entry.reward?.xp, 175, "implemented flashcard feedback earns configured XP");
  assert.equal(implemented.entry.reward?.themeId, undefined, "flashcard feedback never grants the co-founder theme");
  const rewards = await listFeedbackRewardsForUser(`flashcard-user-${suffix}`);
  assert.equal(rewards.find((reward) => reward.feedbackId === flashcard.id)?.themeId, undefined, "durable flashcard reward remains XP-only");
}

// Guest feedback is useful to the product team, but it must never attach a reward
// to a potentially mistyped or unverified email address.
{
  const guest = await saveFeedback({
    message: "The course-import instructions need a clearer empty state.",
    email: "guest@example.com",
    createdAt: new Date().toISOString(),
    installId: `guest-install-${suffix}`,
    installHash: "guest-install-hash",
    tier: "free",
    persona: "student",
    appVersion: "test",
    platform: "self-test",
    page: "settings",
    kind: "improvement",
    status: "new",
  });
  const result = await implementFeedbackEntry(guest.id, {
    ideaKey: "Clearer import empty state",
    xp: 100,
    unlockCofounderTheme: true,
  });
  assert.equal(result.entry.status, "implemented");
  assert.equal(result.rewarded, false);
  assert.equal(result.entry.reward, undefined);
}

{
  const entries = await listFeedback(500);
  assert.ok(entries.some((entry) => entry.kind === "idea" && entry.status === "implemented"), "implemented feedback remains visible to admins");
}

// Subscription exit reasons are stored as structured feedback so the admin inbox
// can display each response and aggregate counts without parsing free text.
{
  const saved = await saveFeedback({
    message: "Subscription cancellation reason: Too expensive",
    email: "student@example.com",
    createdAt: new Date().toISOString(),
    installId: `cancel-install-${suffix}`,
    installHash: "cancel-install-hash",
    tier: "pro",
    persona: "student",
    appVersion: "test",
    platform: "self-test",
    page: "subscription/cancellation",
    kind: "cancellation",
    status: "new",
    reasonCode: "too_expensive",
    userUid: `cancel-user-${suffix}`,
  });
  const entries = await listFeedback(500);
  const listed = entries.find((entry) => entry.id === saved.id);
  assert.equal(listed?.kind, "cancellation");
  assert.equal(listed?.reasonCode, "too_expensive");
  assert.equal(listed?.page, "subscription/cancellation");
  assert.equal(cancellationReasonCounts(entries).too_expensive, 1, "admin summary aggregates cancellation reason codes");
}

// A direct account grant is keyed to a verified Firebase uid, not to an email
// submitted in the feedback form. This is the same entitlement that lets the
// owner preview the Founding Contributor theme before a community reward ships.
{
  const owner = { uid: `cofounder-${suffix}`, email: "essoussena@gmail.com" };
  const first = await ensureCofounderAccountReward(owner);
  const duplicate = await ensureCofounderAccountReward(owner);
  assert.equal(first?.themeId, "cofounder_theme");
  assert.equal(first?.xp, 0, "a theme-only account grant does not fabricate XP");
  assert.equal(duplicate?.feedbackId, first?.feedbackId, "co-founder seeding is idempotent per Firebase account");

  const accountRewards = await listFeedbackRewardsForAccount(owner);
  assert.equal(accountRewards.filter((reward) => reward.themeId === "cofounder_theme").length, 1, "the account receives one contributor-theme entitlement");
  assert.equal(await ensureCofounderAccountReward({ uid: `other-${suffix}`, email: "student@example.com" }), null, "an unrelated account cannot claim the owner entitlement");
}

// Guard the two client surfaces too: the app creates an authenticated feedback
// request, and the dashboard calls the server-only implementation endpoint.
{
  const [settings, paywall, cancellationFields, sheet, portal, app, feedbackClient, server] = await Promise.all([
    readFile(new URL("../src/screens/SettingsScreen.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/components/Paywall.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/components/CancellationFeedbackFields.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/components/FeedbackSheet.tsx", import.meta.url), "utf8"),
    readFile(new URL("../web/portal.js", import.meta.url), "utf8"),
    readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/feedback.ts", import.meta.url), "utf8"),
    readFile(new URL("../server.ts", import.meta.url), "utf8"),
  ]);
  assert.match(settings, /<CancellationFeedbackFields/);
  assert.match(settings, /submitCancellationFeedback\(/);
  assert.match(paywall, /submitCancellationFeedback\(/);
  assert.match(cancellationFields, /billing\.cancelReasonTooExpensive/);
  assert.match(sheet, /submitFeedback\(/);
  assert.match(portal, /\/api\/portal\/admin\/feedback\/implement/);
  assert.match(portal, /Cancellation reasons/);
  assert.match(server, /cancellationReasons: cancellationReasonCounts\(entries\)/);
  assert.match(feedbackClient, /fetchFeedbackRewards/);
  assert.match(app, /cofounderThemeWhatsNewItem/);
}

console.log("feedback reward self-test passed");
process.exit(0);
