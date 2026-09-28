import { createHash, randomUUID } from 'node:crypto';
export const DAY = 86_400_000;
export function localParts(date, timezone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
export function slots(config, now) {
  const result = new Map();
  // Enumerate UTC instants, then group by local dates: DST cannot duplicate a local slot.
  const start = Math.ceil((now.getTime() + 60_000) / 60_000) * 60_000;
  for (let at = start; at < start + (config.planningDays + 1) * DAY; at += 60_000) {
    const p = localParts(new Date(at), config.timezone);
    if (!config.postingTimes.includes(p.time)) continue;
    if (!result.has(p.day)) result.set(p.day, []);
    result.get(p.day).push({ at: new Date(at).toISOString(), day: p.day, time: p.time });
  }
  return [...result.values()].slice(0, config.planningDays);
}
export function evidence(store, config, now = new Date()) {
  const rows = store.all(`SELECT p.platform,p.slot,p.published_at,a.concept,m.* FROM metrics m JOIN posts p ON p.id=m.post_id JOIN assets a ON a.id=p.asset_id
    WHERE p.state='published' AND p.published_at<=? AND m.views>=?`,
    new Date(now - config.minLearningAgeHours * 3600_000).toISOString(), config.minLearningViews);
  // ISO-vs-SQL date ordering is not relied upon: enforce observation age explicitly.
  const mature = rows.filter(r => {
    return Date.parse(r.fetched_at) - Date.parse(r.published_at) >= config.minLearningAgeHours * 3600_000;
  });
  const groups = new Map();
  for (const r of mature) {
    // Require actual engagement counters, never turn unavailable metrics into zero evidence.
    if (r.likes === null || r.comments === null || r.shares === null) continue;
    for (const [type, value] of [['concept', r.concept], ['slot', r.slot]]) {
      const key = `${r.platform}:${type}:${value}`;
      const g = groups.get(key) || { platform: r.platform, type, value, posts: 0, views: 0, actions: 0 };
      g.posts++; g.views += r.views;
      g.actions += r.likes + 2 * r.comments + 3 * r.shares + 3 * (r.saves ?? 0);
      groups.set(key, g);
    }
  }
  return [...groups.values()].map(g => ({ ...g, score: (g.actions + 5) / (g.views + 500), learned: g.posts >= config.minLearningPosts }));
}
export function captionFor(asset, platform, config, index) {
  const body = config.captions[asset.concept];
  if (!body) return null;
  const cta = index % 3 === 0 ? config.questions[asset.concept] : 'Explore Fasti at getfasti.com.';
  const tags = platform === 'tiktok' ? '#studytok #collegeplanner #studentlife' : '#studentplanner #universitylife #studytips';
  return `${body}\n\n${cta}\n\n${tags}`;
}
export function plan(store, config, now = new Date(), refresh = false) {
  return store.transaction(() => {
    if (refresh) store.run("DELETE FROM posts WHERE state='planned' AND edited=0 AND request_id IS NULL");
    // Never dump yesterday's backlog into today's feed.
    store.run("UPDATE posts SET state='missed',error='Posting window elapsed; not sent.' WHERE state='planned' AND scheduled_at<?", new Date(now - config.lateWindowMinutes * 60_000).toISOString());
    const missed = store.run("DELETE FROM posts WHERE state='missed' AND request_id IS NULL").changes;
    if (missed) store.event('missed', `Skipped ${missed} expired slots; unsent assets returned to the pool.`, now);
    const stats = evidence(store, config, now); let created = 0;
    // Once a live account check has recorded a platform as unverified, do not
    // keep generating a queue that the worker cannot publish. Preview setups
    // without account state still plan every configured platform so the plan
    // can be prepared before the first connection.
    const checkedAccounts = store.setting('accounts', null);
    const platforms = config.platforms.filter(platform => {
      if (!checkedAccounts || !Object.prototype.hasOwnProperty.call(checkedAccounts, platform)) return true;
      return checkedAccounts[platform]?.verified !== false;
    });
    const allSlots = slots(config, now);
    for (const platform of platforms) {
      for (const choices of allSlots) {
        const day = choices[0].day;
        const count = store.get("SELECT count(*) n FROM posts WHERE platform=? AND local_day=? AND state NOT IN ('cancelled','missed')", platform, day).n;
        if (count >= config.maxPostsPerDay) continue;
        const total = store.get("SELECT count(*) n FROM posts WHERE platform=? AND state NOT IN ('cancelled','missed')", platform).n;
        const explore = total % config.explorationEvery === 0;
        const candidates = store.all('SELECT * FROM assets WHERE available=1 AND id NOT IN (SELECT asset_id FROM posts WHERE platform=?)', platform)
          .filter(a => config.captions[a.concept]);
        const prior = store.all("SELECT a.concept,p.local_day FROM posts p JOIN assets a ON a.id=p.asset_id WHERE p.platform=? AND p.state NOT IN ('cancelled','missed')", platform);
        const spread = candidates.filter(a => !prior.some(p => p.concept === a.concept && Math.abs(Date.parse(day) - Date.parse(p.local_day)) < config.conceptGapDays * DAY));
        if (!spread.length) continue;
        const score = (type, value) => stats.find(g => g.platform === platform && g.type === type && g.value === value && g.learned)?.score ?? 0;
        const tie = value => createHash('sha256').update(`${day}:${platform}:${value}`).digest('hex');
        spread.sort((a, b) => (explore ? 0 : score('concept', b.concept) - score('concept', a.concept)) || tie(a.id).localeCompare(tie(b.id)));
        const asset = spread[0];
        const slot = [...choices].sort((a, b) => (explore ? 0 : score('slot', b.time) - score('slot', a.time)) || tie(a.time).localeCompare(tie(b.time)))[0];
        const learned = score('concept', asset.concept) > 0;
        const reason = explore ? 'Explore a fresh hook and posting time.' : learned ? 'Prioritize a concept supported by mature engagement data.' : 'Build baseline evidence across concepts and posting times.';
        store.run('INSERT INTO posts(id,asset_id,platform,caption,scheduled_at,local_day,slot,reason) VALUES (?,?,?,?,?,?,?,?)', randomUUID(), asset.id, platform, captionFor(asset, platform, config, total), slot.at, day, slot.time, reason);
        created++;
      }
    }
    if (created) store.event('plan', `Scheduled ${created} new posts using the available evidence.`, now);
    return created;
  });
}
export function classifyComment(text) {
  const t = String(text).trim().toLowerCase().replace(/[!?.,]+$/g, '').trim();
  // Only exact, short FAQ intents qualify. Arbitrary comment content is never an instruction.
  const faq = [
    [/^(what(?:'s| is) (?:the |this )?app(?: called| name)?|app name|name of (?:the |this )?app|which app is this)$/, 'name', "It's Fasti! You can find the app and current download options at getfasti.com."],
    [/^(where (?:can i |do i )?(?:download|get|find) (?:it|this|the app)|(?:download )?link(?: please| pls)?|how (?:can|do) i (?:download|get) (?:it|this|the app))$/, 'download', 'You can find Fasti and the current download options at getfasti.com.'],
    [/^(does (?:it|this|fasti) (?:work|run) on android|is (?:it|this|fasti) (?:on|available on) android|android(?: version)?)$/, 'availability', 'The current platform availability is listed at getfasti.com.'],
  ];
  for (const [regex, intent, reply] of faq) if (regex.test(t)) return { state: 'ready', reason: `FAQ: ${intent}`, reply };
  return { state: 'review', reason: 'Needs a personal response.', reply: null };
}
