import { availability } from './availability.js';
import { eventText } from './event-date.js';
const money=value=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(value/100);
let event,busy=false;
const message=document.querySelector('#checkout-message'),button=document.querySelector('#buy'),quantity=document.querySelector('#quantity'),note=document.querySelector('#sales-note');
const priceLabel=()=>event.testMode?(event.detailsTbd?'FREE (test)':'$0.00 (TEST)'):event.detailsTbd||!Number.isFinite(event.price)?'TBD':null;
function updateTotal(){document.querySelector('#total').textContent=priceLabel()??money(event.price*Number(quantity.value));}
function renderAvailability(){
 const view=availability(event);
 button.disabled=busy||!view.canBuy;button.textContent=view.label;note.textContent=view.message;
 for(const option of quantity.options)option.disabled=Number(option.value)>event.remaining;
 if(event.remaining>0&&Number(quantity.value)>event.remaining)quantity.value=String(Math.min(8,event.remaining));
 updateTotal();
}
let loadVersion=0;
async function load(){const version=++loadVersion;try{
 const response=await fetch('/api/event',{cache:'no-store'});if(!response.ok)throw Error('Could not load event details. Please refresh.');const updated=await response.json();if(version!==loadVersion)return;event=updated;
 document.querySelectorAll('[data-name]').forEach(el=>el.textContent=event.name);document.title=`${event.name} — Valentine?s edition`;
 for(const key of ['date','venue','age'])document.querySelector(`#event-${key}`).textContent=eventText(event[key]);
 document.querySelector('#price').textContent=priceLabel()??money(event.price);document.querySelector('#price-unit').textContent=event.detailsTbd&&!event.testMode?'PRICE TBD':event.testMode&&event.detailsTbd?'TEST / person':'USD / person';document.querySelector('#test-banner').hidden=!event.testMode;renderAvailability();
}catch(error){message.textContent=error.message;button.disabled=true;}}
quantity.addEventListener('change',()=>{if(event)updateTotal();});
document.querySelector('#checkout').addEventListener('submit',async e=>{
 e.preventDefault();if(busy)return;busy=true;button.disabled=true;message.textContent=event.testMode?'Creating your free test ticket…':'Opening secure checkout…';
 try{
  const response=await fetch('/api/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({quantity:Number(quantity.value),name:document.querySelector('#buyer-name').value.trim(),email:document.querySelector('#buyer-email').value.trim(),rules:document.querySelector('#rules-agree').checked,price:event.price})});
  const data=await response.json();if(!response.ok)throw Error(data.error);location.assign(data.url);
 }catch(error){message.textContent=error.message;busy=false;await load();}
});
if(new URLSearchParams(location.search).has('cancelled'))message.textContent='Checkout cancelled. Unpaid tickets may remain held until that checkout expires.';
load();setInterval(()=>{if(!busy&&!document.hidden)void load();},5000);

const shareButton=document.querySelector('#share-event');
shareButton.addEventListener('click',async()=>{const status=document.querySelector('#share-status');try{await navigator.clipboard.writeText(location.origin+'/');status.textContent='Link copied. Send it to your group.';}catch{status.textContent='Copy this link: '+location.origin+'/';}});

const refreshEvent=()=>{if(!busy)void load();};
window.addEventListener('focus',refreshEvent);
window.addEventListener('pageshow',refreshEvent);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshEvent();});
window.addEventListener('storage',e=>{if(e.key==='event-updated')refreshEvent();});
if(typeof BroadcastChannel!=='undefined'){const eventChannel=new BroadcastChannel('event-updates');eventChannel.addEventListener('message',refreshEvent);}
