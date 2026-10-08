import type { BillingInterval, Category, Persona } from "./types";
import type { Tier } from "./tiers";
import type { PaywallContext } from "./paywallContext";

export type OnboardingPaywallRecommendation = {
  tier: Exclude<Tier, "free">;
  context: PaywallContext;
};

type Input = {
  role: Persona;
  areas: Category[];
  challenge: string;
  importChoice: string;
};

export type PaywallComparisonAudience = "student" | "work" | "project" | "family" | "general";

/** Map onboarding choices to price anchors that sound familiar to that user. */
export function getPaywallComparisonAudience(role: Persona, areas: Category[], challenge?: string): PaywallComparisonAudience {
  if (role === "student" || role === "studentJob" || areas.includes("school")) return "student";
  if (role === "parent" || areas.includes("family")) return "family";
  if (role === "freelancer" || areas.includes("project")) return "project";
  // `work` appears in the default general profile, so it only personalizes the
  // copy when the person chose a work identity or a money-focused challenge.
  if (role === "professional" || challenge === "money") return "work";
  return "general";
}

/** Students can be here for one term, so lead with the lower-commitment option.
 * Keep yearly available; use the school-area answer as a fallback when someone
 * chose a general persona but still identified school as a priority. */
export function getOnboardingBillingInterval(input: Input): BillingInterval {
  const recommendation = getOnboardingPaywallRecommendation(input);
  // Strong Pro intent gets the student-term billing option up front. Everyone
  // still sees monthly and yearly alternatives; Plus remains the broad default.
  if (recommendation.tier === "pro") return "quarterly";
  return input.role === "student" || input.role === "studentJob" || input.areas.includes("school") ? "monthly" : "yearly";
}

/** Choose a value proposition from answers already collected during onboarding. */
export function getOnboardingPaywallRecommendation({ role, areas, challenge, importChoice }: Input): OnboardingPaywallRecommendation {
  const schoolFocused = areas.includes("school") || role === "student" || role === "studentJob";
  // The default onboarding profile includes `work` as a broad life area. That
  // must not silently turn a neutral user into a money-forecast lead. Use an
  // explicit work persona or an explicit money outcome instead.
  const workFocused = role === "professional" || role === "freelancer";
  const projectFocused = areas.includes("project");

  if (importChoice === "syllabus" || (schoolFocused && (challenge === "classes" || challenge === "deadlines"))) {
    return { tier: "plus", context: "syllabusAi" };
  }

  if (projectFocused && (challenge === "deadlines" || challenge === "time")) {
    return { tier: "pro", context: "gamePlan" };
  }

  if (workFocused || challenge === "money") {
    return { tier: "plus", context: "moneyForecast" };
  }

  return { tier: "plus", context: "import" };
}
