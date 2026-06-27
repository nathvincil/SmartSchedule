import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { LANGS, translate } from "../src/lib/i18n";

const SOURCE_ROOT = path.resolve(process.cwd(), "src");
const EXTENSIONS = new Set([".ts", ".tsx"]);
const KEY_PATTERNS = [
  /\bt\(\s*["']([^"'`{}]+)["']/g,
  /\btranslate\(\s*[^,]+,\s*["']([^"'`{}]+)["']/g,
  /\b(?:labelKey|messageKey|titleKey|subKey)\s*:\s*["']([^"'`{}]+)["']/g,
];
const STATIC_KEY_PATTERN =
  /["']((?:add|afford|area|assist|billing|cal|calsync|coach|commute|common|course|debt|editor|emoji|goal|home|import|invest|limit|maps|mh|money|nav|notif|onboard|overlap|pay|paywall|perk|perm|rec|region|settings|sync|tcard|tier|tips|title|today|tour|upsell|widget)\.[A-Za-z0-9_.-]+)["']/g;
const NON_TRANSLATION_KEYS = new Set(["money.cat", "money.inc"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) return sourceFiles(full);
    if (!EXTENSIONS.has(path.extname(full))) return [];
    return [full];
  });
}

const keys = new Map<string, Set<string>>();
function addKey(key: string, file: string) {
  if (NON_TRANSLATION_KEYS.has(key)) return;
  const refs = keys.get(key) ?? new Set<string>();
  refs.add(path.relative(process.cwd(), file));
  keys.set(key, refs);
}

for (const file of sourceFiles(SOURCE_ROOT)) {
  const source = readFileSync(file, "utf8");
  for (const pattern of KEY_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source))) {
      const key = match[1].trim();
      if (!key.includes(".")) continue;
      addKey(key, file);
    }
  }
  const relativeFile = path.relative(process.cwd(), file);
  if (!relativeFile.startsWith("src/lib/")) {
    STATIC_KEY_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = STATIC_KEY_PATTERN.exec(source))) {
      const key = match[1].trim();
      addKey(key, file);
    }
  }
}

const missing = Array.from(keys.entries()).flatMap(([key, refs]) =>
  LANGS.flatMap((lang) => {
    const translated = translate(lang, key);
    return translated === key ? [`${lang}:${key} (${Array.from(refs).join(", ")})`] : [];
  })
);

assert.deepEqual(missing, [], `Missing translations:\n${missing.join("\n")}`);

console.log(`i18n self-test passed (${keys.size} literal keys)`);
