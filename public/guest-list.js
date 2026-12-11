const status=document.querySelector('#list-status'),printButton=document.querySelector('#print-list');
async function load(){printButton.disabled=true;try{
 const mode=new URLSearchParams(location.search).get('mode')==='test'?'test':'live';
 const response=await fetch('/api/admin/guest-list?mode='+mode);const data=await response.json();
 if(!response.ok)throw Error(response.status===401?'Sign in at /admin, then refresh this page.':data.error);
 document.querySelector('#list-title').textContent=`${data.event.name} — ${data.mode==='test'?'SANDBOX TEST LIST':'Guest list'}`;
 document.querySelector('#list-details').textContent=`${data.event.date||'TBD'} | ${data.event.venue||'TBD'} | Printed list generated ${new Date(data.generatedAt).toLocaleString()}`;
 status.textContent=`${data.orders.length} paid orders / ${data.orders.reduce((sum,o)=>sum+o.quantity,0)} guests. ${data.orders.some(o=>o.livemode===null)?'Legacy orders are included but their payment mode needs verification.':''}`;
 const tbody=document.querySelector('#guest-rows');tbody.replaceChildren();
 for(const order of data.orders){const row=document.createElement('tr');for(const value of ['□',order.buyer_name||'Name missing — match email',order.email,order.quantity,order.test_free?'FREE (test)':`$${(order.total/100).toFixed(2)}`,order.test_free?'TEST ORDER (free test ticket)':order.livemode===null?'Legacy: verify in Stripe':'']){const cell=document.createElement('td');cell.textContent=value;row.append(cell);}tbody.append(row);}
 printButton.disabled=false;
}catch(error){status.textContent=error.message;}}
printButton.addEventListener('click',()=>window.print());document.querySelector('#refresh-list').addEventListener('click',load);load();
