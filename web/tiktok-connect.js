const params = new URLSearchParams(location.search);
const sandbox = params.get('environment') === 'sandbox';
const API = sandbox
  ? 'https://getfasti.com'
  : 'https://smartschedule-api-896231089376.us-central1.run.app';
const TIKTOK_PATH = sandbox ? '/api/tiktok-sandbox' : '/api/tiktok';
const statusEl = document.querySelector('#status');
const connectPanel = document.querySelector('#connect-panel');
document.querySelector('#connect-link').href = `${API}${TIKTOK_PATH}/oauth/start`;
if (sandbox) document.querySelector('#environment-label').classList.remove('hidden');
const form = document.querySelector('#publish-form');
const modeSelect = document.querySelector('#publish-mode');
const directSettings = document.querySelector('#direct-settings');
const directStatus = document.querySelector('#direct-status');
const privacySelect = document.querySelector('#privacy-level');
const directConsent = document.querySelector('#direct-consent');
const submitButton = document.querySelector('#submit-post');
const videoSelect = document.querySelector('#video');
const videoPreview = document.querySelector('#video-preview');
const draftConsent = document.querySelector('#draft-consent');
const commercialDisclosure = document.querySelector('#commercial-disclosure');
const commercialOptions = document.querySelector('#commercial-options');
const promoteOwnBusiness = document.querySelector('#promote-own-business');
const promoteThirdParty = document.querySelector('#promote-third-party');
const commercialLabel = document.querySelector('#commercial-label');
const directConsentCopy = document.querySelector('#direct-consent-copy');
const interactionControls = {
  allowComments: document.querySelector('#allow-comments'),
  allowDuet: document.querySelector('#allow-duet'),
  allowStitch: document.querySelector('#allow-stitch'),
};
const videos = [
  ['Assignment tracker', '/social-media/1493b7447a8b374dc22d0a08.mp4'],
  ['College planner', '/social-media/acfa596917d6fd8aaf112a2f.mp4'],
  ['Study planner', '/social-media/34ee4ee79327fcd4f4c4a193.mp4'],
];
const privacyLabels = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me',
};
let creatorInfo = null;

for (const [label, path] of videos) {
  const option = document.createElement('option');
  option.textContent = label;
  option.value = `https://getfasti.com${path}`;
  document.querySelector('#video').append(option);
}
videoSelect.addEventListener('change', () => { videoPreview.src = videoSelect.value; });
videoPreview.src = videoSelect.value;

if (params.get('error')) {
  statusEl.className = 'status error';
  statusEl.textContent = `TikTok connection failed: ${params.get('error')}`;
}

