import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { availability } from '../public/availability.js';
process.env.NODE_ENV='test';
process.env.DATA_DIR=mkdtempSync(resolve('./data-test-'));
process.env.ADMIN_PASSWORD='test-password-long-enough';
process.env.SCAN_PASSWORD='separate-door-password-long';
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

test('door access is isolated, live scans admit once under concurrent requests, and lookup is protected',async()=>{
 assert.equal((await request('/scan')).status,200);
 assert.equal((await request('/jsqr.js')).status,200);
 assert.equal((await request('/api/scan/session')).status,401);
 assert.equal((await request('/api/scan/login',{password:process.env.ADMIN_PASSWORD})).status,401);
 assert.equal((await request('/api/scan/login',{password:process.env.SCAN_PASSWORD},false,'https://evil.example')).status,403);
 const login=await request('/api/scan/login',{password:process.env.SCAN_PASSWORD});
 const doorCookie=login.headers.get('set-cookie').split(';')[0];
 const door=(path,data)=>fetch(base+path,{method:data?'POST':'GET',headers:{cookie:doorCookie,origin:'http://localhost:3000','Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
 assert.equal((await door('/api/admin')).status,401);
 const db=new DatabaseSync(resolve(process.env.DATA_DIR,'rave.db'));
 // Keep this fixture outside payment/inventory tests.
 db.prepare('INSERT INTO orders (id,email,quantity,total,buyer_name,livemode) VALUES (?,?,?,?,?,?)').run('scanfixture','door@example.com',2,600,'Door Fixture',1);
 const {createAdmissions}=await import('../admissions.js');
 const tickets=createAdmissions(db).issue({id:'scanfixture',quantity:2});
 const results=await Promise.all([door('/api/scan/check',{token:tickets[0].token}),door('/api/scan/check',{token:tickets[0].token})]);
 const statuses=await Promise.all(results.map(async response=>(await response.json()).status));
 assert.deepEqual(statuses.sort(),['admitted','used']);
 assert.equal((await door('/api/scan/check')).status,404);
 const lookup=await (await door('/api/scan/search',{query:'Door Fixture'})).json();assert.equal(lookup.tickets.length,2);assert.ok(lookup.tickets[0].checked_at);assert.equal(lookup.tickets[1].checked_at,null);
 assert.equal((await door('/api/scan/search',{query:'%_\\'})).status,200);
 assert.equal((await door('/api/scan/logout',{})).status,200);
 assert.equal((await door('/api/scan/session')).status,401);
 db.prepare('DELETE FROM admissions WHERE order_id=?').run('scanfixture');db.prepare('DELETE FROM orders WHERE id=?').run('scanfixture');db.close();
});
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
test('public page, authentication, saved pricing, payment idempotency and printable guest list',async()=>{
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
 assert.equal((await request('/api/checkout',{quantity:1,rules:true,price:3500,name:'Jordan Guest',email:'buyer@example.com'})).status,503);
 assert.equal((await request('/api/webhook',{})).status,400);
 const paid={id:'cs_test_fixture',livemode:false,payment_status:'paid',metadata:{app:'afterglow',quantity:'2',buyer_name:'Alex Test'},amount_total:7000,customer_details:{email:'test@example.com'}};
 assert.equal(fulfill({...paid,payment_status:'unpaid'}),null);
 const ticket=fulfill(paid);assert.equal(fulfill(paid).buyer_name,ticket.buyer_name);assert.equal(ticket.buyer_name,'Alex Test');
 assert.equal((await (await request('/api/admin',undefined,true)).json()).orders.length,1);
 assert.equal((await request('/api/admin/checkin',{},true)).status,404);
 assert.equal((await request('/api/admin/guest-list')).status,401);
 const list=await (await request('/api/admin/guest-list?mode=test',undefined,true)).json();assert.equal(list.orders[0].buyer_name,'Alex Test');assert.equal(list.orders[0].quantity,2);
 assert.equal((await (await request('/api/admin/guest-list',undefined,true)).json()).orders.length,0);
 assert.equal((await request('/api/admin/logout',{},true)).status,200);
 assert.equal((await request('/api/admin',undefined,true)).status,401);
});
test('only one checkout can reserve the last ticket; paid webhook marks sold out',async(t)=>{
 const login=await request('/api/login',{password:process.env.ADMIN_PASSWORD});
 cookie=login.headers.get('set-cookie').split(';')[0];
 const event={...(await (await request('/api/event')).json()),capacity:3,sales:true,date:'June 12, 2027, 8 PM Central',venue:'Test venue',age:'18+'};
 assert.equal((await request('/api/admin/settings',event,true)).status,200);
 assert.equal((await request('/api/checkout',{quantity:1,rules:true,price:3500,email:'buyer@example.com'})).status,400);
 assert.equal((await request('/api/checkout',{quantity:1,rules:true,price:3500,name:'Jordan Guest',email:'invalid'})).status,400);
 let markStarted,finishCreate;
 const started=new Promise(r=>markStarted=r);
 const gate=new Promise(r=>finishCreate=r);
 let session;
 t.mock.method(stripe.checkout.sessions,'create',async payload=>{
  assert.equal(payload.customer_email,'buyer@example.com');assert.equal(payload.metadata.buyer_name,'Jordan Guest');
  session={id:'cs_test_lastticket',livemode:true,metadata:payload.metadata,status:'open',payment_status:'unpaid',amount_total:3500,customer_details:{email:'buyer@example.com'},url:'https://checkout.stripe.com/test'};
  markStarted();await gate;return session;
 });
 const first=request('/api/checkout',{quantity:1,rules:true,price:3500,name:'Jordan Guest',email:'buyer@example.com'});
 await started;
 const second=await request('/api/checkout',{quantity:1,rules:true,price:3500,name:'Jordan Guest',email:'buyer@example.com'});
 assert.equal(second.status,409);
 assert.equal((await request('/api/admin/settings',{...event,capacity:2},true)).status,400);
 finishCreate();assert.equal((await first).status,200);
 let stock=await (await request('/api/event')).json();assert.equal(stock.held,1);assert.equal(stock.sold,2);assert.equal(stock.remaining,0);assert.equal(stock.soldOut,false);
 const payload=JSON.stringify({type:'checkout.session.completed',data:{object:{...session,status:'complete',payment_status:'paid'}}});
 const signature=stripe.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
 for(let i=0;i<2;i++)assert.equal((await fetch(base+'/api/webhook',{method:'POST',headers:{'stripe-signature':signature},body:payload})).status,200);
 stock=await (await request('/api/event')).json();assert.equal(stock.sold,3);assert.equal(stock.held,0);assert.equal(stock.soldOut,true);
 assert.equal((await request('/api/checkout',{quantity:1,rules:true,price:3500,name:'Jordan Guest',email:'buyer@example.com'})).status,409);
 const admin=await (await request('/api/admin',undefined,true)).json();assert.equal(admin.orders.length,2);assert.equal(admin.orders.find(o=>o.id===session.id).email_status,'pending');
 t.mock.method(stripe.checkout.sessions,'retrieve',async id=>{assert.equal(id,session.id);return {...session,payment_status:'paid',status:'complete'};});
 assert.equal((await request('/success?session_id='+session.id)).status,200);
 const confirmation=await (await request('/api/ticket?session_id='+session.id)).json();
 assert.equal(confirmation.buyer_name,'Jordan Guest');
 const liveList=await (await request('/api/admin/guest-list',undefined,true)).json();assert.equal(liveList.orders.length,1);assert.equal(liveList.orders[0].buyer_name,'Jordan Guest');
 assert.equal(confirmation.event.date,event.date);
 assert.equal(confirmation.event.venue,event.venue);
 assert.equal((await (await request('/api/admin',undefined,true)).json()).orders.length,2);
 assert.equal((await request('/api/admin/settings',{...event,capacity:4},true)).status,200);
 assert.equal((await (await request('/api/event')).json()).remaining,1);
});
test('admin saves immediately update public event details, price, capacity and sales status',async()=>{
 const updated={name:'Valentine Rave',date:'February 14, 2027, 8 PM Central',venue:'Updated venue',age:'18+',price:4200,capacity:100,sales:false};
 const save=await request('/api/admin/settings',updated,true);assert.equal(save.status,200);
 assert.equal((await save.json()).event.price,4200);
 const response=await request('/api/event');assert.equal(response.headers.get('cache-control'),'no-store');
 const published=await response.json();for(const key of Object.keys(updated))assert.equal(published[key],updated[key]);
 assert.equal(availability(published).label,'Ticket sales closed');
 assert.equal((await request('/api/admin/settings',{...updated,sales:true},true)).status,200);
 const opened=await (await request('/api/event')).json();assert.equal(availability(opened).canBuy,true);assert.equal(opened.remaining,97);
 assert.equal((await request('/api/admin/settings',{...updated,sales:true,capacity:0},true)).status,400);
 assert.equal((await (await request('/api/event')).json()).capacity,100);
 assert.equal((await request('/availability.js')).status,200);
});
test('Stripe rejection is explained privately and does not consume inventory',async(t)=>{
 const before=await (await request('/api/event')).json();
 t.mock.method(stripe.checkout.sessions,'create',async()=>{throw Object.assign(Error('Invalid API Key: sk_live_private123'),{type:'StripeAuthenticationError',requestId:'req_failure'});});
 const response=await request('/api/checkout',{quantity:1,rules:true,price:before.price,name:'Jordan Guest',email:'buyer@example.com'});
 assert.equal(response.status,503);
 const publicError=await response.json();assert.ok(!JSON.stringify(publicError).includes('private123'));
 const after=await (await request('/api/event')).json();assert.equal(after.remaining,before.remaining);
 const admin=await (await request('/api/admin',undefined,true)).json();assert.match(admin.checkoutIssue.message,/Invalid API Key/);assert.equal(admin.checkoutIssue.requestId,'req_failure');
 assert.ok(!('checkoutIssue' in after));
 t.mock.method(stripe.checkout.sessions,'create',async()=>({id:'cs_test_recovered_checkout',url:'https://checkout.stripe.com/test'}));
 assert.equal((await request('/api/checkout',{quantity:1,rules:true,price:before.price,name:'Jordan Guest',email:'buyer@example.com'})).status,200);
 assert.equal((await (await request('/api/admin',undefined,true)).json()).checkoutIssue,null);
});
test('admin Stripe connection check is authenticated, read-only and preserves exact failure',async(t)=>{
 assert.equal((await request('/api/admin/stripe-check',{})).status,401);
 const before=await (await request('/api/event')).json();
 t.mock.method(stripe.checkout.sessions,'create',()=>assert.fail('Diagnostics must not create a checkout'));
 t.mock.method(stripe.checkout.sessions,'list',async()=>{throw Object.assign(Error('Expired API Key provided: sk_live_secret123'),{type:'StripeAuthenticationError',statusCode:401,code:'api_key_expired'});});
 const failed=await (await request('/api/admin/stripe-check',{},true)).json();
 assert.equal(failed.ok,false);assert.equal(failed.issue.httpStatus,401);assert.equal(failed.issue.code,'api_key_expired');assert.match(failed.issue.message,/Expired API Key/);assert.ok(!JSON.stringify(failed).includes('secret123'));
 t.mock.method(stripe.checkout.sessions,'list',async()=>({data:[{customer_email:'private@example.com'}]}));
 const passed=await (await request('/api/admin/stripe-check',{},true)).json();assert.equal(passed.ok,true);assert.ok(!JSON.stringify(passed).includes('private@example.com'));
 assert.equal((await (await request('/api/event')).json()).remaining,before.remaining);
});
test('printable list includes every paid order, sorts names, and flags legacy records',async()=>{
 const database=new DatabaseSync(resolve(process.env.DATA_DIR,'rave.db'));
 const insert=database.prepare('INSERT INTO orders (id,buyer_name,email,quantity,total,livemode) VALUES (?,?,?,?,?,?)');
 database.exec('BEGIN');
 for(let i=0;i<505;i++)insert.run(`print-fixture-${i}`,`Guest ${String(i).padStart(3,'0')}`,'guest@example.com',1,3500,1);
 insert.run('legacy-no-name','','legacy@example.com',1,3500,null);
 database.exec('COMMIT');database.close();
 const list=await (await request('/api/admin/guest-list',undefined,true)).json();
 assert.equal(list.orders.length,507);assert.equal(list.orders[0].buyer_name,'');
 assert.equal(list.orders[0].livemode,null);assert.equal(list.orders[1].buyer_name,'Guest 000');
 assert.ok(!list.orders.some(order=>order.livemode===0));
});
