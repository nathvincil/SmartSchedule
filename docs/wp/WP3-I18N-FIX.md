# Fix: WP3 missing i18n keys (blocking `npm run i18n:test`)

`npm run i18n:test` (scripts/i18n-self-test.ts) currently FAILS. It scans all `.ts`/`.tsx` under `src/` for `t("some.key")` calls and asserts every key resolves in EVERY locale (`src/lib/i18n.ts` LANGS: en, es, fr, de, pt). 62 keys used by the new People Hub (`src/screens/PeopleScreen.tsx`, `src/components/ShareScopeSheet.tsx`) were never added to ANY locale — not even `en`. This must be fixed before WP3 can be considered done.

## Exact missing keys (62, listed below) — read their usage in context
Read `src/screens/PeopleScreen.tsx` and `src/components/ShareScopeSheet.tsx` in full to see how each key is actually used (surrounding label, what it's a title/subtitle/button/error for, any `{n}`/`{name}`/`{pct}` interpolation placeholders in the call site) before writing copy. Do not guess meaning from the key name alone.

```
nav.people
people.action.block
people.action.message
people.action.remove
people.action.share
people.badge.autoSync
people.badge.edit
people.badge.editDelete
people.badge.events
people.badge.snapshot
people.badge.view
people.block.confirm
people.chat.comingSoon
people.error.action
people.error.shareSave
people.perm.delete
people.perm.deleteSub
people.perm.edit
people.perm.editSub
people.perm.view
people.perm.viewSub
people.scope.anytime
people.scope.everything
people.scope.extra.completion
people.scope.extra.location
people.scope.extra.notes
people.scope.extra.tasks
people.scope.future
people.share.after
people.share.audience
people.share.autoSync
people.share.autoSyncLocked
people.share.before
people.share.categories
people.share.completion
people.share.create
people.share.details
people.share.deviceEvents
people.share.editScope
people.share.editTitle
people.share.from
people.share.hide
people.share.importFallback
people.share.imports
people.share.leave
people.share.location
people.share.notes
people.share.onePerson
people.share.permissions
people.share.previewCount
people.share.revoke
people.share.sendUpdate
people.share.show
people.share.tasks
people.share.title
people.share.to
people.share.update
people.share.zero
people.sheet.incoming
people.sheet.incomingEmpty
people.sheet.outgoing
people.sheet.outgoingEmpty
```

## What to do
1. Open `src/lib/i18n.ts`. It has one `Dict` object per language near the top (`en` ~line 18, `es` ~114, `fr` ~193, `de` ~272, `pt` ~351) PLUS an `*Extra` dict per non-English language further down (`esExtra`, `frExtra`, `deExtra`, `ptExtra`) that got merged in later (`DICTS` at the bottom does `{...es, ...esExtra}` etc). Follow that existing pattern: add the new keys to the base `en` dict, and add the es/fr/de/pt translations to their respective `*Extra` dicts (that's where all recent additions like `webGate.*`, `overlap.*`, `conflictPrompt.*` already live — match that formatting: one `const xExtra: Dict = { ... };` block, entries as `"key": "value",` pairs, EXACTLY like the existing entries in style).
2. **English copy**: write it to match the app's existing voice — short, warm, plain-spoken, no jargon, sentence case (look at `people.*`-adjacent existing strings like `sync.*`, `onboard.*` for the house tone). Some keys clearly need `{n}`, `{name}`, `{pct}` etc. placeholders — check the call site in PeopleScreen.tsx/ShareScopeSheet.tsx for the exact `t("key", {...})` vars object and use the SAME placeholder names in your string.
3. **Translations** (es/fr/de/pt): natural, idiomatic phrasing matching the register of the SURROUNDING existing strings in each `*Extra` dict (informal "tu" in French, existing tone in Portuguese/Spanish/German visible in webGate.*/sync.*/onboard.* entries right above where you'll insert). Do not machine-translate literally — read 5-10 neighboring existing entries per language first to match register.
4. Run `npm run i18n:test` until it passes — it will tell you exactly which `lang:key` pairs are still missing.
5. Run the full existing gate set to confirm nothing else broke: `npm run share-hub:test`, `npx tsc --noEmit -p tsconfig.json`, `npm test` (the full suite — must ALL stay green, this project has ~20 self-tests).
6. Do NOT touch any file other than `src/lib/i18n.ts`. Do NOT add new keys beyond the 62 listed. Do NOT commit.
7. Write `docs/wp/WP3-I18N-FIX-CHANGES.md` briefly noting completion + final `npm run i18n:test` output tail.
