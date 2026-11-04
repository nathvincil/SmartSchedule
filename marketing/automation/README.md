# Fasti Growth Studio

A local marketing worker and dashboard for **@getfasti** on Instagram and TikTok. It uses Fasti's existing real app recordings, maintains a rolling publishing plan, sends narrow FAQ replies, and uses measured engagement to guide new posts. It is independent of the production Fasti server and mobile app.

## Open the studio

Run `npm run marketing:start`, then open **http://127.0.0.1:4318**. Requires Node 22.13+ with `node:sqlite`, the repository's installed dependencies, and `ffmpeg`/`ffprobe` on PATH. This workspace was validated with Node 25.9.0.

For automatic startup and recovery on this Mac:

```sh
npm run marketing:install
```

This installs `~/Library/LaunchAgents/com.fasti.growth-studio.plist`. It starts at login and restarts on a crash. Stop a foreground instance before installing, since they use the same port. The computer must stay awake, logged in, and connected. It does not post during sleep; it skips expired posting slots when it wakes. For an always-on server, run the worker under a process supervisor with persistent storage. The dashboard intentionally only binds to loopback; use an SSH tunnel for remote access.

Remove the background service with `npm run marketing:uninstall`. This leaves the data and credentials intact. Pause from the dashboard to stop new outgoing posts and replies. An upload already accepted by the provider may still finish.

## Connect once, then start

