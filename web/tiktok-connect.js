const API='https://smartschedule-api-896231089376.us-central1.run.app';
const statusEl=document.querySelector('#status');
const connectPanel=document.querySelector('#connect-panel');
const form=document.querySelector('#publish-form');
const videos=[
  ['Assignment tracker','/social-media/1493b7447a8b374dc22d0a08.mp4'],
  ['College planner','/social-media/acfa596917d6fd8aaf112a2f.mp4'],
  ['Study planner','/social-media/34ee4ee79327fcd4f4c4a193.mp4']
];
for(const [label,path] of videos){const option=document.createElement('option');option.textContent=label;option.value=location.origin+path;document.querySelector('#video').append(option)}
const params=new URLSearchParams(location.search);
if(params.get('error')){statusEl.className='status error';statusEl.textContent=`TikTok connection failed: ${params.get('error')}`}
async function refresh(){
  try{
    const response=await fetch(`${API}/api/tiktok/connection`,{credentials:'include',cache:'no-store'});
    const data=await response.json();
    if(data.connected){statusEl.textContent=`Connected as @${data.username||'creator'}. Review your video before sending it.`;connectPanel.classList.add('hidden');form.classList.remove('hidden')}
    else if(!params.get('error')) statusEl.textContent='Connect a TikTok account to begin.';
  }catch{statusEl.className='status error';statusEl.textContent='The creator service is temporarily unavailable.'}
}
form.addEventListener('submit',async(event)=>{
  event.preventDefault(); const button=form.querySelector('button'); button.disabled=true; statusEl.className='status'; statusEl.textContent='Uploading to TikTok…';
  try{const response=await fetch(`${API}/api/tiktok/publish`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceUrl:document.querySelector('#video').value,caption:document.querySelector('#caption').value})});const data=await response.json();if(!response.ok)throw new Error(data.error||'TikTok upload failed');statusEl.textContent=`Upload submitted for @${data.username||'creator'}. Publish ID: ${data.publishId}.`}
  catch(error){statusEl.className='status error';statusEl.textContent=error.message}
  finally{button.disabled=false}
});
refresh();
