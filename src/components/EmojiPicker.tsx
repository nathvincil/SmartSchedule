import { useEffect, useRef, useState } from "react";
import { Keyboard } from "lucide-react";
import { Sheet, Tap } from "./ui";
import { EMOJI_CATEGORIES, lastEmoji } from "../lib/emojis";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

export default function EmojiPicker({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (emoji: string) => void;
}) {
  const t = useT();
  const [cat, setCat] = useState(0);
  const [typed, setTyped] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) setTyped("");
  }, [open]);

  const pick = (e: string) => {
    haptics.selection();
    onPick(e);
    onClose();
  };

  // capture anything from the system emoji keyboard
  const onType = (v: string) => {
    setTyped(v);
    const e = lastEmoji(v);
    if (e) pick(e);
  };

  return (
    <Sheet open={open} onClose={onClose} title={t("emoji.title")}>
      <div className="pb-2">
        {/* system emoji keyboard entry — covers the entire emoji set */}
        <div className="relative mb-3">
          <Keyboard size={16} color="var(--text-dim)" className="absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            ref={inputRef}
            value={typed}
            onChange={(e) => onType(e.target.value)}
            placeholder={t("emoji.typePh")}
            className="w-full rounded-2xl py-3 pl-10 pr-3 text-[15px] outline-none"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
          />
        </div>

        {/* category tabs */}
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar mb-3 -mx-1 px-1">
          {EMOJI_CATEGORIES.map((c, i) => (
            <Tap key={c.key} haptic="selection" onClick={() => setCat(i)} className="w-9 h-9 rounded-xl flex items-center justify-center text-lg shrink-0"
              style={{ background: cat === i ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "var(--fill)", border: `1px solid ${cat === i ? "var(--accent)" : "transparent"}` }}>
              {c.icon}
            </Tap>
          ))}
        </div>

        {/* emoji grid */}
        <div className="grid grid-cols-8 gap-1 max-h-[42vh] overflow-y-auto no-scrollbar">
          {EMOJI_CATEGORIES[cat].emojis.map((e, i) => (
            <Tap key={e + i} haptic="none" onClick={() => pick(e)} className="aspect-square rounded-lg flex items-center justify-center text-[22px]" style={{ background: "transparent" }}>
              {e}
            </Tap>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
