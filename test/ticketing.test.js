import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createTicketing} from '../ticketing.js';
function setup(stripe){
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE orders (id TEXT PRIMARY KEY,quantity INTEGER)');
 return {db,ticketing:createTicketing(db,()=>({capacity:2}),stripe)};
}
test('uncertain Stripe requests retain stock; only confirmed expiry releases it',async()=>{
 let calls=0,key;
 const {db,ticketing}=setup({checkout:{sessions:{
  create:async(payload,options)=>{calls++;if(!key)key=options.idempotencyKey;assert.equal(options.idempotencyKey,key);if(calls===1)throw Error('timeout');return {id:'cs_recovered',payment_status:'unpaid',status:'open'};},
  retrieve:async()=>({id:'cs_recovered',payment_status:'unpaid',status:'expired'})
 }}});
 const id=ticketing.reserve(2,{metadata:{}});
 await assert.rejects(ticketing.createSession(id));assert.equal(ticketing.inventory().remaining,0);
 db.prepare('UPDATE reservations SET created=?').run(Date.now()-120000);
 await ticketing.reconcile(()=>assert.fail('Not paid'));
 assert.equal(ticketing.inventory().held,2);
 await ticketing.reconcile(()=>assert.fail('Not paid'));
 assert.equal(ticketing.inventory().remaining,2);
 db.close();
});
test('confirmation email retry is durable, stable, and not duplicated after success',async()=>{
 process.env.APP_URL='https://nashvilleraves.com';
 process.env.RESEND_API_KEY='re_test';process.env.RESEND_FROM='Nashville Raves <tickets@nashvilleraves.com>';
 const {db,ticketing}=setup(null);
 const order={id:'cs_email',email:'buyer@example.com',buyer_name:'Alex Test',quantity:2,total:5000};
 ticketing.queueEmail(order,{name:'Test Rave',date:'Friday',venue:'Test venue',age:'18+'});
 ticketing.queueEmail(order,{name:'Changed name'});
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM email_queue').get().n,1);
 let calls=0,firstBody,firstKey;
 const mockSend=async(url,options)=>{
  assert.equal(url,'https://api.resend.com/emails');calls++;
  if(calls===1){firstBody=options.body;firstKey=options.headers['Idempotency-Key'];throw Error('network timeout');}
  assert.equal(options.body,firstBody);assert.equal(options.headers['Idempotency-Key'],firstKey);
  const payload=JSON.parse(options.body);assert.match(payload.text,/Alex Test/);assert.match(payload.text,/one QR ticket per guest/);assert.ok(!payload.text.includes("Confirmation code"));assert.match(payload.text,/Clear bags only/);assert.match(payload.subject,/Test Rave/);
  assert.match(payload.text,/https:\/\/nashvilleraves\.com\/success\?session_id=cs_email/);
  assert.match(payload.html,/href="https:\/\/nashvilleraves\.com\/success\?session_id=cs_email"/);
  assert.match(payload.html,/View confirmation &amp; tickets/);
  assert.match(payload.html,/ADMIT 2/);assert.match(payload.html,/cid:personalized-ticket/);
  assert.equal(payload.attachments[0].content_id,'personalized-ticket');const png=Buffer.from(payload.attachments[0].content,'base64');assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(png.readUInt32BE(16),800);
  assert.match(payload.html,/\$50\.00 USD/);
  assert.match(payload.html,/Test venue/);
  return {ok:true,status:200,json:async()=>({id:'resend-message'})};
 };
 await ticketing.sendEmails(mockSend);assert.equal(db.prepare('SELECT state FROM email_queue').get().state,'pending');
 db.exec('UPDATE email_queue SET next_attempt=0');
 await ticketing.sendEmails(mockSend);await ticketing.sendEmails(mockSend);
 assert.equal(calls,2);assert.equal(db.prepare('SELECT state FROM email_queue').get().state,'sent');
 ticketing.queueEmail({...order,id:'old'},{name:'Old event'});
 db.prepare('UPDATE email_queue SET first_attempt=? WHERE order_id=?').run(Date.now()-25*3600000,'old');
 await ticketing.sendEmails(mockSend);assert.equal(calls,2);assert.equal(db.prepare("SELECT state FROM email_queue WHERE order_id='old'").get().state,'review');
 db.close();delete process.env.RESEND_API_KEY;delete process.env.RESEND_FROM;delete process.env.APP_URL;
});
test('email HTML escapes organizer content',()=>{
 const {db,ticketing}=setup(null);
 ticketing.queueEmail({id:'cs_escape',email:'buyer@example.com',code:'TEST',quantity:1,total:2500},{name:'Rave <script>alert(1)</script>',date:'Friday',venue:'A & B',age:'18+'});
 const payload=JSON.parse(db.prepare('SELECT payload FROM email_queue').get().payload);
 assert.ok(!payload.html.includes('<script>'));assert.match(payload.html,/&lt;script&gt;/);assert.match(payload.html,/A &amp; B/);
 db.close();
});
