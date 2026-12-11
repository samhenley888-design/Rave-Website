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
const {server,fulfill}=await import('../server.js');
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
