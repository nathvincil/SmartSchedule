import { LoaderCircle } from "lucide-react";
import { useStore } from "../lib/store";
import { haptics } from "../lib/haptics";

const APPLE_BUTTON_LOCALE = {
  en: "en_US",
  es: "es_ES",
  fr: "fr_FR",
  de: "de_DE",
  pt: "pt_PT",
} as const;

type Props = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
};

/** Apple-generated artwork keeps every sign-in surface consistent with their HIG. */
export default function AppleSignInButton({ label, onClick, disabled = false, loading = false }: Props) {
  const language = useStore((state) => state.language);
  const locale = APPLE_BUTTON_LOCALE[language] || APPLE_BUTTON_LOCALE.en;
  const assetBase = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL || "./";
  const src = `${assetBase}apple-sign-in/${locale}.png`;

  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={loading}
      disabled={disabled || loading}
      onClick={() => {
        void haptics.selection();
        onClick();
      }}
      className="relative flex aspect-[15/2] min-h-[44px] w-full items-center justify-center overflow-hidden rounded-xl disabled:cursor-not-allowed"
      style={{ opacity: disabled ? 0.5 : 1 }}
    >
      <img
        src={src}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="absolute inset-0 h-full w-full select-none object-fill"
      />
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-white/80" aria-hidden="true">
          <LoaderCircle size={20} color="#000" className="animate-spin" />
        </span>
      )}
    </button>
  );
}
