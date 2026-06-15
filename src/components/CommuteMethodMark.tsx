import { Bike, BusFront, Car, Footprints } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { CommuteMethod } from "../lib/types";

export const STANDARD_COMMUTE_METHODS: CommuteMethod[] = ["walk", "bike", "transit", "car"];
export const RIDESHARE_METHODS: CommuteMethod[] = ["uber", "lyft"];

const METHOD_ICONS: Partial<Record<CommuteMethod, LucideIcon>> = {
  walk: Footprints,
  bike: Bike,
  transit: BusFront,
  car: Car,
};

export function CommuteMethodMark({ method, active = false, size = "normal" }: { method: CommuteMethod; active?: boolean; size?: "normal" | "compact" }) {
  const iconSize = size === "compact" ? 17 : 19;
  const Icon = METHOD_ICONS[method];
  if (Icon) return <Icon size={iconSize} />;
  return <RideShareWordmark method={method} active={active} compact={size === "compact"} />;
}

function RideShareWordmark({ method, active, compact }: { method: CommuteMethod; active: boolean; compact: boolean }) {
  const isUber = method === "uber";
  return (
    <span
      className="inline-flex items-center justify-center rounded-lg leading-none"
      style={{
        minWidth: compact ? 40 : 48,
        height: compact ? 20 : 24,
        padding: compact ? "0 8px" : "0 10px",
        background: isUber
          ? active ? "rgba(255,255,255,0.98)" : "#050505"
          : active ? "rgba(255,255,255,0.98)" : "#ff00bf",
        color: isUber ? (active ? "#050505" : "#fff") : (active ? "#ff00bf" : "#fff"),
        fontWeight: isUber ? 750 : 800,
        fontSize: compact ? 11 : 12,
        letterSpacing: 0,
        textTransform: isUber ? "none" : "lowercase",
      }}
    >
      {isUber ? "Uber" : "lyft"}
    </span>
  );
}
