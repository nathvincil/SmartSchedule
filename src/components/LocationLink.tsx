import { MapPin } from "lucide-react";
import { Tap } from "./ui";
import { useStore } from "../lib/store";

/** Tappable location text that opens the app-wide maps action sheet. */
export default function LocationLink({
  location,
  className = "",
  showIcon = true,
}: {
  location: string;
  className?: string;
  showIcon?: boolean;
}) {
  const openMaps = useStore((s) => s.openMaps);
  return (
    <Tap
      haptic="light"
      onClick={() => openMaps(location)}
      className={`inline-flex items-center gap-1 text-left ${className}`}
    >
      {showIcon && <MapPin size={12} className="shrink-0" />}
      <span className="underline decoration-dotted underline-offset-2 truncate">{location}</span>
    </Tap>
  );
}