1. Create an [Upload-Post account](https://app.upload-post.com) and choose a plan that covers your required volume, analytics, and comment access. Provider charges are separate; nothing here purchases a plan. The default schedule uses about 60 platform posts in a 30-day month, plus analytics and comment reads.
2. In [Manage Users](https://app.upload-post.com/manage-users), create a profile (for example, `getfasti`) and connect both Fasti accounts through their authorization flows. Instagram needs an account supported for professional publishing. TikTok comment access requires a connection advertising the `comments` capability.
3. Open **Connections** in the studio. Enter the provider profile name and API key. This is a provider key, never an Instagram or TikTok password. The studio verifies public handles and records stable account IDs. A mismatched or changed account blocks publishing to that destination.
4. In **Video library**, mark any reels you have already posted as **Already posted**. The local system cannot infer your historical uploads from local files. Review the upcoming captions and video previews.
5. Click **Start autopilot**. The queue gets fresh future dates. It will then publish and reply automatically within the configured limits.

Without credentials the studio works in preview mode and makes **no provider calls**. Accounts and public publishing have not been validated merely by running the local tests. Account plan limits, permissions, and platform approvals still apply.

Alternatively set `UPLOAD_POST_API_KEY` and `UPLOAD_POST_USER` in `marketing/automation/.env` using `.env.example`. Saved dashboard credentials take precedence over environment variables. Keys are never returned to the browser, logged, or included in Git.

## What runs automatically

- **Library:** scans canonical `marketing/creator/out` videos, with calendar copies as a fallback. SHA-256 prevents repeated copies of a file becoming separate assets. `ffprobe` validates vertical MP4s, 3–180 seconds, at least 360px wide. It generates preview thumbnails locally. Clips need suitable rights and truthful content; technical validation does not verify creative claims.
- **Planning:** seven days ahead, one post per platform per local calendar day. Tests noon, 6:30pm, and 8pm in America/Toronto; DST is handled by UTC instants mapped into the configured timezone. Similar concepts are spaced at least two days apart. The first schedule is an experiment, not a claim about the best posting times.
- **Publishing:** the minute worker submits one destination at a time, with a stable request ID and provider idempotency key. It uploads local video bytes, so no public media bucket or app deployment is needed. Fasti's TikTok content uses own-brand disclosure. Captions remain editable until submission; editing a caption keeps it out of automatic replanning.
- **Music:** before a live upload, the worker caches an original Fasti instrumental bed into the MP4 and sends that audio-bearing file to both platforms. Three locally generated beds rotate deterministically by asset, so the Instagram public mirror and TikTok upload use the same soundtrack; `config.json` controls the enabled flag and music volume. This does not claim or copy a TikTok/Instagram catalogue song. Platform-native trending sounds still need to be selected in the platform's own editor, and any replacement track must be licensed for commercial use.

To use tracks you already have commercial rights to, place `.mp3`, `.wav`, `.m4a`, `.aac`, `.flac`, or `.ogg` files in `marketing/automation/data/music/library/`. The worker includes those tracks in the rotation before falling back to the original beds. Keep the music folder private; it is runtime data and is not served by the dashboard.

When Instagram is connected through Instagram Login, the worker also refreshes `web/social-media/<asset-id>.mp4`, the public mirror that Meta fetches. Deploy that updated mirror with the website before relying on a new Instagram Login post; Facebook Login, TikTok direct posting, and Upload-Post receive the mixed local MP4 directly.
- **Confirmation:** polls submitted requests. A successful HTTP response is not counted as a live post. Draft delivery, skipped destinations, and missing platform post IDs remain pending or require attention. Ambiguous uploads are checked by request ID instead of blindly resubmitted. A two-hour unresolved result moves to review. No automatic retry of an uncertain public write.
- **Analytics:** reads post metrics every six hours for posts published within the last 30 days, with a bounded batch each minute. Stores current metrics and historical snapshots. Missing metrics stay unknown; they are not converted to zero.
- **Learning:** only observations taken at least 24 hours after publication and with at least 100 views count. A concept or posting time needs three qualifying posts on the same platform before influencing scheduling. Score is `(likes + 2×comments + 3×shares + 3×saves + 5) / (views + 500)`. Missing saves are omitted; likes/comments/shares must be present. One in four scheduled choices explores. This is a transparent engagement heuristic, not a causal experiment or install attribution model.
- **New content:** when the unused pool is low or mature concept evidence exists, renders at most one new hook per day from the original screen recordings. Uses `hooks.json`, prioritizing concepts with evidence and then low inventory. There are 32 additional hooks in the initial bank; each is used once. The existing renderer checks duration, streams, and motion. These are hook experiments on reused source footage, not wholly new demonstrations. When the bank is exhausted, add fresh recordings or new truthful hooks. No limitless content generator or trend scraping is implied.
- **Community:** checks comments on posts published by this worker every 30 minutes, paginating 50 at a time. Exact short questions about the app name, download link, or Android availability can receive an accurate, limited answer. Other comments go to the inbox. It ignores its own comments and routes unknown timestamps, existing conversations, and older comments to review. Per platform, at most ten replies/day, one per author/day, and two identical FAQ replies/day. Owner-written replies go through the same frequency limits. Uncertain reply results are never resent automatically; resolve them in the social app.
- **Attribution:** provides per-platform UTM links for the bio. No automated bio edits, fabricated installs, or implied conversion tracking. Use your website/store analytics to assess downstream outcomes.

There are no automatic cold comments on other creators' posts, follow/unfollow loops, purchased engagement, DMs, or paid ad spend. This version monitors posts it publishes; historical external posts are not automatically imported into its inbox or learning data.

## Everyday commands

```sh
npm run marketing:start       # foreground dashboard + minute worker
npm run marketing:scan        # validate existing and generated videos
npm run marketing:plan        # fill future slots without duplicating work
npm run marketing:status      # compact local status, no secrets
npm run marketing:create      # render one extra hook now, without publishing it
npm run marketing:test        # deterministic offline tests; no real social writes
npm run marketing:install     # install/start the macOS login service
npm run marketing:uninstall   # stop/remove that service
```

The dashboard can rescan, replan, edit captions, skip videos, queue personal replies, pause, and export a plan with local video paths. It does not yet offer a UI to resolve ambiguous uploads: inspect the provider history, finish drafts in the social app, and leave uncertain records out of automatic retry.

Settings are in `config.json`; restart the worker after changing them. The current planner supports one post/day/platform. `autoCreateVariants` and `autoReplyFaq` can be disabled independently. Caption facts and the FAQ matcher live locally; no LLM sees comments or account credentials.

## Files and recovery

`data/marketing.sqlite` stores the queue, asset hashes, metrics, comments, events, and account bindings. WAL mode, a renewable cross-process lease, atomic state claims, and unique asset/platform pairs prevent normal overlapping-worker duplicates. Editing or cancelling during video validation invalidates the pending claim.

`data/credentials.json` is mode 0600; the data directory is mode 0700. `data/generated` contains new reels and their manifest; `data/thumbnails` contains previews. All runtime data is ignored by Git. Back up the data directory **while the service is stopped**, including the database and generated manifest. Losing the database loses publishing history and duplicate protection; do not reset it while live.

Keep active runtime data outside iCloud Desktop/Documents, for example in
`~/Library/Application Support/FastiGrowthStudio/data`, using `MARKETING_DATA_DIR`.
Cloud file eviction can make an existing manifest temporarily unreadable. When
migrating, stop the service, preserve the database and all media/credentials,
verify copied hashes, and retain a backup. Preserve old asset paths with a local
symlink or reconcile them before restarting. Creative attempts, including
manifest-read failures, are limited to once per day; an explicit
`marketing:create` remains available after the underlying problem is repaired.

Logs for the background service are `~/Library/Logs/FastiGrowthStudio/service.log` and `~/Library/Logs/FastiGrowthStudio/service-error.log`. Check the dashboard's activity log and connection status first. Permission/authentication errors pause the worker. Rate-limit/read errors are logged and throttled; failures never count as successful posts or measurements. SQLite observations and logs are retained locally; manage retention/backups if running long term.

For read-only Instagram/Facebook/TikTok API operations, an OS DNS lookup failure can fall back to a native HTTPS read using the network's configured DNS servers. The fallback preserves TLS hostname verification, rejects redirects, bounds response size, and respects the original request deadline. Publishing and other writes never use this retry path. It does not change the Mac's DNS settings or reuse stale IP addresses.

The HTTP dashboard validates Host, rejects foreign-origin writes, uses an in-memory request token, forbids framing, and escapes displayed comments. It has no internet-facing login and must not be exposed directly to a network. A pause is respected before new public writes; it does not undo remote work already accepted.

## Verification and API references

`npm run marketing:test` covers scheduling/DST, duplicate prevention, stale slots, learning maturity, account identity, API payloads, preview isolation, leases, upload timeout reconciliation, comment intent filtering, reply caps, ambiguous replies, cancellation races, and HTTP origin/Host protections. Browser smoke checks should include desktop and mobile views plus playing a real video. Live integration checks require the connected accounts and provider plan.

Implementation follows these provider references:

- [Video publishing and idempotency](https://docs.upload-post.com/api/upload-video/)
- [Asynchronous publishing status](https://docs.upload-post.com/api/upload-status/)
- [Account identities and capabilities](https://docs.upload-post.com/api/user-profiles/)
- [Post analytics](https://docs.upload-post.com/api/get-analytics/)
- [Comments and replies](https://docs.upload-post.com/api/comments/)
- [TikTok's direct-post integration requirements](https://developers.tiktok.com/doc/content-sharing-guidelines)

A private in-house direct TikTok client is not the integration used here. The provider handles the platform connection. A connected account is still required; local code cannot grant platform access or guarantee organic growth.
