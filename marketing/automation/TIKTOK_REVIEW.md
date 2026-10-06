# TikTok Content Posting API review draft

> **Current status (October 5, 2026): production revision in review.** TikTok rejected the first submission on September 25 because the demonstrated integration was for personal/internal company use. The app details and review explanation were revised to describe the public creator flow, explicitly exclude owner-managed publishing, and document Login Kit plus Content Posting API. The revised production submission was sent for review on October 5. Until TikTok approves it, public direct posting remains unavailable; the worker keeps TikTok held rather than retrying rejected requests.

## App description

Fasti helps students plan classes, work shifts, deadlines, study time, and money. A creator can connect their own TikTok account at https://getfasti.com/tiktok-connect, choose an approved Fasti video, edit its caption, and publish it through TikTok's official Content Posting API.

## Usage description

Fasti provides a public creator connection page rather than assuming an owner-managed account. Each creator signs in with TikTok, reviews the selected Fasti video and caption, and explicitly starts the upload. The server keeps OAuth state and access tokens off the browser, and uses the official creator information, video initialization, file upload, and publish-status endpoints. It does not post to other creators, send unsolicited messages, automate follows, or purchase engagement. The website shown in the demo is https://getfasti.com/.

## Demo recording checklist

The local review draft is at `marketing/automation/data/tiktok-review-demo.mp4` (30 seconds, under 50 MB). It shows the queue, library, and direct API connection screen. For the final review submission, record one continuous flow that also shows:

1. Open https://getfasti.com/ and the local Growth Studio dashboard.
2. Open the publishing queue and show a Fasti video and caption.
3. Open Connections and show the connected TikTok account without exposing the access token or client secret.
4. Approve a queue item and start the publish flow.
5. Show the resulting TikTok draft or publish-status result. Until audit approval, use the Upload API draft flow; direct public posting is unavailable to unaudited clients.

Do not include passwords, access tokens, client secrets, private comments, or unrelated account data.
