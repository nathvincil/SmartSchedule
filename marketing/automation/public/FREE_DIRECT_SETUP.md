# Free direct publishing setup

Set `FASTI_DIRECT_SOCIAL=1` in `marketing/automation/.env` to use the official platform APIs instead of Upload-Post.

TikTok needs a TikTok for Developers app with Content Posting API, OAuth for `video.publish`, and production approval for public visibility. Instagram needs a professional account and token. Facebook Login for Business supports local resumable uploads; Instagram Login requires a public HTTPS media URL.

Use the full local checklist in [FREE_DIRECT_SETUP.md](../FREE_DIRECT_SETUP.md). Keep tokens in `.env`; never put them in the queue, browser, chat, or Git.
