const money=value=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(value/100);
let event,busy=false;
const message=document.querySelector('#checkout-message'),button=document.querySelector('#buy'),quantity=document.querySelector('#quantity'),note=document.querySelector('#sales-note');
function updateTotal(){document.querySelector('#total').textContent=money(event.price*Number(quantity.value));}
function renderAvailability(){
 const paused=event.inventoryStartsAt>Date.now();
 button.disabled=busy||!event.sales||!event.ready||event.remaining===0||paused;
 for(const option of quantity.options)option.disabled=Number(option.value)>event.remaining;
 if(event.remaining>0&&Number(quantity.value)>event.remaining)quantity.value=String(Math.min(8,event.remaining));
 if(event.soldOut){button.textContent='Sold out';note.textContent='This night is sold out. All tickets have been purchased.';}
 else if(paused){button.textContent='Sales temporarily paused';note.textContent='Ticket sales will resume shortly. Please check back.';}
 else if(!event.sales||!event.ready||event.capacity===0){button.textContent='Tickets coming soon';note.textContent='Ticket sales are currently closed. Check back soon.';}
 else if(event.remaining===0){button.textContent='All tickets currently held';note.textContent='The remaining tickets are in checkout. Check back shortly for released tickets.';}
 else{button.textContent='Get tickets ↗';note.textContent=`${event.remaining} ticket(s) available. `;}
 updateTotal();
}
async function load(){try{
 const response=await fetch('/api/event');if(!response.ok)throw Error('Could not load event details. Please refresh.');event=await response.json();
 document.querySelectorAll('[data-name]').forEach(el=>el.textContent=event.name);document.title=`${event.name} — Find your frequency`;
 for(const key of ['date','venue','age'])document.querySelector(`#event-${key}`).textContent=event[key];
 document.querySelector('#price').textContent=money(event.price);renderAvailability();
}catch(error){message.textContent=error.message;button.disabled=true;}}
quantity.addEventListener('change',()=>{if(event)updateTotal();});
document.querySelector('#checkout').addEventListener('submit',async e=>{
 e.preventDefault();if(busy)return;busy=true;button.disabled=true;message.textContent='Opening secure checkout…';
 try{
  const response=await fetch('/api/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({quantity:Number(quantity.value),name:document.querySelector('#buyer-name').value.trim(),email:document.querySelector('#buyer-email').value.trim(),rules:document.querySelector('#rules-agree').checked,price:event.price})});
  const data=await response.json();if(!response.ok)throw Error(data.error);location.assign(data.url);
 }catch(error){message.textContent=error.message;busy=false;await load();}
});
if(new URLSearchParams(location.search).has('cancelled'))message.textContent='Checkout cancelled. Unpaid tickets may remain held until that checkout expires.';
load();setInterval(()=>{if(!busy&&!document.hidden)void load();},15000);

const shareButton=document.querySelector('#share-event');
shareButton.addEventListener('click',async()=>{const status=document.querySelector('#share-status');try{await navigator.clipboard.writeText(location.origin+'/');status.textContent='Link copied. Send it to your group.';}catch{status.textContent='Copy this link: '+location.origin+'/';}});
