import { formatEventDate } from './event-date.js';
import { availability } from './availability.js';
const passwordInput=document.querySelector('#password'),showPassword=document.querySelector('#show-password');
const status=document.querySelector('#status'),form=document.querySelector('#settings'),saveStatus=document.querySelector('#save-status');
showPassword.addEventListener('change',()=>{passwordInput.type=showPassword.checked?'text':'password';});
async function api(path,data){
 const response=await fetch(path,{cache:'no-store',...(data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});
 const result=await response.json();if(!response.ok)throw Object.assign(Error(result.error),{status:response.status});return result;
}
// Per-field TBD: a checked TBD box greys out (and un-requires) its input but keeps the saved value.
const tbdInputs={date:['eventDate'],time:['eventTime','eventEnd'],venue:['venue'],age:['age'],price:['price']};
const tbdBox=field=>form.elements.namedItem(field+'Tbd');
function syncTbd(){
 for(const [field,inputs] of Object.entries(tbdInputs))for(const name of inputs)form.elements.namedItem(name).disabled=tbdBox(field).checked;
 document.querySelector('#price-tbd-note').hidden=!tbdBox('price').checked;
 form.elements.namedItem('allTbd').checked=Object.keys(tbdInputs).every(field=>tbdBox(field).checked);
}
// The admin preview shows what the website shows for the date and time.
function settings_preview(event){return event.date||'TBD';}
function showEvent(data){
 for(const key of ['name','venue','age','price','capacity','sales']){
  const input=form.elements.namedItem(key);const value=data.event[key];
  if(key==='sales')input.checked=value;else input.value=key==='price'?(value/100).toFixed(2):value;
 }
 for(const field of Object.keys(tbdInputs))tbdBox(field).checked=data.event[field+'Tbd']===true;
 form.elements.namedItem('testMode').checked=data.event.testMode===true;
 syncTbd();
 document.querySelector('#test-mode-banner').hidden=data.event.testMode!==true;
 form.elements.namedItem('eventDate').value=data.event.eventDate||'';
 form.elements.namedItem('eventTime').value=data.event.eventTime||'';
 form.elements.namedItem('eventEnd').value=data.event.eventEnd||'';
 document.querySelector('#date-preview').textContent='Currently saved: '+settings_preview(data.event);
 const stock=data.inventory,view=availability({...data.event,...stock,ready:data.ready});
 document.querySelector('#public-status').textContent=`Public ticket section: ${view.label}. ${!data.event.sales?'Select “Tickets available for purchase” and save to open sales.':view.message}`;
 document.querySelector('#payment-status').textContent=data.ready?'Stripe variables are present. Use Check Stripe connection to verify authentication.':'Payments need STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET in Railway.';
 const issue=data.checkoutIssue;document.querySelector('#checkout-issue').hidden=!issue;
 if(issue){document.querySelector('#checkout-error-message').textContent=issue.message;document.querySelector('#checkout-error-action').textContent=issue.action;document.querySelector('#checkout-error-reference').textContent=[issue.type,issue.httpStatus?'HTTP '+issue.httpStatus:null,issue.code,issue.parameter,issue.requestId,issue.at].filter(Boolean).join(' | ');}
 document.querySelector('#inventory-status').textContent=`${stock.sold} sold / ${stock.capacity} limit · ${stock.held} held in checkout · ${stock.remaining} available`;
 document.querySelector('#storage-status').textContent=data.storage?.railway&&!data.storage.persistent?'Deployment storage needs setup: attach a Railway volume at /data and set DATA_DIR=/data. Without persistent storage, saved settings and orders can be lost on redeploy.':'';
 document.querySelector('#email-status').textContent=data.emailReady?'Resend configured. Check delivery in Resend.':'Emails are queued until RESEND_API_KEY and RESEND_FROM are configured.';
}
async function load(){
 try{
  const data=await api('/api/admin');document.querySelector('#login').hidden=true;document.querySelector('#dashboard').hidden=false;showEvent(data);
  const tbody=document.querySelector('#orders');tbody.replaceChildren();
  document.querySelector('#order-summary').textContent=data.orders.length?`Showing ${data.orders.length} most recent orders. Check refunds in Stripe before admission.`:'No paid orders yet.';
  for(const order of data.orders){const row=document.createElement('tr');for(const value of [order.buyer_name||'Name missing — match email',order.email,order.quantity,`$${(order.total/100).toFixed(2)}`,order.test_free?'TEST (free)':order.livemode===1?'Live':order.livemode===0?'Sandbox':'Legacy — verify',`${order.email_status}${order.email_error?' — '+order.email_error:''}`]){const cell=document.createElement('td');cell.textContent=value;row.append(cell);}tbody.append(row);}
 }catch(error){
  if(error.status===401){document.querySelector('#login').hidden=false;document.querySelector('#dashboard').hidden=true;}else status.textContent=error.message;
 }
}
function handle(selector,action){
 document.querySelector(selector).addEventListener('submit',async e=>{
  e.preventDefault();const button=e.target.querySelector('button[type="submit"],button:not([type])');button.disabled=true;
  const feedback=selector==='#settings'?(saveStatus||status):status;feedback.textContent=selector==='#settings'?'Saving changes…':'Signing in…';
  try{await action();}catch(error){feedback.textContent=error.message;}finally{button.disabled=false;feedback.scrollIntoView({block:'nearest'});}
 });
}
handle('#login',async()=>{await api('/api/login',{password:passwordInput.value});passwordInput.value='';passwordInput.type='password';showPassword.checked=false;status.textContent='Signed in.';await load();});
handle('#settings',async()=>{
 const data=Object.fromEntries(new FormData(form));data.testMode=form.elements.namedItem('testMode').checked;
 const tbd={};for(const field of Object.keys(tbdInputs)){tbd[field]=tbdBox(field).checked;data[field+'Tbd']=tbd[field];}
 for(const [field,inputs] of Object.entries(tbdInputs))if(tbd[field])for(const name of inputs)delete data[name];
 data.price=tbd.price?undefined:Math.round(Number(data.price)*100);data.capacity=Number(data.capacity);data.sales=form.elements.namedItem('sales').checked;
 await api('/api/admin/settings',data);
 const published=await api('/api/event');
 // Compare what was sent with what the website now shows. TBD fields are not compared; the flags are.
 const checks={name:data.name,capacity:data.capacity,sales:data.sales};
 if(!tbd.venue)checks.venue=data.venue;if(!tbd.age)checks.age=data.age;if(!tbd.price)checks.price=data.price;
 if(!tbd.date)checks.eventDate=data.eventDate;if(!tbd.time){checks.eventTime=data.eventTime;checks.eventEnd=data.eventEnd||'';}
 for(const field of Object.keys(tbdInputs))checks[field+'Tbd']=tbd[field];
 if(Object.entries(checks).some(([key,value])=>published[key]!==(typeof value==='string'?value.trim():value)))throw Error('The public settings did not match your save. Refresh and try again; check that Railway is running one service replica with persistent storage.');
 const view=availability(published);(saveStatus||status).textContent=`Saved and verified on the website. ${view.canBuy?'Tickets are available to buy.':`Ticket status: ${view.label}.`}`;
 try{localStorage.setItem('event-updated',String(Date.now()));}catch{}
 if(typeof BroadcastChannel!=='undefined'){const channel=new BroadcastChannel('event-updates');channel.postMessage('saved');channel.close();}
 await load();
});
form.addEventListener('change',e=>{
 if(e.target===form.elements.namedItem('allTbd'))for(const field of Object.keys(tbdInputs))tbdBox(field).checked=e.target.checked;
 syncTbd();
});
form.addEventListener('input',()=>{(saveStatus||status).textContent='You have unsaved changes.';});
document.querySelector('#logout').addEventListener('click',async()=>{try{await api('/api/admin/logout',{});status.textContent='Signed out.';await load();}catch(error){status.textContent=error.message;}});
load();

for(const id of ['event-date-picker','event-time-picker'])document.querySelector('#'+id).addEventListener('input',()=>{try{document.querySelector('#date-preview').textContent='Website will show: '+formatEventDate(form.elements.namedItem('eventDate').value,form.elements.namedItem('eventTime').value);}catch{document.querySelector('#date-preview').textContent='Choose a date and time. Times are in Nashville / Central Time.';}});

document.querySelector('#stripe-check').addEventListener('click',async()=>{
 const button=document.querySelector('#stripe-check'),feedback=document.querySelector('#stripe-check-status');
 button.disabled=true;feedback.textContent='Checking the running server connection to Stripe. No payment is created.';
 try{const result=await api('/api/admin/stripe-check',{});feedback.textContent=result.ok?result.message:result.message||[result.issue.message,result.issue.httpStatus?'HTTP '+result.issue.httpStatus:'',result.issue.code||'',result.issue.requestId||''].filter(Boolean).join(' | ');if(result.issue){const issue=result.issue;document.querySelector('#checkout-issue').hidden=false;document.querySelector('#checkout-error-message').textContent=issue.message;document.querySelector('#checkout-error-action').textContent=issue.action;document.querySelector('#checkout-error-reference').textContent=[issue.type,issue.httpStatus,issue.code,issue.requestId,issue.at].filter(Boolean).join(' | ');}}
 catch(error){feedback.textContent=error.message;}finally{button.disabled=false;}
});
