document.querySelector('#print').addEventListener('click',()=>window.print());
const moneyText=cents=>Number.isFinite(cents)?`$${(cents/100).toFixed(2)} USD PAID`:'PRICE TBD';
async function load(){try{
 const id=new URLSearchParams(location.search).get('session_id');
 const response=await fetch(`/api/ticket?session_id=${encodeURIComponent(id||'')}`);
 const data=await response.json();if(!response.ok)throw Error(data.error);
 document.querySelector('#heading').textContent='YOUR TICKET.';
 document.querySelector('#message').textContent=(data.test_free?'TEST ORDER: no payment was taken. ':'Payment confirmed. ')+'Be ready to show your ticket QR code at the door. Have one code ready per guest. Each code works once. Guests may arrive separately. Keep your codes private.';
 if(data.event)document.querySelector('#ticket-event').textContent=`${data.event.name}\n${data.event.date||'TBD'}\n${data.event.venue||'TBD'}\nAge policy: ${data.event.age||'TBD'}`;
 document.querySelector('#code-label').hidden=false;
 document.querySelector('#ticket').textContent=data.buyer_name||'Name missing ? contact the organizer';
 document.querySelector('#details').textContent=`${data.email} ? ADMIT ${data.quantity} · ${data.test_free?'FREE (test) — TEST ORDER, NO PAYMENT':moneyText(data.total)}`;
 const tickets=document.createElement('section');
 for(const ticket of data.tickets||[]){const heading=document.createElement('h2');heading.textContent=`Ticket ${ticket.ordinal} of ${data.quantity}${ticket.checked_at?' ? already checked in':''}`;const image=document.createElement('img');image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(ticket.qr);image.alt=`QR code for ticket ${ticket.ordinal}`;image.width=320;image.height=320;tickets.append(heading,image);}
 document.querySelector('#details').after(tickets);
 document.querySelector('#print').hidden=false;
}catch(error){document.querySelector('#heading').textContent='Check your ticket status';document.querySelector('#message').textContent=error.message;}}
load();
