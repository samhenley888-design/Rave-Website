import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { renderTicketEmail } from '../ticket-email.js';
import { renderTicketImage } from '../ticket-image.js';
import { eventText } from '../public/event-date.js';
process.env.NODE_ENV='test';
process.env.DATA_DIR=mkdtempSync(resolve('./data-test-tbd-'));
process.env.ADMIN_PASSWORD='tbd-test-password-long-enough';
process.env.APP_URL='http://localhost:3000';
process.env.STRIPE_SECRET_KEY='sk_test_placeholder';
process.env.STRIPE_WEBHOOK_SECRET='whsec_testing';
const {server,stripe}=await import('../server.js');
let stripeCalls=0;
stripe.checkout.sessions.create=async()=>{stripeCalls++;throw Error('Stripe must not be used in this test');};
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}`;
const origin='http://localhost:3000';
const db=new DatabaseSync(resolve(process.env.DATA_DIR,'rave.db'));
after(()=>{server.close();db.close();});
const login=await fetch(base+'/api/login',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({password:process.env.ADMIN_PASSWORD})});
const cookie=login.headers.get('set-cookie').split(';')[0];
const post=(path,data,admin=false)=>fetch(base+path,{method:'POST',headers:{origin,'Content-Type':'application/json',...(admin?{cookie}:{})},body:JSON.stringify(data)});
const get=(path,admin=false)=>fetch(base+path,{headers:admin?{cookie}:{}});
const save=data=>post('/api/admin/settings',{name:'Test Rave',price:2500,capacity:10,sales:false,...data},true);
const buyer=(extra={})=>({quantity:2,name:'Test Buyer',email:'buyer@example.com',rules:true,price:2500,...extra});

test('existing saved settings without the new flags keep working and default to off',async()=>{
 db.prepare('UPDATE settings SET value=? WHERE id=1').run(JSON.stringify({name:'Old Event',date:'Saturday, June 6, 2026 at 9:00 PM Central Time',venue:'Old Venue',age:'21+',price:3000,sales:false,capacity:5,eventDate:'2026-06-06',eventTime:'21:00'}));
 const event=await (await get('/api/event')).json();
 assert.equal(event.detailsTbd,false);assert.equal(event.testMode,false);assert.equal(event.venue,'Old Venue');assert.equal(event.price,3000);
 db.prepare('UPDATE settings SET value=? WHERE id=1').run(JSON.stringify({name:'Blank Event',date:'',venue:'  ',price:3000,sales:false,capacity:0}));
 const blank=await (await get('/api/event')).json();
 assert.equal(blank.date,'TBD');assert.equal(blank.venue,'TBD');assert.equal(blank.age,'TBD');
});

test('event details TBD: settings, prices, limits and sales save without date, time, venue or age',async()=>{
 // Without TBD the details are still required.
 let response=await save({date:'',venue:'',age:'',detailsTbd:false,eventDate:'',eventTime:''});
 assert.equal(response.status,400);
 response=await save({detailsTbd:true,price:4000,capacity:25,sales:true});
 assert.equal(response.status,200);
 let event=await (await get('/api/event')).json();
 assert.equal(event.detailsTbd,true);assert.equal(event.date,'TBD');assert.equal(event.venue,'TBD');assert.equal(event.age,'TBD');
 assert.equal(event.price,null);assert.equal(event.priceTbd,true);assert.equal(event.capacity,25);assert.equal(event.sales,true);
 // The price is TBD while details are TBD: a submitted price is ignored and the saved one is kept. Limit updates and closing sales still work.
 response=await save({detailsTbd:true,price:3500,capacity:30,sales:false});
 assert.equal(response.status,200);
 event=await (await get('/api/event')).json();
 assert.equal(event.price,null);assert.equal((await (await get('/api/admin',true)).json()).event.price,3000);assert.equal(event.capacity,30);assert.equal(event.sales,false);
 assert.equal((await post('/api/admin/settings',{name:'x',price:2500,capacity:1,sales:false,detailsTbd:'yes'},true)).status,400);
 // Placeholder text can no longer open sales unless TBD is on.
 db.prepare('UPDATE settings SET value=? WHERE id=1').run(JSON.stringify({name:'AFTERGLOW',date:'Date to be announced',venue:'Location to be announced',age:'Age policy to be announced',price:2500,sales:false,capacity:5}));
 assert.equal((await save({detailsTbd:false,date:'Date to be announced',venue:'Location to be announced',age:'Age policy to be announced',sales:true})).status,400);
 assert.equal((await save({detailsTbd:true,sales:true})).status,200);
});

test('TBD is shown in the admin view, guest list, and unlocks restoring prior details',async()=>{
 const set=await save({detailsTbd:false,date:'Sunday, February 14, 2027 at 8:00 PM Central Time',eventDate:'2027-02-14',eventTime:'20:00',venue:'The Venue',age:'18+'});
 assert.equal(set.status,200);
 await save({detailsTbd:true});
 const admin=await (await get('/api/admin',true)).json();
 assert.equal(admin.event.detailsTbd,true);assert.equal(admin.event.venue,'The Venue');assert.equal(admin.event.eventDate,'2027-02-14');
 const list=await (await get('/api/admin/guest-list',true)).json();
 assert.equal(list.event.date,'TBD');assert.equal(list.event.venue,'TBD');
 await save({detailsTbd:false,eventDate:'2027-02-14',eventTime:'20:00',date:'Sunday, February 14, 2027 at 8:00 PM Central Time',venue:'The Venue',age:'18+'});
 assert.equal((await (await get('/api/event')).json()).venue,'The Venue');
});

test('emails and ticket images show TBD cleanly for missing or TBD event details',()=>{
 assert.equal(eventText(undefined),'TBD');assert.equal(eventText('  '),'TBD');assert.equal(eventText(' Venue '),'Venue');
 const order={id:'o1',buyer_name:'Alex',email:'a@example.com',quantity:1,total:2500,tickets:[{ordinal:1,token:'a'.repeat(48)}]};
 for(const event of [{name:'E',date:'TBD',venue:'TBD',age:'TBD'},{name:'E',date:undefined,venue:null,age:''}]){
  const mail=renderTicketEmail(order,event,'https://nashvilleraves.com/success?session_id=x');
  assert.match(mail.text,/When: TBD\nWhere: TBD\nAge policy: TBD/);
  assert.doesNotMatch(mail.html+mail.text,/undefined|null|Invalid Date/);
  assert.ok(renderTicketImage(order,event,order.tickets[0]).length>1000);
 }
});

test('free test mode is off by default and the public cannot get free tickets when off',async()=>{
 await save({detailsTbd:true,sales:true,capacity:10});
 const event=await (await get('/api/event')).json();
 assert.equal(event.testMode,false);
 const response=await post('/api/checkout',buyer({testMode:true,free:true,test:true,price:0}));
 assert.notEqual(response.status,200);
 assert.equal(stripeCalls,0,'price mismatch must be rejected before Stripe');
 const response2=await post('/api/checkout',buyer());
 assert.equal(response2.status,409);assert.match((await response2.json()).error,/price is TBD/);
 assert.equal(stripeCalls,0,'paid checkout is blocked while the price is TBD');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,0);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM orders WHERE test_free=1").get().n,0);
 db.exec('DELETE FROM reservations'); // holds from the stubbed Stripe failures
});

test('free test mode creates a TEST order without Stripe, honors limits, and queues the email',async()=>{
 await save({detailsTbd:true,sales:true,capacity:3,testMode:true});
 stripeCalls=0;
 assert.equal((await post('/api/checkout',buyer({name:'A'}))).status,400);
 assert.equal((await post('/api/checkout',buyer({email:'nope'}))).status,400);
 const response=await post('/api/checkout',buyer());
 assert.equal(response.status,200);
 const {url,test:isTest}=await response.json();
 assert.equal(isTest,true);assert.equal(stripeCalls,0);
 const id=new URL(url).searchParams.get('session_id');
 assert.match(id,/^free_test_[a-f0-9]{48}$/);
 const order=db.prepare('SELECT * FROM orders WHERE id=?').get(id);
 assert.equal(order.total,0);assert.equal(order.test_free,1);assert.equal(order.livemode,0);assert.equal(order.buyer_name,'Test Buyer');assert.equal(order.email,'buyer@example.com');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM admissions WHERE order_id=?').get(id).n,2);
 const queued=JSON.parse(db.prepare('SELECT payload FROM email_queue WHERE order_id=?').get(id).payload);
 assert.deepEqual(queued.to,['buyer@example.com']);assert.match(queued.subject,/^\[TEST\] /);
 assert.match(queued.text,/TEST ORDER — NO PAYMENT TAKEN/);assert.match(queued.text,/When: TBD/);assert.equal(queued.attachments.length,3);
 // Confirmation page data comes from the normal /api/ticket endpoint.
 const ticket=await (await get('/api/ticket?session_id='+id)).json();
 assert.equal(ticket.test_free,1);assert.equal(ticket.tickets.length,2);assert.ok(ticket.tickets[0].qr.includes('<svg'));assert.equal(ticket.event.date,'TBD');
 assert.equal((await get('/api/ticket?session_id=free_test_'+'0'.repeat(48))).status,404);
 // Limit of 3: one more fits, then it is sold out.
 const tooMany=await post('/api/checkout',buyer({quantity:2}));
 assert.equal(tooMany.status,409);
 assert.equal((await post('/api/checkout',buyer({quantity:1}))).status,200);
 const soldOut=await post('/api/checkout',buyer({quantity:1}));
 assert.equal(soldOut.status,409);
 // Orders are clearly marked in the admin list and sandbox guest list, not the live one.
 const admin=await (await get('/api/admin',true)).json();
 assert.equal(admin.event.testMode,true);assert.equal(admin.orders.filter(o=>o.test_free===1).length,2);assert.equal(admin.inventory.sold,3);
 const testList=await (await get('/api/admin/guest-list?mode=test',true)).json();
 assert.equal(testList.orders.length,2);assert.ok(testList.orders.every(o=>o.test_free===1));
 assert.equal((await (await get('/api/admin/guest-list',true)).json()).orders.length,0);
});

test('turning test mode off stops free tickets and releases test orders from the real limit',async()=>{
 assert.equal((await save({detailsTbd:true,sales:true,capacity:3,testMode:false})).status,200);
 const event=await (await get('/api/event')).json();
 assert.equal(event.testMode,false);assert.equal(event.sold,0);assert.equal(event.remaining,3);
 stripeCalls=0;
 const before=db.prepare('SELECT COUNT(*) n FROM orders').get().n;
 const response=await post('/api/checkout',buyer());
 assert.equal(response.status,409);assert.equal(stripeCalls,0);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,before);
 // With TBD off, checkout reaches Stripe again.
 await save({detailsTbd:false,eventDate:'2027-02-14',eventTime:'20:00',date:'Sunday, February 14, 2027 at 8:00 PM Central Time',venue:'The Venue',age:'18+',sales:true,capacity:3});
 assert.notEqual((await post('/api/checkout',buyer())).status,200);assert.equal(stripeCalls,1);
 db.exec('DELETE FROM reservations');
 // Existing test confirmation links keep working.
 const id=db.prepare('SELECT id FROM orders WHERE test_free=1').get().id;
 assert.equal((await get('/api/ticket?session_id='+id)).status,200);
});

test('price is TBD publicly while details are TBD, saved price is restored, and empty prices are accepted',async()=>{
 const saved=(await (await get('/api/admin',true)).json()).event.price;
 await save({detailsTbd:false,eventDate:'2027-02-14',eventTime:'20:00',date:'x',venue:'The Venue',age:'18+',price:3000});
 await save({detailsTbd:true,price:9999});
 let event=await (await get('/api/event')).json();
 assert.equal(event.price,null);assert.equal(event.priceTbd,true);
 assert.equal((await (await get('/api/admin',true)).json()).event.price,3000);
 // Empty / invalid price while TBD still saves and keeps the stored price.
 for(const price of [undefined,null,'',0,-5,'abc'])assert.equal((await post('/api/admin/settings',{name:'Test Rave',price,capacity:3,sales:false,detailsTbd:true},true)).status,200);
 assert.equal((await (await get('/api/admin',true)).json()).event.price,3000);
 // Empty price is still rejected when TBD is off.
 assert.equal((await save({detailsTbd:false,eventDate:'2027-02-14',eventTime:'20:00',venue:'The Venue',age:'18+',price:null})).status,400);
 await save({detailsTbd:false,eventDate:'2027-02-14',eventTime:'20:00',venue:'The Venue',age:'18+',price:3000});
 event=await (await get('/api/event')).json();
 assert.equal(event.price,3000);assert.equal(event.priceTbd,false);
 void saved;
});

test('paid checkout is blocked while price is TBD, but free test purchases still work with TBD + test mode',async()=>{
 const {availability}=await import('../public/availability.js');
 await save({detailsTbd:true,sales:true,capacity:20,testMode:false});
 let view=availability({...(await (await get('/api/event')).json())});
 assert.equal(view.canBuy,false);assert.equal(view.label,'Price TBD');
 stripeCalls=0;
 for(const price of [2500,null,0,undefined]){const r=await post('/api/checkout',buyer({price}));assert.equal(r.status,409);}
 assert.equal(stripeCalls,0);
 await save({detailsTbd:true,sales:true,capacity:20,testMode:true});
 view=availability({...(await (await get('/api/event')).json())});
 assert.equal(view.canBuy,true);
 const before=db.prepare('SELECT COUNT(*) n FROM orders WHERE test_free=1').get().n;
 const response=await post('/api/checkout',buyer({price:null}));
 assert.equal(response.status,200);assert.equal(stripeCalls,0);
 const id=new URL((await response.json()).url).searchParams.get('session_id');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM orders WHERE test_free=1').get().n,before+1);
 const queued=JSON.parse(db.prepare('SELECT payload FROM email_queue WHERE order_id=?').get(id).payload);
 assert.match(queued.text,/Total: FREE \(test\)/);assert.doesNotMatch(queued.text+queued.html,/NaN|undefined/);
 const ticket=await (await get('/api/ticket?session_id='+id)).json();
 assert.equal(ticket.test_free,1);assert.equal(ticket.event.date,'TBD');
});

test('missing order totals render as TBD rather than $NaN in emails and ticket images',async()=>{
 const {moneyText}=await import('../public/event-date.js');
 assert.equal(moneyText(undefined),'TBD');assert.equal(moneyText(null),'TBD');assert.equal(moneyText(2500),'$25.00 USD');
 const event={name:'E',date:'TBD',venue:'TBD',age:'TBD'};
 for(const total of [undefined,null,NaN]){
  const order={id:'o2',buyer_name:'Alex',email:'a@example.com',quantity:1,total,tickets:[{ordinal:1,token:'b'.repeat(48)}]};
  const mail=renderTicketEmail(order,event,'https://nashvilleraves.com/');
  assert.match(mail.text,/Paid: TBD/);assert.doesNotMatch(mail.html+mail.text,/NaN|undefined/);
  assert.ok(renderTicketImage(order,event).length>1000);
 }
});
