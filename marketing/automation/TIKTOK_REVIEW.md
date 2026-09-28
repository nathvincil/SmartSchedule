# TikTok Content Posting API review draft

> **Current status (September 28, 2026): do not resubmit this draft.** TikTok rejected the app on September 25 because the demonstrated integration is for personal/internal company use. TikTok's review comment says the product must support an external creator use case. The current owner-only dashboard and @getfasti-only flow do not meet that requirement. Build and document an external-user creator flow before requesting another review; until then TikTok publishing remains disabled.

## App description

Fasti helps students plan classes, work shifts, deadlines, study time, and money. This app lets Fasti prepare and publish approved short videos to the connected @getfasti TikTok account.

## Usage description

Fasti Growth Studio is a local dashboard used by the Fasti owner to prepare short product videos, edit captions, choose a scheduled post, and send that approved video to the owner's connected TikTok account through TikTok's Content Posting API. The owner explicitly authorizes the account, reviews the caption and video in the dashboard, and starts autopilot. The integration uses the official creator information, video initialization, file upload, and publish-status endpoints. It does not post to other creators, send unsolicited messages, automate follows, or purchase engagement. The connected account is @getfasti, and the website shown in the demo is https://getfasti.com/.

## Demo recording checklist

The local review draft is at `marketing/automation/data/tiktok-review-demo.mp4` (30 seconds, under 50 MB). It shows the queue, library, and direct API connection screen. For the final review submission, record one continuous flow that also shows:

1. Open https://getfasti.com/ and the local Growth Studio dashboard.
2. Open the publishing queue and show a Fasti video and caption.
3. Open Connections and show the connected TikTok account without exposing the access token or client secret.
4. Approve a queue item and start the publish flow.
5. Show the resulting TikTok post or the publish-status result.

Do not include passwords, access tokens, client secrets, private comments, or unrelated account data.
