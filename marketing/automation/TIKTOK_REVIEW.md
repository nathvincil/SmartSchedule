# TikTok Content Posting API review draft

> **Current status (verified October 16, 2026): production revision rejected October 9.** The signed-in developer account is essoussena@gmail.com (confirmed by the account-verification email). The portal reviewer says the full website URL is not shown in the demo video. The production app is not approved; no owner-worker token should be added to bypass that state. The previous October 5 in-review status is historical.

## App description

Fasti helps students plan classes, work shifts, deadlines, study time, and money. A creator can connect their own TikTok account at https://getfasti.com/tiktok-connect, choose an approved Fasti video, edit its caption, and publish it through TikTok's official Content Posting API.

## Usage description

Fasti provides a public creator connection page rather than assuming an owner-managed account. Each creator signs in with TikTok, sees their TikTok nickname, previews a selected Fasti video, and edits its caption. Draft mode uses `video.upload` and sends the video to the creator's TikTok inbox for editing. Direct Post uses `video.publish`, requests the latest creator settings, requires the creator to choose visibility and interaction settings, discloses commercial content when applicable, and requires explicit consent before posting. Both modes pull the selected video from Fasti's verified `getfasti.com` media domain. Direct Post checks video duration and polls TikTok for the result. Until TikTok audits the client, Direct Post is limited to private creator accounts and `Only me` visibility. OAuth state is one-time; access and refresh tokens are encrypted and kept off the browser. The website shown in the demo is https://getfasti.com/.

## Demo recording checklist

The existing `marketing/automation/data/tiktok-review-demo.mp4` is obsolete: it shows the local owner dashboard, not the public creator integration. Do not resubmit it or label that footage as https://getfasti.com/.

Record one continuous real sandbox flow with the full browser address bar visible at a readable size throughout:

1. Open https://getfasti.com/ and navigate to https://getfasti.com/tiktok-connect.
2. Show the creator connection page and start TikTok Login Kit using an explicitly configured sandbox environment; keep production credentials separate.
3. Show the creator's consent and return to the real public creator page, with the connected creator identity visible and tokens hidden.
4. Select the actual video, preview it, and review its editable caption. Show the Direct Post settings and consent controls; while the client is unaudited, explain the private-account and `Only me` restriction.
5. With the creator's explicit permission, send one sandbox draft and show TikTok's returned status. This demonstrates `video.upload`; it does not demonstrate a successful Direct Post API submission for `video.publish`. Do not claim otherwise. A successful local test, overlaid URL, or simulated connected state is not evidence of the live flow.
6. Submit the corrected demo for review. TikTok may require an additional compliant Direct Post demonstration before it approves `video.publish`; production use remains blocked until approval.

The public UI implements both draft upload and Direct Post. The demo must show the Direct Post creator settings and controls, and a draft-only result must not be presented as exercising the Direct Post API.

Do not include passwords, access tokens, client secrets, private comments, or unrelated account data.

## October 16, 2026 follow-up

The reviewer comment is confirmed in the signed-in portal: “The full Website URL is not shown in the demo video, please ensure that the complete Website URL is clearly visible in the video.” The production app is still Not approved. A 30-second screenshot-based preview now exists at `marketing/automation/data/repair-2026-10-16/tiktok-demo/fasti-tiktok-sandbox-review-2026-10-16.mp4`; it displays both `https://getfasti.com/` and the creator route. It is a visual preview only and does not satisfy the continuous browser-address-bar recording checklist above, so do not upload it as review evidence.

One sandbox draft was authorized and submitted for @getfasti; TikTok accepted it with publish ID `v_inbox_file~v2.7697297727793596424`. No second sandbox upload or public post is authorized. The production review still selects Direct Post / `video.publish`, while the current creator page only demonstrates draft upload / `video.upload`; resolve that scope gap before resubmitting. Production remains blocked pending compliant evidence and approval.
