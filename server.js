import { describeCheckoutError } from './checkout-error.js';
import { formatEventDate, formatEventDay, formatEventTimes, formatClock, whenText, tbdFlags, eventText } from './public/event-date.js';
import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import Stripe from 'stripe';
import { createTicketing } from './ticketing.js';
import { createAdmissions } from './admissions.js';
import { qrSvg } from './qr.js';

const dir = resolve(process.env.DATA_DIR || './data');
mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(resolve(dir, 'rave.db'));
db.exec('CREATE TABLE IF NOT EXISTS checkout_issue (id INTEGER PRIMARY KEY, details TEXT NOT NULL)');
db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, email TEXT, quantity INTEGER, total INTEGER, code TEXT UNIQUE, used INTEGER DEFAULT 0, created TEXT DEFAULT CURRENT_TIMESTAMP);`);
const orderColumns=new Set(db.prepare('PRAGMA table_info(orders)').all().map(column=>column.name));
if(!orderColumns.has('buyer_name'))db.exec("ALTER TABLE orders ADD COLUMN buyer_name TEXT NOT NULL DEFAULT ''");
if(!orderColumns.has('livemode'))db.exec('ALTER TABLE orders ADD COLUMN livemode INTEGER');
if(!orderColumns.has('test_free'))db.exec('ALTER TABLE orders ADD COLUMN test_free INTEGER NOT NULL DEFAULT 0');
db.prepare('INSERT OR IGNORE INTO settings VALUES (1, ?)').run(JSON.stringify({name:'AFTERGLOW',date:'Date to be announced',venue:'Location to be announced',age:'Age policy to be announced',price:2500,sales:false}));
const volumePath=process.env.RAILWAY_VOLUME_MOUNT_PATH;
const volumeRelative=volumePath?relative(resolve(volumePath),dir):null;
const storage={railway:Boolean(process.env.RAILWAY_PROJECT_ID||process.env.RAILWAY_ENVIRONMENT_ID),persistent:Boolean(volumePath&&(volumeRelative===''||(!volumeRelative.startsWith('..')&&!isAbsolute(volumeRelative))))};
// Saved settings exactly as the organizer entered them (used by the admin form).
const rawSettings = () => ({capacity:0,...JSON.parse(db.prepare('SELECT value FROM settings WHERE id=1').get().value)});
// The saved day/time labels. Older settings only stored the combined "date" text ("<day> at <time> Central Time").
function savedLabels(saved){
 let dayLabel=saved.dayLabel,timeLabel=saved.timeLabel;
 if(dayLabel===undefined&&saved.eventDate){try{dayLabel=formatEventDay(saved.eventDate);}catch{ /* fall through */ }}
 if(timeLabel===undefined&&saved.eventTime){try{timeLabel=formatEventTimes(saved.eventTime,saved.eventEnd);}catch{ /* fall through */ }}
 if((dayLabel===undefined||timeLabel===undefined)&&typeof saved.date==='string'){
  const split=saved.date.match(/^(.+? \d{4}) at (.+)$/);
  if(split){dayLabel??=split[1];timeLabel??=split[2];}else dayLabel??=saved.date;
 }
 return {dayLabel:dayLabel||'',timeLabel:timeLabel||''};
}
// Effective settings used by the public site, emails, tickets and checkout. Each field can be TBD on its own.
// Settings saved before per-field TBD only had the all-or-nothing detailsTbd flag (see tbdFlags). Blank values show as TBD.
const settings = () => {
 const saved=rawSettings(),flags=tbdFlags(saved),{dayLabel,timeLabel}=savedLabels(saved);
 const allTbd=flags.dateTbd&&flags.timeTbd&&flags.venueTbd&&flags.ageTbd&&flags.priceTbd;
 return {...saved,...flags,detailsTbd:allTbd,testMode:saved.testMode===true,
  date:whenText(dayLabel,timeLabel,flags.dateTbd,flags.timeTbd),
  venue:flags.venueTbd?'TBD':eventText(saved.venue),age:flags.ageTbd?'TBD':eventText(saved.age),
  ...(flags.dateTbd?{eventDate:'',dayLabel:''}:{}),...(flags.timeTbd?{eventTime:'',eventEnd:'',timeLabel:''}:{})};
};
// Existing checkouts predate inventory holds. Pause new checkouts during migration.
const initialSettings=JSON.parse(db.prepare('SELECT value FROM settings WHERE id=1').get().value);
if(initialSettings.capacity===undefined){
 initialSettings.capacity=0;
 initialSettings.inventoryStartsAt=initialSettings.sales?Date.now()+31*60000:0;
 db.prepare('UPDATE settings SET value=? WHERE id=1').run(JSON.stringify(initialSettings));
}
export const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY.trim()) : null;
export const ticketing=createTicketing(db,settings,stripe);
const admissions=createAdmissions(db);
// Upgrade paid orders without changing their inventory or sending unsolicited emails.
for(const order of db.prepare('SELECT id,quantity FROM orders').all())admissions.issue(order);
const origin = new URL(process.env.APP_URL || (process.env.NODE_ENV === 'production' ? 'https://nashvilleraves.com' : 'http://localhost:3000')).origin;
// Explicit trusted domains: never trust a caller's Host or forwarded headers.
const allowedOrigins = new Set([origin, 'https://nashvilleraves.com', 'https://www.nashvilleraves.com']);
const password = process.env.ADMIN_PASSWORD || '';
const hash = v => createHash('sha256').update(v).digest();
const ready = () => Boolean(stripe && process.env.STRIPE_WEBHOOK_SECRET);
const limits = new Map();
function limit(key, max) {
 const now=Date.now(); let entry=limits.get(key);
 if (!entry || entry.until<now) { entry={count:0,until:now+600000}; limits.set(key,entry); }
 if (++entry.count>max) throw Object.assign(new Error('Too many attempts. Please try again in 10 minutes.'),{status:429});
}
setInterval(()=>{for(const [k,v] of limits) if(v.until<Date.now()) limits.delete(k); db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());},60000).unref();
function fail(message,status=400){throw Object.assign(new Error(message),{status});}
async function body(req){let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>262144) fail('Request too large',413); chunks.push(chunk);}return Buffer.concat(chunks);}
function authenticated(req){const token=(req.headers.cookie||'').match(/(?:^|; )session=([a-f0-9]{64})(?:;|$)/)?.[1];return token && db.prepare('SELECT token FROM sessions WHERE token=? AND expires>?').get(hash(token).toString('hex'),Date.now());}
export function fulfill(session){
 if(session.payment_status!=='paid' || session.metadata?.app!=='afterglow') return null;
 const quantity=Number(session.metadata.quantity);
 if(!Number.isInteger(quantity)||quantity<1||quantity>8) fail('Invalid payment quantity');
 db.exec('BEGIN IMMEDIATE');
 try{
 const inserted=db.prepare('INSERT OR IGNORE INTO orders (id,email,quantity,total,buyer_name,livemode) VALUES (?,?,?,?,?,?)').run(session.id,session.customer_details?.email||session.customer_email||'',quantity,session.amount_total,session.metadata.buyer_name||session.customer_details?.name||'',typeof session.livemode==='boolean'?Number(session.livemode):null);
 ticketing.settle(session);
 if(inserted.changes){
  const snapshot=session.metadata.event_name?{name:session.metadata.event_name,date:eventText(session.metadata.event_date),venue:eventText(session.metadata.event_venue),age:eventText(session.metadata.event_age)}:settings();
  ticketing.queueEmail(db.prepare('SELECT * FROM orders WHERE id=?').get(session.id),snapshot);
 }
 db.exec('COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error;}
 const order=db.prepare('SELECT id,buyer_name,email,quantity,total,test_free FROM orders WHERE id=?').get(session.id);
 return {...order,tickets:admissions.issue(order).map(ticket=>({...ticket,qr:qrSvg(ticket.token)})),event:session.metadata.event_name?{name:session.metadata.event_name,date:eventText(session.metadata.event_date),venue:eventText(session.metadata.event_venue),age:eventText(session.metadata.event_age)}:settings()};
}
// Free test orders never touch Stripe; they are looked up by their unguessable id.
function freeTestOrder(id){
 const order=db.prepare('SELECT id,buyer_name,email,quantity,total,test_free FROM orders WHERE id=? AND test_free=1').get(id);
 if(!order)return null;
 return {...order,tickets:admissions.issue(order).map(ticket=>({...ticket,qr:qrSvg(ticket.token)})),event:settings()};
}
const files={'/scan':'scan.html','/scan.js':'scan.js','/scan.css':'scan.css','/scan.webmanifest':'scan.webmanifest','/scan-icon.svg':'scan-icon.svg','/':'index.html','/admin':'admin.html','/success':'success.html','/guest-list':'guest-list.html','/guest-list.js':'guest-list.js','/style.css':'style.css','/app.js':'app.js','/availability.js':'availability.js','/event-date.js':'event-date.js','/admin.js':'admin.js','/success.js':'success.js'};
export const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
 try{
 const url=new URL(req.url,origin), path=url.pathname;
 if(req.method==='GET'&&path==='/jsqr.js'){res.writeHead(200,{'Content-Type':'text/javascript'});return res.end(readFileSync(new URL('./node_modules/jsqr/dist/jsQR.js',import.meta.url)));}
 if(req.method==='GET'&&path==='/api/health')return send(200,{ok:true});
 if(req.method==='POST'&&path==='/api/webhook'){
  if(!ready())fail('Payments not configured',503);
  const raw=await body(req);let event;try{event=stripe.webhooks.constructEvent(raw,req.headers['stripe-signature'],process.env.STRIPE_WEBHOOK_SECRET.trim());}catch{fail('Invalid signature');}
  if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type))fulfill(event.data.object);
  if(event.type==='checkout.session.expired')ticketing.settle(event.data.object);
  return send(200,{received:true});
 }
 if(req.method==='POST' && !allowedOrigins.has(req.headers.origin))fail('Invalid request origin. Open the admin page on nashvilleraves.com or the configured APP_URL.',403);
 if(req.method==='GET'&&path==='/api/event'){const event=settings();return send(200,{...event,...(event.priceTbd?{price:null}:{}),...ticketing.inventory(),ready:ready()});}
 if(path.startsWith('/api/scan')){
  const secret=process.env.SCAN_PASSWORD||'';
  const token=(req.headers.cookie||'').match(/(?:^|; )door=([a-f0-9]{64})(?:;|$)/)?.[1];
  const session=token&&db.prepare('SELECT token FROM door_sessions WHERE token=? AND expires>?').get(hash(token).toString('hex'),Date.now());
  if(path==='/api/scan/login'&&req.method==='POST'){
   limit('door-login',30);
   if(secret.length<16)fail('Organizer must set SCAN_PASSWORD to at least 16 characters in Railway.',503);
   const data=JSON.parse((await body(req)).toString());
   if(typeof data.password!=='string'||!timingSafeEqual(hash(data.password),hash(secret)))fail('Incorrect staff password',401);
   const value=randomBytes(32).toString('hex');
   db.prepare('DELETE FROM door_sessions WHERE expires<?').run(Date.now());
   db.prepare('INSERT INTO door_sessions VALUES (?,?)').run(hash(value).toString('hex'),Date.now()+12*3600000);
   res.setHeader('Set-Cookie',`door=${value}; HttpOnly; SameSite=Strict; Path=/api/scan; Max-Age=43200${req.headers.origin.startsWith('https:')?'; Secure':''}`);
   return send(200,{ok:true});
  }
  if(!session)fail('Sign in with the staff password.',401);
  if(path==='/api/scan/session'&&req.method==='GET')return send(200,{ok:true});
  if(path==='/api/scan/logout'&&req.method==='POST'){
   db.prepare('DELETE FROM door_sessions WHERE token=?').run(session.token);
   res.setHeader('Set-Cookie','door=; HttpOnly; SameSite=Strict; Path=/api/scan; Max-Age=0');return send(200,{ok:true});
  }
  const data=req.method==='POST'?JSON.parse((await body(req)).toString()):{};
  if(path==='/api/scan/check'&&req.method==='POST')return send(200,admissions.check(data.token,data.test===true?0:1));
  if(path==='/api/scan/search'&&req.method==='POST'){
   if(typeof data.query!=='string'||data.query.trim().length<3||data.query.length>100)fail('Enter at least 3 characters of a name or email.');
   const query='%'+data.query.trim().replace(/[\\%_]/g,'\\$&')+'%';
   const rows=db.prepare("SELECT admissions.token,admissions.ordinal,admissions.checked_at,orders.buyer_name,orders.email FROM admissions JOIN orders ON orders.id=admissions.order_id WHERE orders.livemode=? AND (orders.buyer_name LIKE ? ESCAPE '\\' OR orders.email LIKE ? ESCAPE '\\') ORDER BY orders.created DESC,admissions.ordinal LIMIT 50").all(data.test===true?0:1,query,query);
   return send(200,{tickets:rows});
  }
  return send(404,{error:'Not found'});
 }
 if(req.method==='POST'&&path==='/api/login'){
  limit('login',30);
  if(password.length<16)fail('Set an ADMIN_PASSWORD of at least 16 characters on the server.',503);
  const data=JSON.parse((await body(req)).toString());
  if(typeof data.password!=='string'||!timingSafeEqual(hash(data.password),hash(password)))fail('Incorrect password',401);
  const token=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions VALUES (?,?)').run(hash(token).toString('hex'),Date.now()+28800000);
  res.setHeader('Set-Cookie',`session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${req.headers.origin.startsWith('https:')?'; Secure':''}`);return send(200,{ok:true});
 }
 if(path.startsWith('/api/admin')){
  if(!authenticated(req))fail('Please sign in',401);
  if(req.method==='GET'&&path==='/api/admin')return send(200,{event:{...rawSettings(),...tbdFlags(rawSettings()),detailsTbd:settings().detailsTbd,testMode:settings().testMode},storage,checkoutIssue:JSON.parse(db.prepare('SELECT details FROM checkout_issue WHERE id=1').get()?.details||'null'),inventory:ticketing.inventory(),emailReady:ticketing.emailReady(),ready:ready(),orders:db.prepare("SELECT orders.*,COALESCE(email_queue.state,'not queued') AS email_status,email_queue.error AS email_error FROM orders LEFT JOIN email_queue ON orders.id=email_queue.order_id ORDER BY orders.created DESC LIMIT 500").all()});
  if(req.method==='GET'&&path==='/api/admin/guest-list'){
   const mode=url.searchParams.get('mode')==='test'?0:1;
   const orders=db.prepare('SELECT id,buyer_name,email,quantity,total,created,livemode,test_free FROM orders WHERE livemode=? OR livemode IS NULL ORDER BY buyer_name COLLATE NOCASE,email COLLATE NOCASE,created').all(mode);
   return send(200,{event:settings(),mode:mode?'live':'test',generatedAt:new Date().toISOString(),orders});
  }
  if(req.method==='POST'&&path==='/api/admin/stripe-check'){
   limit('stripe-diagnostic',10);
   if(!stripe)return send(200,{ok:false,message:'The running service has no Stripe secret key configured.'});
   try{
    await stripe.checkout.sessions.list({limit:1});
    return send(200,{ok:true,message:'Stripe accepted the running server credentials and allowed reading Checkout Sessions. This verifies authentication, not a purchase or webhook delivery.'});
   }catch(error){
    const issue=describeCheckoutError(error);
    db.prepare('INSERT OR REPLACE INTO checkout_issue (id,details) VALUES (1,?)').run(JSON.stringify(issue));
    return send(200,{ok:false,issue});
   }
  }
  if(req.method==='POST'&&path==='/api/admin/logout'){db.prepare('DELETE FROM sessions WHERE token=?').run(authenticated(req).token);res.setHeader('Set-Cookie','session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return send(200,{ok:true});}
  const data=req.method==='POST'?JSON.parse((await body(req)).toString()):{};
  if(req.method==='POST'&&path==='/api/admin/settings'){
   const flagKeys=['detailsTbd','dateTbd','timeTbd','venueTbd','ageTbd','priceTbd','testMode'];
   for(const key of flagKeys)if(data[key]!==undefined&&typeof data[key]!=='boolean')fail(`Invalid ${key} setting`);
   const prev=rawSettings(),prevFlags=tbdFlags(prev);
   const testMode=data.testMode===undefined?prev.testMode===true:data.testMode;
   // Per-field TBD. A request with only the old all-or-nothing detailsTbd applies it to every field; otherwise a missing flag keeps its saved value.
   const flags={};
   const perField=['dateTbd','timeTbd','venueTbd','ageTbd','priceTbd'].some(key=>data[key]!==undefined);
   for(const field of ['date','time','venue','age','price']){
    const key=`${field}Tbd`;
    flags[key]=data[key]!==undefined?data[key]:(!perField&&data.detailsTbd!==undefined)?data.detailsTbd:prevFlags[key];
   }
   const {dateTbd,timeTbd,venueTbd,ageTbd,priceTbd}=flags;
   const prevLabels=savedLabels(prev);
   let dayLabel=prevLabels.dayLabel,timeLabel=prevLabels.timeLabel;
   let eventDate=prev.eventDate,eventTime=prev.eventTime,eventEnd=prev.eventEnd||'';
   // TBD fields are not required and keep their saved values so unchecking TBD restores them.
   if(!dateTbd||!timeTbd){
    // Only a request that carries the picker values counts; older callers echo saved settings (including eventEnd) but send the combined date text.
    if((!dateTbd&&data.eventDate!==undefined)||(!timeTbd&&data.eventTime!==undefined)){
     if(!dateTbd){try{dayLabel=formatEventDay(data.eventDate);}catch(error){fail(error.message);}eventDate=data.eventDate;}
     if(!timeTbd){
      const end=typeof data.eventEnd==='string'?data.eventEnd:'';
      try{formatClock(data.eventTime);if(end)formatClock(end);}catch{fail('Choose a valid doors time (and end time, if you set one).');}
      timeLabel=formatEventTimes(data.eventTime,end);eventTime=data.eventTime;eventEnd=end;
     }
    }else if(!dateTbd&&!timeTbd&&data.date!==undefined&&data.date!==prev.date){
     // Legacy callers that send the combined date text.
     if(typeof data.date!=='string'||!data.date.trim())fail('Please enter a valid date.');
     dayLabel=data.date.trim();timeLabel='';eventDate=undefined;eventTime=undefined;eventEnd='';
    }
   }
   if(venueTbd)data.venue=prev.venue;
   if(ageTbd)data.age=prev.age;
   if(priceTbd)data.price=prev.price;
   if(typeof data.name!=='string'||!data.name.trim()||data.name.length>180)fail('Please enter a valid name.');
   if(!venueTbd&&(typeof data.venue!=='string'||!data.venue.trim()||data.venue.length>180))fail('Please enter a valid venue.');
   if(!ageTbd&&(typeof data.age!=='string'||!data.age.trim()||data.age.length>180))fail('Please enter a valid age.');
   if(!dateTbd&&!dayLabel)fail('Choose an event date.');
   if(!timeTbd&&!timeLabel&&!dayLabel)fail('Choose a start time.');
   if(!Number.isInteger(data.price)||data.price<100||data.price>100000)fail('Price must be $1–$1,000.');
   if(typeof data.sales!=='boolean')fail('Invalid sales setting');
   if(data.sales&&!ready()&&!testMode)fail('Cannot open ticket sales: add both Stripe secrets in Railway and deploy.');
   const placeholders=[[dateTbd,dayLabel],[timeTbd,timeLabel],[venueTbd,data.venue],[ageTbd,data.age]].filter(([isTbd,value])=>!isTbd&&/to be announced/i.test(value||''));
   if(data.sales&&placeholders.length)fail('Cannot open ticket sales: enter the date, time, venue, and age requirement first, or mark the missing ones TBD.');
   if(!Number.isInteger(data.capacity)||data.capacity<0||data.capacity>1000000)fail('Ticket limit must be a whole number from 0 to 1,000,000.');
   // Free test orders only count against the limit while test mode is on.
   const stock=ticketing.inventory(testMode);
   if(data.capacity<stock.sold+stock.held)fail(`Ticket limit cannot be below ${stock.sold+stock.held}: tickets already sold or held in checkout.`);
   if(data.sales&&data.capacity===0)fail('Set a ticket limit above zero before opening sales.');
   const clean={name:data.name.trim(),venue:typeof data.venue==='string'?data.venue.trim():prev.venue,age:typeof data.age==='string'?data.age.trim():prev.age,price:data.price,sales:data.sales,capacity:data.capacity};
   clean.date=dayLabel&&timeLabel?`${dayLabel} at ${timeLabel}`:(dayLabel||timeLabel||prev.date||'');
   clean.dayLabel=dayLabel;clean.timeLabel=timeLabel;
   if(eventDate!==undefined)clean.eventDate=eventDate;
   if(eventTime!==undefined)clean.eventTime=eventTime;
   clean.eventEnd=eventEnd;
   Object.assign(clean,flags);
   clean.detailsTbd=dateTbd&&timeTbd&&venueTbd&&ageTbd&&priceTbd;
   clean.testMode=testMode;
   clean.inventoryStartsAt=prev.inventoryStartsAt||0;
   db.prepare('UPDATE settings SET value=? WHERE id=1').run(JSON.stringify(clean));return send(200,{ok:true,event:{...settings(),...ticketing.inventory(),ready:ready()}});
  }

 }
 if(req.method==='POST'&&path==='/api/checkout'){
  limit('checkout',100);
  const data=JSON.parse((await body(req)).toString());
  const event=settings();if(!event.sales||(!ready()&&!event.testMode))fail('Ticket sales are not open yet.',503);
  if(event.priceTbd&&!event.testMode)fail('The ticket price is TBD. Tickets are not on sale yet.',409);
  if(!Number.isInteger(data.quantity)||data.quantity<1||data.quantity>8||data.rules!==true)fail('Choose 1–8 tickets and accept the venue rules.');
  if(typeof data.name!=='string'||data.name.trim().length<2||data.name.trim().length>100||/[\x00-\x1f\x7f]/.test(data.name))fail('Enter your full name (2?100 characters).');
  if(typeof data.email!=='string'||data.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))fail('Enter a valid email address for your confirmation.');
  if(!event.testMode&&data.price!==event.price)fail('The ticket price changed. Refresh the page before checkout.',409);
  if(event.inventoryStartsAt>Date.now())fail('Sales are briefly paused while existing checkouts expire. Please try again shortly.',503);
  const checkoutOrigin=req.headers.origin;
  if(event.testMode){
   // TEST MODE: free tickets, no Stripe. This branch only runs while the organizer has test mode on (checked server-side).
   const id=`free_test_${randomBytes(24).toString('hex')}`;
   ticketing.createTestOrder({id,email:data.email.trim(),buyer_name:data.name.trim(),quantity:data.quantity},event);
   return send(200,{url:`${checkoutOrigin}/success?session_id=${id}`,test:true});
  }
  const payload={mode:'payment',customer_email:data.email.trim(),custom_text:{submit:{message:'Be ready to show your ticket QR code at the door. Have one code ready per guest. Each code admits one person once. Guests may arrive separately.'}},payment_method_types:['card'],line_items:[{price_data:{currency:'usd',unit_amount:event.price,product_data:{name:`${event.name} — General admission`,description:`${event.date} | ${event.venue}. No alcohol allowed inside the building. Clear bags only.`}},quantity:data.quantity}],metadata:{app:'afterglow',buyer_name:data.name.trim(),quantity:String(data.quantity),event_name:event.name,event_date:event.date,event_venue:event.venue,event_age:event.age},success_url:`${checkoutOrigin}/success?session_id={CHECKOUT_SESSION_ID}`,cancel_url:`${checkoutOrigin}/?cancelled=1#tickets`,expires_at:Math.floor(Date.now()/1000)+1860};
  const reservation=ticketing.reserve(data.quantity,payload);
  let session;
  try{session=await ticketing.createSession(reservation);}
  catch(error){
   const issue=describeCheckoutError(error);
   db.prepare('INSERT OR REPLACE INTO checkout_issue (id,details) VALUES (1,?)').run(JSON.stringify(issue));
   console.error('Checkout creation failed:',JSON.stringify(issue));
   fail('Unable to open secure checkout. The organizer can see the reason in admin under Checkout issue.',503);
  }
  db.prepare('DELETE FROM checkout_issue WHERE id=1').run();
  return send(200,{url:session.url});
 }
 if(req.method==='GET'&&path==='/api/ticket'){
  limit('ticket',200);
  const id=url.searchParams.get('session_id');
  if(/^free_test_[a-f0-9]{48}$/.test(id||'')){const free=freeTestOrder(id);if(!free)fail('Test ticket not found.',404);return send(200,free);}
  if(!stripe)fail('Payments not configured',503);if(!/^cs_(test_|live_)?[a-zA-Z0-9]+$/.test(id||''))fail('Invalid checkout reference');
  const order=fulfill(await stripe.checkout.sessions.retrieve(id));if(!order)fail('Payment is not confirmed yet. Please refresh shortly.',409);
  return send(200,order);
 }
 if(req.method==='GET'&&files[path]){const file=files[path];res.writeHead(200,{'Content-Type':file.endsWith('.webmanifest')?'application/manifest+json':file.endsWith('.svg')?'image/svg+xml':file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':'text/html; charset=utf-8'});return res.end(readFileSync(new URL(`./public/${file}`,import.meta.url)));}
 send(404,{error:'Not found'});
 }catch(error){const status=error.status|| (error instanceof SyntaxError?400:500);if(status===500)console.error('Request failed:',error.type||error.name);send(status,{error:status===500?'Something went wrong. Please try again.':error.message});}
});
if(process.env.NODE_ENV!=='test')server.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log(`Rave website running on ${origin}`));

if(process.env.NODE_ENV!=='test'){
 const maintain=()=>{void ticketing.reconcile(fulfill).catch(()=>console.error('Inventory reconciliation failed'));void ticketing.sendEmails().catch(()=>console.error('Email queue processing failed'));};
 maintain();setInterval(maintain,15000).unref();
}
