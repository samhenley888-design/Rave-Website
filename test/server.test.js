import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
process.env.NODE_ENV='test';
process.env.DATA_DIR=mkdtempSync(resolve('./data-test-'));
process.env.ADMIN_PASSWORD='test-password-long-enough';
process.env.APP_URL='http://localhost:3000';
process.env.STRIPE_SECRET_KEY='sk_test_placeholder';
process.env.STRIPE_WEBHOOK_SECRET='whsec_testing';
const {server,fulfill,stripe}=await import('../server.js');
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}`;
let cookie;
async function request(path,data,authorized=false,origin='http://localhost:3000'){
 return fetch(base+path,{method:data===undefined?'GET':'POST',headers:{origin,'Content-Type':'application/json',...(authorized?{cookie}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});
}
after(()=>server.close());
test('custom-domain login works with an old APP_URL and rejects untrusted origins',async()=>{
 for(const domain of ['https://nashvilleraves.com','https://www.nashvilleraves.com']){
  const response=await request('/api/login',{password:process.env.ADMIN_PASSWORD},false,domain);
  assert.equal(response.status,200);
  assert.match(response.headers.get('set-cookie'),/; Secure/);
  const sessionCookie=response.headers.get('set-cookie').split(';')[0];
  const dashboard=await fetch(base+'/api/admin',{headers:{cookie:sessionCookie}});
  assert.equal(dashboard.status,200);
 }
 for(const origin of ['null','https://nashvilleraves.com.evil.example','http://nashvilleraves.com']){
  assert.equal((await request('/api/login',{password:process.env.ADMIN_PASSWORD},false,origin)).status,403);
 }
 const spoofed=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-Host':'nashvilleraves.com','X-Forwarded-Proto':'https'},body:JSON.stringify({password:process.env.ADMIN_PASSWORD})});
 assert.equal(spoofed.status,403);
});
test('public page, authentication, saved pricing, payment idempotency and check-in',async()=>{
 assert.equal((await request('/')).status,200);
 assert.equal((await request('/api/admin')).status,401);
 assert.equal((await request('/api/login',{password:'wrong'})).status,401);
 assert.equal((await request('/api/login',{password:process.env.ADMIN_PASSWORD},false,'https://evil.example')).status,403);
 const login=await request('/api/login',{password:process.env.ADMIN_PASSWORD});assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];
 const event=await (await request('/api/event')).json();
 assert.equal((await request('/api/admin/settings',{...event,price:-1},true)).status,400);
 assert.equal((await request('/api/admin/settings',{...event,sales:true},true)).status,400);
 assert.equal((await request('/api/admin/settings',{...event,price:3500},true)).status,200);
 assert.equal((await (await request('/api/event')).json()).price,3500);
 assert.equal((await request('/api/checkout',{quantity:1,rules:true,price:3500})).status,503);
 assert.equal((await request('/api/webhook',{})).status,400);
 const paid={id:'cs_test_fixture',payment_status:'paid',metadata:{app:'afterglow',quantity:'2'},amount_total:7000,customer_details:{email:'test@example.com'}};
 assert.equal(fulfill({...paid,payment_status:'unpaid'}),null);
 const ticket=fulfill(paid);assert.equal(fulfill(paid).code,ticket.code);
 assert.equal((await (await request('/api/admin',undefined,true)).json()).orders.length,1);
 assert.equal((await request('/api/admin/checkin',{code:ticket.code},true)).status,200);
 assert.equal((await request('/api/admin/checkin',{code:ticket.code},true)).status,409);
 assert.equal((await request('/api/admin/logout',{},true)).status,200);
 assert.equal((await request('/api/admin',undefined,true)).status,401);
});
test('only one checkout can reserve the last ticket; paid webhook marks sold out',async(t)=>{
 const login=await request('/api/login',{password:process.env.ADMIN_PASSWORD});
 cookie=login.headers.get('set-cookie').split(';')[0];
 const event={...(await (await request('/api/event')).json()),capacity:3,sales:true,date:'June 12, 2027, 8 PM Central',venue:'Test venue',age:'18+'};
 assert.equal((await request('/api/admin/settings',event,true)).status,200);
 let markStarted,finishCreate;
 const started=new Promise(r=>markStarted=r);
 const gate=new Promise(r=>finishCreate=r);
 let session;
 t.mock.method(stripe.checkout.sessions,'create',async payload=>{
  session={id:'cs_test_lastticket',metadata:payload.metadata,status:'open',payment_status:'unpaid',amount_total:3500,customer_details:{email:'buyer@example.com'},url:'https://checkout.stripe.com/test'};
  markStarted();await gate;return session;
 });
 const first=request('/api/checkout',{quantity:1,rules:true,price:3500});
 await started;
 const second=await request('/api/checkout',{quantity:1,rules:true,price:3500});
 assert.equal(second.status,409);
 assert.equal((await request('/api/admin/settings',{...event,capacity:2},true)).status,400);
 finishCreate();assert.equal((await first).status,200);
 let stock=await (await request('/api/event')).json();assert.equal(stock.held,1);assert.equal(stock.sold,2);assert.equal(stock.remaining,0);assert.equal(stock.soldOut,false);
 const payload=JSON.stringify({type:'checkout.session.completed',data:{object:{...session,status:'complete',payment_status:'paid'}}});
 const signature=stripe.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
 for(let i=0;i<2;i++)assert.equal((await fetch(base+'/api/webhook',{method:'POST',headers:{'stripe-signature':signature},body:payload})).status,200);
 stock=await (await request('/api/event')).json();assert.equal(stock.sold,3);assert.equal(stock.held,0);assert.equal(stock.soldOut,true);
 assert.equal((await request('/api/checkout',{quantity:1,rules:true,price:3500})).status,409);
 const admin=await (await request('/api/admin',undefined,true)).json();assert.equal(admin.orders.length,2);assert.equal(admin.orders.find(o=>o.id===session.id).email_status,'pending');
 t.mock.method(stripe.checkout.sessions,'retrieve',async id=>{assert.equal(id,session.id);return {...session,payment_status:'paid',status:'complete'};});
 assert.equal((await request('/success?session_id='+session.id)).status,200);
 const confirmation=await (await request('/api/ticket?session_id='+session.id)).json();
 assert.equal(confirmation.code,admin.orders.find(o=>o.id===session.id).code);
 assert.equal(confirmation.event.date,event.date);
 assert.equal(confirmation.event.venue,event.venue);
 assert.equal((await (await request('/api/admin',undefined,true)).json()).orders.length,2);
 assert.equal((await request('/api/admin/settings',{...event,capacity:4},true)).status,200);
 assert.equal((await (await request('/api/event')).json()).remaining,1);
});
