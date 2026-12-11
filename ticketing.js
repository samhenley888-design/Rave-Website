import { randomUUID } from 'node:crypto';
import { renderTicketEmail } from './ticket-email.js';
import { confirmationLink } from './confirmation-link.js';
import { createAdmissions } from './admissions.js';

export function createTicketing(db, settings, stripe) {
 const admissions=createAdmissions(db);
 db.exec(`CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, quantity INTEGER NOT NULL, payload TEXT NOT NULL, session_id TEXT UNIQUE, state TEXT NOT NULL DEFAULT 'held', created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS email_queue (order_id TEXT PRIMARY KEY, payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', first_attempt INTEGER, next_attempt INTEGER DEFAULT 0, provider_id TEXT, error TEXT);`);
 // Migration-safe: older databases have no test_free column (free test orders).
 const orderColumns=db.prepare('PRAGMA table_info(orders)').all();
 if(orderColumns.length&&!orderColumns.some(column=>column.name==='test_free'))db.exec('ALTER TABLE orders ADD COLUMN test_free INTEGER NOT NULL DEFAULT 0');
 const emailReady=()=>Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM);
 function inventory(countTests=settings().testMode===true){
  // Free test orders use up the limit only while test mode is on, so testing never shrinks real inventory.
  const sold=db.prepare(`SELECT COALESCE(SUM(quantity),0) AS n FROM orders${countTests?'':' WHERE test_free=0'}`).get().n;
  const held=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM reservations WHERE state='held'").get().n;
  const capacity=settings().capacity||0;
  return {sold,held,capacity,remaining:Math.max(0,capacity-sold-held),soldOut:capacity>0&&sold>=capacity};
 }
 function reserve(quantity,payload){
  db.exec('BEGIN IMMEDIATE');
  try{
   const stock=inventory();
   if(quantity>stock.remaining)throw Object.assign(Error(stock.soldOut?'Sold out. No more tickets are available.':`Only ${stock.remaining} ticket(s) available right now. Others may be held in checkout.`),{status:409});
   const id=randomUUID();payload.metadata.reservation=id;
   db.prepare('INSERT INTO reservations (id,quantity,payload,created) VALUES (?,?,?,?)').run(id,quantity,JSON.stringify(payload),Date.now());
   db.exec('COMMIT');return id;
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 async function createSession(id){
  const row=db.prepare('SELECT * FROM reservations WHERE id=?').get(id);
  try{
   const session=await stripe.checkout.sessions.create(JSON.parse(row.payload),{idempotencyKey:`ticket-hold-${id}`});
   db.prepare('UPDATE reservations SET session_id=? WHERE id=?').run(session.id,id);
   return session;
  }catch(error){
   // A timeout or server error may have created a checkout. Keep its hold.
   if(['StripeInvalidRequestError','StripeAuthenticationError','StripePermissionError'].includes(error.type))db.prepare("UPDATE reservations SET state='released' WHERE id=? AND state='held'").run(id);
   throw error;
  }
 }
 function settle(session){
  if(session.payment_status==='paid')db.prepare("UPDATE reservations SET state='paid', session_id=? WHERE id=?").run(session.id,session.metadata?.reservation||'');
  else if(session.status==='expired')db.prepare("UPDATE reservations SET state='released' WHERE session_id=? AND state='held'").run(session.id);
 }
 let reconciling=false;
 async function reconcile(fulfill){
  if(!stripe||reconciling)return;reconciling=true;
  try{
   const rows=db.prepare("SELECT * FROM reservations WHERE state='held' AND created<? AND (session_id IS NOT NULL OR created>?) ORDER BY created LIMIT 30").all(Date.now()-60000,Date.now()-23*3600000);
   for(const row of rows){try{
    // Never recreate an uncertain checkout after Stripe's idempotency window.
    if(!row.session_id&&Date.now()-row.created>23*3600000)continue;
    const session=row.session_id?await stripe.checkout.sessions.retrieve(row.session_id):await createSession(row.id);
    if(session.payment_status==='paid')fulfill(session);else settle(session);
   }catch{ /* Keep inventory reserved until Stripe confirms its state. */ }}
  }finally{reconciling=false;}
 }
 // Free test purchase: no Stripe. Respects the ticket limit, issues QR tickets and queues the confirmation email.
 function createTestOrder(order,event){
  db.exec('BEGIN IMMEDIATE');
  try{
   const stock=inventory(true);
   if(order.quantity>stock.remaining)throw Object.assign(Error(stock.soldOut?'Sold out. No more tickets are available.':`Only ${stock.remaining} ticket(s) available right now. Others may be held in checkout.`),{status:409});
   db.prepare('INSERT INTO orders (id,email,quantity,total,buyer_name,livemode,test_free) VALUES (?,?,?,?,?,0,1)').run(order.id,order.email,order.quantity,0,order.buyer_name);
   queueEmail(db.prepare('SELECT * FROM orders WHERE id=?').get(order.id),event);
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}
 }
 function queueEmail(order,event){
  const {text,html,attachments}=renderTicketEmail({...order,tickets:admissions.issue(order)},event,confirmationLink(order.id));
  // Freeze recipient and content so retries always use the same payload.
  db.prepare('INSERT OR IGNORE INTO email_queue (order_id,payload) VALUES (?,?)').run(order.id,JSON.stringify({to:[order.email],subject:`${order.test_free?'[TEST] ':''}Your tickets for ${event.name}`,text,html,attachments}));
 }
 let sending=false;
 async function sendEmails(fetchEmail=fetch){
  if(!emailReady()||sending)return;sending=true;
  try{
   const rows=db.prepare("SELECT * FROM email_queue WHERE state='pending' AND next_attempt<=? ORDER BY rowid LIMIT 10").all(Date.now());
   for(const row of rows){
    if(row.first_attempt&&Date.now()-row.first_attempt>23*3600000){db.prepare("UPDATE email_queue SET state='review',error='Check Resend logs before retrying; safe retry window ended.' WHERE order_id=?").run(row.order_id);continue;}
    const payload=JSON.parse(row.payload);
    if(!payload.to[0]){db.prepare("UPDATE email_queue SET state='review',error='Buyer email is missing.' WHERE order_id=?").run(row.order_id);continue;}
    if(!payload.from){payload.from=process.env.RESEND_FROM;if(process.env.RESEND_REPLY_TO)payload.reply_to=process.env.RESEND_REPLY_TO;}
    db.prepare('UPDATE email_queue SET payload=?,first_attempt=COALESCE(first_attempt,?),next_attempt=? WHERE order_id=?').run(JSON.stringify(payload),Date.now(),Date.now()+60000,row.order_id);
    try{
     const response=await fetchEmail('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json','Idempotency-Key':`ticket-confirmation/${row.order_id}`},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
     const result=await response.json();
     if(!response.ok||!result.id)throw Error(`Resend rejected the request (HTTP ${response.status}). Check the API key, sender domain, and Resend logs.`);
     db.prepare("UPDATE email_queue SET state='sent',provider_id=?,error=NULL WHERE order_id=?").run(result.id,row.order_id);
    }catch(error){db.prepare('UPDATE email_queue SET error=? WHERE order_id=?').run(error.name==='TimeoutError'?'Email request timed out; retry scheduled.':error.message,row.order_id);}
   }
  }finally{sending=false;}
 }
 return {inventory,reserve,createSession,settle,reconcile,queueEmail,createTestOrder,sendEmails,emailReady};
}
