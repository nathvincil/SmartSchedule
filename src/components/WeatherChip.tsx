import { useEffect, useMemo, useState } from "react";
import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, MapPin, Sun } from "lucide-react";
import { motion } from "motion/react";
import dayjs from "dayjs";
import { getWeatherDay, tempC as formatTemperature, weatherAdvice, weatherHour, type WeatherDay } from "../lib/weather";
import { useStore } from "../lib/store";
import { Sheet, Tap, Spinner, spring } from "./ui";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";

type WeatherVariant = "card" | "chip" | "mini";

export default function WeatherChip({
  dateISO,
  time,
  location,
  eventTitle,
  variant = "chip",
  className = "",
  interactive = true,
}: {
  dateISO: string;
  time?: string | null;
  location?: string | null;
  eventTitle?: string;
  variant?: WeatherVariant;
  className?: string;
  interactive?: boolean;
}) {
  const temperatureUnit = useStore((s) => s.temperatureUnit);
  const tempC = (value: number) => formatTemperature(value, temperatureUnit);
  const eventScoped = !!location?.trim();
  const exactEventWeather = eventScoped;
  const allowCurrentLocationWeather = !exactEventWeather && variant !== "mini";
  const [day, setDay] = useState<WeatherDay | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const ttlMs = dayjs(dateISO).isSame(dayjs(), "day") ? 45 * 60_000 : 6 * 60 * 60_000;
    const timer = window.setTimeout(() => setRefreshTick((n) => n + 1), ttlMs + 1000);
    setLoading(true);
    setDay(null);
    getWeatherDay(dateISO, {
      location: exactEventWeather ? location : null,
      allowCurrentLocation: allowCurrentLocationWeather,
    }).then((next) => {
      if (!cancelled) setDay(next);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [allowCurrentLocationWeather, dateISO, exactEventWeather, location, refreshTick]);

  const hour = useMemo(() => day ? weatherHour(day, time) : null, [day, time]);
  const Icon = iconFor(day?.icon);
  const temp = hour ? tempC(hour.tempC) : day ? `${tempC(day.tempMinC)}-${tempC(day.tempMaxC)}` : "";
  const compactTemp = hour ? tempC(hour.tempC) : day ? tempC(day.tempMaxC) : "";
  const advice = day ? weatherAdvice(day, exactEventWeather ? eventTitle : undefined, time) : "";
  const rainLikely = !!day && ((hour?.precipProb ?? day.precipProb) >= 45 || (hour?.precipMm ?? day.precipMm) > 0.2 || day.icon === "rain" || day.icon === "storm");
  const dateLabel = dayjs(dateISO).isSame(dayjs(), "day") ? "today" : dayjs(dateISO).format("MMM D");

  if (!loading && !day) return null;

  const openWeather = () => {
    haptics.impact("light");
    setOpen(true);
  };

  if (variant === "card") {
    return (
      <>
        <Tap haptic="light" onClick={openWeather} className={`w-full text-left ${className}`}>
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={spring}
            className="glass rounded-3xl p-4 flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: rainLikely ? "rgba(96,165,250,0.18)" : "color-mix(in srgb, var(--accent) 15%, transparent)" }}>
              {loading ? <Spinner size={16} /> : <Icon size={22} color={rainLikely ? "#60a5fa" : "var(--accent-soft)"} />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-bold">{day ? `${day.label} ${dateLabel}` : "Weather"}</div>
              <div className="text-[12.5px] truncate" style={{ color: "var(--text-dim)" }}>
                {day ? `${temp} · ${day.precipProb}% rain chance` : "Checking the forecast..."}
              </div>
            </div>
          </motion.div>
        </Tap>
        <WeatherSheet open={open} onClose={() => setOpen(false)} day={day} advice={advice} exact={exactEventWeather} />
      </>
    );
  }

  const compactClass = variant === "mini"
    ? "w-auto max-w-[58px] shrink-0 justify-center overflow-hidden px-1 py-0.5 text-[9px] leading-none"
    : "px-2 py-1 text-[11.5px]";
  const compactLabel = variant === "mini" ? compactTemp : temp;

  const chip = (
    <span
      className={`${compactClass} inline-flex items-center gap-1 rounded-full font-bold ${className}`}
      style={{
        background: rainLikely ? "rgba(96,165,250,0.16)" : "var(--fill)",
        color: rainLikely ? "#93c5fd" : "var(--text-dim)",
        border: "1px solid var(--card-border)",
      }}
    >
      {loading ? <Spinner size={variant === "mini" ? 10 : 12} /> : <Icon size={variant === "mini" ? 10 : 13} />}
      <span className="tabular-nums truncate min-w-0">{compactLabel}</span>
    </span>
  );

  if (!interactive) return chip;

  return (
    <>
      <Tap
        haptic="light"
        onClick={openWeather}
        className={`${compactClass} inline-flex items-center gap-1 rounded-full font-bold ${className}`}
        style={{
          background: rainLikely ? "rgba(96,165,250,0.16)" : "var(--fill)",
          color: rainLikely ? "#93c5fd" : "var(--text-dim)",
          border: "1px solid var(--card-border)",
        }}
      >
        {loading ? <Spinner size={variant === "mini" ? 10 : 12} /> : <Icon size={variant === "mini" ? 10 : 13} />}
        <span className="tabular-nums truncate min-w-0">{compactLabel}</span>
      </Tap>
      <WeatherSheet open={open} onClose={() => setOpen(false)} day={day} advice={advice} exact={exactEventWeather} />
    </>
  );
}

function WeatherSheet({
  open,
  onClose,
  day,
  advice,
  exact,
}: {
  open: boolean;
  onClose: () => void;
  day: WeatherDay | null;
  advice: string;
  exact: boolean;
}) {
  const t = useT();
  const temperatureUnit = useStore((s) => s.temperatureUnit);
  const tempC = (value: number) => formatTemperature(value, temperatureUnit);
  const Icon = iconFor(day?.icon);
  return (
    <Sheet open={open} onClose={onClose} title="Weather">
      <div className="pb-2 space-y-4">
        {day ? (
          <>
            <div className="rounded-3xl p-4 flex items-center gap-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}>
                <Icon size={24} color="var(--accent-soft)" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[18px] font-bold">{day.label} · {tempC(day.tempMinC)}-{tempC(day.tempMaxC)}</div>
                <div className="text-[12.5px] flex items-center gap-1 mt-0.5" style={{ color: "var(--text-dim)" }}>
                  <MapPin size={12} /> {exact ? day.sourceLabel : "near you"}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Metric label={t("weather.rainChance")} value={`${day.precipProb}%`} />
              <Metric label={t("weather.rainTotal")} value={`${Math.round(day.precipMm * 10) / 10} mm`} />
            </div>
            <div className="rounded-2xl p-3.5 text-[13px] leading-relaxed" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              {advice}
            </div>
          </>
        ) : (
          <div className="py-8 flex flex-col items-center gap-3" style={{ color: "var(--text-dim)" }}>
            <Spinner />
            <div className="text-[13px]">{t("weather.unavailable")}</div>
          </div>
        )}
      </div>
    </Sheet>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl p-3 text-center" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
      <div className="text-[18px] font-bold tabular-nums" style={{ color: "var(--accent-soft)" }}>{value}</div>
      <div className="text-[10.5px] uppercase font-bold mt-0.5" style={{ color: "var(--text-dim)" }}>{label}</div>
    </div>
  );
}

function iconFor(icon?: string): typeof Cloud {
  if (icon === "sun") return Sun;
  if (icon === "rain") return CloudRain;
  if (icon === "snow") return CloudSnow;
  if (icon === "fog") return CloudFog;
  if (icon === "storm") return CloudLightning;
  return Cloud;
}
