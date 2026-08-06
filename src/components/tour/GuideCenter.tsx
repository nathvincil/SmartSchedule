import { useMemo, useState } from "react";
import { Search, ChevronRight, Check, Sparkles, Play } from "lucide-react";
import { Tap, Spinner } from "../ui";
import { useStore } from "../../lib/store";
import { LISTED_FLOWS, flowById } from "../../lib/tour/flows";
import { useTour } from "../../lib/tour/controller";
import { askAssistant, isQuotaError } from "../../lib/ai";
import { haptics } from "../../lib/haptics";
import { translate, type Lang } from "../../lib/i18n";
import { useT } from "../../lib/useT";

function keywordMatch(q: string, flowId: string, language: Lang): boolean {
  const f = flowById(flowId);
  if (!f) return false;
  const hay = `${translate(language, f.title)} ${translate(language, f.blurb)} ${f.steps.map((s) => `${s.title ? translate(language, s.title) : ""} ${translate(language, s.body)}`).join(" ")}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((tok) => hay.includes(tok));
}

export default function GuideCenter() {
  const t = useT();
  const tier = useStore((s) => s.tier);
  const language = useStore((s) => s.language);
  const seenFlows = useStore((s) => s.seenFlows);
  const start = useTour((s) => s.start);
  const aiEnabled = tier !== "free";

  const [query, setQuery] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiOrder, setAiOrder] = useState<string[] | null>(null);
  const [aiNote, setAiNote] = useState("");

  const keywordResults = useMemo(() => {
    if (!query.trim()) return LISTED_FLOWS().map((f) => f.id);
    return LISTED_FLOWS().filter((f) => keywordMatch(query, f.id, language)).map((f) => f.id);
  }, [language, query]);

  const visibleIds = aiOrder ?? keywordResults;

  const runAiSearch = async () => {
    const q = query.trim();
    if (!q || aiBusy || !aiEnabled) return;
    setAiBusy(true);
    setAiNote("");
    haptics.impact("light");
    try {
      const catalog = LISTED_FLOWS().map((f) => ({
        id: f.id,
        title: translate(language, f.title),
        about: translate(language, f.blurb),
        covers: f.steps.map((s) => translate(language, s.body)),
      }));
      const res = await askAssistant(
        `The user is searching in-app help for: "${q}". From this catalog of walkthrough guides, reply with ONLY the most relevant guide ids, best match first, comma-separated. If none fit, reply "none". Catalog: ${JSON.stringify(catalog)}`,
        { guideCatalog: catalog },
        [],
        language,
        false,
      );
      const reply = res.reply || "";
      const order = LISTED_FLOWS().map((f) => f.id)
        .filter((id) => reply.includes(id))
        .sort((a, b) => reply.indexOf(a) - reply.indexOf(b));
      if (order.length) {
        setAiOrder(order);
        setAiNote(`Top match: ${flowById(order[0]) ? translate(language, flowById(order[0])!.title) : ""}`);
      } else {
        setAiOrder(keywordResults);
        setAiNote("No exact match — showing the closest guides.");
      }
      haptics.success();
    } catch (e) {
      // Never hard-fail a search box: fall back to keyword filtering.
      setAiOrder(keywordResults);
      setAiNote(isQuotaError(e, "planner") ? "AI search limit reached — using keyword search." : "Showing keyword results.");
      haptics.warning();
    } finally {
      setAiBusy(false);
    }
  };

  const onQueryChange = (v: string) => {
    setQuery(v);
    setAiOrder(null); // typing reverts to live keyword filtering until AI is asked again
    setAiNote("");
  };

  const launch = (id: string) => {
    haptics.selection();
    start(id);
  };

  return (
    <div className="glass rounded-3xl p-4">
      <div className="flex items-center justify-between mb-1 px-0.5">
        <span className="text-[15px] font-bold">Guides</span>
        {aiEnabled && <span className="inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wide" style={{ color: "var(--accent-soft)" }}><Sparkles size={11} /> AI search</span>}
      </div>
      <p className="text-[12.5px] mb-3 px-0.5" style={{ color: "var(--text-dim)" }}>Replay a walkthrough any time.</p>

      <div className="flex items-center gap-2 rounded-2xl px-3 h-11 mb-1.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
        <Search size={16} color="var(--text-dim)" className="shrink-0" />
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && aiEnabled) runAiSearch(); }}
          placeholder={aiEnabled ? "Search guides, or ask in your own words…" : "Search guides…"}
          className="flex-1 min-w-0 bg-transparent outline-none text-[14px]"
          style={{ color: "var(--text)" }}
        />
        {aiBusy ? (
          <Spinner size={14} />
        ) : aiEnabled && query.trim() ? (
          <Tap haptic="light" ariaLabel="Ask AI" onClick={runAiSearch} className="shrink-0 h-7 px-2.5 rounded-lg flex items-center gap-1 text-[11.5px] font-bold" style={{ background: "var(--grad)", color: "#fff" }}>
            <Sparkles size={12} /> Ask
          </Tap>
        ) : null}
      </div>

      {aiNote && <p className="text-[11.5px] mb-2 px-1" style={{ color: "var(--accent-soft)" }}>{aiNote}</p>}
      {!aiEnabled && (
        <p className="text-[11px] mb-2 px-1" style={{ color: "var(--text-dim)" }}>Upgrade to Plus for AI-powered help search.</p>
      )}

      <div className="space-y-2 mt-1">
        {visibleIds.length === 0 && <div className="text-[13px] text-center py-4" style={{ color: "var(--text-dim)" }}>No matching guides.</div>}
        {visibleIds.map((id) => {
          const f = flowById(id);
          if (!f) return null;
          const done = !!seenFlows[id];
          return (
            <Tap key={id} haptic="none" onClick={() => launch(id)} className="w-full flex items-center gap-3 p-3 rounded-2xl text-left" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
              <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: done ? "color-mix(in srgb, #4ade80 16%, transparent)" : "color-mix(in srgb, var(--accent) 14%, transparent)" }}>
                {done ? <Check size={16} color="#34d399" strokeWidth={3} /> : <Play size={15} color="var(--accent-soft)" />}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[14px] font-semibold leading-tight">{t(f.title)}</span>
                <span className="block text-[12px] leading-snug mt-0.5" style={{ color: "var(--text-dim)" }}>{t(f.blurb)}</span>
              </span>
              <ChevronRight size={17} color="var(--text-dim)" className="shrink-0" />
            </Tap>
          );
        })}
      </div>
    </div>
  );
}
