import type { Category, LifeArea } from "./types";

export const CATEGORY_META: Record<Category, { label: string; color: string; glow: string; emoji: string }> = {
  school: { label: "School", color: "#7c5cff", glow: "rgba(124,92,255,0.35)", emoji: "🎓" },
  work: { label: "Work", color: "#18e0c8", glow: "rgba(24,224,200,0.35)", emoji: "💼" },
  fitness: { label: "Fitness", color: "#ff6b9d", glow: "rgba(255,107,157,0.35)", emoji: "🏃" },
  personal: { label: "Personal", color: "#ffb454", glow: "rgba(255,180,84,0.35)", emoji: "🗂️" },
  health: { label: "Health", color: "#4ade80", glow: "rgba(74,222,128,0.35)", emoji: "🩺" },
  social: { label: "Social", color: "#f472b6", glow: "rgba(244,114,182,0.35)", emoji: "🥂" },
  family: { label: "Family", color: "#60a5fa", glow: "rgba(96,165,250,0.35)", emoji: "🏡" },
  project: { label: "Project", color: "#a78bfa", glow: "rgba(167,139,250,0.35)", emoji: "🚀" },
  other: { label: "Other", color: "#94a3b8", glow: "rgba(148,163,184,0.35)", emoji: "📌" },
};

export const LIFE_AREAS: LifeArea[] = [
  { key: "school", label: "Classes & study", emoji: "🎓" },
  { key: "work", label: "Work & pay", emoji: "💼" },
  { key: "fitness", label: "Fitness & sports", emoji: "🏃" },
  { key: "personal", label: "Personal & errands", emoji: "🗂️" },
  { key: "health", label: "Health & wellness", emoji: "🩺" },
  { key: "social", label: "Social plans", emoji: "🥂" },
  { key: "family", label: "Family", emoji: "🏡" },
  { key: "project", label: "Projects & deadlines", emoji: "🚀" },
];

export function categoryMeta(category?: Category | string) {
  if (category && category in CATEGORY_META) return CATEGORY_META[category as Category];
  return CATEGORY_META.other;
}
