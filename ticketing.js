import { randomUUID } from 'node:crypto';

export function createTicketing(db, settings, stripe) {
 db.exec(`CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, quantity INTEGER NOT NULL, payload TEXT NOT NULL, session_id TEXT UNIQUE, state TEXT NOT NULL DEFAULT 'held', created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS email_queue (order_id TEXT PRIMARY KEY, payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', first_attempt INTEGER, next_attempt INTEGER DEFAULT 0, provider_id TEXT, error TEXT);`);
 const emailReady=()=>Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM);
 function inventory(){
  const sold=db.prepare('SELECT COALESCE(SUM(quantity),0) AS n FROM orders').get().n;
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
 function queueEmail(order,event){
  const link=new URL('/success',process.env.APP_URL||'https://nashvilleraves.com');
  link.searchParams.set('session_id',order.id);
  const text=[`You're on the list for ${event.name}!`,'','View your confirmation and tickets:',link.href,'',`Confirmation code: ${order.code}`,`Tickets: ${order.quantity}`,`Paid: $${(order.total/100).toFixed(2)} USD`,`When: ${event.date}`,`Where: ${event.venue}`,`Age policy: ${event.age}`,'','Your purchase is already confirmed. No additional confirmation or payment is needed.','Show this code at the door. Everyone on this order must enter together.','No alcohol allowed into the venue. Clear bags only.','Keep this email and its link private: they provide access to your tickets.'].join('\n');
  const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const html=`<!doctype html><html lang="en"><body style="background:#10110f;color:#f3f2e9;font-family:Arial,sans-serif;padding:24px"><main style="max-width:560px;margin:auto"><p style="color:#d3ff59">NASHVILLE RAVES</p><h1>Your night is confirmed.</h1><p>${escape(event.name)}</p><p><a href="${escape(link.href)}" style="display:inline-block;background:#d3ff59;color:#10110f;padding:16px 24px;border-radius:6px;text-decoration:none;font-weight:bold">View confirmation &amp; tickets</a></p><p>Your purchase is already confirmed. No additional confirmation or payment is needed.</p><p><strong>Confirmation code: ${escape(order.code)}</strong><br>Tickets: ${order.quantity}<br>Paid: $${(order.total/100).toFixed(2)} USD</p><p>When: ${escape(event.date)}<br>Where: ${escape(event.venue)}<br>Age policy: ${escape(event.age)}</p><p>Show your code at the door. Everyone on this order must enter together.</p><p><strong>No alcohol allowed into the venue. Clear bags only.</strong></p><p>Keep this email and its link private: they provide access to your tickets.</p><p>If the button doesn't work, open:<br><a href="${escape(link.href)}" style="color:#d3ff59;word-break:break-all">${escape(link.href)}</a></p></main></body></html>`;
  // Freeze recipient and content so retries always use the same payload.
  db.prepare('INSERT OR IGNORE INTO email_queue (order_id,payload) VALUES (?,?)').run(order.id,JSON.stringify({to:[order.email],subject:`Your tickets for ${event.name}`,text,html}));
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
 return {inventory,reserve,createSession,settle,reconcile,queueEmail,sendEmails,emailReady};
}
