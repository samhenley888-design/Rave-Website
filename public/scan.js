const $=id=>document.getElementById(id);
let stream,scanning=false,busy=false,timer;
async function api(path,data){
 const response=await fetch('/api/scan/'+path,{cache:'no-store',...(data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}),signal:AbortSignal.timeout(15000)});
 const result=await response.json();
 if(!response.ok){if(response.status===401){stop();$('door').hidden=true;$('door-login').hidden=false;}throw Error(result.error);}
 return result;
}
function stop(){scanning=false;clearTimeout(timer);stream?.getTracks().forEach(track=>track.stop());stream=null;$('camera').srcObject=null;}
function signedIn(){$('door-login').hidden=true;$('door').hidden=false;$('notice').textContent='';}
function showError(error){$('result').className='bad';$('result').textContent='NOT CONFIRMED — '+error.message+' If a request timed out, look up the ticket before admitting anyone.';}
async function check(raw){
 if(busy)return;busy=true;stop();$('matches').replaceChildren();$('result').className='';$('result').textContent='Checking with server…';
 const token=raw.trim().replace(/^NR1:/,'');
 try{
  const test=$('test-mode').checked;
  const result=await api('check',{token,test});
  const labels={admitted:test?'PRACTICE ACCEPTED — NO ADMISSION':'VALID — ADMIT ONE',used:'ALREADY CHECKED IN — DO NOT ADMIT',invalid:'INVALID TICKET — DO NOT ADMIT','wrong-mode':'WRONG TICKET MODE — DO NOT ADMIT'};
  $('result').className=result.status==='admitted'?(test?'practice':'good'):'bad';
  $('result').textContent=[labels[result.status],result.name,result.ordinal?'Ticket '+result.ordinal:'',result.checkedAt?'Checked in '+new Date(result.checkedAt).toLocaleString():null].filter(Boolean).join(' · ');
 }catch(error){showError(error);}finally{busy=false;}
}
const canvas=document.createElement('canvas'),context=canvas.getContext('2d',{willReadFrequently:true});
function frame(){
 if(!scanning)return;
 const video=$('camera');
 if(video.readyState>=2&&video.videoWidth){
  canvas.width=Math.min(800,video.videoWidth);canvas.height=Math.round(video.videoHeight*canvas.width/video.videoWidth);
  context.drawImage(video,0,0,canvas.width,canvas.height);
  const pixels=context.getImageData(0,0,canvas.width,canvas.height);
  const code=jsQR(pixels.data,canvas.width,canvas.height,{inversionAttempts:'dontInvert'});
  if(code){void check(code.data);return;}
 }
 timer=setTimeout(frame,180);
}
$('start').onclick=async()=>{
 if(busy)return;stop();$('result').textContent='';$('result').className='';
 try{if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera unavailable. Open this page in Safari or Chrome over HTTPS, or use guest lookup.');stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});$('camera').srcObject=stream;await $('camera').play();scanning=true;frame();}
 catch(error){stop();showError(error);}
};
$('stop').onclick=stop;
$('reveal').onchange=()=>{$('door-password').type=$('reveal').checked?'text':'password';};
$('door-login').onsubmit=async event=>{event.preventDefault();try{await api('login',{password:$('door-password').value});$('door-password').value='';signedIn();}catch(error){$('notice').textContent=error.message;}};
$('logout').onclick=async()=>{stop();try{await api('logout',{});$('door').hidden=true;$('door-login').hidden=false;$('matches').replaceChildren();$('result').textContent='';}catch(error){showError(error);}};
$('manual').onsubmit=event=>{event.preventDefault();void check($('token').value);};
$('test-mode').onchange=()=>{stop();$('matches').replaceChildren();$('result').textContent='';$('result').className='';$('mode').textContent=$('test-mode').checked?'SANDBOX PRACTICE — NO REAL ADMISSION':'LIVE ADMISSION';};
$('lookup').onsubmit=async event=>{
 event.preventDefault();stop();$('matches').replaceChildren();
 try{const result=await api('search',{query:$('query').value,test:$('test-mode').checked});
  if(!result.tickets.length)$('matches').textContent='No tickets found in this mode.';
  for(const ticket of result.tickets){const row=document.createElement('article'),label=document.createElement('p'),button=document.createElement('button');label.textContent=`${ticket.buyer_name} · ${ticket.email} · Ticket ${ticket.ordinal}${ticket.checked_at?' · Used '+new Date(ticket.checked_at).toLocaleString():''}`;button.textContent='Check in ticket '+ticket.ordinal;button.disabled=Boolean(ticket.checked_at);button.onclick=()=>void check(ticket.token);row.append(label,button);$('matches').append(row);}
 }catch(error){showError(error);}
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
window.addEventListener('pagehide',stop);
api('session').then(signedIn).catch(()=>{});
