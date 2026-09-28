import { DoorOpen } from "lucide-react";
import { useT } from "../lib/useT";
import { cleanEventRoom } from "../lib/eventRoom";

export default function EventRoom({ room }: { room?: string }) {
  const t = useT();
  const value = cleanEventRoom(room);
  if (!value) return null;
  return <div className="flex items-center gap-1.5 min-w-0 mt-1 text-[12px]" style={{ color: "var(--text-dim)" }}
    title={`${t("editor.room")}: ${value}`}>
    <DoorOpen size={13} className="shrink-0" aria-hidden="true" />
    <span className="truncate"><span className="sr-only">{t("editor.room")}: </span>{value}</span>
  </div>;
}
