# TikTok Content Posting API review draft

> **Current status (verified October 16, 2026): production revision rejected October 9.** The signed-in developer account is essoussena@gmail.com (confirmed by the account-verification email). The portal reviewer says the full website URL is not shown in the demo video. The production app is not approved; no owner-worker token should be added to bypass that state. The previous October 5 in-review status is historical.

## App description

Fasti helps students plan classes, work shifts, deadlines, study time, and money. A creator can connect their own TikTok account at https://getfasti.com/tiktok-connect, choose an approved Fasti video, edit its caption, and publish it through TikTok's official Content Posting API.

## Usage description

Fasti provides a public creator connection page rather than assuming an owner-managed account. Each creator signs in with TikTok, reviews the selected Fasti video and caption, and explicitly starts the upload. The server keeps OAuth state and access tokens off the browser, and uses the official creator information, video initialization, file upload, and publish-status endpoints. It does not post to other creators, send unsolicited messages, automate follows, or purchase engagement. The website shown in the demo is https://getfasti.com/.

## Demo recording checklist

The existing `marketing/automation/data/tiktok-review-demo.mp4` is obsolete: it shows the local owner dashboard, not the public creator integration. Do not resubmit it or label that footage as https://getfasti.com/.

Record one continuous real sandbox flow with the full browser address bar visible at a readable size throughout:

1. Open https://getfasti.com/ and navigate to https://getfasti.com/tiktok-connect.
2. Show the creator connection page and start TikTok Login Kit using an explicitly configured sandbox environment; keep production credentials separate.
3. Show the creator's consent and return to the real public creator page, with the connected creator identity visible and tokens hidden.
4. Select the actual video and review its caption; demonstrate only the products/scopes actually implemented in that UI.
5. With the creator's explicit permission, send a test draft and show the real returned publish status. A successful local test, overlaid URL, or simulated connected state is not evidence of this flow.
6. Submit the corrected demo for review. Production use remains blocked until TikTok approves it.

The current public UI implements draft upload. The review application also selects Direct Post/video.publish; either demonstrate a real, compliant Direct Post UI in sandbox or remove that unused scope/product configuration before submission. Do not claim that a draft-only demonstration exercises public Direct Post.

Do not include passwords, access tokens, client secrets, private comments, or unrelated account data.
