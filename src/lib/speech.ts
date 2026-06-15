/**
 * Thin wrapper over the Web Speech API (speechSynthesis) so the planner can talk back in a
 * voice conversation. Works in iOS WKWebView / Android WebView and the browser; degrades to a
 * no-op where unavailable (callers treat "not supported" as "just show the text").
 *
 * Kept dependency-free and defensive: speech synthesis is flaky across platforms, so every
 * call is wrapped and a watchdog guarantees the returned promise always resolves.
 */

export function speechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function";
}

/** Strip markdown / list bullets / emoji so the spoken version sounds natural. */
function cleanForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_`#>]/g, "")
    .replace(/^\s*[-•]\s*/gm, ", ")
    .replace(/\[(.*?)\]\(.*?\)/g, "$1")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600); // keep spoken replies short; long ones are read on screen
}

function pickVoice(lang: string): SpeechSynthesisVoice | undefined {
  try {
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return undefined;
    return voices.find((v) => v.lang?.toLowerCase().startsWith(lang.toLowerCase()))
      || voices.find((v) => v.lang?.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
  } catch {
    return undefined;
  }
}

export function cancelSpeech(): void {
  try {
    if (speechSupported()) window.speechSynthesis.cancel();
  } catch {
    /* ignore */
  }
}

/**
 * Speak `text`. Resolves when speech ends, errors, or a watchdog fires — never hangs.
 * Cancels any in-flight speech first so replies don't pile up.
 */
export function speak(text: string, lang = "en"): Promise<void> {
  return new Promise((resolve) => {
    if (!speechSupported()) { resolve(); return; }
    const cleaned = cleanForSpeech(text);
    if (!cleaned) { resolve(); return; }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(cleaned);
      u.lang = lang.length === 2 ? lang : lang.slice(0, 2);
      const voice = pickVoice(lang);
      if (voice) u.voice = voice;
      u.rate = 1.0;
      u.pitch = 1.0;
      let done = false;
      const finish = () => { if (done) return; done = true; window.clearTimeout(watchdog); resolve(); };
      u.onend = finish;
      u.onerror = finish;
      // Watchdog: cap any single utterance well above its natural length so a stuck
      // synthesizer can't strand the conversation loop.
      const watchdog = window.setTimeout(finish, Math.min(60000, 4000 + cleaned.length * 90));
      window.speechSynthesis.speak(u);
    } catch {
      resolve();
    }
  });
}
