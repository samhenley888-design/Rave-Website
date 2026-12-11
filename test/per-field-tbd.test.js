import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tbdFlags, whenText } from '../public/event-date.js';
process.env.NODE_ENV='test';
process.env.DATA_DIR=mkdtempSync(resolve('./data-test-perfield-'));
process.env.ADMIN_PASSWORD='per-field-test-password-long';
process.env.APP_URL='http://localhost:3000';
process.env.STRIPE_SECRET_KEY='sk_test_placeholder';
process.env.STRIPE_WEBHOOK_SECRET='whsec_testing';
const {server,stripe}=await import('../server.js');
let stripeCalls=0,lastPayload=null;
stripe.checkout.sessions.create=async payload=>{stripeCalls++;lastPayload=payload;return {id:'cs_test_'+stripeCalls,url:'https://checkout.stripe.com/x'};};
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}`,origin='http://localhost:3000';
const db=new DatabaseSync(resolve(process.env.DATA_DIR,'rave.db'));
after(()=>{server.close();db.close();});
const login=await fetch(base+'/api/login',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({password:process.env.ADMIN_PASSWORD})});
const cookie=login.headers.get('set-cookie').split(';')[0];
const post=(path,data,admin=false)=>fetch(base+path,{method:'POST',headers:{origin,'Content-Type':'application/json',...(admin?{cookie}:{})},body:JSON.stringify(data)});
const get=(path,admin=false)=>fetch(base+path,{headers:admin?{cookie}:{}});
const full={name:'Test Rave',eventDate:'2027-02-14',eventTime:'20:00',eventEnd:'',venue:'The Venue, 1 Main St',age:'18+',price:2500,capacity:50,sales:false};
const save=data=>post('/api/admin/settings',{...full,...data},true);
const event=async()=>(await get('/api/event')).json();
const raw=()=>JSON.parse(db.prepare('SELECT value FROM settings WHERE id=1').get().value);
const buyer=(extra={})=>({quantity:1,name:'Test Buyer',email:'buyer@example.com',rules:true,price:2500,...extra});

test('flag migration: the old all-TBD flag turns every field TBD; newer flags win; nothing saved means none',()=>{
 assert.deepEqual(tbdFlags({}),{dateTbd:false,timeTbd:false,venueTbd:false,ageTbd:false,priceTbd:false});
 assert.deepEqual(tbdFlags({detailsTbd:true}),{dateTbd:true,timeTbd:true,venueTbd:true,ageTbd:true,priceTbd:true});
 assert.equal(tbdFlags({detailsTbd:true,dateTbd:false}).dateTbd,false);
 assert.equal(whenText('','',false,false),'TBD');
});

test('settings saved earlier with the old all-TBD flag start with every field TBD',async()=>{
 db.prepare('UPDATE settings SET value=? WHERE id=1').run(JSON.stringify({name:'Old',date:'Sunday, February 14, 2027 at 8:00 PM Central Time',venue:'Old Venue',age:'18+',price:2500,sales:false,capacity:5,eventDate:'2027-02-14',eventTime:'20:00',detailsTbd:true}));
 const e=await event();
 for(const key of ['dateTbd','timeTbd','venueTbd','ageTbd','priceTbd','detailsTbd','priceTbd'])assert.equal(e[key],true,key);
 assert.equal(e.date,'TBD');assert.equal(e.venue,'TBD');assert.equal(e.price,null);
 const admin=await (await get('/api/admin',true)).json();
 assert.equal(admin.event.dateTbd,true);assert.equal(admin.event.venue,'Old Venue');
 // Announce only the date; the rest stay TBD and saved values are kept.
 assert.equal((await save({dateTbd:false,timeTbd:true,venueTbd:true,ageTbd:true,priceTbd:true})).status,200);
 const announced=await event();
 assert.equal(announced.date,'Sunday, February 14, 2027 at TBD');assert.equal(announced.venue,'TBD');assert.equal(announced.detailsTbd,false);
 assert.equal(raw().venue,'Old Venue');assert.equal(raw().price,2500);
});

test('the date can be announced while time, location and price stay TBD',async()=>{
 assert.equal((await save({dateTbd:false,timeTbd:true,venueTbd:true,ageTbd:true,priceTbd:true,eventTime:'',venue:'',price:null})).status,200);
 let e=await event();
 assert.equal(e.date,'Sunday, February 14, 2027 at TBD');assert.equal(e.venue,'TBD');assert.equal(e.age,'TBD');assert.equal(e.price,null);
 assert.equal(e.dateTbd,false);assert.equal(e.timeTbd,true);assert.equal(e.venueTbd,true);assert.equal(e.priceTbd,true);
 assert.doesNotMatch(JSON.stringify(e),/Invalid Date|undefined/);
 // Time announced with doors and end, date TBD.
 assert.equal((await save({dateTbd:true,timeTbd:false,venueTbd:true,ageTbd:true,priceTbd:true,eventEnd:'02:00'})).status,200);
 e=await event();
 assert.equal(e.date,'TBD at Doors 8:00 PM – End 2:00 AM Central Time');
 // Everything announced again restores the saved values.
 assert.equal((await save({dateTbd:false,timeTbd:false,venueTbd:false,ageTbd:false,priceTbd:false,eventEnd:''})).status,200);
 e=await event();
 assert.equal(e.date,'Sunday, February 14, 2027 at 8:00 PM Central Time');assert.equal(e.venue,'The Venue, 1 Main St');assert.equal(e.price,2500);assert.equal(e.age,'18+');
});

test('fields that are not TBD are still required',async()=>{
 assert.equal((await save({venueTbd:false,venue:''})).status,400);
 assert.equal((await save({dateTbd:false,eventDate:''})).status,400);
 assert.equal((await save({timeTbd:false,eventTime:''})).status,400);
 assert.equal((await save({priceTbd:false,price:null})).status,400);
 assert.equal((await save({timeTbd:false,eventEnd:'25:00'})).status,400);
 assert.equal((await save({dateTbd:'yes'})).status,400);
});

test('paid checkout is blocked only when the price is TBD; a TBD date, time or location does not block it',async()=>{
 await save({dateTbd:true,timeTbd:true,venueTbd:true,ageTbd:true,priceTbd:false,sales:true});
 stripeCalls=0;
 let response=await post('/api/checkout',buyer());
 assert.equal(response.status,200);assert.equal(stripeCalls,1);
 assert.equal(lastPayload.line_items[0].price_data.unit_amount,2500);
 assert.match(lastPayload.line_items[0].price_data.product_data.description,/^TBD \| TBD\./);
 await save({dateTbd:false,timeTbd:true,venueTbd:true,priceTbd:true,sales:true});
 response=await post('/api/checkout',buyer());
 assert.equal(response.status,409);assert.match((await response.json()).error,/price is TBD/);assert.equal(stripeCalls,1);
 // Test mode: free purchases still work while the price is TBD.
 await save({priceTbd:true,sales:true,testMode:true});
 response=await post('/api/checkout',buyer({price:null}));
 assert.equal(response.status,200);assert.equal((await response.json()).test,true);
 await save({priceTbd:false,sales:false,testMode:false,dateTbd:false,timeTbd:false,venueTbd:false,ageTbd:false});
});

test('the old all-or-nothing detailsTbd request still marks every field TBD',async()=>{
 assert.equal((await post('/api/admin/settings',{name:'Test Rave',capacity:50,sales:false,detailsTbd:true},true)).status,200);
 const e=await event();
 assert.equal(e.detailsTbd,true);assert.equal(e.priceTbd,true);assert.equal(e.date,'TBD');
 assert.equal((await post('/api/admin/settings',{...full,detailsTbd:false},true)).status,200);
 assert.equal((await event()).priceTbd,false);
});

test('a TBD venue or age never exposes the saved venue, address or age outside admin',async()=>{
 const secretVenue='Secret Warehouse 42 Hidden Road',secretAge='SecretAge 21+';
 assert.equal((await save({venue:secretVenue,age:secretAge,venueTbd:false,ageTbd:false})).status,200);
 assert.equal((await save({venueTbd:true,ageTbd:true,dateTbd:false,timeTbd:false,priceTbd:false})).status,200);
 const response=await get('/api/event');
 const text=await response.text();
 assert.equal(response.status,200);
 assert.ok(!text.includes(secretVenue),'saved venue must not appear in /api/event');
 assert.ok(!text.includes('Hidden Road'));
 assert.ok(!text.includes(secretAge),'saved age must not appear in /api/event');
 const e=JSON.parse(text);
 assert.equal(e.venue,'TBD');assert.equal(e.age,'TBD');
 // Admin still sees the saved values.
 const admin=JSON.stringify(await (await get('/api/admin',true)).json());
 assert.ok(admin.includes(secretVenue));assert.ok(admin.includes(secretAge));
 // Guest list data (admin only) uses the public view too.
 assert.ok(!JSON.stringify(await (await get('/api/admin/guest-list',true)).json()).includes(secretVenue));
 // Free test order confirmation data and its queued email.
 await save({venue:secretVenue,age:secretAge,venueTbd:true,ageTbd:true,testMode:true,sales:true});
 const bought=await post('/api/checkout',buyer({price:null}));
 assert.equal(bought.status,200);
 const id=new URL((await bought.json()).url).searchParams.get('session_id');
 const ticket=await (await get('/api/ticket?session_id='+id)).text();
 assert.ok(!ticket.includes(secretVenue));assert.ok(!ticket.includes(secretAge));
 const queued=db.prepare('SELECT payload FROM email_queue WHERE order_id=?').get(id).payload;
 assert.ok(!queued.includes(secretVenue));assert.ok(!queued.includes(secretAge));
 await save({venue:secretVenue,age:secretAge,venueTbd:false,ageTbd:false,testMode:false,sales:false});
 assert.equal((await event()).venue,secretVenue);
});
