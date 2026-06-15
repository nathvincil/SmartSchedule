import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { motion } from "motion/react";
import { COMMUTE_METHODS } from "../lib/commute";
import { directionsUrl, openExternal, resolveProvider, rideShareUrl } from "../lib/maps";
import { useStore } from "../lib/store";
import type { CommuteMethod } from "../lib/types";
import { haptics } from "../lib/haptics";
import CommuteMethodPickerSheet from "./CommuteMethodPickerSheet";
import { spring } from "./ui";

const HOLD_MS = 520;

export default function DirectionsButton({
  destination,
  origin,
  method,
  onMethodChange,
  children,
  className = "",
  style,
  disabled = false,
}: {
  destination: string;
  origin?: string;
  method: CommuteMethod;
  onMethodChange?: (method: CommuteMethod) => void;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
}) {
  const mapsProvider = useStore((s) => s.mapsProvider);
  const [pickerOpen, setPickerOpen] = useState(false);
  const holdTimer = useRef<number | null>(null);
  const held = useRef(false);

  const clearHold = () => {
    if (holdTimer.current) window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };

  const openPicker = () => {
    if (disabled) return;
    held.current = true;
    haptics.selection();
    setPickerOpen(true);
  };

  const openDirections = (nextMethod = method) => {
    if (!destination.trim()) return;
    const meta = COMMUTE_METHODS[nextMethod];
    const url = meta.rideShare
      ? rideShareUrl(destination, nextMethod as Extract<CommuteMethod, "uber" | "lyft">, origin)
      : directionsUrl(destination, resolveProvider(mapsProvider), origin, nextMethod);
    openExternal(url);
  };

  return (
    <>
      <motion.button
        disabled={disabled}
        className={className}
        style={style}
        whileTap={{ scale: disabled ? 1 : 0.96 }}
        transition={spring}
        onPointerDown={() => {
          if (disabled) return;
          held.current = false;
          clearHold();
          holdTimer.current = window.setTimeout(openPicker, HOLD_MS);
        }}
        onPointerUp={clearHold}
        onPointerCancel={clearHold}
        onPointerLeave={clearHold}
        onContextMenu={(e) => {
          e.preventDefault();
          clearHold();
          openPicker();
        }}
        onClick={() => {
          if (disabled) return;
          if (held.current) {
            held.current = false;
            return;
          }
          haptics.impact("light");
          openDirections();
        }}
      >
        {children}
      </motion.button>
      <CommuteMethodPickerSheet
        open={pickerOpen}
        selected={method}
        onClose={() => setPickerOpen(false)}
        onSelect={(next) => {
          onMethodChange?.(next);
          haptics.selection();
          setPickerOpen(false);
        }}
      />
    </>
  );
}
