document.querySelector('#print').addEventListener('click',()=>window.print());
async function load(){try{
 const id=new URLSearchParams(location.search).get('session_id');
 const response=await fetch(`/api/ticket?session_id=${encodeURIComponent(id||'')}`);
 const data=await response.json();if(!response.ok)throw Error(data.error);
 document.querySelector('#heading').textContent='YOUR TICKET.';
 document.querySelector('#message').textContent='Payment confirmed. Save this ticket and show your code at the door. Everyone on this order must enter together.';
 if(data.event)document.querySelector('#ticket-event').textContent=`${data.event.name}\n${data.event.date}\n${data.event.venue}\nAge policy: ${data.event.age}`;
 document.querySelector('#code-label').hidden=false;
 document.querySelector('#ticket').textContent=data.code;
 document.querySelector('#details').textContent=`ADMIT ${data.quantity} · $${(data.total/100).toFixed(2)} USD PAID`;
 document.querySelector('#print').hidden=false;
}catch(error){document.querySelector('#heading').textContent='Check your ticket status';document.querySelector('#message').textContent=error.message;}}
load();