async function refresh() {
  try {
    const response = await fetch(`${API}${TIKTOK_PATH}/connection`, { credentials: 'include', cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error('Connection check failed.');
    if (data.connected) {
      statusEl.textContent = `Connected as @${data.username || 'creator'}. Loading the latest posting settings…`;
      connectPanel.classList.add('hidden');
      form.classList.remove('hidden');
      await loadCreatorInfo();
    } else {
      connectPanel.classList.remove('hidden');
      form.classList.add('hidden');
      if (!params.get('error')) statusEl.textContent = 'Connect a TikTok account to begin.';
    }
  } catch {
    connectPanel.classList.remove('hidden');
    form.classList.add('hidden');
    statusEl.className = 'status error';
    statusEl.textContent = 'The creator service is temporarily unavailable.';
  }
}

function interactionOption(key, disabled) {
  interactionControls[key].checked = false;
  interactionControls[key].disabled = disabled;
}

function updateDisclosure() {
  const enabled = commercialDisclosure.checked;
  if (!enabled) {
    promoteOwnBusiness.checked = false;
    promoteThirdParty.checked = false;
  }
  commercialOptions.classList.toggle('hidden', !enabled);
  commercialLabel.textContent = promoteThirdParty.checked
    ? 'TikTok will label this video as Paid partnership.'
    : promoteOwnBusiness.checked
      ? 'TikTok will label this video as Promotional content.'
      : '';
  directConsentCopy.innerHTML = promoteThirdParty.checked
    ? 'I authorize this video to be sent to TikTok. By posting, I agree to TikTok\'s <a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noopener">Branded Content Policy</a> and <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>.'
    : 'I authorize this video to be sent to TikTok. By posting, I agree to TikTok\'s <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>.';
}

commercialDisclosure.addEventListener('change', updateDisclosure);
promoteOwnBusiness.addEventListener('change', updateDisclosure);
promoteThirdParty.addEventListener('change', updateDisclosure);

async function loadCreatorInfo() {
  creatorInfo = null;
  privacySelect.replaceChildren(new Option('Choose a visibility setting', '', true, true));
  privacySelect.disabled = modeSelect.value !== 'direct';
  privacySelect.required = modeSelect.value === 'direct';
  submitButton.disabled = true;
  directStatus.textContent = 'Loading the current visibility and interaction settings from TikTok…';
  try {
    const response = await fetch(`${API}${TIKTOK_PATH}/creator-info`, { credentials: 'include', cache: 'no-store' });
    const data = await response.json();
    if (!response.ok || !data.ok || !data.creator?.privacyLevelOptions?.length) {
      throw new Error(data.error || 'TikTok did not return the settings required for a direct post.');
    }
    creatorInfo = { ...data.creator, audited: data.audited === true };
    if (!creatorInfo.canPost) throw new Error('TikTok says this account cannot post right now. Try again later.');
    if (!creatorInfo.audited && creatorInfo.privacyLevelOptions.includes('PUBLIC_TO_EVERYONE')) {
      privacySelect.disabled = true;
      directStatus.textContent = 'TikTok requires your account to be private while Fasti’s Direct Post review is pending. Draft uploads are still available.';
      if (modeSelect.value === 'direct') submitButton.disabled = true;
      else {
        statusEl.textContent = `Connected to @${creatorInfo.username || 'creator'}. Direct Post requires a private TikTok account while Fasti review is pending; you can still upload a draft.`;
        submitButton.disabled = false;
      }
      return;
    }
    const privacyOptions = creatorInfo.audited
      ? creatorInfo.privacyLevelOptions
      : creatorInfo.privacyLevelOptions.filter((value) => value === 'SELF_ONLY');
    if (!privacyOptions.length) throw new Error('TikTok has not made an allowed visibility setting available for this account.');
    for (const option of privacySelect.options) if (option.value) option.remove();
    for (const value of privacyOptions) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = privacyLabels[value] || value;
      privacySelect.append(option);
    }
    privacySelect.disabled = modeSelect.value !== 'direct';
    interactionOption('allowComments', creatorInfo.commentDisabled);
    interactionOption('allowDuet', creatorInfo.duetDisabled);
    interactionOption('allowStitch', creatorInfo.stitchDisabled);
    submitButton.disabled = false;
    const duration = creatorInfo.maxVideoPostDurationSec
      ? ` Maximum video length: ${creatorInfo.maxVideoPostDurationSec} seconds.`
      : '';
    const accountLabel = creatorInfo.nickname || `@${creatorInfo.username || 'creator'}`;
    directStatus.textContent = `Posting as ${accountLabel}.${duration}${creatorInfo.audited ? '' : ' Only me visibility is required until Fasti is approved.'}`;
    if (modeSelect.value === 'draft') statusEl.textContent = `Connected to ${accountLabel} (@${creatorInfo.username || 'creator'}). Review your video and choose how to share it.`;
  } catch (error) {
    creatorInfo = null;
    connectPanel.classList.remove('hidden');
    form.classList.add('hidden');
    directStatus.textContent = error.message;
    statusEl.className = 'status error';
    statusEl.textContent = `TikTok's current creator settings could not be loaded: ${error.message} Reconnect your account to try again.`;
    submitButton.disabled = true;
  }
}

modeSelect.addEventListener('change', () => {
  const direct = modeSelect.value === 'direct';
  directSettings.classList.toggle('hidden', !direct);
  directConsent.checked = false;
  draftConsent.checked = false;
  commercialDisclosure.checked = false;
  promoteOwnBusiness.checked = false;
  promoteThirdParty.checked = false;
  updateDisclosure();
  submitButton.textContent = direct ? 'Post to TikTok' : 'Upload draft to TikTok';
  submitButton.disabled = false;
  privacySelect.required = direct;
  privacySelect.disabled = !direct;
  if (direct || !creatorInfo) loadCreatorInfo();
  else submitButton.disabled = false;
});

async function showPublishStatus(publishId, mode) {
  const fallback = mode === 'direct'
    ? `TikTok accepted the post request. Publish ID: ${publishId}.`
    : `TikTok accepted the draft upload. Publish ID: ${publishId}. Open TikTok to edit and finish the draft.`;
  const waits = [0, 1500, 2500, 4000, 6000];
  for (const wait of waits) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      const response = await fetch(`${API}${TIKTOK_PATH}/publish/status?publishId=${encodeURIComponent(publishId)}`, {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await response.json();
      if (!response.ok || !data.ok) continue;
      if (data.status === 'PUBLISH_COMPLETE') {
        statusEl.textContent = `TikTok completed the post for @${creatorInfo?.username || 'your account'}. Publish ID: ${publishId}.`;
        return;
      }
      if (data.status === 'SEND_TO_USER_INBOX') {
        statusEl.textContent = `TikTok sent the draft to @${creatorInfo?.username || 'your account'} for editing. Publish ID: ${publishId}.`;
        return;
      }
      if (['FAILED', 'PUBLISH_FAILED'].includes(data.status)) {
        throw new Error(`TikTok could not complete this request (${data.status}). Publish ID: ${publishId}.`);
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('TikTok could not complete')) throw error;
    }
  }
  statusEl.textContent = `${fallback} TikTok is still processing the request.`;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const mode = modeSelect.value === 'direct' ? 'direct' : 'draft';
  if (mode === 'direct') {
    if (!creatorInfo || !privacySelect.value) {
      statusEl.className = 'status error';
      statusEl.textContent = 'Load the current TikTok account settings before posting.';
      return;
    }
    if (!directConsent.checked) {
      statusEl.className = 'status error';
      statusEl.textContent = 'Confirm that you authorize this direct post before continuing.';
      directConsent.focus();
      return;
    }
    if (commercialDisclosure.checked && !promoteOwnBusiness.checked && !promoteThirdParty.checked) {
      statusEl.className = 'status error';
      statusEl.textContent = 'Choose whether this video promotes your brand, a third party, or both.';
      return;
    }
    if (promoteThirdParty.checked && privacySelect.value === 'SELF_ONLY') {
      statusEl.className = 'status error';
      statusEl.textContent = 'Branded content cannot use Only me visibility. Choose Friends or Everyone.';
      return;
    }
  } else if (!draftConsent.checked) {
    statusEl.className = 'status error';
    statusEl.textContent = 'Authorize the draft upload before sending this video to TikTok.';
    draftConsent.focus();
    return;
  }
  submitButton.disabled = true;
  statusEl.className = 'status';
  statusEl.textContent = mode === 'direct' ? 'Sending your authorized post to TikTok…' : 'Uploading your draft to TikTok…';
  try {
    const response = await fetch(`${API}${TIKTOK_PATH}/publish`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceUrl: document.querySelector('#video').value,
        caption: document.querySelector('#caption').value,
        mode,
        privacyLevel: privacySelect.value,
        allowComments: interactionControls.allowComments.checked,
        allowDuet: interactionControls.allowDuet.checked,
        allowStitch: interactionControls.allowStitch.checked,
        promoteOwnBusiness: commercialDisclosure.checked && promoteOwnBusiness.checked,
        promoteThirdParty: commercialDisclosure.checked && promoteThirdParty.checked,
        directConsent: directConsent.checked,
        draftConsent: draftConsent.checked,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'TikTok upload failed.');
    await showPublishStatus(data.publishId, mode);
  } catch (error) {
    statusEl.className = 'status error';
    statusEl.textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
});

refresh();
