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

/** Students can be here for one term, so lead with the lower-commitment option.
 * Keep yearly available; use the school-area answer as a fallback when someone
 * chose a general persona but still identified school as a priority. */
export function getOnboardingBillingInterval({ role, areas }: Pick<Input, "role" | "areas">): BillingInterval {
  return role === "student" || role === "studentJob" || areas.includes("school") ? "monthly" : "yearly";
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
